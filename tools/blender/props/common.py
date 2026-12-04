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

Run through build_prop.py, never directly.
"""

import math

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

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
    'ink': ('prop-ink', 'A0A49F', 0.53, 0.04, 0.0),
    'amber': ('prop-amber', 'D99A3A', 0.46, 0.0, 0.0),
    'ice': ('prop-ice', '86C6D8', 0.34, 0.0, 0.0),
    'orange': ('prop-orange', 'D9622B', 0.50, 0.0, 0.0),
    # live display surface: the game swaps its emissive map at runtime
    'screen': ('screen-emissive', '050607', 0.12, 0.0, 0.0),
}

_materials = {}


def _linear(hexcode):
    c = tuple(int(hexcode[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


def material(key, emit=0.0, emit_key=None):
    """Palette material by key.  `emit` > 0 makes a self-lit variant (indicator
    lamps); `emit_key` borrows another palette colour for the light itself."""
    if isinstance(key, bpy.types.Material):
        return key
    tag = (key, round(emit, 3), emit_key)
    if tag in _materials:
        return _materials[tag]
    name, hexcode, rough, metal, coat = PALETTE[key]
    c = _linear(hexcode)
    # the live display keeps its plain name: the game looks the material up by it
    m = bpy.data.materials.new(name if (not emit or key == 'screen') else '%s-lit' % name)
    m.diffuse_color = (*c, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*c, 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    p.inputs['Coat Weight'].default_value = coat
    p.inputs['Coat Roughness'].default_value = 0.22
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
        # optional studio context (not exported): wall / desk slabs and the floor height
        self.studio = {'boxes': [], 'floor': None}
        self.node('body')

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
    def _emit(self, bm, name, mat, bevel=0.0, seg=2, sharp=40, angle=30, flat=False):
        bm.transform(M)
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
             align='CENTER', spacing=1.06):
        """Printed legend: flat glyph mesh floating `offset` off the surface."""
        n = Vector(normal).normalized()
        u = Vector(up).normalized()
        right = u.cross(n).normalized()
        u = n.cross(right).normalized()
        font = bpy.data.curves.new(name, 'FONT')
        font.body = body
        font.size = size
        font.resolution_u = 2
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
        return self._emit(bm, name, mat, 0.0, flat=True)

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

    def hexbolt(self, name, pos, normal, r=0.008, h=0.006, mat='titanium', washer=True, **kw):
        """Structural hex-head bolt on a washer."""
        n = Vector(normal).normalized()
        pos = Vector(pos)
        if washer:
            self.lathe(name + '-washer', [(r * 1.42, 0.0), (r * 1.42, 0.0014), (r * 1.30, 0.002), (0.0, 0.002)],
                       mat, origin=pos, axis=n, verts=20)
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

    # ---- finishing -------------------------------------------------------
    def finalize(self):
        """Join each node's parts, apply bevel + weighted normals, re-origin on
        the node pivots and build the hierarchy."""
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
    sc.render.engine = 'CYCLES'
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'OPTIX'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == 'OPTIX'
        sc.cycles.device = 'GPU'
    except Exception:
        sc.cycles.device = 'CPU'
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
        _silhouette(at, _studio_material('silhouette', (0.30, 0.31, 0.33), 0.7))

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

    fit = radius / math.sin(math.radians(19.5)) * 1.02
    default_detail = Gv(prop.detail) if prop.detail else Vector(
        (lo.x + size.x * 0.72, hi.y, lo.z + min(size.z * 0.30, 0.30)))
    detail_floor = floor_z
    if prop.studio.get('detail_floor') is not None:
        detail_floor = Gv((0, prop.studio['detail_floor'], 0)).z
    # the camera sits at -x (game) by default so the mount side of a wall prop stays in view
    shots = [
        {'name': '01-front34', 'az': -35, 'el': 18, 'dist': fit, 'target': c, 'lens': 50},
        {'name': '02-back34', 'az': -145, 'el': 18, 'dist': fit, 'target': c, 'lens': 50, 'hide': ('wall',)},
        {'name': '03-side', 'az': -90, 'el': 4, 'dist': fit, 'target': c, 'lens': 50},
        {'name': '04-top', 'top': True, 'dist': fit * 0.92, 'target': c, 'lens': 50},
        {'name': '05-close-30cm', 'az': -16, 'el': 8, 'dist': 0.30, 'target': default_detail, 'lens': 24,
         'ruler': True},
        {'name': '06-close-1m', 'az': -24, 'el': 12, 'dist': 1.0, 'target': c, 'lens': 35},
    ]
    for spec in prop.studio.get('details', []):
        shots.append({'name': spec['name'], 'az': spec.get('az', -16), 'el': spec.get('el', 8),
                      'dist': spec.get('dist', 0.30), 'target': Gv(spec['at']), 'lens': spec.get('lens', 24),
                      'ruler': spec.get('ruler', True), 'hide': tuple(spec.get('hide', ()))})
    for s in shots:
        if not s.get('ruler'):
            s['ruler_objs'] = []
            continue
        a, b = math.radians(s['az']), math.radians(s['el'])
        right = Vector((-math.cos(a), math.sin(a), 0.0))
        to_cam = Vector((math.sin(a) * math.cos(b), math.cos(a) * math.cos(b), math.sin(b)))
        at = Vector(s['target']) + right * 0.17 + to_cam * 0.035
        s['ruler_objs'] = _ruler(True, (at.x, at.y, detail_floor), ruler_body, ruler_tick)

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
