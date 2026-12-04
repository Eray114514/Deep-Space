"""task-chair - crew task chair bolted to the HALCYON VII living cabin deck.

Not an office chair on casters: the ship accelerates and shakes, so the chair
is locked to a short deck rail and the crew sit in a lap belt.

Real dimensions this model is built from (metres, checked before modelling):

  BIFMA G1-2013 (ANSI/BIFMA X5.1 ergonomic guidelines)
    seat height, compressed, at the front edge   0.376 - 0.512   -> 0.46
    seat width                                    >= 0.489        -> 0.50
    seat depth                                    <= 0.415        -> 0.44 (see below)
    backrest height above the seat                >= 0.354        -> 0.56
    lumbar support height above the seat          0.15 - 0.25     -> 0.20
    armrest height above the seat                 0.195 - 0.289   -> 0.22
    inside distance between the armrests          >= 0.457        -> 0.52
    seat pan angle                                0 - 4 deg rearward -> 4 deg
    angle between seat and back                   90 - 115 deg, 10 deg of travel -> 104 deg
  ANSI/HFES 100-2007: seat depth <= 0.43, backrest >= 0.45
  Real premium task chairs: Herman Miller Aeron B seat depth 0.432,
    Steelcase Leap 0.40 - 0.476; Global G1 Ergo Select overall height
    1.003 - 1.105 without a headrest, so 1.15 with one is in the same band.
    The brief's 0.50 m seat width is kept; 0.44 m depth is between BIFMA's
    clearance figure and what those chairs actually use.
  Aircraft seat track (AS1130 / ATA 130 practice): detent pitch 25.4 mm
    (1 in) with ~20 mm receptacles; rectangular track 34 mm wide and
    9.6 - 13.5 mm thick -> 34 x 14 mm rails, 25.4 mm pitch.
  Lap belt webbing: 46 mm wide, 2 mm thick.

Origin = mount point: the centre of the rail's underside, i.e. the point that
touches the deck.  +Y up, -Z is the direction the seated crew member faces.

Node hierarchy (each movable part keeps its real axis as its origin):

  body          deck plate, two seat tracks, end stops         origin = mount
  slide         carriage, lock lever, column, gas spring      slides along Z
  swivel        bearing, tilt mechanism, seat, belt, armrest brackets
  recline       backrest, lumbar, J-bars, damper               pitches about X
  headrest      headrest pad on its post                       slides along the back
  armrest-0/1   left / right flip-up armrest                   pitches about X
"""

from math import cos, radians, sin

from mathutils import Matrix, Vector

from common import Prop, inset_poly, round_poly, rrect

# ------------------------------------------------------------------ deck rail
DECK_T = 0.006
PLATE_W, PLATE_LEN = 0.190, 0.600
RAIL_X, RAIL_W, RAIL_H, RAIL_LEN = 0.052, 0.034, 0.014, 0.520
PITCH = 0.0254
DETENTS = 20

# ------------------------------------------------------------------ carriage
CAR_Y0, CAR_Y1 = 0.020, 0.052
CAR_W, CAR_L = 0.164, 0.170
SLIDE_TRAVEL = (RAIL_LEN - CAR_L) / 2  # 0.175 m either way

# ------------------------------------------------------------------ column
SOCKET_Y1 = 0.094
COL_Y1 = 0.215
BELLOWS_Y1 = 0.275
ROD_Y1 = 0.300
SWIVEL_Y0, SWIVEL_Y1 = 0.292, 0.332

# ------------------------------------------------------------------ seat frame
SEAT_O = (0.0, 0.398, -0.010)  # centre of the cushion's base plane
SEAT_TILT = 4.0  # degrees, front edge up
SEAT_M = Matrix.Translation(SEAT_O) @ Matrix.Rotation(radians(SEAT_TILT), 4, 'X')
SHELL_T = 0.018
RECLINE_PIVOT = (0.0, -0.030, 0.250)  # seat frame; behind and below the seat shell
RECLINE_ANGLE = 10.0  # degrees back from vertical at rest

# ------------------------------------------------------------------ armrests
ARM_X = 0.287
ARM_PIVOT = (0.241, 0.150)  # seat frame (y, z); the pin runs along X

# ------------------------------------------------------------------ backrest frame
BACK_M = Matrix.Translation(SEAT_M @ Vector(RECLINE_PIVOT)) @ Matrix.Rotation(radians(RECLINE_ANGLE), 4, 'X')
HEAD_PIVOT = (0.0, 0.560, 0.031)  # backrest frame

SEAT_PANELS = {
    # outline coordinates are (x, -z) in the seat frame, CCW
    'front': ((-0.165, 0.045), (0.165, 0.045), (0.165, 0.240), (-0.165, 0.240)),
    'rear': ((-0.165, -0.220), (0.165, -0.220), (0.165, 0.037), (-0.165, 0.037)),
    'right': ((0.171, -0.220), (0.250, -0.220), (0.250, 0.240), (0.171, 0.240)),
    'left': ((-0.250, -0.220), (-0.171, -0.220), (-0.171, 0.240), (-0.250, 0.240)),
}
SEAT_SEAMS = {'front': (0, 1, 3), 'rear': (1, 2, 3), 'right': (3,), 'left': (1,)}
BACK_PANELS = {
    # outline coordinates are (-x, y) in the backrest frame, CCW
    'lumbar': ((-0.150, 0.078), (0.150, 0.078), (0.150, 0.268), (-0.150, 0.268)),
    'upper': ((-0.150, 0.274), (0.150, 0.274), (0.150, 0.612), (-0.150, 0.612)),
    'right': ((0.156, 0.078), (0.2235, 0.078), (0.2045, 0.612), (0.156, 0.612)),
    'left': ((-0.2235, 0.078), (-0.156, 0.078), (-0.156, 0.612), (-0.2045, 0.612)),
}
BACK_SEAMS = {'lumbar': (1, 2, 3), 'upper': (0, 1, 3), 'right': (3,), 'left': (1,)}


def _rail_section():
    """Seat-track cross-section: a 12 mm slot under a lip, widening to a 21 mm
    cavity that the carriage studs drop into."""
    w, h = RAIL_W / 2, RAIL_H
    return [(-w, 0.0), (w, 0.0), (w, h), (0.006, h), (0.006, h - 0.0028), (0.0105, h - 0.0028),
            (0.0105, 0.004), (-0.0105, 0.004), (-0.0105, h - 0.0028), (-0.006, h - 0.0028), (-0.006, h),
            (-w, h)]


def _edge_row(corners, i, inset):
    """Two points along edge i of a CCW outline, `inset` inside it and trimmed
    at both ends so the row stays clear of the rounded corners."""
    a = Vector(corners[i])
    b = Vector(corners[(i + 1) % len(corners)])
    d = (b - a).normalized()
    nrm = Vector((-d.y, d.x))
    return a + nrm * inset + d * inset, b + nrm * inset - d * inset


def _seam(p, name, info, corners, edges, inset=0.012):
    """Topstitch rows along the panel edges that meet a neighbour."""
    h = info['height'](inset)
    o, u, v, n = info['origin'], info['u'], info['v'], info['n']
    for i in edges:
        a, b = _edge_row(corners, i, inset)
        p.stitches('%s-%d' % (name, i), o + u * a.x + v * a.y + n * h, o + u * b.x + v * b.y + n * h, n)


def _piping(p, name, info, r=0.0035, mat='rubber'):
    """Binding bead where the top panel meets the boxing."""
    o, u, v, n = info['origin'], info['u'], info['v'], info['n']
    pts = [o + u * a + v * b + n * (info['wall'] + 0.001) for a, b in info['outline']]
    p.sweep(name, pts, r, mat, sides=6, cyclic=True)


# ------------------------------------------------------------------ body
def deck_rail(p):
    p.uvw = 1.0
    p.box('deck-plate', (0, DECK_T / 2, 0), (PLATE_W, DECK_T, PLATE_LEN), 'graphite', bevel=0.002, seg=2)
    for sx in (-1, 1):
        for z in (-0.240, 0.0, 0.240):
            p.hexbolt('deck-bolt', (sx * 0.081, DECK_T, z), (0, 1, 0), r=0.007, h=0.005, washer_verts=12)
    for sx in (-1, 1):
        x0 = sx * RAIL_X
        p.prism('rail', [(x0 + x, y) for x, y in _rail_section()], 'anodized',
                origin=(0, DECK_T, -RAIL_LEN / 2), u=(1, 0, 0), v=(0, 1, 0), depth=RAIL_LEN, bevel=0.0012, seg=2)
        zs = [(-(DETENTS - 1) / 2 + i) * PITCH for i in range(DETENTS)]
        p.discs('rail-detent', [(x0, DECK_T + 0.0042, z) for z in zs], 0.0078, 'rubber', verts=8)
        # printed index scale on the outer face, one tick per detent
        x = sx * (RAIL_X + RAIL_W / 2 + 0.0002)
        quads = []
        for i, z in enumerate(zs):
            hw, y0 = 0.0007, DECK_T + (0.0055 if i % 5 else 0.0045)
            y1 = DECK_T + 0.0115
            q = [(x, y0, z + hw), (x, y0, z - hw), (x, y1, z - hw), (x, y1, z + hw)]
            quads.append(q if sx > 0 else list(reversed(q)))
        p.quads('rail-scale', quads, 'ink')
    for sz in (-1, 1):
        z = sz * (RAIL_LEN / 2 + 0.013)
        p.box('rail-stop', (0, DECK_T + 0.016, z), (0.150, 0.032, 0.026), 'graphite', bevel=0.003, seg=3)
        p.box('rail-stop-bumper', (0, DECK_T + 0.018, sz * (RAIL_LEN / 2 + 0.0005)), (0.062, 0.018, 0.005),
              'rubber', bevel=0.0015)
        for sx in (-1, 1):
            p.hexbolt('stop-bolt', (sx * 0.050, DECK_T + 0.032, z), (0, 1, 0), r=0.006, h=0.004, washer_verts=12)
    p.text('rail-label', 'DECK RAIL  HX-TR60', (0.0, DECK_T, 0.305 - 0.030), (0, 1, 0), 0.0052, 'ink',
           up=(0, 0, 1))
    p.text('rail-label-2', 'M8 x 6   TORQUE 24 Nm', (0.0, DECK_T, -0.305 + 0.030), (0, 1, 0), 0.0040, 'ink',
           up=(0, 0, 1))


# ------------------------------------------------------------------ slide
def carriage(p):
    p.uvw = 1.0
    p.box('carriage', (0, (CAR_Y0 + CAR_Y1) / 2, 0), (CAR_W, CAR_Y1 - CAR_Y0, CAR_L), 'graphite', bevel=0.004,
          seg=3)
    for sx in (-1, 1):
        p.box('carriage-shoe', (sx * 0.076, 0.014, 0), (0.010, 0.012, CAR_L - 0.020), 'anodized', bevel=0.002)
        for z in (-0.055, 0.055):
            p.screw('shoe-screw', (sx * 0.081, 0.014, z), (sx, 0, 0), r=0.003, h=0.0012, verts=8)
        # the studs that drop into the track
        for z in (-0.050, 0.050):
            p.cyl('carriage-stud', (sx * RAIL_X, CAR_Y0, z), (sx * RAIL_X, DECK_T + 0.006, z), 0.0055, 'titanium',
                  verts=8)
    for sz in (-1, 1):
        p.box('carriage-wiper', (0, CAR_Y0 + 0.003, sz * (CAR_L / 2 + 0.001)), (CAR_W - 0.012, 0.006, 0.003),
              'rubber', bevel=0.001)
    # lock lever on the right, plunger over the right-hand track
    p.cyl('lock-boss', (CAR_W / 2 - 0.002, 0.036, 0.030), (CAR_W / 2 + 0.014, 0.036, 0.030), 0.015, 'anodized',
          verts=24, bevel=0.0015)
    p.box('lock-lever', (CAR_W / 2 + 0.019, 0.036, -0.028), (0.010, 0.014, 0.118), 'anodized', bevel=0.003, seg=2)
    p.cyl('lock-grip', (CAR_W / 2 + 0.019, 0.036, -0.085), (CAR_W / 2 + 0.019, 0.036, -0.128), 0.0115, 'rubber',
          verts=20, bevel=0.002)
    p.tube('lock-band', (CAR_W / 2 + 0.019, 0.036, -0.098), (CAR_W / 2 + 0.019, 0.036, -0.108), 0.0122, 0.0105,
           'ice', verts=20)
    p.cyl('lock-plunger', (RAIL_X, CAR_Y1 - 0.001, 0.030), (RAIL_X, CAR_Y1 + 0.008, 0.030), 0.009, 'titanium',
          verts=20, bevel=0.0012)
    p.text('lock-label', 'LOCK', (0.050, CAR_Y1, -0.058), (0, 1, 0), 0.0050, 'ink', up=(0, 0, 1))
    p.quads('lock-arrow', [[(0.058, CAR_Y1 + 0.0002, -0.030), (0.046, CAR_Y1 + 0.0002, -0.030),
                            (0.052, CAR_Y1 + 0.0002, -0.042)]], 'ink')


def column(p):
    p.uvw = 0.8
    p.lathe('column-socket', [(0.044, 0.0), (0.044, 0.006), (0.040, 0.010), (0.040, 0.038), (0.036, 0.042),
                              (0.030, 0.042)], 'anodized', origin=(0, CAR_Y1, 0), verts=32, bevel=0.0012)
    p.hexbolt('socket-bolt', (0.040, CAR_Y1 + 0.022, 0.0), (1, 0, 0), r=0.006, h=0.004)
    p.lathe('column', [(0.030, CAR_Y1 + 0.036), (0.030, COL_Y1 - 0.003), (0.027, COL_Y1), (0.0, COL_Y1)],
            'graphite', origin=(0, 0, 0), verts=32)
    # gas-spring gaiter: the shroud that keeps dust off the piston
    prof = [(0.022, COL_Y1 - 0.004)]
    for i in range(5):
        y = COL_Y1 + 0.004 + i * 0.011
        prof += [(0.0315, y), (0.0255, y + 0.0055)]
    prof += [(0.023, BELLOWS_Y1), (0.015, BELLOWS_Y1)]
    p.lathe('gas-spring-gaiter', prof, 'rubber', origin=(0, 0, 0), verts=28)
    p.cyl('piston-rod', (0, BELLOWS_Y1 - 0.002, 0), (0, ROD_Y1, 0), 0.014, 'titanium', verts=24)
    p.box('column-plate', (0, 0.150, -0.0305), (0.040, 0.024, 0.002), 'anodized', bevel=0.0006)
    p.text('column-plate-text', 'HX-TC1', (0, 0.153, -0.0316), (0, 0, -1), 0.0050, 'ink')
    p.text('column-plate-text-2', 'SEAT 46', (0, 0.145, -0.0316), (0, 0, -1), 0.0036, 'ink')


# ------------------------------------------------------------------ swivel
def swivel_base(p):
    p.uvw = 0.9
    p.lathe('swivel-bearing', [(0.030, 0.0), (0.038, 0.004), (0.038, 0.032), (0.034, 0.038), (0.0, 0.038)],
            'anodized', origin=(0, SWIVEL_Y0, 0), verts=32)
    p.tube('swivel-seal', (0, SWIVEL_Y0 - 0.006, 0), (0, SWIVEL_Y0, 0), 0.031, 0.018, 'rubber', verts=32)
    # steering lock: a short lever with an ice-blue mark
    p.cyl('steer-boss', (0.036, 0.312, 0.0), (0.050, 0.312, 0.0), 0.011, 'anodized', verts=20, bevel=0.0012)
    p.box('steer-lever', (0.052, 0.312, -0.022), (0.008, 0.010, 0.052), 'anodized', bevel=0.002)
    p.box('steer-mark', (0.052, 0.312, -0.052), (0.010, 0.012, 0.014), 'ice', bevel=0.002)


def mechanism(p):
    p.uvw = 0.8
    p.box('mechanism', (0, -0.0455, 0.055), (0.220, 0.055, 0.230), 'graphite', bevel=0.005, seg=3)
    for sx in (-1, 1):
        p.box('mechanism-rib', (sx * 0.112, -0.0455, 0.055), (0.006, 0.040, 0.200), 'anodized', bevel=0.0015)
        # arms carrying the recline cross tube behind the seat
        p.box('recline-arm', (sx * 0.105, -0.030, 0.208), (0.022, 0.032, 0.092), 'graphite', bevel=0.003, seg=2)
    p.knob('tension-knob', (0, -0.050, -0.060), (0, 0, -1), 0.021, 0.024, 'anodized', cap='titanium')
    p.box('recline-lever', (0.119, -0.046, -0.010), (0.008, 0.014, 0.100), 'anodized', bevel=0.003)
    p.cyl('recline-lever-pin', (0.113, -0.046, 0.030), (0.125, -0.046, 0.030), 0.007, 'titanium', verts=16)
    p.text('recline-label', 'RECLINE', (0.1115, -0.028, 0.090), (1, 0, 0), 0.0052, 'ink')
    p.cyl('recline-tube', (-0.176, RECLINE_PIVOT[1], RECLINE_PIVOT[2]), (0.176, RECLINE_PIVOT[1], RECLINE_PIVOT[2]),
          0.013, 'titanium', verts=20)
    for sx in (-1, 1):
        p.cyl('recline-cap', (sx * 0.176, RECLINE_PIVOT[1], RECLINE_PIVOT[2]),
              (sx * 0.184, RECLINE_PIVOT[1], RECLINE_PIVOT[2]), 0.010, 'titanium', verts=20, bevel=0.001)


def seat_shell(p):
    p.uvw = 0.9
    p.prism('seat-shell', rrect(0.520, 0.470, 0.035, seg=5, cx=0.0, cy=0.010), 'graphite', origin=(0, -SHELL_T, 0),
            u=(1, 0, 0), v=(0, 0, -1), depth=SHELL_T, bevel=0.004, seg=3)
    for sx in (-1, 1):
        for z in (-0.190, 0.170):
            p.screw('shell-screw', (sx * 0.210, -SHELL_T, z), (0, -1, 0), r=0.004, h=0.0016, verts=10)


def seat_cushions(p):
    p.uvw = 1.2
    info = {}
    for name, corners in SEAT_PANELS.items():
        bolster = name in ('left', 'right')
        info[name] = p.pillow('seat-pad-' + name, corners, 0.020 if not bolster else 0.018, 'fabric',
                              origin=(0, 0, 0), u=(1, 0, 0), v=(0, 0, -1),
                              t=0.064 if bolster else 0.056, wall=0.034, e=0.012,
                              crown=0.004 if bolster else 0.004, seg=5)
        _seam(p, 'seat-seam-' + name, info[name], corners, SEAT_SEAMS[name])
    # one binding bead round the whole cushion, at the top of the boxing
    outline = rrect(0.500, 0.460, 0.020, seg=5, cx=0.0, cy=0.010)
    p.sweep('seat-piping', [(a, 0.035, -b) for a, b in outline], 0.0035, 'rubber', sides=6, cyclic=True)
    return info


def armrest_brackets(p):
    p.uvw = 1.0
    for sx in (-1, 1):
        p.box('arm-bracket', (sx * 0.270, -0.010, ARM_PIVOT[1]), (0.060, 0.020, 0.050), 'graphite', bevel=0.004,
              seg=3)
        for z in (-0.014, 0.014):
            p.screw('arm-bracket-screw', (sx * 0.300, -0.010, ARM_PIVOT[1] + z), (sx, 0, 0), r=0.0035, h=0.0014,
                    verts=10)
        p.box('arm-post', (sx * ARM_X, 0.1075, ARM_PIVOT[1]), (0.030, 0.215, 0.036), 'anodized', bevel=0.004,
              seg=3)
        # clevis ears either side of the armrest knuckle
        ear = round_poly([(ARM_PIVOT[1] - 0.016, 0.200), (ARM_PIVOT[1] + 0.016, 0.200),
                          (ARM_PIVOT[1] + 0.016, ARM_PIVOT[0] + 0.017), (ARM_PIVOT[1] - 0.016, ARM_PIVOT[0] + 0.017)],
                         0.013, seg=4)
        for dx in (-0.0115, 0.0115):
            p.prism('arm-ear', ear, 'anodized', origin=(sx * ARM_X + dx, 0, 0), u=(0, 0, 1), v=(0, 1, 0),
                    depth=0.007, center=True, bevel=0.0015, seg=2)
        p.cyl('arm-pin', (sx * (ARM_X - 0.017), ARM_PIVOT[0], ARM_PIVOT[1]),
              (sx * (ARM_X + 0.015), ARM_PIVOT[0], ARM_PIVOT[1]), 0.005, 'titanium', verts=16)
        # push-to-release button: the one ice-blue mark on the armrest
        p.lathe('arm-release', [(0.0075, 0.0), (0.0075, 0.0025), (0.0060, 0.0035), (0.0, 0.0035)], 'ice',
                origin=(sx * (ARM_X + 0.015), ARM_PIVOT[0], ARM_PIVOT[1]), axis=(sx, 0, 0), verts=18)


def armrest(p, sx):
    p.uvw = 1.1
    x = sx * ARM_X
    p.cyl('arm-knuckle', (x - sx * 0.008, ARM_PIVOT[0], ARM_PIVOT[1]), (x + sx * 0.008, ARM_PIVOT[0], ARM_PIVOT[1]),
          0.0125, 'anodized', verts=24, bevel=0.0012)
    p.box('arm-support', (x, 0.2505, 0.0225), (0.052, 0.011, 0.255), 'graphite', bevel=0.003, seg=2)
    p.box('arm-stop', (x, 0.2425, -0.098), (0.040, 0.006, 0.012), 'rubber', bevel=0.002)
    corners = [(x - 0.034, -0.165), (x + 0.034, -0.165), (x + 0.034, 0.110), (x - 0.034, 0.110)]
    p.pillow('arm-pad', corners, 0.016, 'rubber', origin=(0, 0.256, 0), u=(1, 0, 0), v=(0, 0, -1), t=0.026,
             wall=0.014, e=0.009, crown=0.003, seg=4, flat_top=False)
    # titanium nose cap where the forearm lands, and a latch paddle under the hinge
    p.box('arm-nose', (x, 0.2685, -0.1105), (0.060, 0.022, 0.005), 'titanium', bevel=0.0015, seg=1)
    p.box('arm-latch', (x, 0.2405, 0.118), (0.030, 0.006, 0.044), 'anodized', bevel=0.002, seg=1)
    for y in (0.050, 0.180):
        p.screw('arm-post-screw', (sx * (ARM_X + 0.015), y, ARM_PIVOT[1]), (sx, 0, 0), r=0.0035, h=0.0014,
                verts=10)


def belt(p):
    p.uvw = 1.0
    # retractor on the left of the seat: bracket, reel, webbing guide
    p.box('retractor-bracket', (-0.263, 0.018, 0.030), (0.008, 0.070, 0.084), 'graphite', bevel=0.002)
    p.cyl('retractor-reel', (-0.267, 0.020, 0.030), (-0.297, 0.020, 0.030), 0.038, 'graphite', verts=32,
          bevel=0.003, seg=2)
    p.lathe('retractor-cap', [(0.020, 0.0), (0.020, 0.003), (0.016, 0.005), (0.0, 0.005)], 'titanium',
            origin=(-0.297, 0.020, 0.030), axis=(-1, 0, 0), verts=24)
    for a in (30, 150, 270):
        p.screw('retractor-screw', (-0.297, 0.020 + 0.029 * sin(radians(a)), 0.030 + 0.029 * cos(radians(a))),
                (-1, 0, 0), r=0.003, h=0.0012, verts=8)
    p.box('retractor-guide', (-0.282, 0.058, 0.030), (0.034, 0.008, 0.056), 'graphite', bevel=0.002)
    p.box('retractor-slot', (-0.282, 0.0622, 0.030), (0.010, 0.001, 0.050), 'rubber', bevel=0.0)
    p.text('retractor-label', 'LAP BELT', (-0.2975, 0.006, 0.030), (-1, 0, 0), 0.0048, 'ink')
    # webbing: out of the reel, over the bolster, across the cushion to the tongue
    pts = [(-0.282, 0.056, 0.030), (-0.250, 0.066, 0.027), (-0.221, 0.0735, 0.023), (-0.190, 0.072, 0.019),
           (-0.150, 0.069, 0.013), (-0.060, 0.0675, 0.002), (0.050, 0.069, -0.010), (0.118, 0.074, -0.016)]
    p.ribbon('belt-webbing', pts, 0.046, 0.0022, 'webbing', side=(0.114, 0.0, 0.993), sub=3)
    p.box('belt-tongue', (0.145, 0.0745, -0.016), (0.050, 0.003, 0.040), 'titanium', bevel=0.001)
    p.box('belt-tongue-slot', (0.150, 0.0762, -0.016), (0.020, 0.0006, 0.012), 'rubber', bevel=0.0)
    # buckle: two moulded halves with a parting line, a slotted mouth for the
    # tongue, an orange release button and a steel stalk down to the seat shell
    p.box('buckle-upper', (0.192, 0.090, -0.016), (0.046, 0.012, 0.054), 'graphite', bevel=0.003, seg=2)
    p.box('buckle-lower', (0.192, 0.0775, -0.016), (0.046, 0.011, 0.054), 'graphite', bevel=0.003, seg=2)
    p.box('buckle-core', (0.192, 0.084, -0.016), (0.043, 0.004, 0.051), 'rubber', bevel=0.0)
    p.frame('buckle-mouth', rrect(0.050, 0.022, 0.004, seg=3, cx=-0.016, cy=0.084),
            rrect(0.042, 0.014, 0.002, seg=3, cx=-0.016, cy=0.084), 'anodized', origin=(0.1695, 0, 0),
            u=(0, 0, 1), v=(0, 1, 0), depth=0.002, bevel=0.0006, seg=1)
    p.box('buckle-button', (0.196, 0.098, -0.016), (0.024, 0.006, 0.032), 'orange', bevel=0.002, seg=2)
    p.text('buckle-label', 'PRESS', (0.192, 0.084, -0.0432), (0, 0, -1), 0.0042, 'ink')
    p.ribbon('buckle-stalk', [(0.213, 0.080, -0.016), (0.233, 0.076, -0.016), (0.258, 0.040, -0.016),
                              (0.266, 0.000, -0.016), (0.262, -0.014, -0.016)], 0.024, 0.005, 'titanium',
             side=(0, 0, 1), sub=3)
    p.box('buckle-anchor', (0.262, -0.010, -0.016), (0.008, 0.028, 0.036), 'graphite', bevel=0.002)
    p.screw('buckle-anchor-screw', (0.266, -0.012, -0.016), (1, 0, 0), r=0.0035, h=0.0014, verts=10)


# ------------------------------------------------------------------ recline
def backrest(p):
    p.uvw = 0.9
    for sx in (-1, 1):
        p.cyl('back-boss', (sx * 0.143, 0, 0), (sx * 0.157, 0, 0), 0.021, 'titanium', verts=24, bevel=0.002)
        # J-bar: up from the pivot, then back behind the shell.  Load-bearing, so
        # it is the palette's blasted titanium and catches the cabin's light.
        jbar = [(-0.013, -0.022), (0.013, -0.022), (0.013, 0.030), (0.040, 0.052), (0.040, 0.210),
                (0.020, 0.210), (0.020, 0.062), (-0.013, 0.030)]
        p.prism('back-jbar', jbar, 'titanium', origin=(sx * 0.150, 0, 0), u=(0, 0, 1), v=(0, 1, 0), depth=0.014,
                center=True, bevel=0.002, seg=2)
        for y in (0.090, 0.180):
            p.screw('jbar-screw', (sx * 0.157, y, 0.030), (sx, 0, 0), r=0.0035, h=0.0014, verts=10)
    p.box('back-crossbar', (0, 0.150, 0.030), (0.300, 0.026, 0.014), 'titanium', bevel=0.003, seg=2)
    # recline damper behind the shell
    p.cyl('damper-body', (0, 0.150, 0.041), (0, 0.068, 0.037), 0.012, 'graphite', verts=20, bevel=0.0015)
    p.cyl('damper-rod', (0, 0.068, 0.037), (0, 0.024, 0.034), 0.006, 'titanium', verts=16)
    p.box('damper-lug', (0, 0.018, 0.030), (0.022, 0.022, 0.022), 'titanium', bevel=0.003)
    # shell: graphite plate, a moulded rim on the back and a titanium edge band
    corners = [(-0.230, 0.065), (0.230, 0.065), (0.210, 0.625), (-0.210, 0.625)]
    p.prism('back-shell', round_poly(corners, 0.045, seg=5), 'graphite', origin=(0, 0, 0), u=(1, 0, 0), v=(0, 1, 0),
            depth=0.016, bevel=0.004, seg=3)
    p.frame('back-rim', round_poly(inset_poly(corners, 0.010), 0.035, seg=5),
            round_poly(inset_poly(corners, 0.030), 0.015, seg=5), 'graphite', origin=(0, 0, 0.0155), u=(1, 0, 0),
            v=(0, 1, 0), depth=0.005, bevel=0.0015, seg=2)
    p.frame('back-edge-band', round_poly(inset_poly(corners, -0.003), 0.048, seg=5),
            round_poly(inset_poly(corners, 0.004), 0.041, seg=5), 'titanium', origin=(0, 0, -0.003), u=(1, 0, 0),
            v=(0, 1, 0), depth=0.021, bevel=0.0012, seg=1)
    p.box('back-spine', (0, 0.340, 0.019), (0.110, 0.440, 0.006), 'graphite', bevel=0.002)
    # seat placard: the one high-albedo mark on the back, so the chair still reads
    # from behind in the cabin's dim light (ink and ice blue, nothing brighter)
    p.box('seat-placard', (0, 0.430, 0.0225), (0.100, 0.074, 0.001), 'anodized', bevel=0.0004)
    p.text('seat-number', '04', (0, 0.443, 0.0232), (0, 0, 1), 0.030, 'ink', res=8)
    p.box('seat-placard-bar', (0, 0.412, 0.0232), (0.080, 0.006, 0.0006), 'ice', bevel=0.0)
    p.text('seat-placard-text', 'CREW SEAT', (0, 0.401, 0.0232), (0, 0, 1), 0.0052, 'ink')
    p.box('back-plate', (0, 0.240, 0.0225), (0.092, 0.052, 0.001), 'anodized', bevel=0.0004)
    p.text('back-plate-text', 'HX-TC1   CREW SEAT', (0, 0.250, 0.0232), (0, 0, 1), 0.0050, 'ink')
    p.text('back-plate-text-2', 'MAX 120 KG   4 POINT', (0, 0.232, 0.0232), (0, 0, 1), 0.0038, 'ink')
    for sx in (-1, 1):
        p.screw('back-screw', (sx * 0.190, 0.110, 0.016), (0, 0, 1), r=0.004, h=0.0016, verts=10)
        p.screw('back-screw', (sx * 0.165, 0.585, 0.016), (0, 0, 1), r=0.004, h=0.0016, verts=10)
    # lumbar height knob on the right edge
    p.knob('lumbar-knob', (0.226, 0.200, 0.008), (1, 0, 0), 0.013, 0.016, 'anodized', cap='titanium')
    # headrest guide on the spine
    p.box('head-guide', (0, 0.560, 0.031), (0.130, 0.110, 0.030), 'anodized', bevel=0.004, seg=3)
    for sx in (-1, 1):
        p.box('head-guide-slot', (sx * 0.045, 0.6153, 0.031), (0.020, 0.001, 0.016), 'rubber', bevel=0.0)
    p.knob('head-knob', (0.065, 0.560, 0.031), (1, 0, 0), 0.014, 0.018, 'anodized', cap='titanium')


def back_cushions(p):
    p.uvw = 1.2
    for name, corners in BACK_PANELS.items():
        bolster = name in ('left', 'right')
        info = p.pillow('back-pad-' + name, corners, 0.020 if not bolster else 0.016, 'fabric', origin=(0, 0, 0),
                        u=(-1, 0, 0), v=(0, 1, 0), t=0.062 if name == 'lumbar' else (0.058 if bolster else 0.050),
                        wall=0.030, e=0.011, crown=0.003, seg=5)
        _seam(p, 'back-seam-' + name, info, corners, BACK_SEAMS[name])
    outline = round_poly([(-0.2235, 0.078), (0.2235, 0.078), (0.2045, 0.612), (-0.2045, 0.612)], 0.020, seg=5)
    p.sweep('back-piping', [(-a, b, -0.031) for a, b in outline], 0.0035, 'rubber', sides=6, cyclic=True)


def headrest(p):
    p.uvw = 1.2
    for sx in (-1, 1):
        p.box('head-bar', (sx * 0.045, 0.640, 0.031), (0.016, 0.200, 0.010), 'titanium', bevel=0.002)
    p.box('head-plate', (0, 0.735, 0.024), (0.200, 0.090, 0.008), 'graphite', bevel=0.003)
    corners = [(-0.130, 0.665), (0.130, 0.665), (0.130, 0.805), (-0.130, 0.805)]
    info = p.pillow('head-pad', corners, 0.030, 'fabric', origin=(0, 0, 0.020), u=(-1, 0, 0), v=(0, 1, 0),
                    t=0.050, wall=0.028, e=0.012, crown=0.004, seg=5)
    _piping(p, 'head-piping', info)


# ------------------------------------------------------------------ build
def build():
    p = Prop('task-chair')
    p.detail = (0.100, 0.045, -0.050)
    p.wear_regions = [
        # the lock lever is worked every day; the arm pads carry the forearms
        {'kind': 'polish', 'box': ((0.085, 0.020, -0.135), (0.125, 0.055, -0.080)), 'normal': None, 'soft': 0.010,
         'amount': 0.20},
        {'kind': 'polish', 'box': ((-0.330, 0.660, -0.120), (0.330, 0.700, 0.170)), 'normal': (0, 1, 0),
         'soft': 0.012, 'amount': 0.16},
        # thighs cross the front edge of the seat
        {'kind': 'smudge', 'box': ((-0.200, 0.430, -0.265), (0.200, 0.480, -0.150)), 'normal': (0, 1, 0),
         'soft': 0.020, 'amount': 0.10},
        {'kind': 'polish', 'box': ((0.175, 0.480, -0.045), (0.220, 0.510, 0.010)), 'normal': (0, 1, 0),
         'soft': 0.008, 'amount': 0.18},
    ]
    p.studio = {
        'floor': 0.0,
        'detail_floor': 0.0,
        'silhouette': (1.05, 0.0, 0.10),
        'close': {'az': 70, 'el': 12},
        'details': [
            {'name': '05b-close-30cm-belt', 'at': (0.170, 0.470, -0.020), 'az': 32, 'el': 26,
             'ruler_at': (0.345, 0.455, -0.105)},
            {'name': '05c-close-30cm-arm', 'at': (0.287, 0.650, 0.110), 'az': 48, 'el': 14,
             'ruler_at': (0.420, 0.600, 0.050)},
            {'name': '05d-close-30cm-rail', 'at': (0.060, 0.020, -0.240), 'az': -40, 'el': 22, 'ruler': False},
            {'name': '05e-close-30cm-back', 'at': (0.020, 0.700, 0.250), 'az': -158, 'el': 10, 'ruler': False},
        ],
    }
    deck_rail(p)
    p.node('slide', pivot=(0, CAR_Y0, 0), parent='body')
    carriage(p)
    column(p)
    p.node('swivel', pivot=(0, SWIVEL_Y0, 0), parent='slide')
    swivel_base(p)
    p.push(SEAT_M)
    mechanism(p)
    seat_shell(p)
    seat_cushions(p)
    armrest_brackets(p)
    belt(p)
    p.pop()
    p.node('recline', pivot=SEAT_M @ Vector(RECLINE_PIVOT), parent='swivel')
    p.push(BACK_M)
    backrest(p)
    back_cushions(p)
    p.pop()
    p.node('headrest', pivot=BACK_M @ Vector(HEAD_PIVOT), parent='recline')
    p.push(BACK_M)
    headrest(p)
    p.pop()
    for i, sx in enumerate((-1, 1)):
        p.node('armrest-%d' % i, pivot=SEAT_M @ Vector((sx * ARM_X, ARM_PIVOT[0], ARM_PIVOT[1])), parent='swivel')
        p.push(SEAT_M)
        armrest(p, sx)
        p.pop()
    p.empty('mount', (0, 0, 0), parent='body')
    p.empty('hinge-1', SEAT_M @ Vector(RECLINE_PIVOT), parent='swivel')
    p.empty('hinge-2', SEAT_M @ Vector((-ARM_X, ARM_PIVOT[0], ARM_PIVOT[1])), parent='swivel')
    p.empty('hinge-3', SEAT_M @ Vector((ARM_X, ARM_PIVOT[0], ARM_PIVOT[1])), parent='swivel')
    p.empty('seat', SEAT_M @ Vector((0, 0.060, -0.010)), parent='swivel')
    p.empty('grip', SEAT_M @ Vector((0, 0.046, -0.245)), parent='swivel')
    return p
