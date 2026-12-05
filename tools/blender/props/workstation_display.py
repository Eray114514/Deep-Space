"""workstation-display - 24" 16:10 rugged survey display on a wall-mounted
two-link arm, for the HALCYON VII living cabin workstation.

Real dimensions this model is built from (metres, checked before modelling):

  24" 16:10 active area   0.517 x 0.323   (24 in = 0.6096 m diagonal, 16:10)
  rugged display body     0.545 x 0.371 x 0.055
                          (14 mm side / top bezel, 34 mm key row below)
  corner guards           50 x 50 mm blocks, 5 mm proud on every side
  VESA FDMI 100 x 100     4 x M4 at 100 mm centres on a 110 mm adapter plate
  wall plate              130 x 300 x 8 mm steel, 4 x M8 at 90 x 250 mm
  pole                    38 mm diameter, 410 mm long
  arm links               45 x 30 mm section; 251 mm and 309 mm joint centres
  tilt head               12 mm lugs, 6 mm pin, 34 mm barrel

Why a wall arm and not a desk clamp: the cabin desk stands against the wall
(test-results/halcyon-flight/04e-desk.jpg), so its back edge cannot take a
clamp, its front edge is the user's, and the free end is about 0.7 m from
where the display has to sit.  The hull is the structure, so the display hangs
off the wall instead of off the furniture.  The pole is offset 0.52 m to the
left of the display centre so the plate, bolts, pole and both links stay in
plain sight from the seat - the support reads from the front, not just from
behind.

Origin = mount point: the wall plate's back face centre, i.e. the point that
touches the cabin wall.  +Y up, -Z is the screen's facing direction.

Node hierarchy (each movable part keeps its real axis as its origin):

  body          wall plate, pole, brackets, cable drop          origin = mount
  post-collar   slides along the pole (Y)                       pivot on the pole axis
  arm-1         yaws about the shoulder (vertical axis)
  arm-2         yaws about the elbow (vertical axis)
  display       pitches about the wrist (horizontal X axis)
  screen-0      live display surface, UV 0-1
"""

from math import atan2, degrees, hypot, sqrt

from mathutils import Vector

from common import Prop, arc, material, rrect

# ------------------------------------------------------------------ display
SCREEN_W, SCREEN_H = 0.517, 0.323
BEZEL_SIDE, BEZEL_TOP, BEZEL_BOT = 0.014, 0.014, 0.034
BODY_W = SCREEN_W + 2 * BEZEL_SIDE  # 0.545
BODY_H = SCREEN_H + BEZEL_TOP + BEZEL_BOT  # 0.371
BODY_D = 0.055
DCX, DCY = 0.52, 0.0  # display centre (x, y)
DZ = -0.366  # display centre z
Z_FRONT = DZ - BODY_D / 2  # housing front face
Z_BACK = DZ + BODY_D / 2  # housing rear face
Z_BEZEL = Z_FRONT - 0.007  # bezel front plane
Z_SCREEN = Z_FRONT - 0.0015
SCREEN_CY = DCY - BODY_H / 2 + BEZEL_BOT + SCREEN_H / 2
KEY_Y = DCY - BODY_H / 2 + BEZEL_BOT / 2

# ------------------------------------------------------------------ mount
PLATE_W, PLATE_H, PLATE_T = 0.130, 0.360, 0.008
GASKET_T = 0.003
POST_R = 0.019
POST_Z = -0.065
POST_Y0, POST_Y1 = -0.205, 0.205
BRACKET_Y = 0.125
BOLT_Y = 0.145
GROMMET = (0.034, -0.162)

# ------------------------------------------------------------------ arm
S = (0.0, -0.115)  # shoulder axis (x, z)
E = (0.17, -0.300)  # elbow axis (x, z)
W = (DCX, -0.300)  # wrist pitch axis (x, z); the pin runs along X
WEB = (DCX - 0.044, -0.255)  # where arm-2 meets the wrist clevis web
LINK_H, LINK_T = 0.045, 0.030
LUG_T = 0.012
BARREL_R = 0.022


def _dir(a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]
    length = hypot(dx, dz)
    return (dx / length, dz / length), length


def _along(a, d, t, front=0.0, y=0.0):
    """Point on a link: a + d * t, pushed `front` toward the link's front face."""
    return (a[0] + d[0] * t + d[1] * front, y, a[1] + d[1] * t - d[0] * front)


def _angle(d):
    """Yaw (degrees) that turns a box's local +X onto the link direction."""
    return degrees(atan2(-d[1], d[0]))


def _link(p, name, a, b, trim_a, trim_b, mat='graphite', y=0.0, bevel=0.002):
    """Arm link as a channel section: a web with a top and bottom rail, so the
    harness runs in a real channel instead of on a flat face."""
    d, length = _dir(a, b)
    ca, cb = trim_a, length - trim_b
    mid = (ca + cb) / 2
    span = cb - ca
    ang = (0, _angle(d), 0)
    p.box(name + '-web', _along(a, d, mid, -0.009, y), (span, LINK_H, 0.012), mat, bevel=bevel, seg=2, rot=ang)
    for sy in (-1, 1):
        p.box(name + '-rail', _along(a, d, mid, 0.006, y + sy * 0.0175), (span, 0.010, 0.018), mat,
              bevel=bevel, seg=2, rot=ang)
    return d, length


def _ear(p, name, pin, axis, to_base, reach, mat, r=0.026, half=0.024, thick=LUG_T, offset=0.0, sides=9):
    """One clevis ear: a bar from the clevis root that ends in a round eye
    concentric with the pin.  `pin` is the pin centre, `axis` the pin direction
    (the ear's thickness runs along it), `to_base` points from the pin toward
    the root, `reach` how far the bar runs."""
    axis = Vector(axis).normalized()
    d = Vector(to_base).normalized()
    side = axis.cross(d).normalized()
    x0 = sqrt(max(r * r - half * half, 1e-9))
    t0 = degrees(atan2(half, x0))
    pts = [(reach, -half), (reach, half), (x0, half)] + arc(r, t0, 360 - t0, sides) + [(x0, -half)]
    p.prism(name, pts, mat, origin=Vector(pin) + axis * offset, u=d, v=side, depth=thick, center=True,
            bevel=0.002, seg=2)


def _joint_knob(p, name, at, y_top):
    """Titanium pin through a joint plus its lock knob on top."""
    x, z = at
    p.cyl(name + '-pin', (x, y_top - 0.078, z), (x, y_top + 0.004, z), 0.007, 'titanium', verts=20)
    p.knob(name + '-knob', (x, y_top, z), (0, 1, 0), 0.016, 0.016, 'anodized', cap='titanium')


def _clip(p, name, at, d, mat='rubber'):
    """Cable clip inside a link's channel, screwed through its front face."""
    x, y, z = at
    fx, fz = d[1], -d[0]
    p.box(name, (x, y, z), (0.016, 0.022, 0.010), mat, bevel=0.002, rot=(0, _angle(d), 0))
    p.screw(name + '-screw', (x + fx * 0.005, y, z + fz * 0.005), (fx, 0, fz), r=0.0028, h=0.0012, verts=8)


# ------------------------------------------------------------------ body
def wall_mount(p):
    p.uvw = 0.7
    p.box('wall-gasket', (0, 0, -GASKET_T / 2), (PLATE_W + 0.012, PLATE_H + 0.012, GASKET_T), 'rubber',
          bevel=0.0008, seg=1)
    p.box('wall-plate', (0, 0, -GASKET_T - PLATE_T / 2), (PLATE_W, PLATE_H, PLATE_T), 'graphite',
          bevel=0.002, seg=3)
    z = -GASKET_T - PLATE_T
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.hexbolt('wall-bolt', (sx * 0.045, sy * BOLT_Y, z), (0, 0, -1), r=0.008, h=0.006)
    # stiffening rib down the middle of the plate
    p.box('wall-rib', (0, 0, z - 0.002), (0.014, 0.170, 0.004), 'graphite', bevel=0.0015, seg=2)
    p.text('wall-label', 'M6 x 4   TORQUE 12 Nm', (-0.030, -0.166, z), (0, 0, -1), 0.0038, 'ink')
    # pole brackets: a saddle block off the plate and a clamp ring round the pole
    for sy in (-1, 1):
        y = sy * BRACKET_Y
        p.box('bracket-saddle', (0, y, z - 0.024), (0.062, 0.052, 0.048), 'graphite', bevel=0.003, seg=3)
        p.tube('bracket-ring', (0, y - 0.024, POST_Z), (0, y + 0.024, POST_Z), 0.0275, POST_R - 0.0005,
               'graphite', verts=32, bevel=0.0015)
        p.hexbolt('bracket-bolt', (-0.0275, y, POST_Z), (-1, 0, 0), r=0.005, h=0.004)
    # cable entry on the plate
    p.lathe('wall-grommet', [(0.013, 0.0), (0.013, 0.004), (0.009, 0.007), (0.0055, 0.007), (0.0055, 0.002),
                             (0.0, 0.002)], 'rubber', origin=(GROMMET[0], GROMMET[1], z), axis=(0, 0, -1),
            verts=20)


def post(p):
    p.uvw = 1.2
    p.cyl('post', (0, POST_Y0, POST_Z), (0, POST_Y1, POST_Z), POST_R, 'titanium', verts=32)
    for name, y, sign in (('post-cap-top', POST_Y1, 1), ('post-cap-bottom', POST_Y0, -1)):
        p.lathe(name, [(POST_R + 0.0025, 0.0), (POST_R + 0.0025, 0.009), (POST_R - 0.001, 0.013), (0.0, 0.013)],
                'rubber', origin=(0, y, POST_Z), axis=(0, sign, 0), verts=32)


def body_cable(p):
    """Harness from the collar down the pole, round the bracket, into the plate."""
    pts = [
        (0.004, -0.036, -0.096),
        (0.006, -0.058, -0.0895),
        (0.008, -0.082, -0.091),
        (0.011, -0.105, -0.098),
        (0.014, -0.135, -0.098),
        (0.022, -0.156, -0.086),
        (0.030, GROMMET[1], -0.050),
        (GROMMET[0], GROMMET[1], -0.016),
    ]
    p.sweep('cable-drop', pts, 0.0042, 'rubber', sides=8, smooth=True)
    _clip(p, 'cable-clip-post', (0.007, -0.066, -0.091), (1, 0))


# ------------------------------------------------------------------ collar
def collar(p):
    p.uvw = 1.4
    p.node('post-collar', pivot=(0, 0, POST_Z), parent='body')
    p.tube('collar', (0, -0.042, POST_Z), (0, 0.042, POST_Z), 0.030, POST_R + 0.0005, 'anodized',
           verts=32, bevel=0.002, seg=3)
    p.knob('collar-knob', (-0.030, 0, POST_Z), (-1, 0, 0), 0.014, 0.024, 'anodized', cap='titanium')
    # shoulder clevis: two ears reaching forward to the shoulder axis
    for sy in (-1, 1):
        _ear(p, 'shoulder-ear', (S[0], 0, S[1]), (0, 1, 0), (0, 0, 1), 0.034, 'anodized', offset=sy * 0.030)
    _joint_knob(p, 'shoulder', S, 0.036)
    p.empty('hinge-1', (S[0], 0, S[1]), parent='post-collar')


# ------------------------------------------------------------------ arm-1
def arm1(p):
    p.uvw = 1.4
    p.node('arm-1', pivot=(S[0], 0, S[1]), parent='post-collar')
    p.cyl('arm1-barrel', (S[0], -0.023, S[1]), (S[0], 0.023, S[1]), BARREL_R, 'graphite', verts=32,
          bevel=0.0015)
    d, _ = _link(p, 'arm1-link', S, E, 0.010, 0.012)
    # elbow clevis on the far end of this link
    for sy in (-1, 1):
        _ear(p, 'elbow-ear', (E[0], 0, E[1]), (0, 1, 0), (-d[0], 0, -d[1]), 0.030, 'graphite', offset=sy * 0.030)
    _joint_knob(p, 'elbow', E, 0.036)
    p.empty('hinge-2', (E[0], 0, E[1]), parent='arm-1')
    # harness in the link's channel, two clips
    pts = [_along(S, d, 0.026, 0.004, 0.0), _along(S, d, 0.070, 0.004, 0.0),
           _along(S, d, 0.160, 0.004, 0.0), _along(S, d, 0.222, 0.004, 0.0),
           (E[0] + 0.004, 0.0, E[1] - 0.026)]
    p.sweep('cable-arm1', pts, 0.0042, 'rubber', sides=8, smooth=True)
    for i, t in enumerate((0.075, 0.185)):
        _clip(p, 'cable-clip-arm1-%d' % i, _along(S, d, t, 0.005, 0.0), d)
    return d


# ------------------------------------------------------------------ arm-2
def arm2(p):
    p.uvw = 1.4
    p.node('arm-2', pivot=(E[0], 0, E[1]), parent='arm-1')
    p.cyl('arm2-barrel', (E[0], -0.023, E[1]), (E[0], 0.023, E[1]), BARREL_R, 'graphite', verts=32,
          bevel=0.0015)
    d, _ = _link(p, 'arm2-link', E, WEB, 0.010, -0.003)
    # wrist clevis: an ear either side of the tilt barrel, joined by a web
    for sx in (-1, 1):
        _ear(p, 'wrist-ear', (W[0] + sx * 0.038, 0, W[1]), (1, 0, 0), (0, 0, 1), 0.046, 'graphite',
             r=0.030, half=0.030)
    p.box('wrist-web', (W[0], 0, -0.256), (0.088, 0.060, 0.014), 'graphite', bevel=0.0025, seg=3)
    # tilt pin through both lugs, lock knob on the left where the seat can see it
    p.cyl('wrist-pin', (W[0] - 0.052, 0, W[1]), (W[0] + 0.052, 0, W[1]), 0.006, 'titanium', verts=20)
    p.knob('wrist-knob', (W[0] - 0.046, 0, W[1]), (-1, 0, 0), 0.015, 0.020, 'anodized', cap='titanium')
    p.cyl('wrist-pin-cap', (W[0] + 0.044, 0, W[1]), (W[0] + 0.049, 0, W[1]), 0.009, 'titanium', verts=20,
          bevel=0.001)
    p.empty('hinge-3', (W[0], 0, W[1]), parent='arm-2')
    pts = [(W[0] - 0.052, -0.025, -0.278), (W[0] - 0.066, -0.014, -0.281),
           _along(E, d, 0.262, 0.004, 0.0), _along(E, d, 0.150, 0.004, 0.0),
           _along(E, d, 0.040, 0.004, 0.0), (E[0] + 0.004, 0.0, E[1] - 0.026)]
    p.sweep('cable-arm2', pts, 0.0042, 'rubber', sides=8, smooth=True)
    for i, t in enumerate((0.070, 0.215)):
        _clip(p, 'cable-clip-arm2-%d' % i, _along(E, d, t, 0.005, 0.0), d)
    return d


# ------------------------------------------------------------------ display
def corner_boot(p, sx, sy):
    """Slip-on rubber corner boot: two moulded halves with a parting line
    running round it, screwed through to the metal corner guard underneath.

    The boot is an L-shaped band along the two outer edges and stops at the
    bezel window, so it never covers the live screen."""
    hw, hh = BODY_W / 2, BODY_H / 2
    o, c = 0.0075, 0.018  # proud of the body, corner chamfer
    xi = (SCREEN_W + 0.002) / 2 + 0.0006            # just outside the bezel window
    yi = SCREEN_CY + (SCREEN_H + 0.002) / 2 + 0.0006
    y0, y1 = hh - 0.045, hh + o
    ym = (yi + y1) / 2  # parting line across the top band, visible from the front
    gap = 0.0009
    z0, z1 = DZ - 0.040, DZ + 0.036
    band = [(xi, y0), (hw + o, y0), (hw + o, y1 - c), (hw + o - c, y1), (hw - 0.045, y1), (hw - 0.045, yi),
            (xi, yi)]
    halves = (
        [(xi, ym + gap / 2), (hw + o, ym + gap / 2), (hw + o, y1 - c), (hw + o - c, y1), (hw - 0.045, y1),
         (hw - 0.045, yi), (xi, yi)],
        [(xi, y0), (hw + o, y0), (hw + o, ym - gap / 2), (xi, ym - gap / 2)],
    )
    for pts in halves:
        p.prism('boot-half', [(x * sx, y * sy) for x, y in pts], 'rubber', origin=(DCX, DCY, z0), u=(1, 0, 0),
                v=(0, 1, 0), depth=z1 - z0, bevel=0.0028, seg=3)
    seam = [(xi + 0.0006, ym - gap / 2 - 0.0003), (hw + o - 0.0007, ym - gap / 2 - 0.0003),
            (hw + o - 0.0007, ym + gap / 2 + 0.0003), (xi + 0.0006, ym + gap / 2 + 0.0003)]
    p.prism('boot-parting', [(x * sx, y * sy) for x, y in seam], 'rubber', origin=(DCX, DCY, z0 + 0.0006),
            u=(1, 0, 0), v=(0, 1, 0), depth=z1 - z0 - 0.0012, bevel=0.0)
    for ox, oy in ((0.0025, 0.026), (0.027, 0.0037)):
        p.screw('boot-screw', (DCX + sx * (hw - ox), DCY + sy * (hh - oy), z0), (0, 0, -1),
                r=0.0032, h=0.0012, verts=10)


def display(p):
    p.node('display', pivot=(W[0], 0, W[1]), parent='arm-2')
    hw, hh = BODY_W / 2, BODY_H / 2
    p.uvw = 1.3
    # two shells with a gasket line between them
    p.box('shell-front', (DCX, DCY, (Z_FRONT + DZ - 0.001) / 2), (BODY_W, BODY_H, DZ - 0.001 - Z_FRONT), 'body',
          bevel=0.003, seg=3)
    p.box('shell-rear', (DCX, DCY, (Z_BACK + DZ + 0.001) / 2), (BODY_W, BODY_H, Z_BACK - DZ - 0.001), 'body',
          bevel=0.003, seg=3)
    p.box('shell-gasket', (DCX, DCY, DZ), (BODY_W - 0.004, BODY_H - 0.004, 0.006), 'rubber', bevel=0.0)
    p.uvw = 2.2  # the face the player stands in front of gets most of the atlas
    # bezel frame with a chamfered window and a proud retainer lip round the glass
    outer = rrect(BODY_W, BODY_H, 0.006, seg=3, cx=DCX, cy=DCY)
    inner = rrect(SCREEN_W + 0.002, SCREEN_H + 0.002, 0.003, seg=3, cx=DCX, cy=SCREEN_CY)
    p.frame('bezel', outer, inner, 'graphite', origin=(0, 0, Z_BEZEL), u=(1, 0, 0), v=(0, 1, 0), depth=0.008,
            bevel=0.0015, seg=3)
    lip_outer = rrect(SCREEN_W + 0.010, SCREEN_H + 0.010, 0.005, seg=3, cx=DCX, cy=SCREEN_CY)
    p.frame('bezel-lip', lip_outer, inner, 'body', origin=(0, 0, Z_BEZEL - 0.0012), u=(1, 0, 0), v=(0, 1, 0),
            depth=0.0022, bevel=0.0007, seg=2)
    p.node('screen-0', pivot=(DCX, SCREEN_CY, Z_SCREEN), parent='display')
    p.screen('screen-0', (DCX, SCREEN_CY, Z_SCREEN), SCREEN_W, SCREEN_H)
    # anti-glare cover glass 1.5 mm in front of the live surface; the game still
    # paints on screen-0, this only adds reflection and a little haze
    p.node('screen-0-glass', pivot=(DCX, SCREEN_CY, Z_SCREEN - 0.0015), parent='display')
    p.screen('screen-0-glass', (DCX, SCREEN_CY, Z_SCREEN - 0.0015), SCREEN_W, SCREEN_H,
             mat=material('glass', alpha=0.16))
    p.use('display')

    for sx in (-1, 1):
        for sy in (-1, 1):
            corner_boot(p, sx, sy)

    # key row, knob and status lamp sit on their own control strip, slightly
    # proud of the bezel, so the front is not one flat frame
    zs = Z_BEZEL - 0.0012
    p.prism('control-strip', rrect(BODY_W - 0.100, BEZEL_BOT - 0.006, 0.004, seg=3, cx=DCX, cy=KEY_Y),
            'graphite', origin=(0, 0, zs), u=(1, 0, 0), v=(0, 1, 0), depth=0.002, bevel=0.0008, seg=2)
    legends = ('BRT-', 'BRT+', 'CNTR', 'MODE', 'SRC')
    for i, legend in enumerate(legends):
        x = DCX - 0.175 + i * 0.030
        p.box('key', (x, KEY_Y, zs - 0.001), (0.022, 0.012, 0.004), 'rubber', bevel=0.0012, seg=2)
        p.text('key-legend', legend, (x, KEY_Y, zs - 0.003), (0, 0, -1), 0.0036, 'ink')
    # tactile dot on the centre key
    p.lathe('key-dot', [(0.0013, 0.0), (0.0013, 0.0005), (0.0, 0.0009)], 'rubber',
            origin=(DCX - 0.115, KEY_Y - 0.004, zs - 0.003), axis=(0, 0, -1), verts=8)
    kx = DCX + 0.170
    p.knob('bezel-knob', (kx, KEY_Y, zs), (0, 0, -1), 0.013, 0.014, 'anodized', cap='titanium')
    p.box('knob-index', (kx, KEY_Y + 0.0062, zs - 0.0162), (0.0012, 0.0052, 0.0004), 'ink', bevel=0.0)
    lx = DCX + 0.128
    p.tube('lamp-ring', (lx, KEY_Y, zs), (lx, KEY_Y, zs - 0.0014), 0.0060, 0.0044, 'titanium', verts=16)
    p.lathe('status-lamp', [(0.0042, 0.0), (0.0042, 0.0008), (0.0028, 0.0018), (0.0, 0.0022)],
            material('ice', emit=1.6), origin=(lx, KEY_Y, zs), axis=(0, 0, -1), verts=16)
    p.text('bezel-label', 'SURVEY DISPLAY 24', (DCX + 0.045, KEY_Y, zs), (0, 0, -1), 0.0052, 'ink')
    p.text('bezel-tag', 'HX-SD24', (DCX - 0.206, KEY_Y, zs), (0, 0, -1), 0.0034, 'ink')

    # ---- rear: VESA boss, fins, vents, connector panel
    p.uvw = 0.8
    p.box('vesa-boss', (DCX, DCY, Z_BACK + 0.002), (0.130, 0.130, 0.004), 'graphite', bevel=0.0015)
    p.box('vesa-plate', (DCX, DCY, Z_BACK + 0.007), (0.110, 0.110, 0.006), 'anodized', bevel=0.002, seg=3)
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.screw('vesa-screw', (DCX + sx * 0.050, DCY + sy * 0.050, Z_BACK + 0.010), (0, 0, 1), r=0.004,
                    h=0.0016, verts=10)
    # tilt barrel and its neck
    p.cyl('tilt-barrel', (W[0] - 0.029, 0, W[1]), (W[0] + 0.029, 0, W[1]), 0.017, 'anodized', verts=32,
          bevel=0.0015)
    p.box('tilt-neck', (W[0], 0, (W[1] + Z_BACK + 0.010) / 2), (0.046, 0.040, W[1] - Z_BACK - 0.010), 'anodized',
          bevel=0.003, seg=3)
    # heat sink
    for i in range(14):
        x = DCX + (i - 6.5) * 0.016
        p.box('fin', (x, DCY + 0.118, Z_BACK + 0.009), (0.004, 0.090, 0.018), 'anodized', bevel=0.0006, seg=1)
    p.box('fin-base', (DCX, DCY + 0.118, Z_BACK + 0.002), (0.236, 0.096, 0.004), 'anodized', bevel=0.001)
    # vent slots either side of the mount
    for sx in (-1, 1):
        for i in range(5):
            p.box('vent', (DCX + sx * 0.155, DCY - 0.024 + i * 0.012, Z_BACK + 0.0008), (0.070, 0.005, 0.0016),
                  'rubber', bevel=0.0005, seg=1)
    # service panel with its rating plate, right of the mount
    p.box('service-panel', (DCX + 0.135, DCY - 0.075, Z_BACK + 0.0015), (0.150, 0.085, 0.003), 'graphite',
          bevel=0.0012)
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.screw('service-screw', (DCX + 0.135 + sx * 0.066, DCY - 0.075 + sy * 0.034, Z_BACK + 0.003),
                    (0, 0, 1), r=0.003, h=0.0012, verts=8)
    p.text('rating-plate', 'HX-SD24   24V 3A', (DCX + 0.135, DCY - 0.062, Z_BACK + 0.003), (0, 0, 1), 0.0050,
           'ink')
    p.text('rating-plate-2', 'HALCYON SURVEY  /  SER 04', (DCX + 0.135, DCY - 0.082, Z_BACK + 0.003), (0, 0, 1),
           0.0036, 'ink')
    # connector panel with two receptacles and a cable gland
    p.box('io-panel', (DCX - 0.085, DCY - 0.135, Z_BACK + 0.002), (0.200, 0.050, 0.004), 'graphite',
          bevel=0.0015)
    for i, x in enumerate((DCX - 0.155, DCX - 0.115)):
        p.lathe('io-socket', [(0.0105, 0.0), (0.0105, 0.011), (0.0088, 0.013), (0.0088, 0.004), (0.0, 0.004)],
                'titanium', origin=(x, DCY - 0.135, Z_BACK + 0.004), axis=(0, 0, 1), verts=20)
        p.lathe('io-socket-core', [(0.0080, 0.0042), (0.0080, 0.0048), (0.0, 0.0048)], 'rubber',
                origin=(x, DCY - 0.135, Z_BACK + 0.004), axis=(0, 0, 1), verts=16)
    p.lathe('cable-gland', [(0.011, 0.0), (0.011, 0.008), (0.0075, 0.018), (0.0052, 0.018), (0.0052, 0.012),
                            (0.0, 0.012)], 'rubber', origin=(DCX - 0.045, DCY - 0.135, Z_BACK + 0.004),
            axis=(0, 0, 1), verts=20)
    p.text('io-label', '24V DC   DATA', (DCX - 0.135, DCY - 0.113, Z_BACK + 0.004), (0, 0, 1), 0.0042, 'ink')
    p.sweep('cable-display', [
        (DCX - 0.045, DCY - 0.135, Z_BACK + 0.018),
        (DCX - 0.047, DCY - 0.118, Z_BACK + 0.040),
        (DCX - 0.050, DCY - 0.060, Z_BACK + 0.056),
        (W[0] - 0.056, -0.030, -0.281),
        (W[0] - 0.052, -0.025, -0.278),
    ], 0.0042, 'rubber', sides=8, smooth=True)
    p.empty('grip', (DCX, DCY - hh, Z_BEZEL), parent='display')


def build():
    p = Prop('workstation-display')
    p.detail = (DCX + 0.06, KEY_Y, Z_BEZEL)
    # bezel, control strip and arm links are thin sections: at full strength the
    # edge wear covers their whole faces and the display reads as bare metal
    p.wear_scale = 0.22
    # geometry-derived wear areas: hands rest on the lower bezel, and the arm
    # links get handled.  Everything else follows curvature and occlusion.
    p.wear_regions = [
        {'kind': 'polish', 'box': ((DCX - 0.26, KEY_Y - 0.015, Z_BEZEL - 0.005), (DCX + 0.26, KEY_Y + 0.015, Z_BEZEL + 0.002)),
         'normal': (0, 0, -1), 'soft': 0.012, 'amount': 0.20},
        {'kind': 'smudge', 'box': ((0.02, -0.032, -0.335), (0.48, 0.032, -0.10)),
         'normal': None, 'soft': 0.02, 'amount': 0.12},
    ]
    p.studio = {
        'boxes': [
            {'name': 'wall', 'c': (0.40, 0.05, 0.03), 'size': (2.0, 1.4, 0.06), 'rgb': (0.085, 0.09, 0.095),
             'rough': 0.7},
            {'name': 'desk', 'c': (0.45, -0.345, -0.40), 'size': (1.30, 0.05, 0.80), 'rgb': (0.07, 0.07, 0.075),
             'rough': 0.45},
        ],
        'floor': -0.75,
        'detail_floor': -0.32,
        'silhouette': (1.32, -0.75, -0.30),
        'rulers': [
            {'at': (0.52, -0.32, -0.50)},
            {'at': (0.06, -0.32, -0.30)},
            {'at': (0.87, -0.32, -0.42), 'standing': True},
            {'at': (-0.13, -0.32, -0.16), 'standing': True},
        ],
        'details': [
            {'name': '05b-close-30cm-joint', 'at': (0.02, 0.01, -0.115), 'az': -32, 'el': 16, 'ruler': False},
            {'name': '05c-close-30cm-back', 'at': (0.50, 0.0, -0.30), 'az': -152, 'el': 12, 'hide': ('wall',)},
        ],
    }
    wall_mount(p)
    post(p)
    body_cable(p)
    collar(p)
    arm1(p)
    arm2(p)
    display(p)
    p.empty('mount', (0, 0, 0), parent='body')
    return p
