"""Plan of the living ring round the hero's cabin, and of the lift.

Metres. Drawings use (u, y, w): u to the right of someone who steps out of the
lift, y up, w ahead of them. The origin is the middle of the lift's landing door on
the floor. The game reads x = u, y = y, z = -w, so stepping out one looks along
-z, the way a camera does. The car keeps its frame wherever it stops: in A01 it is
set down at the door of L1 without being turned.

This table is the only place for sizes. It travels in the packages (scene extras),
where src/station/habitat/index.js reads it.
"""

# ---- lift: the hole in both landings, the car, the shaft
DOOR_HALF, DOOR_HEAD = .65, 2.20           # clear opening
DOOR_CUT = .22                             # its upper corners are cut off
SEAM = .9525                               # where the upper leaf and the lower one meet: at the height of the handrail
RISE, SINK = 1.275, .951                   # how far they part
LANDING = (-.160, -.100)                   # w of the landing leaves, back and front
SILL_GAP = (-.200, -.170)                  # the dark gap between the two sills
CAR_DOOR = (-.272, -.216)                  # w of the car's leaves
CAR_FRONT, CAR_BACK = -.350, -2.550        # inner faces of the car
CAR_HALF, CAR_H = 1.05, 2.45
SHAFT = (-2.86, -11.60, 4.00)              # the trunk the car goes down in: its near side, its far side, half its breadth
MODULE = 6.0

# ---- hall: lobby with the lookout, corridor
LOBBY_HALF, LOBBY_H = 2.60, 2.90
OUTER = 6.60                               # inner face of the ring's outer wall
WALL_T = .42                               # inner face to the glass
LOOK = (-2.10, .34, 2.10, 2.64)            # u0, y0, u1, y1 of the great window
LOOK_R = .22
CORRIDOR_W, CORRIDOR_H = 2.40, 2.50
BEND = 6.0                                 # degrees between two segments
RIGHT = (2.60, 8.60, 12.60)                # ends of the two right hand segments
LEFT = (-2.60, -6.60)

# ---- the cabin
CABIN = (2.90, 2.70, 8.40, 6.60)           # u0, w0, u1, w1
CABIN_H = 2.45
CABIN_DOOR = (4.40, .475, 2.08)            # centre, half width, height
CABIN_DOOR_TRAVEL = .985
WINDOW = (3.28, .985, 7.08, 2.285)         # u0, y0, u1, y1
WINDOW_R = .20
SHADE_TRAVEL = 1.335
SHADE_GAP = .016                           # what the closed shade leaves open over the sill
BED = (2.985, 5.475, 5.035, 6.525)         # u0, w0, u1, w1
BED_TOP = .640                             # mattress
DESK = (5.36, 5.95, 7.96, 6.585)
DESK_TOP = .745
BENCH = (5.18, 2.705, 7.94, 3.125)         # the low cupboards along the corridor wall
BENCH_TOP = .455
SHELF = (8.045, 3.20, 8.40, 6.02)          # u of the front, w0, u of the wall, w1
RUG = (4.98, 3.52, 7.42, 5.22)
LOCKER = (2.90, 2.72, 3.36, 3.36)
BATH = (4.50, .39, 2.06)                   # centre along w, half width, height
CHAIR = (6.50, 5.62)

# ---- what moves. pivot and axis in (u, y, w); travel in metres or degrees
def moves():
    c, h, _ = CABIN_DOOR
    return {
        'LandingUp': dict(pivot=(0, 0, 0), slide=(0, RISE, 0)),
        'LandingLow': dict(pivot=(0, 0, 0), slide=(0, -SINK, 0)),
        'CarDoorUp': dict(pivot=(0, 0, 0), slide=(0, RISE, 0)),
        'CarDoorLow': dict(pivot=(0, 0, 0), slide=(0, -SINK, 0)),
        'CabinDoor': dict(pivot=(c, 0, 2.55), slide=(CABIN_DOOR_TRAVEL, 0, 0)),
        'CabinDoorOut': dict(pivot=(c, 0, 2.55), slide=(CABIN_DOOR_TRAVEL, 0, 0)),      # its face to the corridor, lit from there
        'Shade': dict(pivot=((WINDOW[0] + WINDOW[2]) / 2, WINDOW[1], 6.74), slide=(0, SHADE_TRAVEL, 0)),
        'LockerDoor': dict(pivot=(LOCKER[2], 0, LOCKER[3] - .012), turn=((0, 1, 0), 112)),
        'Chair': dict(pivot=(CHAIR[0], 0, CHAIR[1]), turn=((0, 1, 0), 360), slide=(0, 0, -.62)),
        'QuiltOff': dict(pivot=(0, 0, 0)),
    }


# ---- light groups of every zone, in the order of the vertex streams
GROUPS = {'Cabin': ('ceiling', 'bed', 'desk', 'window'), 'Hall': ('lamps', 'window'), 'Car': ('lamp', 'glass'), 'Shaft': ('ring', 'space')}
# where the light of a group mostly comes from: relief is lit from there
SOURCES = {
    'Cabin': [(5.6, 2.42, 4.45), (3.05, 1.24, 5.72), (7.42, 1.12, 6.28), (5.2, 1.65, 6.9)],
    'Hall': [(None, 2.9, None), (0, 1.6, 7.0)],
    'Car': [(0, 2.44, -1.45), (0, 1.3, -3.3)],
    'Shaft': [(0, 5.2, -6.0), (0, 3, -14)],
}
ZONE_OF = {'Cabin': 'Cabin', 'CabinDoor': 'Cabin', 'Shade': 'Cabin', 'LockerDoor': 'Cabin', 'Chair': 'Cabin', 'QuiltOff': 'Cabin',
           'CabinDoorOut': 'Hall', 'Hall': 'Hall', 'Outside': 'Hall', 'LandingUp': 'Hall', 'LandingLow': 'Hall',
           'Car': 'Car', 'CarDoorUp': 'Car', 'CarDoorLow': 'Car', 'ShaftShut': 'Shaft', 'ShaftDoor': 'Shaft', 'ShaftOpen': 'Shaft'}

# the world outside: middle and angular radius of the planet, and the sun the bake
# paints it with. (azimuth from +w towards +u, elevation), degrees
PLANET = (35.0, -30.0, 52.0)
SUN = (-38.0, 17.0)

# ---- where things are to be put, in (u, y, w); `look` is a direction, `size` metres
def anchors():
    out = {
        'wake.eye': dict(at=(3.25, .95, 6.05), look=(.05, 1, 0)),
        'wake.window': dict(at=(3.25, .95, 6.05), look=(.72, .16, .62)),
        'bed.sit': dict(at=(4.05, 1.16, 5.40), look=(.25, 0, -1)),
        'bed.stand': dict(at=(4.05, 1.66, 4.85), look=(.30, -.05, -1)),
        'desk.sit': dict(at=(CHAIR[0], 1.20, CHAIR[1] - .12), look=(0, -.1, 1)),
        'hall.spawn': dict(at=(4.40, 1.66, 1.40), look=(-1, 0, 0)),
        'car.stand': dict(at=(0, 1.66, -1.45), look=(0, 0, 1)),
    }
    return out


# ---- where one can walk: rectangles (u0, w0, u1, w1) that touch, and what stands in them
WALK = {
    'cabin': [(3.02, 2.98, 8.00, 5.42), (4.08, 1.95, 4.72, 3.10)],
    'hall': [(-2.35, .25, 2.35, 6.30), (2.2, .32, 8.60, 2.12), (-2.70, .32, -2.2, 2.12)],
    'landing': [(-.42, -.45, .42, .40)],
    'car': [(-.82, -2.30, .82, -.52)],
}
# the bent ends of the corridor, in the frame of their segment (metres from the bend)
WALK_BENT = {'right': (0, .32, 3.55, 2.12), 'left': (0, .32, 3.55, 2.12)}
BLOCKS = {
    'bed': (BED[0] - .1, BED[1] - .10, BED[2] + .10, BED[3] + .1), 'desk': (DESK[0], DESK[1] - .06, DESK[2], DESK[3]),
    'chair': (CHAIR[0] - .30, CHAIR[1] - .34, CHAIR[0] + .30, CHAIR[1] + .30),
    'bench': (BENCH[0] - .04, BENCH[1], BENCH[2] + .04, BENCH[3] + .16), 'shelf': (SHELF[0] - .16, SHELF[1] - .1, SHELF[2], SHELF[3] + .1),
    'locker': (LOCKER[0], LOCKER[1], LOCKER[2] + .16, LOCKER[3] + .06), 'hooks': (2.90, 3.36, 3.46, 4.26),
    'seat': (-1.08, 4.42, 1.08, 5.26), 'plant': (1.26, 4.84, 2.52, 6.30), 'urn': (-2.60, 3.34, -2.02, 4.16),
    'shoes': (0, 0, 0, 0),
}

# The lamps' groups by number; a lens carries its number in the tone byte.
LENS = ['Cabin.ceiling', 'Cabin.bed', 'Cabin.desk', 'Cabin.window', 'Hall.lamps', 'Hall.window', 'Car.lamp', 'Car.glass', 'Shaft.ring', 'Shaft.space', 'always']

# Places on the page that src/station/habitat/page.js draws: x, y, width, height of 2048
PAGE = {
    'desk': (0, 0, 1216, 684), 'car': (1232, 0, 400, 560), 'shade': (1232, 576, 128, 128), 'urn': (1376, 576, 224, 128),
    'plate.cabin': (1648, 0, 384, 192), 'plate.next': (1648, 208, 384, 192), 'plate.left': (1648, 416, 384, 192),
    'photo': (0, 704, 640, 448), 'paper.a': (656, 736, 420, 594), 'paper.b': (1092, 736, 420, 594), 'paper.c': (1528, 736, 420, 594), 'notes': (0, 1168, 640, 448),
    'parcel': (656, 1346, 384, 256), 'car.a': (1056, 1346, 128, 128), 'car.b': (1200, 1346, 128, 128), 'spines': (0, 1632, 1024, 256), 'bath': (1344, 1346, 128, 128),
    'line': (1056, 1490, 640, 144), 'sign.way': (1712, 1490, 320, 128), 'sign.ahead': (1056, 1650, 400, 128), 'sign.back': (1472, 1650, 400, 128),
    'notice': (1056, 1794, 240, 254), 'label.air': (1312, 1794, 320, 96),
}


def page(name):
    x, y, w, h = PAGE[name]
    return x / 2048, y / 2048, (x + w) / 2048, (y + h) / 2048
