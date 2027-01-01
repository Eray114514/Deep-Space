"""Plan of the pressure gate between the A01 stores and the flight deck.

Everything in this folder is authored in the GATE FRAME, in metres:

  u  to the right of someone in the stores who looks at the gate
  y  up, 0 on the floor
  w  towards that person; w = 0 is the back of the bulkhead (berth z = -184)

so a wall seen from the stores is a drawing in (u, y) that rises along +w.
In berth space x = -u, y = y - 22, z = -184 - w. The player's eye is 1.66 m
above the floor. He starts at u = 0, w = 21, may walk to |u| = 6.35 where
w >= 4.0, to u = 10.45 along the desk (w >= 4.0), to the door of lift L1 (u from
-10.4 to -6.35 where 3.75 <= w <= 5.75, then w >= .5 where u is within .42 of -9.55),
and through the gate where |u| <= 4.47. Nothing solid may stand in those strips below
y = 2.3.
"""

# Clear opening, with the two upper corners cut at 45 degrees.
OPEN_U = 4.60
OPEN_Y = 7.00
CUT = 0.90

# The gate from front to back
FRONT = 3.30        # front plane of the portal ring
LOCK_BACK = 1.10    # the lock column ends here, the passage lining begins
REAR = -4.60        # rear lip on the flight deck side
RING_U = 6.70       # outer edge of the portal ring
RING_Y = 8.10       # its top
LINING = 0.70       # thickness reserved behind the lining

# The bulkhead either side of the gate
WALL = 2.50         # main face
WALL_U = 17.20      # where it meets the side of the stores
WALL_Y = 9.60       # top of the modelled face

# The dispatch recess, right of the gate. The lift lobby mirrors it.
BAY_U0, BAY_U1 = 7.30, 16.70
BAY_Y = 3.10
BAY_BACK = 0.50

# Rear of the stores
STORES_W = 36.0
STORES_Y = 11.0


def opening(grow=0.0):
    """Outline of the clear opening, counter clockwise, enlarged by `grow`."""
    a, h, c = OPEN_U + grow, OPEN_Y + grow, CUT + grow * .586
    return [(-a, 0), (a, 0), (a, h - c), (a - c, h), (-a + c, h), (-a, h - c)]

# Read by the yard's bake module (its door opening). Nothing here uses them.
DOOR_W = OPEN_U
DOOR_H = OPEN_Y
