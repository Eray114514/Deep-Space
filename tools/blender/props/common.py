"""Shared helpers for the HALCYON VII small props (tools/blender/props/*.py).

Authoring space is GAME space, the same one the ship scripts use: +X right,
+Y up, -Z is the prop's front, metres.  Every primitive bakes its placement
into the mesh and converts to Blender space when it is created (game (x, y, z)
lives at Blender (x, -z, y)), so the glTF exporter's Y-up conversion puts the
prop back in game space with no extra node rotation.

A prop is a set of named nodes.  Each primitive is filed under the current
node; finalize() joins a node's parts into one mesh, moves its origin onto the
node pivot and parents it, so movable parts keep their real hinge axis.

    from common import Prop
    def build():
        p = Prop('mug-lidded')
        p.box('cup', (0, 0.05, 0), (0.08, 0.1, 0.08), 'titanium', bevel=0.002)
        p.empty('mount', (0, 0, 0))
        return p

Surface pipeline (see bake_textures): every palette part is unwrapped into one
shared atlas, geometry-derived masks are baked (AO, convexity, world position,
world normal, material id), and base colour / ORM / normal are composed from
them.  Wear is therefore a function of curvature, occlusion and position - it
is never painted by hand.  Give a part `uvw=<weight>` to spend more or less
atlas area on it.

Run through build_prop.py, never directly.
"""

import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

# CC0 detail maps used as the base pattern for wear and micro relief
# (see assets/props/halcyon/SOURCES.md).  Missing files are fine: the
# compositor falls back to its own noise.
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))
DETAIL_DIR = os.path.join(ROOT, 'assets', 'props', 'halcyon', 'textures')
DETAIL_ROUGH = os.path.join(DETAIL_DIR, 'blue_metal_plate_rough_1k.jpg')
DETAIL_DISP = os.path.join(DETAIL_DIR, 'blue_metal_plate_disp_1k.jpg')
DETAIL_TILE = 1.8  # tiles per metre

# game (x, y, z) -> Blender (x, -z, y); a rotation, so winding survives.
M = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def G(x, y, z):
    """game coords -> Blender coords"""
    return Vector((x, -z, y))


def Gv(v):
    return Vector((v[0], -v[2], v[1]))


# --------------------------------------------------------------------------
# palette (mirrors tools/blender/halcyon/isobath.py; see the task brief)
# --------------------------------------------------------------------------
# key: (material name, hex, roughness, metallic, coat)
PALETTE = {
    'body': ('basalt-lacquer', '202223', 0.50, 0.10, 0.05),
    'graphite': ('graphite-satin', '323333', 0.48, 0.18, 0.0),
    'carbon': ('carbon-laminate', '191B1D', 0.38, 0.13, 0.0),
    'titanium': ('blasted-titanium', '65615D', 0.39, 0.82, 0.0),
    'anodized': ('prop-anodized', '1A1B1D', 0.35, 0.85, 0.0),
    'rubber': ('prop-rubber', '141516', 0.80, 0.0, 0.0),
    # upholstery and webbing (task brief: graphite grey 3A3E44, no teal, no wood)
    'fabric': ('prop-fabric', '3A3E44', 0.82, 0.0, 0.0),
    'webbing': ('prop-webbing', '26292E', 0.78, 0.0, 0.0),
    'ink': ('prop-ink', 'A0A49F', 0.53, 0.04, 0.0),
    'thread': ('prop-thread', '7C838C', 0.70, 0.0, 0.0),
    'amber': ('prop-amber', 'D99A3A', 0.46, 0.0, 0.0),
    'ice': ('prop-ice', '86C6D8', 0.34, 0.0, 0.0),
    'orange': ('prop-orange', 'D9622B', 0.50, 0.0, 0.0),
    # live display surface: the game swaps its emissive map at runtime
    'screen': ('screen-emissive', '050607', 0.12, 0.0, 0.0),
    # anti-glare cover glass.  Deliberately NOT named screen-*: the runtime
    # paints its live display page on every material whose name starts with
    # "screen", and this one has to stay a clear pane in front of the display.
    'glass': ('prop-glass', '0A1014', 0.22, 0.0, 0.0),
}

# materials that carry the baked atlas; everything else stays a flat palette value
ATLAS_KEYS = ('body', 'graphite', 'carbon', 'titanium', 'anodized', 'rubber', 'fabric', 'webbing')
# per material: (worn colour, worn roughness, worn metallic, grain strength, wear amount)
WEAR = {
    'basalt-lacquer': ((0.30, 0.31, 0.32), 0.34, 0.85, 0.25, 1.0),
    'graphite-satin': ((0.34, 0.35, 0.36), 0.33, 0.85, 0.30, 1.0),
    'carbon-laminate': ((0.20, 0.21, 0.22), 0.30, 0.30, 0.35, 0.6),
    'blasted-titanium': ((0.40, 0.39, 0.37), 0.27, 0.90, 0.70, 0.8),
    'prop-anodized': ((0.46, 0.47, 0.48), 0.28, 0.92, 0.40, 1.0),
    'prop-rubber': ((0.052, 0.054, 0.058), 0.52, 0.0, 1.00, 0.8),
    # cloth wears pale and a little smoother where it is rubbed, never metallic
    'prop-fabric': ((0.078, 0.084, 0.096), 0.70, 0.0, 1.00, 0.55),
    'prop-webbing': ((0.060, 0.064, 0.070), 0.70, 0.0, 0.90, 0.5),
}

_materials = {}


def _linear(hexcode):
    c = tuple(int(hexcode[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


def material(key, emit=0.0, emit_key=None, alpha=1.0):
    """Palette material by key.  `emit` > 0 makes a self-lit variant (indicator
    lamps); `emit_key` borrows another palette colour for the light itself;
    `alpha` < 1 makes a blended material (cover glass)."""
    if isinstance(key, bpy.types.Material):
        return key
    tag = (key, round(emit, 3), emit_key, round(alpha, 3))
    if tag in _materials:
        return _materials[tag]
    name, hexcode, rough, metal, coat = PALETTE[key]
    c = _linear(hexcode)
    # the live display keeps its plain name: the game looks the material up by it
    m = bpy.data.materials.new(name if (not emit or key == 'screen') else '%s-lit' % name)
    m.diffuse_color = (*c, alpha)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*c, 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    p.inputs['Coat Weight'].default_value = coat
    p.inputs['Coat Roughness'].default_value = 0.22
    if alpha < 1.0:
        p.inputs['Alpha'].default_value = alpha
        m.blend_method = 'BLEND'
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            pass
    if emit:
        ec = _linear(PALETTE[emit_key or key][1])
        p.inputs['Emission Color'].default_value = (*ec, 1)
        p.inputs['Emission Strength'].default_value = emit
    _materials[tag] = m
    return m


# --------------------------------------------------------------------------
# 2D outline helpers (all return CCW point lists)
# --------------------------------------------------------------------------
def rrect(w, h, r, seg=4, cx=0.0, cy=0.0):
    """Rounded rectangle outline, CCW, centred on (cx, cy)."""
    r = min(r, w / 2 - 1e-5, h / 2 - 1e-5)
    pts = []
    for qx, qy, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        ox, oy = cx + qx * (w / 2 - r), cy + qy * (h / 2 - r)
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((ox + r * math.cos(a), oy + r * math.sin(a)))
    return pts


def circle(r, n=24, cx=0.0, cy=0.0, a0=0.0):
    return [(cx + r * math.cos(math.radians(a0) + 2 * math.pi * i / n),
             cy + r * math.sin(math.radians(a0) + 2 * math.pi * i / n)) for i in range(n)]


def arc(r, a0, a1, n=12, cx=0.0, cy=0.0):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def _area2(pts):
    return sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
               for i in range(len(pts)))


def _ccw(pts):
    return list(pts) if _area2(pts) > 0 else list(reversed(pts))


def inset_poly(corners, d):
    """Offset a convex outline inward by d (same point count, corners stay sharp)."""
    pts = _ccw(corners)
    n = len(pts)
    lines = []
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        ex, ey = x1 - x0, y1 - y0
        length = math.hypot(ex, ey)
        nx, ny = -ey / length, ex / length  # left normal = inward for a CCW outline
        lines.append(((x0 + nx * d, y0 + ny * d), (ex / length, ey / length)))
    out = []
    for i in range(n):
        (p0, d0), (p1, d1) = lines[i - 1], lines[i]
        den = d0[0] * d1[1] - d0[1] * d1[0]
        if abs(den) < 1e-12:
            out.append(p1)
            continue
        s = ((p1[0] - p0[0]) * d1[1] - (p1[1] - p0[1]) * d1[0]) / den
        out.append((p0[0] + s * d0[0], p0[1] + s * d0[1]))
    return out


def max_inset(corners, limit=0.5):
    """Largest inward offset that keeps every edge of a convex outline alive."""
    pts = _ccw(corners)

    def ok(d):
        q = inset_poly(pts, d)
        for i in range(len(q)):
            x0, y0 = q[i]
            x1, y1 = q[(i + 1) % len(q)]
            ax, ay = pts[i]
            bx, by = pts[(i + 1) % len(pts)]
            if (x1 - x0) * (bx - ax) + (y1 - y0) * (by - ay) <= 1e-9:
                return False
        return _area2(q) > 1e-9

    lo, hi = 0.0, limit
    for _ in range(40):
        mid = (lo + hi) / 2
        if ok(mid):
            lo = mid
        else:
            hi = mid
    return lo


def round_poly(corners, r, seg=4):
    """Fillet every corner of a convex outline.  Always len(corners) * (seg + 1)
    points, so an outline can be re-rounded at a different radius and still be
    lofted to its neighbours."""
    pts = _ccw(corners)
    n = len(pts)
    out = []
    for i in range(n):
        p = Vector(pts[i - 1])
        c = Vector(pts[i])
        q = Vector(pts[(i + 1) % n])
        d1, d2 = p - c, q - c
        l1, l2 = d1.length, d2.length
        d1.normalize()
        d2.normalize()
        ang = math.acos(max(-1.0, min(1.0, d1.dot(d2))))
        rr = max(r, 1e-4)
        tlen = rr / math.tan(ang / 2)
        tmax = min(l1, l2) * 0.5
        if tlen > tmax:
            tlen = tmax
            rr = tlen * math.tan(ang / 2)
        centre = c + (d1 + d2).normalized() * (rr / math.sin(ang / 2))
        a = c + d1 * tlen
        a0 = math.atan2(a.y - centre.y, a.x - centre.x)
        sweep = math.pi - ang
        for k in range(seg + 1):
            aa = a0 + sweep * k / seg
            out.append((centre.x + rr * math.cos(aa), centre.y + rr * math.sin(aa)))
    return out


def catmull(pts, sub):
    """Resample a polyline with Catmull-Rom (sub steps per segment)."""
    P = [Vector(p) for p in pts]
    if sub <= 1 or len(P) < 3:
        return P
    out = []
    for i in range(len(P) - 1):
        p0, p1 = P[max(i - 1, 0)], P[i]
        p2, p3 = P[i + 1], P[min(i + 2, len(P) - 1)]
        for k in range(sub):
            t = k / sub
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t))
    out.append(P[-1])
    return out


# --------------------------------------------------------------------------
# mesh plumbing
# --------------------------------------------------------------------------
def _sharp_by_angle(obj, angle_deg):
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    lim = math.radians(angle_deg)
    for e in bm.edges:
        e.smooth = len(e.link_faces) == 2 and e.calc_face_angle(0.0) < lim
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True


def _apply_modifiers(obj):
    if not obj.modifiers:
        return
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    old = obj.data
    obj.modifiers.clear()
    obj.data = me
    me.name = old.name
    bpy.data.meshes.remove(old)


def _join(objs, name):
    objs = [o for o in objs if o is not None]
    if not objs:
        return None
    for o in objs:
        if o.data.users > 1:
            o.data = o.data.copy()
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs,
                                   selected_objects=objs, object=objs[0]):
        if len(objs) > 1:
            bpy.ops.object.join()
    obj = objs[0]
    obj.name = name
    obj.data.name = name
    obj.data.validate()
    return obj


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def _orient(axis):
    """Rotation taking local +Z onto `axis`."""
    a = Vector(axis).normalized()
    return Vector((0, 0, 1)).rotation_difference(a).to_matrix()


# --------------------------------------------------------------------------
# texture atlas: unwrap -> bake geometry masks -> compose base colour / ORM /
# normal.  Wear is derived from curvature, occlusion and world position, so it
# follows the model instead of being painted on.
# --------------------------------------------------------------------------
MAT_IDS = {PALETTE[k][0]: i + 1 for i, k in enumerate(ATLAS_KEYS)}
ATLAS_NAMES = set(MAT_IDS)


def _has_atlas(obj):
    return any(s.material and s.material.name in ATLAS_NAMES for s in obj.material_slots)


def unwrap_atlas(parts, margin=0.003):
    """Smart-project every part into one shared 0-1 atlas.  Faces whose
    material is not an atlas material (printed ink, live screen, cover glass)
    are left out: they keep their flat palette value and need no texels.
    Each part's `uvw` scales its islands, so the parts the player looks at
    closely can be given more texels."""
    objs = [o for o in parts if _has_atlas(o)]
    if not objs:
        return
    for o in bpy.data.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
        me = o.data
        while me.uv_layers:
            me.uv_layers.remove(me.uv_layers[0])
        me.uv_layers.new(name='UVMap')
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.context.tool_settings.mesh_select_mode = (False, False, True)
    bpy.ops.mesh.select_all(action='DESELECT')
    for o in objs:
        bm = bmesh.from_edit_mesh(o.data)
        keep = {i for i, s in enumerate(o.material_slots) if s.material and s.material.name in ATLAS_NAMES}
        for f in bm.faces:
            f.select = f.material_index in keep
        bmesh.update_edit_mesh(o.data)
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0, area_weight=0.0,
                             correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in objs:
        w = o.get('uvw', 1.0)
        if abs(w - 1.0) < 1e-3:
            continue
        uv = o.data.uv_layers.active.data
        a = np.zeros(len(uv) * 2, dtype=np.float32)
        uv.foreach_get('uv', a)
        uv.foreach_set('uv', a * w)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.uv.pack_islands(rotate=True, margin=margin)
    bpy.ops.object.mode_set(mode='OBJECT')


def _cycles_device(scene):
    scene.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'OPTIX'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'OPTIX'
        scene.cycles.device = 'GPU'
    except Exception:
        scene.cycles.device = 'CPU'


def _bake_emit(objs, image, dummy, color_fn, samples):
    """Bake one emission pass into `image` (atlas materials) or `dummy` (the
    rest).  color_fn(nt, mat, emission) wires the colour and returns any extra
    nodes to clean up afterwards."""
    scene = bpy.context.scene
    scene.cycles.samples = samples
    touched = []
    for o in objs:
        for slot in o.material_slots:
            mat = slot.material
            if mat is None or mat.get('_bake_pass') == image.name:
                continue
            mat['_bake_pass'] = image.name
            nt = mat.node_tree
            out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
            old = out.inputs['Surface'].links[0].from_socket if out.inputs['Surface'].links else None
            em = nt.nodes.new('ShaderNodeEmission')
            extra = color_fn(nt, mat, em) or []
            nt.links.new(em.outputs['Emission'], out.inputs['Surface'])
            tex = nt.nodes.new('ShaderNodeTexImage')
            tex.image = image if mat.name in ATLAS_NAMES else dummy
            nt.nodes.active = tex
            touched.append((mat, nt, out, old, em, tex, extra))
    for o in bpy.data.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type='EMIT', margin=6, use_clear=True)
    for mat, nt, out, old, em, tex, extra in touched:
        for n in [em, tex] + extra:
            nt.nodes.remove(n)
        if old:
            nt.links.new(old, out.inputs['Surface'])
        del mat['_bake_pass']


def _pass_const(value):
    def fn(nt, mat, em):
        em.inputs['Color'].default_value = (value[0], value[1], value[2], 1)
        return []
    return fn


def _pass_palette(channel):
    """channel: 'color' (linear base colour) or 'orm' (roughness, metallic).
    Materials outside the atlas write zeros; they bake into the dummy image."""
    def fn(nt, mat, em):
        key = next((k for k in ATLAS_KEYS if PALETTE[k][0] == mat.name), None)
        if key is None:
            em.inputs['Color'].default_value = (0.0, 0.0, 0.0, 1)
            return []
        _, hexcode, rough, metal, _coat = PALETTE[key]
        if channel == 'color':
            em.inputs['Color'].default_value = (*_linear(hexcode), 1)
        else:
            em.inputs['Color'].default_value = (rough, metal, 0.0, 1)
        return []
    return fn


def _pass_id(nt, mat, em):
    em.inputs['Color'].default_value = (MAT_IDS.get(mat.name, 0) / 16.0, 0.0, 0.0, 1)
    return []


def _pass_geometry(output):
    def fn(nt, mat, em):
        geo = nt.nodes.new('ShaderNodeNewGeometry')
        madd = nt.nodes.new('ShaderNodeVectorMath')
        madd.operation = 'MULTIPLY_ADD'
        madd.inputs[1].default_value = (0.5, 0.5, 0.5)
        madd.inputs[2].default_value = (0.5, 0.5, 0.5)
        nt.links.new(geo.outputs[output], madd.inputs[0])
        nt.links.new(madd.outputs['Vector'], em.inputs['Color'])
        return [geo, madd]
    return fn


def _pass_ao(inside, distance, samples):
    def fn(nt, mat, em):
        n = nt.nodes.new('ShaderNodeAmbientOcclusion')
        n.samples = samples
        n.inside = inside
        n.only_local = False
        n.inputs['Distance'].default_value = distance
        nt.links.new(n.outputs['AO'], em.inputs['Color'])
        return [n]
    return fn


def bake_masks(prop, size=1024):
    """Bake the geometry-derived masks the compositor works from."""
    objs = [o for o in prop.objects.values() if o.type == 'MESH' and _has_atlas(o)]
    _cycles_device(prop.scene)
    dummy = bpy.data.images.new('bake-dummy', 8, 8, alpha=False, float_buffer=True)
    passes = {}
    for name, fn, samples in (
        ('cov', _pass_const((1, 1, 1)), 1),
        ('albedo', _pass_palette('color'), 1),
        ('mat', _pass_palette('orm'), 1),
        ('id', _pass_id, 1),
        ('pos', _pass_geometry('Position'), 1),
        ('nrm', _pass_geometry('Normal'), 1),
        ('ao', _pass_ao(False, 0.05, 48), 48),
        # short-range inside AO: only real convex edges and corners answer
        ('convex', _pass_ao(True, 0.003, 48), 48),
    ):
        img = bpy.data.images.new('bake-' + name, size, size, alpha=False, float_buffer=True)
        img.colorspace_settings.name = 'Non-Color'
        _bake_emit(objs, img, dummy, fn, samples)
        a = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(a)
        passes[name] = a.reshape(size, size, 4)[..., :3].copy()
        bpy.data.images.remove(img)
    bpy.data.images.remove(dummy)
    return passes


def _hash3(ix, iy, iz, seed):
    h = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791) ^ (seed * 2654435761)
    h &= 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF) / 65535.0


def _vnoise3(p, seed):
    """Trilinear value noise at world-space points (N, 3)."""
    i = np.floor(p).astype(np.int64)
    f = (p - i).astype(np.float32)
    f = f * f * (3 - 2 * f)
    out = np.zeros(len(p), dtype=np.float32)
    for dx in (0, 1):
        wx = f[:, 0] if dx else 1 - f[:, 0]
        for dy in (0, 1):
            wy = f[:, 1] if dy else 1 - f[:, 1]
            for dz in (0, 1):
                wz = f[:, 2] if dz else 1 - f[:, 2]
                out += wx * wy * wz * _hash3(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return out


def _fbm3(p, seed, octaves=4):
    out = np.zeros(len(p), dtype=np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        out += amp * _vnoise3(p * (2 ** o), seed + 31 * o)
        total += amp
        amp *= 0.5
    return out / total


def _load_detail(path, size=512):
    """Read a CC0 detail map into a normalised (T, T) array, box-filtered down
    to roughly the atlas texel size so it does not alias."""
    if not path or not os.path.exists(path):
        return None
    img = bpy.data.images.load(path)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    a = a.reshape(h, w, 4)[..., 0].copy()
    bpy.data.images.remove(img)
    f = max(1, w // size)
    if f > 1:
        a = a[:h // f * f, :w // f * f].reshape(h // f, f, w // f, f).mean(axis=(1, 3))
    lo, hi = np.percentile(a, [2, 98])
    return np.clip((a - lo) / max(float(hi - lo), 1e-6), 0, 1)


def _triplanar(tex, pts, nrm, scale):
    """Sample `tex` in world space so the pattern is continuous across the UV
    islands the atlas cuts the prop into."""
    size = tex.shape[0]

    def sample(u, v):
        x = (u * scale * size) % size
        y = (v * scale * size) % size
        x0 = np.floor(x).astype(np.int64) % size
        y0 = np.floor(y).astype(np.int64) % size
        x1 = (x0 + 1) % size
        y1 = (y0 + 1) % size
        fx = x - np.floor(x)
        fy = y - np.floor(y)
        return (tex[y0, x0] * (1 - fx) * (1 - fy) + tex[y0, x1] * fx * (1 - fy)
                + tex[y1, x0] * (1 - fx) * fy + tex[y1, x1] * fx * fy)

    w = np.abs(nrm) ** 4
    w = w / (w.sum(axis=1, keepdims=True) + 1e-9)
    return (sample(pts[:, 2], pts[:, 1]) * w[:, 0] + sample(pts[:, 0], pts[:, 2]) * w[:, 1]
            + sample(pts[:, 0], pts[:, 1]) * w[:, 2])


def _smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _grain(h, w, seed):
    """Micro grain about two texels across: white noise through a 3x3 binomial
    blur.  World-space noise at this scale would sit below the texel size on
    the low-weight islands and alias into streaks, so the finest relief is tied
    to the atlas instead."""
    rng = np.random.default_rng(seed)
    n = rng.random((h, w)).astype(np.float32)
    return (n * 4 + np.roll(n, 1, 0) * 2 + np.roll(n, -1, 0) * 2 + np.roll(n, 1, 1) * 2 + np.roll(n, -1, 1) * 2
            + np.roll(np.roll(n, 1, 0), 1, 1) + np.roll(np.roll(n, 1, 0), -1, 1)
            + np.roll(np.roll(n, -1, 0), 1, 1) + np.roll(np.roll(n, -1, 0), -1, 1)) / 16.0


def _scratches(h, w, count, seed, length=(8, 46)):
    rng = np.random.default_rng(seed)
    out = np.zeros((h, w), dtype=np.float32)
    for _ in range(count):
        x0, y0 = rng.uniform(0, w), rng.uniform(0, h)
        a = rng.uniform(0, math.pi)
        ln = rng.uniform(*length)
        t = np.linspace(0, 1, int(ln) + 1)
        xs = (x0 + math.cos(a) * ln * t).astype(np.int64) % w
        ys = (y0 + math.sin(a) * ln * t).astype(np.int64) % h
        out[ys, xs] = np.maximum(out[ys, xs], rng.uniform(0.35, 1.0))
    return out


def _region_mask(pos, nrm, box, normal, soft):
    lo = np.array(box[0], dtype=np.float32)
    hi = np.array(box[1], dtype=np.float32)
    d = np.minimum(pos - lo, hi - pos)
    m = np.clip(np.min(d, axis=-1) / soft, 0.0, 1.0)
    if normal is not None:
        m = m * np.clip((nrm * np.array(normal, dtype=np.float32)).sum(axis=-1), 0.0, 1.0) ** 2
    return m


def compose_textures(masks, seed=7, regions=(), detail=None, wear_scale=1.0):
    """Masks in, (base colour linear, ORM, normal) out.

    detail: optional (roughness, displacement) CC0 maps sampled in world space;
    they carry the real scratch and smudge pattern the wear mask modulates.
    regions: optional wear areas declared by the prop, each a dict with
    kind ('polish' | 'smudge'), box ((lo), (hi)) in game coords, an optional
    facing normal, soft (falloff in metres) and amount.
    wear_scale: overall edge-wear strength.  The convexity mask reads thin
    plates and frames as all edge, so a prop built from them turns it down."""
    alb = masks['albedo']
    ids = masks['id'][..., 0] * 16.0
    ao = np.clip(masks['ao'][..., 0], 0, 1)
    convex = 1.0 - np.clip(masks['convex'][..., 0], 0, 1)
    pos = masks['pos'] * 2 - 1
    nrm = masks['nrm'] * 2 - 1
    cov = masks['cov'][..., 0] > 0.5
    h, w = ao.shape
    pts = pos[cov]

    def field(freq, salt, octaves=4):
        out = np.zeros((h, w), dtype=np.float32)
        out[cov] = _fbm3(pts * freq, seed + salt, octaves)
        return out

    n_big = field(9.0, 1, 3)        # ~11 cm blotches
    n_mid = field(40.0, 2, 2)       # ~2.5 cm
    n_fine = field(150.0, 3, 2)     # ~6 mm, the finest world-space octave
    n_grain = _grain(h, w, seed + 4)
    d_rough = np.full((h, w), 0.5, dtype=np.float32)
    d_disp = np.full((h, w), 0.5, dtype=np.float32)
    if detail and detail[0] is not None and detail[1] is not None:
        d_rough[cov] = _triplanar(detail[0], pts, nrm[cov], DETAIL_TILE)
        d_disp[cov] = _triplanar(detail[1], pts, nrm[cov], DETAIL_TILE)

    base = alb.copy()
    rough = masks['mat'][..., 0].copy()
    metal = masks['mat'][..., 1].copy()
    grain = np.zeros((h, w), dtype=np.float32)
    edge = _smoothstep(0.16, 0.46, convex)
    # the CC0 scratch map breaks the wear up, so it follows real scratch runs
    # instead of an even noise
    wear = (edge * (0.42 + 0.58 * _smoothstep(0.34, 0.64, n_mid * 0.55 + d_rough * 0.45))
            * (0.55 + 0.45 * _smoothstep(0.35, 0.65, n_big))) * wear_scale
    for name, (wcol, wrough, wmetal, gr, amount) in WEAR.items():
        m = np.abs(ids - MAT_IDS[name]) < 0.5
        k = wear * amount
        for c in range(3):
            base[..., c] = np.where(m, base[..., c] * (1 - k) + wcol[c] * k, base[..., c])
        rough = np.where(m, rough * (1 - k) + wrough * k, rough)
        metal = np.where(m, metal * (1 - k) + wmetal * k, metal)
        grain = np.where(m, gr, grain)

    # crevice dirt and a mild baked occlusion; the ORM occlusion channel has the rest
    crev = _smoothstep(0.80, 0.35, ao)
    dirt = crev * (0.55 + 0.45 * n_fine) * 0.40
    base *= (1 - dirt)[..., None]
    rough = rough + 0.10 * dirt
    base *= (0.60 + 0.40 * ao)[..., None]

    # dust settles on upward faces
    up = np.clip(nrm[..., 1], 0, 1)
    dust = _smoothstep(0.46, 0.84, n_mid * 0.5 + n_big * 0.5) * (0.25 + 0.75 * up) * 0.22
    base = base * (1 - dust[..., None]) + np.array((0.115, 0.108, 0.098), dtype=np.float32) * dust[..., None]
    rough = rough + 0.10 * dust

    for r in regions:
        m = _region_mask(pos, nrm, r['box'], r.get('normal'), r.get('soft', 0.01))
        if r['kind'] == 'polish':
            k = m * (0.35 + 0.65 * _smoothstep(0.35, 0.70, n_mid))
            rough = rough - r.get('amount', 0.2) * k
            base *= (1 - 0.05 * k)[..., None]
        else:
            k = m * _smoothstep(0.52, 0.72, n_mid * 0.6 + n_fine * 0.4)
            rough = rough - r.get('amount', 0.12) * k
            base *= (1 - 0.04 * k)[..., None]

    rough = np.clip(rough, 0.05, 1.0)
    metal = np.clip(metal, 0.0, 1.0)
    # the detail map's own scratches and smudges ride on top of the palette
    rough = np.clip(rough + (d_rough - 0.5) * 0.09, 0.05, 1.0)
    # roughness and metalness are stored relative to each material's palette
    # value, and the material keeps that value as its factor.  The ship surface
    # shader reads the factors but not these maps, so a prop that stored
    # absolute values with factor 1 would come out fully metallic - black - in
    # the cabin; this way the factors alone still describe the right material.
    base_rough = masks['mat'][..., 0]
    base_metal = masks['mat'][..., 1]
    orm = np.stack([ao,
                    np.clip(rough / np.maximum(base_rough, 1e-3), 0.0, 1.0),
                    np.clip(metal / np.maximum(base_metal, 1e-3), 0.0, 1.0)], axis=-1)

    # micro relief: per-material grain, the CC0 displacement detail, and short
    # scratches that follow the wear
    scr = _scratches(h, w, int(h * w / 3000), seed + 9, length=(3, 16)) * (0.35 + 0.65 * np.clip(wear * 2, 0, 1))
    height = grain * (n_grain - 0.5) * 0.7 + (d_disp - 0.5) * 0.8 - scr * 0.35
    gy, gx = np.gradient(height)
    n = np.stack([-gx * 0.45, -gy * 0.45, np.ones_like(height)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return np.clip(base, 0, 1), orm, n * 0.5 + 0.5


def _to_image(name, arr, srgb, fmt='JPEG', quality=92):
    """Write one composed map to a temp file and hand back a file-backed image,
    so the glTF exporter embeds the bytes as they are (AUTO keeps the format).

    The compositor works in linear light.  A byte image tagged sRGB stores
    sRGB-encoded values, so the base colour has to be encoded on the way out -
    written raw it would come out about seven times too dark."""
    import os
    import tempfile

    h, w = arr.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    if srgb:
        arr = np.where(arr <= 0.0031308, arr * 12.92,
                       1.055 * np.power(np.maximum(arr, 1e-8), 1 / 2.4) - 0.055)
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = arr
    img.pixels.foreach_set(px.ravel())
    path = os.path.join(tempfile.gettempdir(), name + ('.jpg' if fmt == 'JPEG' else '.png'))
    img.file_format = fmt
    img.filepath_raw = path
    try:
        img.save(filepath=path, quality=quality)
    except TypeError:
        img.save()
    bpy.data.images.remove(img)
    out = bpy.data.images.load(path)
    out.name = name
    out.colorspace_settings.name = 'sRGB' if srgb else 'Non-Color'
    return out


def _gltf_output_group():
    """The node group the glTF exporter reads the occlusion channel from."""
    name = 'glTF Material Output'
    g = bpy.data.node_groups.get(name)
    if g is None:
        g = bpy.data.node_groups.new(name, 'ShaderNodeTree')
        g.interface.new_socket('Occlusion', socket_type='NodeSocketFloat')
        g.nodes.new('NodeGroupOutput')
        g.nodes.new('NodeGroupInput')
    return g


def wire_textures(base, orm, nrm):
    """Point every atlas material at the composed textures.  Roughness and
    metalness go through a multiply node holding the palette value, which the
    glTF exporter writes out as the material factor (see compose_textures)."""
    for mat in bpy.data.materials:
        if mat.name not in ATLAS_NAMES:
            continue
        key = next(k for k in ATLAS_KEYS if PALETTE[k][0] == mat.name)
        _, _, rough, metal, _coat = PALETTE[key]
        nt = mat.node_tree
        bsdf = nt.nodes.get('Principled BSDF')
        tb = nt.nodes.new('ShaderNodeTexImage')
        tb.image = base
        nt.links.new(tb.outputs['Color'], bsdf.inputs['Base Color'])
        to = nt.nodes.new('ShaderNodeTexImage')
        to.image = orm
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(to.outputs['Color'], sep.inputs['Color'])
        for channel, socket, factor in (('Green', 'Roughness', rough), ('Blue', 'Metallic', metal)):
            mul = nt.nodes.new('ShaderNodeMath')
            mul.operation = 'MULTIPLY'
            nt.links.new(sep.outputs[channel], mul.inputs[0])
            mul.inputs[1].default_value = factor
            nt.links.new(mul.outputs[0], bsdf.inputs[socket])
        grp = nt.nodes.new('ShaderNodeGroup')
        grp.node_tree = _gltf_output_group()
        nt.links.new(sep.outputs['Red'], grp.inputs['Occlusion'])
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = nrm
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])


def bake_textures(prop, size=1024, seed=7):
    """Full surface pass for one prop: atlas, masks, composed textures, wired
    into the palette materials.  Returns (base, orm, normal) images.

    base colour and ORM go out as JPEG, the normal map as PNG: the relief is
    the one map where JPEG blocking would show on a glossy surface."""
    masks = bake_masks(prop, size)
    detail = (_load_detail(DETAIL_ROUGH), _load_detail(DETAIL_DISP))
    base, orm, nrm = compose_textures(masks, seed, getattr(prop, 'wear_regions', ()), detail,
                                      getattr(prop, 'wear_scale', 1.0))
    imgs = (_to_image(prop.name + '-basecolor', base, True, 'JPEG'),
            _to_image(prop.name + '-orm', orm, False, 'JPEG'),
            _to_image(prop.name + '-normal', nrm, False, 'PNG'))
    wire_textures(*imgs)
    return imgs


class Prop:
    def __init__(self, name):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.scene = bpy.context.scene
        self.scene.unit_settings.system = 'METRIC'
        self.name = name
        self.nodes = {}
        self.empties = []
        self.current = None
        self.objects = {}
        self.detail = None  # optional game-space point the 30 cm shot looks at
        self.uvw = 1.0  # atlas weight for the parts emitted from now on
        self.wear_regions = []  # extra geometry-derived wear areas, see compose_textures
        self.xform = Matrix.Identity(4)  # local frame the primitives below are authored in
        self._stack = []
        # optional studio context (not exported): wall / desk slabs and the floor height
        self.studio = {'boxes': [], 'floor': None}
        self.node('body')

    # ---- local frames ----------------------------------------------------
    def push(self, matrix):
        """Author the following parts in a local frame (game-space 4x4)."""
        self._stack.append(self.xform.copy())
        self.xform = self.xform @ matrix
        return self

    def pop(self):
        self.xform = self._stack.pop()
        return self

    def xf(self, point):
        """Game-space position of a point given in the current local frame."""
        return self.xform @ Vector(point)

    # ---- nodes -----------------------------------------------------------
    def node(self, name, pivot=(0, 0, 0), parent=None):
        """Declare a node.  `pivot` (game coords) becomes its origin, so a
        movable part turns about its real axis."""
        self.nodes[name] = {'parts': [], 'pivot': Vector(pivot), 'parent': parent}
        self.current = name
        return self

    def use(self, name):
        self.current = name
        return self

    def empty(self, name, pos, parent=None):
        """Mark a mount / grip / hinge point (game coords)."""
        self.empties.append((name, Vector(pos), parent))

    # ---- primitive plumbing ---------------------------------------------
    def _emit(self, bm, name, mat, bevel=0.0, seg=2, sharp=40, angle=30, flat=False, uvw=None):
        # vertices are authored in the current local frame (game axes): push them
        # out to game space first, then convert game -> Blender
        bm.transform(M @ self.xform)
        bm.normal_update()
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        obj = bpy.data.objects.new(name, me)
        self.scene.collection.objects.link(obj)
        me.materials.append(material(mat) if isinstance(mat, str) else mat)
        for p in me.polygons:
            p.use_smooth = not flat
        obj['flat'] = flat
        obj['sharp'] = sharp
        obj['uvw'] = self.uvw if uvw is None else uvw  # atlas area relative to the rest
        if not flat and bevel > 0:
            m = obj.modifiers.new('bevel', 'BEVEL')
            m.width = bevel
            m.segments = seg
            m.limit_method = 'ANGLE'
            m.angle_limit = math.radians(angle)
            m.miter_outer = 'MITER_ARC'
            m.use_clamp_overlap = True
        self.nodes[self.current]['parts'].append(obj)
        return obj

    # ---- primitives ------------------------------------------------------
    def box(self, name, c, size, mat, bevel=0.001, seg=2, rot=None, **kw):
        """Axis-aligned box centred on c.  rot = (rx, ry, rz) degrees, game axes."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        sx, sy, sz = size
        for v in bm.verts:
            v.co = Vector((v.co.x * sx, v.co.y * sy, v.co.z * sz))
        if rot:
            bmesh.ops.rotate(bm, cent=(0, 0, 0),
                             matrix=Euler([math.radians(a) for a in rot], 'XYZ').to_matrix(), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector(c), verts=bm.verts)
        return self._emit(bm, name, mat, bevel, seg, **kw)

    def prism(self, name, pts, mat, origin=(0, 0, 0), u=(1, 0, 0), v=(0, 1, 0), depth=0.01,
              bevel=0.001, seg=2, center=False, **kw):
        """Extrude a 2D outline (in the u/v plane at `origin`) along u x v."""
        u = Vector(u).normalized()
        v = Vector(v).normalized()
        n = u.cross(v)
        o = Vector(origin) - (n * depth / 2 if center else Vector((0, 0, 0)))
        # keep the outline CCW in the u/v plane whatever the caller passed, so a
        # mirrored outline still comes out with outward faces
        area = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
                   for i in range(len(pts)))
        if area < 0:
            pts = list(reversed(pts))
        bm = bmesh.new()
        lo = [bm.verts.new(o + u * x + v * y) for x, y in pts]
        hi = [bm.verts.new(o + u * x + v * y + n * depth) for x, y in pts]
        bm.faces.new(list(reversed(lo)))
        bm.faces.new(hi)
        n_pts = len(pts)
        for i in range(n_pts):
            j = (i + 1) % n_pts
            bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        return self._emit(bm, name, mat, bevel, seg, **kw)

    def frame(self, name, outer, inner, mat, origin=(0, 0, 0), u=(1, 0, 0), v=(0, 1, 0), depth=0.01,
              bevel=0.001, seg=2, **kw):
        """Ring-shaped slab (bezel, gasket, washer): two outlines with the same
        point count bridged into a closed loop, extruded along u x v."""
        u = Vector(u).normalized()
        v = Vector(v).normalized()
        n = u.cross(v)
        o = Vector(origin)
        bm = bmesh.new()
        ob = [bm.verts.new(o + u * x + v * y) for x, y in outer]
        ot = [bm.verts.new(o + u * x + v * y + n * depth) for x, y in outer]
        ib = [bm.verts.new(o + u * x + v * y) for x, y in inner]
        it = [bm.verts.new(o + u * x + v * y + n * depth) for x, y in inner]
        count = len(outer)
        for i in range(count):
            j = (i + 1) % count
            bm.faces.new((ot[i], ot[j], it[j], it[i]))
            bm.faces.new((ob[j], ob[i], ib[i], ib[j]))
            bm.faces.new((ob[i], ob[j], ot[j], ot[i]))
            bm.faces.new((ib[j], ib[i], it[i], it[j]))
        return self._emit(bm, name, mat, bevel, seg, **kw)

    def lathe(self, name, profile, mat, origin=(0, 0, 0), axis=(0, 1, 0), verts=32,
              bevel=0.0, seg=2, closed=False, rmod=None, **kw):
        """Revolve (radius, height) pairs about `axis` through `origin`.

        radius 0 collapses to a pole; `closed` joins the last ring back to the
        first (hollow parts); `rmod(i, r, h)` may modulate the radius per
        vertex (knurling, flutes)."""
        bm = bmesh.new()
        rings = []
        for r, h in profile:
            if r <= 1e-7:
                rings.append([bm.verts.new((0, 0, h))])
                continue
            ring = []
            for i in range(verts):
                a = 2 * math.pi * i / verts
                rr = rmod(i, r, h) if rmod else r
                ring.append(bm.verts.new((rr * math.cos(a), rr * math.sin(a), h)))
            rings.append(ring)
        pairs = list(zip(rings, rings[1:]))
        if closed:
            pairs.append((rings[-1], rings[0]))
        for a, b in pairs:
            for i in range(verts):
                j = (i + 1) % verts
                if len(a) == 1 and len(b) == 1:
                    continue
                if len(a) == 1:
                    bm.faces.new((a[0], b[j], b[i]))
                elif len(b) == 1:
                    bm.faces.new((a[i], a[j], b[0]))
                else:
                    bm.faces.new((a[i], a[j], b[j], b[i]))
        if not closed:
            if len(rings[0]) > 1:
                bm.faces.new(list(reversed(rings[0])))
            if len(rings[-1]) > 1:
                bm.faces.new(rings[-1])
        rot = _orient(axis).to_4x4()
        bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(origin)) @ rot, verts=bm.verts)
        return self._emit(bm, name, mat, bevel, seg, **kw)

    def cyl(self, name, a, b, r, mat, verts=24, r2=None, bevel=0.0, seg=2, **kw):
        """Cylinder / cone frustum from point a to point b."""
        a, b = Vector(a), Vector(b)
        d = b - a
        return self.lathe(name, [(r, 0.0), (r if r2 is None else r2, d.length)], mat, origin=a, axis=d,
                          verts=verts, bevel=bevel, seg=seg, **kw)

    def tube(self, name, a, b, r_out, r_in, mat, verts=24, bevel=0.0, seg=2, **kw):
        """Hollow cylinder (a ring) from a to b."""
        a, b = Vector(a), Vector(b)
        d = b - a
        h = d.length
        return self.lathe(name, [(r_in, 0.0), (r_out, 0.0), (r_out, h), (r_in, h)], mat, origin=a, axis=d,
                          verts=verts, bevel=bevel, seg=seg, closed=True, **kw)

    def sweep(self, name, pts, r, mat, sides=10, smooth=False, cyclic=False, **kw):
        """Round bar / cable through a polyline (game coords)."""
        cu = bpy.data.curves.new(name, 'CURVE')
        cu.dimensions = '3D'
        cu.bevel_depth = r
        cu.bevel_resolution = max(0, (sides - 4) // 2)
        cu.use_fill_caps = True
        sp = cu.splines.new('NURBS' if smooth else 'POLY')
        sp.points.add(len(pts) - 1)
        for p, co in zip(sp.points, pts):
            p.co = (co[0], co[1], co[2], 1)  # game coords; _emit converts to Blender space
        sp.use_cyclic_u = cyclic
        if smooth:
            sp.order_u = 3
            sp.use_endpoint_u = not cyclic
            cu.resolution_u = 8
        tmp = bpy.data.objects.new(name + '-curve', cu)
        self.scene.collection.objects.link(tmp)
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg), depsgraph=dg)
        bpy.data.objects.remove(tmp, do_unlink=True)
        bpy.data.curves.remove(cu)
        me.name = name
        bm = bmesh.new()
        bm.from_mesh(me)
        return self._emit(bm, name, mat, 0.0, **kw)

    def quad(self, name, pts, mat, uv=None, **kw):
        """Single planar face from 4 game-space points (CCW seen from outside)."""
        bm = bmesh.new()
        vs = [bm.verts.new(p) for p in pts]
        f = bm.faces.new(vs)
        if uv:
            layer = bm.loops.layers.uv.new('UVMap')
            for loop, t in zip(f.loops, uv):
                loop[layer].uv = t
        return self._emit(bm, name, mat, 0.0, flat=True, **kw)

    def screen(self, name, c, w, h, normal=(0, 0, -1), up=(0, 1, 0), mat='screen'):
        """Live display surface: its own node, UV 0-1, u along the viewer's
        right, v up.  The game paints a dynamic texture on it."""
        n = Vector(normal).normalized()
        u = Vector(up).normalized()
        right = u.cross(n).normalized()
        u = n.cross(right).normalized()
        c = Vector(c)
        pts = [c - right * w / 2 - u * h / 2, c + right * w / 2 - u * h / 2,
               c + right * w / 2 + u * h / 2, c - right * w / 2 + u * h / 2]
        return self.quad(name, pts, material(mat, emit=1.0, emit_key='ice'),
                         uv=[(0, 0), (1, 0), (1, 1), (0, 1)])

    def text(self, name, body, pos, normal, size, mat='ink', up=(0, 1, 0), offset=0.0004,
             align='CENTER', spacing=1.06, res=2, **kw):
        """Printed legend: flat glyph mesh floating `offset` off the surface.
        `res` is the curve resolution; large signage needs more than 2."""
        n = Vector(normal).normalized()
        u = Vector(up).normalized()
        right = u.cross(n).normalized()
        u = n.cross(right).normalized()
        font = bpy.data.curves.new(name, 'FONT')
        font.body = body
        font.size = size
        font.resolution_u = res
        font.align_x = align
        font.space_character = spacing
        tmp = bpy.data.objects.new(name + '-font', font)
        self.scene.collection.objects.link(tmp)
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg), depsgraph=dg)
        bpy.data.objects.remove(tmp, do_unlink=True)
        bpy.data.curves.remove(font)
        basis = Matrix((right, u, n)).transposed().to_4x4()
        me.transform(Matrix.Translation(Vector(pos) + n * offset) @ basis)  # game space; _emit converts
        bm = bmesh.new()
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        return self._emit(bm, name, mat, 0.0, flat=True, **kw)

    def screw(self, name, pos, normal, r=0.003, h=0.0012, mat='anodized', verts=10, **kw):
        """Captive screw head with a recessed hex socket."""
        n = Vector(normal).normalized()
        pos = Vector(pos)
        self.lathe(name, [(r, 0.0), (r, h * 0.55), (r * 0.80, h), (r * 0.56, h),
                          (r * 0.50, h * 0.30), (0.0, h * 0.30)],
                   mat, origin=pos, axis=n, verts=verts, **kw)
        bm = bmesh.new()
        vs = [bm.verts.new(pos + n * (h * 0.30 + 0.00006)
                           + (Vector((1, 0, 0)) * math.cos(math.radians(60 * i))
                              + Vector((0, 1, 0)) * math.sin(math.radians(60 * i))) * r * 0.46)
              for i in range(6)]
        # orient the hexagon into the plane facing n
        rot = _orient(n)
        c = pos + n * (h * 0.30 + 0.00006)
        for v in vs:
            v.co = c + rot @ (v.co - c)
        bm.faces.new(vs)
        return self._emit(bm, name + '-socket', 'rubber', 0.0, flat=True)

    def hexbolt(self, name, pos, normal, r=0.008, h=0.006, mat='titanium', washer=True, washer_verts=20, **kw):
        """Structural hex-head bolt on a washer."""
        n = Vector(normal).normalized()
        pos = Vector(pos)
        if washer:
            self.lathe(name + '-washer', [(r * 1.42, 0.0), (r * 1.42, 0.0014), (r * 1.30, 0.002), (0.0, 0.002)],
                       mat, origin=pos, axis=n, verts=washer_verts)
        self.lathe(name, [(r, 0.002), (r, h), (r * 0.84, h + 0.0012), (0.0, h + 0.0012)],
                   mat, origin=pos, axis=n, verts=6, **kw)

    def knob(self, name, base, axis, r, length, mat='anodized', flutes=18, cap='titanium',
             skirt=0.25, **kw):
        """Knurled control knob standing on `base` along `axis`."""
        base = Vector(base)
        n = Vector(axis).normalized()
        verts = flutes * 2

        def rmod(i, rr, h):
            return rr * (0.93 if (i % 2 and skirt < h / length < 0.86) else 1.0)

        self.lathe(name, [(r * 0.86, 0.0), (r * 0.86, length * skirt * 0.6), (r, length * skirt),
                          (r, length * 0.88), (r * 0.90, length), (0.0, length)],
                   mat, origin=base, axis=n, verts=verts, rmod=rmod, **kw)
        if cap:
            self.lathe(name + '-cap', [(r * 0.52, length), (r * 0.52, length + 0.0012),
                                       (r * 0.44, length + 0.002), (0.0, length + 0.002)],
                       cap, origin=base, axis=n, verts=20)

    # ---- soft goods and flat marks ---------------------------------------
    def pillow(self, name, corners, r, mat, origin=(0, 0, 0), u=(1, 0, 0), v=(0, 1, 0), t=0.05, wall=0.03,
               e=0.012, crown=0.006, seg=4, flat_top=True, **kw):
        """Upholstered pad on a convex outline: a boxing (vertical side wall), a
        rounded edge and a gently crowned top.  Returns a dict whose 'height'
        gives the top surface height at an inset distance from the outline, so
        piping and stitching can be laid exactly on it."""
        u = Vector(u).normalized()
        v = Vector(v).normalized()
        n = u.cross(v)
        o = Vector(origin)
        pts = _ccw(corners)
        m = max_inset(pts)
        e = min(e, m * 0.45)
        top = t + crown
        span = max(m - e, 1e-5)

        def height(d):
            if d <= e:
                return wall + e * math.sin(math.acos(max(-1.0, min(1.0, 1 - d / e))))
            f = min((d - e) / (0.62 * span), 1.0)
            return wall + e + (top - wall - e) * (f * f * (3 - 2 * f))

        rings = [(0.0, 0.0)]
        for k in (0, 1, 2, 3):
            a = math.radians(30 * k)
            rings.append((e * (1 - math.cos(a)), wall + e * math.sin(a)))
        for f in (0.3, 0.62):
            d = e + span * f
            rings.append((d, height(d)))
        # one more ring at the same height: the band between the last two rings
        # is coplanar with the cap, so the cap's corners get a straight-up normal
        # and the flat top shades flat instead of showing its triangulation
        if flat_top:
            rings.append((min(e + span * 0.62 + 0.006, m - 0.002), top))
        bm = bmesh.new()
        loops = []
        for d, h in rings:
            outline = round_poly(inset_poly(pts, d), max(r - d, 0.0012), seg)
            loops.append([bm.verts.new(o + u * a + v * b + n * h) for a, b in outline])
        for lo, hi in zip(loops, loops[1:]):
            count = len(lo)
            for i in range(count):
                j = (i + 1) % count
                bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        bm.faces.new(loops[-1])
        self._emit(bm, name, mat, 0.0, **kw)
        return {'height': height, 'u': u, 'v': v, 'n': n, 'origin': o, 'outline': round_poly(pts, r, seg),
                'wall': wall, 'e': e, 'top': top}

    def ribbon(self, name, pts, width, thick, mat, side=None, up=(0, 1, 0), sub=1, **kw):
        """Flat strap through a polyline.  `side` is the width direction, held
        constant along the path; without it the width follows tangent x up."""
        P = catmull(pts, sub)
        bm = bmesh.new()
        secs = []
        for i, p in enumerate(P):
            tan = (P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized()
            s = Vector(side).normalized() if side else tan.cross(Vector(up)).normalized()
            nrm = tan.cross(s).normalized()
            hw, ht = width / 2, thick / 2
            secs.append([bm.verts.new(p + s * hw + nrm * ht), bm.verts.new(p - s * hw + nrm * ht),
                         bm.verts.new(p - s * hw - nrm * ht), bm.verts.new(p + s * hw - nrm * ht)])
        for lo, hi in zip(secs, secs[1:]):
            for i in range(4):
                j = (i + 1) % 4
                bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        bm.faces.new(list(reversed(secs[0])))
        bm.faces.new(secs[-1])
        return self._emit(bm, name, mat, 0.0, **kw)

    def quads(self, name, quads, mat, **kw):
        """Several flat marks in one mesh: each item is 4 points, CCW seen from
        the side they face."""
        bm = bmesh.new()
        for q in quads:
            bm.faces.new([bm.verts.new(p) for p in q])
        return self._emit(bm, name, mat, 0.0, flat=True, **kw)

    def discs(self, name, centres, r, mat, normal=(0, 1, 0), verts=10, **kw):
        """Flat round marks (detent holes, socket bottoms) in one mesh."""
        rot = _orient(normal)
        bm = bmesh.new()
        for c in centres:
            c = Vector(c)
            bm.faces.new([bm.verts.new(c + rot @ Vector((r * math.cos(2 * math.pi * i / verts),
                                                         r * math.sin(2 * math.pi * i / verts), 0.0)))
                          for i in range(verts)])
        return self._emit(bm, name, mat, 0.0, flat=True, **kw)

    def stitches(self, name, a, b, normal, pitch=0.009, length=0.005, width=0.0013, mat='thread', lift=0.0005):
        """A row of topstitch dashes from a to b, lying on a surface facing `normal`."""
        a, b, n = Vector(a), Vector(b), Vector(normal).normalized()
        d = b - a
        span = d.length
        d.normalize()
        side = d.cross(n).normalized()
        count = max(1, int(round(span / pitch)))
        step = span / count
        bm = bmesh.new()
        for i in range(count):
            c = a + d * (step * (i + 0.5)) + n * lift
            hl, hw = min(length, step * 0.7) / 2, width / 2
            bm.faces.new([bm.verts.new(c - d * hl - side * hw), bm.verts.new(c - d * hl + side * hw),
                          bm.verts.new(c + d * hl + side * hw), bm.verts.new(c + d * hl - side * hw)])
        return self._emit(bm, name, mat, 0.0, flat=True)

    # ---- finishing -------------------------------------------------------
    def finalize(self):
        """Join each node's parts, apply bevel + weighted normals, re-origin on
        the node pivots and build the hierarchy.  The shared texture atlas is
        unwrapped here, while the parts are still separate, so each part can
        carry its own texel weight."""
        parts = [o for n in self.nodes.values() for o in n['parts']]
        for o in parts:
            _apply_modifiers(o)  # bevel
        for o in parts:
            if o.get('flat'):
                continue
            _sharp_by_angle(o, o.get('sharp', 40))
            m = o.modifiers.new('wn', 'WEIGHTED_NORMAL')
            m.keep_sharp = True
            m.weight = 60
        for o in parts:
            _apply_modifiers(o)  # weighted normals
        unwrap_atlas(parts)
        out = {}
        for name, n in self.nodes.items():
            obj = _join(n['parts'], name)
            if obj is None:
                continue
            p = Gv(n['pivot'])
            obj.data.transform(Matrix.Translation(-p))
            obj.location = p
            out[name] = obj
        for name, n in self.nodes.items():
            if name not in out or not n['parent']:
                continue
            par = self.nodes[n['parent']]
            out[name].parent = out[n['parent']]
            out[name].location = Gv(n['pivot']) - Gv(par['pivot'])
        for name, pos, parent in self.empties:
            e = bpy.data.objects.new(name, None)
            e.empty_display_size = 0.02
            self.scene.collection.objects.link(e)
            e.location = Gv(pos)
            if parent and parent in out:
                e.parent = out[parent]
                e.location = Gv(pos) - Gv(self.nodes[parent]['pivot'])
            out[name] = e
        self.objects = out
        bpy.context.view_layer.update()
        return out

    def stats(self):
        """Triangle count, node list and bounding box in game coords."""
        lo = Vector((1e9, 1e9, 1e9))
        hi = Vector((-1e9, -1e9, -1e9))
        tris = 0
        for o in self.objects.values():
            if o.type != 'MESH':
                continue
            tris += tri_count(o)
            mw = o.matrix_world
            for v in o.data.vertices:
                w = mw @ v.co
                lo.x, lo.y, lo.z = min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)
                hi.x, hi.y, hi.z = max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)
        # Blender (x, y, z) -> game (x, z, -y)
        glo = Vector((lo.x, lo.z, -hi.y))
        ghi = Vector((hi.x, hi.z, -lo.y))
        return {
            'name': self.name,
            'triangles': tris,
            'nodes': [o.name for o in self.objects.values()],
            'size': [round(ghi.x - glo.x, 4), round(ghi.y - glo.y, 4), round(ghi.z - glo.z, 4)],
            'min': [round(v, 4) for v in glo],
            'max': [round(v, 4) for v in ghi],
        }

    def export(self, path):
        bpy.ops.object.select_all(action='DESELECT')
        for o in self.objects.values():
            o.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=path, export_format='GLB', use_selection=True,
            export_apply=True, export_yup=True,
            export_normals=True, export_tangents=False, export_texcoords=True,
            export_materials='EXPORT', export_cameras=False, export_lights=False,
            export_animations=False, export_skins=False, export_morph=False, export_extras=False,
        )


# --------------------------------------------------------------------------
# studio shots (Cycles).  Not part of the shipped asset.
# --------------------------------------------------------------------------
def _studio_material(name, rgb, rough=0.6):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1)
    p.inputs['Roughness'].default_value = rough
    return m


def _box_into(bm, c, size, rot=None):
    r = bmesh.ops.create_cube(bm, size=1.0)
    vs = r['verts']
    for v in vs:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    if rot is not None:
        bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=rot, verts=vs)
    bmesh.ops.translate(bm, vec=Vector(c), verts=vs)


def _ruler(standing, origin, body_mat, tick_mat):
    """30 cm scale bar: 1 cm ticks, longer every 5 cm, a block every 10 cm."""
    L, W, T = 0.30, 0.026, 0.004
    body, ticks = bmesh.new(), bmesh.new()
    if standing:  # long axis +Z (Blender), face toward +Y
        _box_into(body, (origin[0], origin[1], origin[2] + L / 2), (W, T, L))
        for i in range(31):
            z = origin[2] + min(i * 0.01, L - 0.0005)
            ln = 0.014 if i % 10 == 0 else (0.010 if i % 5 == 0 else 0.006)
            _box_into(ticks, (origin[0] - W / 2 + ln / 2, origin[1] + T / 2 + 0.0002, z),
                      (ln, 0.0006, 0.0012))
    else:  # lying on the floor, long axis +X, ticks toward the viewer
        _box_into(body, (origin[0], origin[1], origin[2] + T / 2), (L, W, T))
        for i in range(31):
            x = origin[0] - L / 2 + min(i * 0.01, L - 0.0005)
            ln = 0.014 if i % 10 == 0 else (0.010 if i % 5 == 0 else 0.006)
            _box_into(ticks, (x, origin[1] + W / 2 - ln / 2, origin[2] + T + 0.0002),
                      (0.0012, ln, 0.0006))
    out = []
    for bm, mat in ((body, body_mat), (ticks, tick_mat)):
        me = bpy.data.meshes.new('ruler')
        bm.to_mesh(me)
        bm.free()
        me.materials.append(mat)
        ob = bpy.data.objects.new('ruler', me)
        bpy.context.scene.collection.objects.link(ob)
        out.append(ob)
    return out


def _silhouette(origin, mat):
    """1.75 m human outline, two crossed flats so it reads from any side."""
    bm = bmesh.new()
    for rot in (0.0, math.pi / 2):
        r = Matrix.Rotation(rot, 3, 'Z')
        # head, neck, torso, hips, legs
        for c, s in (((0, 0, 1.63), (0.19, 0.012, 0.23)), ((0, 0, 1.49), (0.10, 0.012, 0.07)),
                     ((0, 0, 1.18), (0.42, 0.012, 0.56)), ((0, 0, 0.86), (0.34, 0.012, 0.14)),
                     ((-0.09, 0, 0.40), (0.14, 0.012, 0.80)), ((0.09, 0, 0.40), (0.14, 0.012, 0.80))):
            _box_into(bm, Vector(origin) + r @ Vector(c), s, r)
    me = bpy.data.meshes.new('silhouette')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new('silhouette', me)
    bpy.context.scene.collection.objects.link(ob)


def _studio_screen_image():
    """A stand-in survey display for the review shots, so the screen is not
    judged as a flat slab.  Applied after the GLB export, never shipped."""
    import numpy as np

    w, h = 1024, 640
    px = np.zeros((h, w, 4), dtype=np.float32)
    px[..., 3] = 1.0
    px[..., :3] = (0.006, 0.012, 0.016)
    yy, xx = np.mgrid[:h, :w]
    px[(yy % 32 == 0) | (xx % 32 == 0), :3] = (0.02, 0.06, 0.075)
    px[np.abs(yy - (h * 0.52 + (xx - w / 2) * 0.06)) < 2, :3] = (0.25, 0.55, 0.68)
    for k in range(-4, 5):
        if k:
            y0 = int(h * 0.52 + k * 46)
            px[y0:y0 + 2, w // 2 - 70:w // 2 + 70, :3] = (0.16, 0.32, 0.38)
    amber = (0.69, 0.35, 0.05)
    px[h // 2 - 2:h // 2 + 2, w // 2 - 90:w // 2 - 30, :3] = amber
    px[h // 2 - 2:h // 2 + 2, w // 2 + 30:w // 2 + 90, :3] = amber
    px[h // 2 - 2:h // 2 + 22, w // 2 - 3:w // 2 + 3, :3] = amber
    for i in range(6):
        px[80 + i * 26:92 + i * 26, 60:210, :3] = (0.05, 0.11, 0.13)
        px[80 + i * 26:92 + i * 26, 800:920, :3] = (0.05, 0.11, 0.13)
    for i in range(18):
        bh = int(30 + 70 * abs(np.sin(i * 0.8)))
        px[40:40 + bh, 300 + i * 24:316 + i * 24, :3] = (0.12, 0.30, 0.36)
    px[h - 90:h - 60, 60:200, :3] = (0.69, 0.12, 0.03)
    image = bpy.data.images.new('studio-screen', w, h, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    image.pixels.foreach_set(px.ravel())
    image.pack()
    return image


def render_studio(prop, outdir, samples=128, res=(1280, 960)):
    """Cycles studio set: 4 overview angles plus 30 cm and 1 m close-ups, each
    with a 30 cm ruler in frame (and a 1.75 m outline for large props)."""
    import os

    sc = prop.scene
    _cycles_device(sc)
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 92
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'

    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in prop.objects.values():
        if o.type != 'MESH':
            continue
        mw = o.matrix_world
        for v in o.data.vertices:
            w = mw @ v.co
            lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
            hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
    context = {}
    c = (lo + hi) / 2
    size = hi - lo
    radius = size.length / 2
    floor_z = lo.z - 0.0005
    if prop.studio.get('floor') is not None:
        floor_z = Gv((0, prop.studio['floor'], 0)).z

    for i, spec in enumerate(prop.studio.get('boxes', [])):
        bm = bmesh.new()
        g = Gv(spec['c'])
        _box_into(bm, g, (spec['size'][0], spec['size'][2], spec['size'][1]))
        me = bpy.data.meshes.new('context-%d' % i)
        bm.to_mesh(me)
        bm.free()
        me.materials.append(_studio_material('context-%d' % i, spec.get('rgb', (0.1, 0.1, 0.1)),
                                             spec.get('rough', 0.6)))
        ob = bpy.data.objects.new(spec.get('name', 'context-%d' % i), me)
        sc.collection.objects.link(ob)
        context[spec.get('name', 'context-%d' % i)] = ob

    world = bpy.data.worlds.new('studio')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.045, 0.047, 0.052, 1)
    bg.inputs['Strength'].default_value = 1.0
    sc.world = world

    floor_mat = _studio_material('studio-floor', (0.16, 0.165, 0.17), 0.55)
    bm = bmesh.new()
    _box_into(bm, (c.x, c.y, floor_z - 0.005), (14, 14, 0.01))
    me = bpy.data.meshes.new('floor')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(floor_mat)
    floor = bpy.data.objects.new('floor', me)
    sc.collection.objects.link(floor)

    ruler_body = _studio_material('ruler-body', (0.55, 0.55, 0.53), 0.5)
    ruler_tick = _studio_material('ruler-tick', (0.02, 0.02, 0.02), 0.5)
    if prop.studio.get('rulers'):
        for spec in prop.studio['rulers']:
            _ruler(spec.get('standing', False), Gv(spec['at']), ruler_body, ruler_tick)
    else:
        # front (Blender +Y) and back, flat on the floor; front-right and back-left standing
        _ruler(False, (c.x, hi.y + 0.09, floor_z), ruler_body, ruler_tick)
        _ruler(False, (c.x, lo.y - 0.09, floor_z), ruler_body, ruler_tick)
        _ruler(True, (hi.x + 0.06, hi.y, floor_z), ruler_body, ruler_tick)
        _ruler(True, (lo.x - 0.06, lo.y, floor_z), ruler_body, ruler_tick)
    if max(size) >= 0.6:
        at = prop.studio.get('silhouette')
        at = Gv(at) if at else Vector((hi.x + 0.42, c.y, floor_z))
        _silhouette(at, _studio_material('silhouette', prop.studio.get('silhouette_rgb', (0.17, 0.18, 0.19)), 0.7))

    def light(name, pos, energy, size_m, color=(1, 1, 1)):
        d = bpy.data.lights.new(name, 'AREA')
        d.shape = 'RECTANGLE'
        d.size = d.size_y = size_m
        d.energy = energy
        d.color = color
        o = bpy.data.objects.new(name, d)
        o.location = pos
        o.rotation_euler = (Vector(c) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
        sc.collection.objects.link(o)
        return o

    k = max(radius, 0.25)
    e = 1.3 * k * k
    light('key', c + Vector((-1.6 * k, 2.4 * k, 2.2 * k)), 150 * e, 1.4 * k, (1.0, 0.98, 0.95))
    light('fill', c + Vector((2.6 * k, 1.6 * k, 0.9 * k)), 42 * e, 2.0 * k, (0.92, 0.96, 1.0))
    light('rim', c + Vector((0.8 * k, -2.4 * k, 2.0 * k)), 110 * e, 1.2 * k, (0.95, 0.98, 1.0))

    cam_data = bpy.data.cameras.new('cam')
    cam_data.sensor_width = 36
    cam_data.clip_start = 0.01
    cam_data.clip_end = 100
    cam = bpy.data.objects.new('cam', cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam

    screen_mat = bpy.data.materials.get('screen-emissive')
    if screen_mat:
        nt = screen_mat.node_tree
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = _studio_screen_image()
        bsdf = nt.nodes.get('Principled BSDF')
        nt.links.new(tex.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = 1.5

    def orbit(az, el, dist, target):
        a, b = math.radians(az), math.radians(el)
        return Vector(target) + Vector((math.sin(a) * math.cos(b), math.cos(a) * math.cos(b), math.sin(b))) * dist

    def aim(pos, target, lens=50, up=None):
        cam_data.lens = lens
        cam.location = pos
        if up is None:
            cam.rotation_euler = (Vector(target) - Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
        else:
            cam.rotation_euler = up

    # fit the whole prop into the frame: the vertical half-angle is the limit on
    # a 4:3 frame, so a tall prop (a chair) is not cropped at the top
    half_fov = min(math.atan(18.0 / 50.0), math.atan(13.5 / 50.0))
    fit = radius / math.sin(half_fov) * 1.02
    default_detail = Gv(prop.detail) if prop.detail else Vector(
        (lo.x + size.x * 0.72, hi.y, lo.z + min(size.z * 0.30, 0.30)))
    detail_floor = floor_z
    if prop.studio.get('detail_floor') is not None:
        detail_floor = Gv((0, prop.studio['detail_floor'], 0)).z
    # the camera sits at -x (game) by default so the mount side of a wall prop stays in view
    close = prop.studio.get('close', {})
    shots = [
        {'name': '01-front34', 'az': -35, 'el': 18, 'dist': fit, 'target': c, 'lens': 50},
        {'name': '02-back34', 'az': -145, 'el': 18, 'dist': fit, 'target': c, 'lens': 50, 'hide': ('wall',)},
        {'name': '03-side', 'az': -90, 'el': 4, 'dist': fit, 'target': c, 'lens': 50},
        {'name': '04-top', 'top': True, 'dist': fit * 0.92, 'target': c, 'lens': 50},
        {'name': '05-close-30cm', 'az': close.get('az', -16), 'el': close.get('el', 8), 'dist': 0.30,
         'target': default_detail, 'lens': 24, 'ruler': True},
        {'name': '06-close-1m', 'az': -24, 'el': 12, 'dist': 1.0, 'target': c, 'lens': 35},
    ]
    for spec in prop.studio.get('details', []):
        shots.append({'name': spec['name'], 'az': spec.get('az', -16), 'el': spec.get('el', 8),
                      'dist': spec.get('dist', 0.30), 'target': Gv(spec['at']), 'lens': spec.get('lens', 24),
                      'ruler': spec.get('ruler', True), 'hide': tuple(spec.get('hide', ())),
                      'ruler_at': spec.get('ruler_at')})
    for s in shots:
        if not s.get('ruler'):
            s['ruler_objs'] = []
            continue
        if s.get('ruler_at') is not None:
            at = Gv(s['ruler_at'])
        else:
            a, b = math.radians(s['az']), math.radians(s['el'])
            right = Vector((-math.cos(a), math.sin(a), 0.0))
            to_cam = Vector((math.sin(a) * math.cos(b), math.cos(a) * math.cos(b), math.sin(b)))
            at = Vector(s['target']) + right * 0.17 + to_cam * 0.035
            at.z = detail_floor
        s['ruler_objs'] = _ruler(True, (at.x, at.y, at.z), ruler_body, ruler_tick)

    os.makedirs(outdir, exist_ok=True)
    written = []
    for s in shots:
        for key, ob in context.items():
            ob.hide_render = key in s.get('hide', ())
        for other in shots:
            for ob in other['ruler_objs']:
                ob.hide_render = other is not s
        if s.get('top'):
            aim(Vector((s['target'].x, s['target'].y, s['target'].z + s['dist'])), s['target'], s['lens'],
                up=(0, 0, 0))
        else:
            aim(orbit(s['az'], s['el'], s['dist'], s['target']), s['target'], s['lens'])
        sc.render.filepath = os.path.join(outdir, s['name'] + '.jpg')
        bpy.ops.render.render(write_still=True)
        written.append(sc.render.filepath)
    return written
