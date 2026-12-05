"""Pressure doors of the HALCYON VII.

Two of them: the pocket door between the habitation deck and the field bay
(two leaves that slide into the bulkhead), and the hold-side face of the aft
airlock plug with its fixed surround.

Both are built the way such doors are made: a skin carried by a machined
frame, stiffening rails, a glazed viewport, a latch you can follow from the
handle to the keepers, a seal, and the markings a crew needs to use it.

Game metres: +Y up, -Z forward, +Z aft.
"""
import math
import bpy
from mathutils import Matrix

from .interior import portal_frame
from .surfacing import box as tbox

DOOR_Z = 5.40                 # centre plane of the pocket door
LEAF_W, LEAF_H, LEAF_T = 0.935, 2.36, 0.10
INTO_HOLD = (0, 1.4, 9.0)     # a point the airlock's hold-side faces look at


def _optics(k):
    """Dark coated viewport glass; the game gives this name a mirror finish."""
    if 'Survey optics' not in k.M:
        material = bpy.data.materials.get('Survey optics')
        if material is None:
            material = bpy.data.materials.new('Survey optics')
            material.use_nodes = True
            bsdf = material.node_tree.nodes['Principled BSDF']
            bsdf.inputs['Base Color'].default_value = (0.042, 0.120, 0.145, 1)
            bsdf.inputs['Metallic'].default_value = 0.66
            bsdf.inputs['Roughness'].default_value = 0.095
        k.M['Survey optics'] = material
    return 'Survey optics'


def _bar(k, key, a, b, width, thick, z, bevel=0.012, name='bar'):
    """Flat bar from a to b (x, y) in the plane z, `thick` deep."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    rot = Matrix.Rotation(math.atan2(dy, dx), 3, 'Z')
    return k.box(key, (math.hypot(dx, dy), width, thick), ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z),
                 bevel=bevel, rot=rot, name=name)


# ---------------------------------------------------------------- pocket door
def _leaf(k, s):
    """One sliding leaf; s = -1 port, +1 starboard. Identical on both faces.

    Nothing stands more than 0.10 m off the centre plane: the leaf retracts
    into a bulkhead 0.21 m thick."""
    z = DOOR_Z
    cx = s * 0.47
    stile, rail = LEAF_T + 0.034, LEAF_T + 0.030
    k.box('panelGrey', (LEAF_W, LEAF_H, LEAF_T), (cx, LEAF_H / 2, z), bevel=0.012, name='pocket-door')
    # Machined frame: two full-height stiles, three rails between them.
    k.box('metalDark', (0.075, LEAF_H, stile), (s * 0.900, LEAF_H / 2, z), bevel=0.010, name='leaf-stile')
    k.box('metalDark', (0.090, LEAF_H, stile), (s * 0.0475, LEAF_H / 2, z), bevel=0.010, name='leaf-stile')
    fx, fw = s * 0.4775, 0.768
    for y, h in ((LEAF_H - 0.0425, 0.085), (1.085, 0.105), (0.055, 0.110)):
        k.box('metalDark', (fw, h, rail), (fx, y, z), bevel=0.010, name='leaf-rail')
    # Upper field: anti-glare pad and a tall viewport by the meeting edge.
    k.box('panelDark', (fw - 0.03, 1.10, LEAF_T + 0.014), (fx, 1.706, z), bevel=0.018, name='leaf-field')
    wx, wy, ww, wh = s * 0.265, 1.735, 0.150, 0.640
    bezel = LEAF_T + 0.046
    for dx in (-1, 1):
        k.box('metal', (0.034, wh + 0.068, bezel), (wx + dx * (ww / 2 + 0.017), wy, z), bevel=0.011, name='viewport-bezel')
    for dy in (-1, 1):
        k.box('metal', (ww, 0.034, bezel - 0.002), (wx, wy + dy * (wh / 2 + 0.017), z), bevel=0.011, name='viewport-bezel')
    k.box(_optics(k), (ww + 0.006, wh + 0.006, LEAF_T + 0.020), (wx, wy, z), bevel=0.004, name='viewport-glass')
    # Lower field: a pressed kick panel.
    k.box('panelDark', (fw - 0.03, 0.89, LEAF_T + 0.014), (fx, 0.571, z), bevel=0.018, name='leaf-field')
    for i in range(5):
        k.box('panelGrey', (fw - 0.15, 0.040, LEAF_T + 0.036), (fx, 0.251 + i * 0.160, z), bevel=0.014, seg=3, name='kick-rib')
    # Meeting edge: hazard line down the stile, and the bulb seal that closes on its twin.
    k.box('paintYellow', (0.014, LEAF_H - 0.30, stile + 0.004), (s * 0.079, LEAF_H / 2, z), bevel=0.003, name='hazard-line')
    k.box('rubber', (0.012, LEAF_H - 0.02, LEAF_T - 0.016), (s * 0.0035, LEAF_H / 2, z), bevel=0.004, name='leaf-seal')
    for f in (-1, 1):
        face = z + f * rail / 2
        # Pull handle on the lock rail, and the rail's fixings.
        hx = s * 0.245
        k.tube('metal', [(hx - 0.085, 1.085, face - f * 0.004), (hx - 0.085, 1.085, face + f * 0.024),
                         (hx + 0.085, 1.085, face + f * 0.024), (hx + 0.085, 1.085, face - f * 0.004)], 0.008, 10, name='pull')
        for bx in (0.44, 0.58, 0.72, 0.83):
            k.bolt((s * bx, 1.085, face), (0, 0, f), r=0.009)
        for bx in (0.16, 0.48, 0.80):
            k.bolt((s * bx, LEAF_H - 0.0425, face), (0, 0, f), r=0.008)
            k.bolt((s * bx, 0.055, face), (0, 0, f), r=0.008)
        for by in (wy - wh / 2 - 0.017, wy + wh / 2 + 0.017):
            for dx in (-1, 1):
                k.bolt((wx + dx * (ww / 2 + 0.017), by, z + f * bezel / 2), (0, 0, f), r=0.006)
        pad = z + f * (LEAF_T + 0.014) / 2
        right = (f, 0, 0)
        if s > 0:
            k.label('02', 0.185, (s * 0.615, 1.47, pad), right, (0, 1, 0), 'decalLight')
            k.label('PRESSURE DOOR', 0.027, (s * 0.615, 1.31, pad), right, (0, 1, 0), 'decalLight')
        else:
            k.box('paintYellow', (0.30, 0.092, 0.006), (s * 0.615, 1.40, pad + f * 0.002), bevel=0.002, name='placard')
            k.label('AUTOMATIC DOOR', 0.021, (s * 0.615, 1.411, pad + f * 0.006), right, (0, 1, 0), 'decal')
            k.label('KEEP CLEAR OF TRACK', 0.013, (s * 0.615, 1.379, pad + f * 0.006), right, (0, 1, 0), 'decal')


def pocket_door(k):
    for s, tag in ((-1, 'port'), (1, 'stbd')):
        k.begin('door-2-' + tag, (s * 0.47, 0, DOOR_Z))
        _leaf(k, s)
        k.end()
    # Threshold the leaves run in.
    tbox(k, 'deckTread', (1.96, 0.016, 0.34), (0, 0.008, DOOR_Z), bevel=0.004, name='door-threshold')
    for dz in (-0.036, 0.036):
        k.box('rubber', (1.90, 0.006, 0.014), (0, 0.018, DOOR_Z + dz), bevel=0.002, name='door-track')
    # Habitation side: surround and the drive housing over the opening.
    portal_frame(k, 5.285, 0.94, 0.012, LEAF_H, 0.06, 'metalDark', chamfer=0.16, t=0.09)
    zf = 5.262
    k.box('metalDark', (2.16, 0.26, 0.060), (0, 2.545, zf + 0.008), bevel=0.020, name='door-header')
    k.box('panelDark', (1.22, 0.150, 0.070), (0, 2.560, zf), bevel=0.012, name='door-header-face')
    k.box('lampGuide', (0.44, 0.012, 0.008), (0, 2.505, zf - 0.034), bevel=0.003, name='door-status')
    k.label('02   /   FIELD BAY', 0.040, (0, 2.572, zf - 0.035), (-1, 0, 0), (0, 1, 0), 'decalLight')
    for sx in (-1, 1):
        k.box('metalDark', (0.32, 0.215, 0.082), (sx * 0.88, 2.545, zf), bevel=0.020, name='door-drive')
        for bx, by in ((-0.125, -0.075), (0.125, -0.075), (-0.125, 0.075), (0.125, 0.075)):
            k.bolt((sx * 0.88 + bx, 2.545 + by, zf - 0.041), (0, 0, -1), r=0.008)
        for i in range(4):
            k.box('rubber', (0.17, 0.009, 0.004), (sx * 0.88, 2.506 + i * 0.026, zf - 0.042), bevel=0.001, name='drive-vent')
    # Field-bay side: a slimmer housing above the existing surround.
    zb = 5.532
    k.box('metalDark', (1.90, 0.185, 0.050), (0, 2.595, zb), bevel=0.018, name='door-header')
    k.box('lampGuide', (0.44, 0.012, 0.008), (0, 2.545, zb + 0.027), bevel=0.003, name='door-status')
    k.label('01   /   HABITATION', 0.040, (0, 2.612, zb + 0.027), (1, 0, 0), (0, 1, 0), 'decalLight')


# ------------------------------------------------------------- aft airlock
def airlock_leaf(k):
    """Hold-side face of the pressure plug (its forward face is at z = 14.89).

    The plug is one rigid hatch that rolls up under the roof, so it is dressed
    as one: a framed skin, a grid of stiffeners, two viewports, and a central
    handwheel whose rods run along the lock rail and down the centreline to
    three keepers. These parts ride with the plug (build_halcyon adds them to the
    pressure-plug node) and take the hold's baked light."""
    z = 14.875
    face = z - 0.015
    tbox(k, 'wallPanel', (3.96, 2.03, 0.03), (0, 1.045, z), bevel=0.008, name='airlock-skin')
    k.quads('wallPanel', [[(-1.98, 2.05, face), (1.98, 2.05, face), (1.66, 2.47, face), (-1.66, 2.47, face)],
                          [(-1.66, 2.46, face), (1.66, 2.46, face), (0.02, 2.555, face), (-0.02, 2.555, face)]],
            toward=INTO_HOLD, name='airlock-skin')
    zb = z - 0.020
    # Perimeter frame following the plug's clipped outline.
    k.box('metalDark', (3.96, 0.10, 0.070), (0, 0.06, zb), bevel=0.012, name='airlock-frame')
    for s in (-1, 1):
        k.box('metalDark', (0.10, 1.94, 0.072), (s * 1.93, 1.09, zb), bevel=0.012, name='airlock-frame')
        _bar(k, 'metalDark', (s * 1.955, 2.045), (s * 1.665, 2.475), 0.10, 0.068, zb, name='airlock-frame')
        _bar(k, 'metalDark', (s * 1.70, 2.470), (0, 2.566), 0.085, 0.074, zb, name='airlock-frame')
        # Guide light set into the side frame.
        k.box('lampGuide', (0.012, 1.20, 0.008), (s * 1.93, 1.30, zb - 0.038), bevel=0.003, name='airlock-guide')
        for by in (0.30, 0.70, 1.95):
            k.bolt((s * 1.93, by, zb - 0.036), (0, 0, -1), r=0.010)
    for bx in (-1.65, -0.8, 0.8, 1.65):
        k.box('paintYellow', (0.34, 0.034, 0.008), (bx, 0.06, zb - 0.037), bevel=0.003, name='airlock-hazard')
    # Stiffeners: the lock rail across, two ribs up each side of the centre bay.
    k.box('metalDark', (3.76, 0.11, 0.064), (0, 1.045, zb), bevel=0.012, name='airlock-rail')
    for s in (-1, 1):
        k.box('metalDark', (0.08, 0.87, 0.058), (s * 0.66, 0.555, zb), bevel=0.010, name='airlock-rib')
        k.box('metalDark', (0.08, 0.95, 0.058), (s * 0.66, 1.575, zb), bevel=0.010, name='airlock-rib')
    # Lower bays: quilted insulation blankets under retaining straps.
    for x, w in ((-1.295, 1.13), (0.0, 1.18), (1.295, 1.13)):
        tbox(k, 'wallSoft', (w, 0.80, 0.050), (x, 0.555, zb + 0.004), bevel=0.030, seg=3, name='airlock-blanket')
        for dy in (-0.20, 0.20):
            k.box('metalDark', (w + 0.02, 0.022, 0.058), (x, 0.555 + dy, zb + 0.002), bevel=0.005, name='blanket-strap')
    # Upper outer bays: round viewports.
    for s in (-1, 1):
        px, py = s * 1.295, 1.60
        k.rev('metal', [(0.150, 0.0), (0.238, 0.0), (0.238, 0.030), (0.216, 0.046), (0.166, 0.046), (0.150, 0.030)],
              (px, py, face), (0, 0, -1), 40, name='viewport-ring')
        k.rev(_optics(k), [(0.0, 0.0), (0.154, 0.0), (0.154, 0.014), (0.0, 0.014)], (px, py, face), (0, 0, -1), 40,
              name='viewport-glass')
        for i in range(8):
            a = math.radians(22.5 + i * 45)
            k.bolt((px + math.cos(a) * 0.203, py + math.sin(a) * 0.203, face - 0.046), (0, 0, -1), r=0.010)
    # Port bay: equalisation valve. Starboard bay: seal status.
    k.rev('metalDark', [(0.0, 0.0), (0.062, 0.0), (0.062, 0.030), (0.040, 0.044), (0.0, 0.044)],
          (1.60, 1.24, face), (0, 0, -1), 24, name='equalise-valve')
    k.box('paintYellow', (0.030, 0.105, 0.016), (1.60, 1.275, face - 0.052), bevel=0.005, name='equalise-lever')
    k.label('EQUALISE', 0.022, (1.36, 1.235, face - 0.001), (-1, 0, 0), (0, 1, 0), 'decalLight')
    k.box('metalDark', (0.30, 0.13, 0.040), (-1.42, 1.235, face - 0.018), bevel=0.012, name='seal-status')
    k.box('btnGreen', (0.046, 0.022, 0.008), (-1.33, 1.235, face - 0.040), bevel=0.003)
    k.box('btnAmber', (0.046, 0.022, 0.008), (-1.40, 1.235, face - 0.040), bevel=0.003)
    k.label('SEAL', 0.020, (-1.50, 1.228, face - 0.039), (-1, 0, 0), (0, 1, 0), 'decalLight')
    # Centre bay: identification, read from the hold.
    k.label('AIRLOCK', 0.150, (0, 1.80, face - 0.001), (-1, 0, 0), (0, 1, 0), 'decalLight')
    k.label('02    /    AFT RAMP', 0.040, (0, 1.625, face - 0.001), (-1, 0, 0), (0, 1, 0), 'decalLight')
    k.box('decalLight', (0.94, 0.006, 0.002), (0, 1.565, face - 0.001), bevel=0.0, name='rule')
    k.label('CONFIRM SEAL BEFORE CYCLING', 0.021, (0, 1.515, face - 0.001), (-1, 0, 0), (0, 1, 0), 'decalLight')
    # The latch: gearbox on the lock rail, handwheel, rods to three keepers.
    zr = zb - 0.050                     # rod line, clear of the rail and ribs
    k.box('metalDark', (0.32, 0.30, 0.060), (0, 1.045, zb - 0.060), bevel=0.020, name='latch-gearbox')
    for bx, by in ((-0.125, -0.115), (0.125, -0.115), (-0.125, 0.115), (0.125, 0.115)):
        k.bolt((bx, 1.045 + by, zb - 0.090), (0, 0, -1), r=0.010)
    k.rev('metal', [(0.0, 0.0), (0.052, 0.0), (0.052, 0.050), (0.030, 0.066), (0.0, 0.066)],
          (0, 1.045, zb - 0.090), (0, 0, -1), 24, name='latch-hub')
    zw = zb - 0.138
    ring = [(math.cos(math.radians(a)) * 0.205, 1.045 + math.sin(math.radians(a)) * 0.205, zw) for a in range(0, 361, 12)]
    k.tube('metal', ring, 0.016, 12, name='handwheel')
    for a in (90, 210, 330):
        c, sn = math.cos(math.radians(a)), math.sin(math.radians(a))
        k.tube('metal', [(c * 0.040, 1.045 + sn * 0.040, zw + 0.004), (c * 0.200, 1.045 + sn * 0.200, zw)], 0.011, 10,
               name='handwheel-spoke')
    for s in (-1, 1):
        k.tube('metal', [(s * 0.16, 1.045, zr), (s * 1.80, 1.045, zr)], 0.014, 12, name='latch-rod')
        for gx in (0.66, 1.30):
            k.box('metalDark', (0.060, 0.090, 0.044), (s * gx, 1.045, zr + 0.004), bevel=0.010, name='rod-guide')
        k.box('metal', (0.11, 0.070, 0.050), (s * 1.83, 1.045, zr + 0.002), bevel=0.012, name='latch-dog')
    # Third point: down the centreline into the threshold.
    k.tube('metal', [(0, 0.89, zr), (0, 0.15, zr)], 0.014, 12, name='latch-rod')
    for gy in (0.75, 0.30):
        k.box('metalDark', (0.090, 0.060, 0.044), (0, gy, zr + 0.004), bevel=0.010, name='rod-guide')
    k.box('metal', (0.070, 0.10, 0.050), (0, 0.13, zr + 0.002), bevel=0.012, name='latch-dog')


def airlock_frame(k):
    """Fixed surround of the airlock. The pressure frame and soffits are the
    exterior graphite, black from the hold: jambs and a header line them, a
    liner closes the corners the plug's clipped head leaves open, and a seal
    bead follows the plug's outline. The header stays above the plug's roll."""
    z = 14.84
    for s in (-1, 1):
        tbox(k, 'wallPanel', (0.92, 2.66, 0.04), (s * 2.50, 1.33, z), bevel=0.010)
        tbox(k, 'metalDark', (0.10, 2.70, 0.07), (s * 2.07, 1.35, z - 0.02), bevel=0.014)
        k.box('lampGuide', (0.014, 2.20, 0.010), (s * 2.13, 1.20, z - 0.045), bevel=0.003)
        tbox(k, 'metalDark', (0.90, 0.14, 0.06), (s * 2.50, 0.07, z - 0.015), bevel=0.010)
    tbox(k, 'wallPanel', (4.30, 0.40, 0.04), (0, 2.92, z), bevel=0.010)   # stays under the roof skin (y 3.2)
    tbox(k, 'metalDark', (4.30, 0.09, 0.07), (0, 2.74, z - 0.02), bevel=0.014)
    # Liner in the plane of the pressure frame, outside the plug's outline.
    zl = 14.912
    liner = []
    for s in (-1, 1):
        liner.append([(s * 2.05, 2.10, zl), (s * 2.05, 2.74, zl), (s * 1.71, 2.74, zl), (s * 1.71, 2.52, zl)])
        liner.append([(s * 1.71, 2.52, zl), (s * 1.71, 2.74, zl), (0, 2.74, zl), (0, 2.622, zl)])
    k.quads('wallPanel', liner, toward=INTO_HOLD, name='airlock-liner')
    bead = [(-2.035, 0.02), (-2.035, 2.085), (-1.70, 2.512), (0, 2.612), (1.70, 2.512), (2.035, 2.085), (2.035, 0.02)]
    k.tube('rubber', [(x, y, 14.905) for x, y in bead], 0.014, 10, name='airlock-seal')
