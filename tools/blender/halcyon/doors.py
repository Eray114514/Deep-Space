"""Pressure door of the HALCYON VII: the pocket door between the habitation
deck and the field bay (two leaves that slide into the bulkhead).

It is built the way such doors are made: a skin carried by a machined frame,
stiffening rails, a glazed viewport, a seal, and the markings a crew needs to
use it. The aft opening has no door of its own: the cargo ramp closes it
(ramp_bay.py).

Game metres: +Y up, -Z forward, +Z aft.
"""
from math import cos, sin, pi

from .interior import portal_frame
from .surfacing import box as tbox

DOOR_Z = 5.40                 # centre plane of the pocket door
LEAF_W, LEAF_H, LEAF_T = 0.935, 2.36, 0.10


def _viewport(k, s):
    # A continuous through-bore. The same corner samples roll the skin
    # into the machined seat and the two compression seals on the glass.
    z = DOOR_Z
    x, y = s * .296, 1.736

    def loop(cx, cy, w, h, r, depth):
        pts = []
        for i, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
            for j in range(9):
                a = (i + j / 8) * pi / 2
                pts.append((cx + sx * (w / 2 - r) + r * cos(a),
                            cy + sy * (h / 2 - r) + r * sin(a), z + depth))
        return pts

    def band(key, outer, inner, f):
        faces = []
        for i in range(len(outer)):
            face = [outer[i-1], outer[i], inner[i], inner[i-1]]
            faces.append(face if f > 0 else face[::-1])
        k.quads(key, faces, name='pressure-light-' + key)

    for f in (-1, 1):
        a = loop(s * .4775, 1.706, .768, 1.152, .012, .050 * f)
        for key, cx, cy, w, h, r, d in (
                ('panelGrey', s*.4775, 1.706, .738, 1.10, .024, .057),
                ('panelDark', x, y, .331, .737, .104, .057),
                ('metalDark', x, y, .313, .719, .095, .051),
                ('rubber', x, y, .299, .705, .088, .051),
                ('metal', x, y, .279, .685, .078, .070),
                ('panelGrey', x, y, .236, .642, .057, .070),
                ('metal', x, y, .229, .635, .054, .067),
                ('metalDark', x, y, .199, .605, .045, .023),
                ('rubber', x, y, .186, .592, .043, .020),
                ('rubber', x, y, .186, .592, .043, .000)):
            b = loop(cx, cy, w, h, r, f*d)
            band(key, a, b, f)
            a = b
        for sign in (-1, 1):
            for offset in (-.247, 0, .247):
                k.bolt((x + sign*.129, y + offset, z + f*.070), (0, 0, f), r=.005)
    k.quads('hudGlass', [[(x, y, z), a[i-1], a[i]] for i in range(len(a))],
            name='sealed-sight-glass')


# ---------------------------------------------------------------- pocket door
def _leaf(k, s):
    """One sliding leaf; s = -1 port, +1 starboard. Identical on both faces.

    Nothing stands more than 0.10 m off the centre plane: the leaf retracts
    into a bulkhead 0.21 m thick."""
    z = DOOR_Z
    stile, rail = LEAF_T + 0.034, LEAF_T + 0.030
    k.box('panelGrey', (LEAF_W, 1.135, LEAF_T), (s * .47, .5675, z), bevel=0.012, name='pocket-door')
    # Machined frame: two full-height stiles, three rails between them.
    k.box('metalDark', (0.075, LEAF_H, stile), (s * 0.900, LEAF_H / 2, z), bevel=0.010, name='leaf-stile')
    k.box('metalDark', (0.090, LEAF_H, stile), (s * 0.0475, LEAF_H / 2, z), bevel=0.010, name='leaf-stile')
    fx, fw = s * 0.4775, 0.768
    for y, h in ((LEAF_H - 0.0425, 0.085), (1.085, 0.105), (0.055, 0.110)):
        k.box('metalDark', (fw, h, rail), (fx, y, z), bevel=0.010, name='leaf-rail')
    _viewport(k, s)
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
        pad = z + f * (LEAF_T + 0.014) / 2
        right = (f, 0, 0)
        if s > 0:
            k.label('02', 0.185, (s * 0.639, 1.47, pad), right, (0, 1, 0), 'decalLight')
            k.label('PRESSURE DOOR', 0.027, (s * 0.639, 1.31, pad), right, (0, 1, 0), 'decalLight')
        else:
            k.box('paintYellow', (0.30, 0.092, 0.006), (s * 0.639, 1.40, pad + f * 0.002), bevel=0.002, name='placard')
            k.label('AUTOMATIC DOOR', 0.021, (s * 0.639, 1.411, pad + f * 0.006), right, (0, 1, 0), 'decal')
            k.label('KEEP CLEAR OF TRACK', 0.013, (s * 0.639, 1.379, pad + f * 0.006), right, (0, 1, 0), 'decal')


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
