"""Datums of berth D04, in berth-local metres (see kit.py for the axes)."""

FLOOR = -16.0
WALL = 62.0            # inner face of the side walls
ROOF = 30.0            # underside of the roof deck
BACK = -214.0          # inner face of the aft wall
FRONT = -1.5           # inner face of the door wall. The leaves stand in z > -1.2 and
                       # unseat 0.22 m towards the hall before they run
DOOR_W = 50.0          # half width of the aperture
DOOR_H = 16.0          # half height of the aperture
JAMB = 55.0            # outer edge of the door portal
PORTAL = -7.25         # hall side of the door portal
HEAD = 22.0            # top of the portal header

FRAMES = [-14.0 - 15.0 * k for k in range(14)]      # portal frames, -14 .. -209
PANEL = 7.75                                         # truss panel, 16 across
NODES = [-62.0 + PANEL * i for i in range(17)]
CHORD_LO = 23.2
CHORD_HI = 29.3
RAIL = 19.0            # top of the crane runway rail
RUNWAY = 59.0          # crane runway centre line

BAY_Z = (-149.0, -59.0)   # side bays open between these frames
BAY_X = 88.0
BAY_TOP = -4.0
MEZZ = -10.6           # gallery deck, two 2.7 m flights above the floor
RISE = 0.18
GOING = 0.27

PAD = (0.0, -104.0)
PAD_R = 26.0
LANE = 30.0            # half width of the flight corridor kept clear

CONTROL = dict(x=16.0, floor=0.2, top=4.6, front=-205.0)
CARGO = dict(x=14.0, top=-4.6)
CRANE_Z = -158.0
TROLLEY_X = -36.0
