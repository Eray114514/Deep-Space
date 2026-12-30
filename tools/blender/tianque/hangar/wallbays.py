"""What stands in the bays along the floor."""
import importlib

from bay_parts import *

# (bay, side): module, variant, mirrored. Bay 0 is next to the outer door,
# bay 6 next to the pressure gate; side 1 is on the left hand of someone
# coming out of that gate.
PLAN = {
    (0, 1): ('bay_drone', 2, False),      # inspection drones, shutter half down
    (1, 1): ('bay_gate', 0, False),       # cargo gate, shut
    (2, 1): ('bay_cargo', 0, False),      # containers, the crane at the upper level
    (3, 1): ('bay_fuel', 0, False),       # fuel, coolant, oxygen, shore power
    (4, 1): ('bay_engine', 0, False),     # main engine on its cradle
    (5, 1): ('bay_shop', 0, False),       # workshop with the parts tower
    (6, 1): ('bay_crew', 0, False),       # crew door, suit lockers, stairs
    (0, -1): ('bay_crew', 1, False),      # changing room with the suit stand
    (1, -1): ('bay_cargo', 1, False),     # containers, the crane at the floor
    (2, -1): ('bay_engine', 1, False),    # reaction wheel, opened
    (3, -1): ('bay_hull', 1, False),      # hull panel on its frame, robot arm
    (4, -1): ('bay_fuel', 1, False),      # two coolant vessels, oxygen
    (5, -1): ('bay_gate', 1, False),      # cargo gate half up, the lock behind
    (6, -1): ('bay_cargo', 2, False),     # small store, shutter half down
}


def fit(k, i, side, w, h):
    """Local frame: X -w..w, Y 0..h, the floor bay runs back to Z = -4.85."""
    name, seed, mirror = PLAN[i, side]
    with k.at(y=SILL):
        importlib.import_module(name).build(k, w, h, seed, mirror)


def build(k):
    pass
