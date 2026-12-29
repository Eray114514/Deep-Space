"""The wearer in the soft suit: the form every plate is fitted to.

Standing with the arms held out at 45 degrees, as the rig binds.
"""
from field import *

R2 = .70710678
SHOULDER, UPPER, FORE = (.19, 1.485, 0.), .30, .278
ARM = Frame(SHOULDER, (R2, -R2, 0))                # y runs down the arm, z behind
ARM.m[:, 0] *= -1                                  # and x is its outer side
ELBOW = tuple(ARM.out([0, UPPER, 0]))
WRIST = tuple(ARM.out([0, UPPER + FORE, 0]))
HIP, KNEE, ANKLE = (.095, .955, 0.), (.095, .515, 0.), (.095, .095, 0.)


def curve(rows, at):
    """Rows of (key, values...) as smooth columns at the given keys."""
    rows = np.asarray(rows, float)
    k = rows[:, 0]
    fine = np.linspace(k[0], k[-1], 400)
    out = []
    for c in range(1, rows.shape[1]):
        v = rows[:, c]
        m = np.gradient(v, k)
        i = np.clip(np.searchsorted(k, fine) - 1, 0, len(k) - 2)
        h = k[i + 1] - k[i]
        t = (fine - k[i]) / h
        y = (2 * t**3 - 3 * t**2 + 1) * v[i] + (t**3 - 2 * t**2 + t) * h * m[i] + (-2 * t**3 + 3 * t**2) * v[i + 1] + (t**3 - t**2) * h * m[i + 1]
        out.append(np.interp(at, fine, y).astype(F))
    return out


def stack(x, y, z, rows):
    """A form given by its outline at each height: centre z, half width,
    depth ahead, depth behind, squareness."""
    zc, w, a, b, e = curve(rows, y)
    q = z - zc
    dz = np.where(q < 0, a, b)
    k = (np.abs(x / w)**e + np.abs(q / dz)**e)**(1 / e)
    r = np.hypot(x, q)
    side = r * (1 - 1 / np.maximum(k, 1e-3))
    ends = np.maximum(y - F(rows[-1][0]), F(rows[0][0]) - y)
    return np.where(ends > 0, np.hypot(np.maximum(side, 0), ends), side)


TRUNK = [
    # y     zc     w     ahead  behind square
    (.880, .004, .098, .076, .086, 2.2),
    (.920, .004, .136, .098, .104, 2.2),
    (.965, .004, .1480, .106, .110, 2.3),
    (1.010, .002, .1510, .1050, .1040, 2.3),
    (1.065, .000, .1500, .1030, .0970, 2.3),
    (1.120, -.002, .1480, .1020, .0950, 2.3),
    (1.190, -.002, .1550, .1070, .1020, 2.3),
    (1.270, .000, .168, .114, .112, 2.4),
    (1.350, .002, .179, .118, .118, 2.4),
    (1.420, .006, .180, .108, .114, 2.4),
    (1.470, .012, .160, .088, .098, 2.3),
    (1.505, .014, .112, .070, .076, 2.1),
    (1.540, .012, .072, .062, .064, 2.0),
    (1.600, .006, .064, .060, .062, 2.0),
]


def trunk(p):
    return stack(p[:, 0], p[:, 1], p[:, 2], TRUNK)


def mirrored(p):
    s = p.copy()
    s[:, 0] = np.abs(s[:, 0])
    return s


# A limb by its outline at each place down it: where its middle lies, then half
# its width, its depth ahead and its depth behind. A lean wearer in a thin suit.
ARMS = [
    # t     cx     cz     width  ahead  behind
    (-.05, .000, .000, .0500, .0500, .0500),
    (.00, .003, .000, .0610, .0610, .0610),
    (.05, .006, -.001, .0625, .0610, .0590),       # the shoulder's cap
    (.09, .003, -.002, .0565, .0585, .0565),
    (.13, -.001, -.003, .0505, .0570, .0550),      # biceps ahead, triceps behind
    (.17, -.002, -.002, .0475, .0535, .0510),
    (.215, -.001, .000, .0455, .0465, .0460),
    (.26, .000, .002, .0460, .0425, .0450),
    (.295, .000, .003, .0480, .0420, .0490),       # wide across the elbow, its point behind
    (.33, .001, .001, .0490, .0440, .0460),
    (.375, .002, .000, .0485, .0445, .0425),
    (.43, .001, .000, .0440, .0405, .0390),
    (.49, .000, .000, .0385, .0345, .0345),
    (.55, .000, .000, .0345, .0305, .0305),
    (.60, .000, .000, .0330, .0290, .0290),
    (.66, .000, .000, .0310, .0290, .0290),
]
LEGS = [
    (-.05, .000, .000, .0800, .0800, .0800),
    (.00, .003, .000, .0880, .0850, .0880),
    (.07, .005, -.002, .0905, .0900, .0890),
    (.14, .004, -.005, .0865, .0890, .0850),       # quads ahead, hamstrings behind
    (.22, .002, -.006, .0800, .0830, .0775),
    (.30, .000, -.006, .0715, .0730, .0700),
    (.37, .000, -.005, .0640, .0640, .0630),
    (.41, .000, -.004, .0610, .0615, .0580),
    (.445, .000, -.004, .0605, .0620, .0540),      # the kneecap
    (.48, .000, -.002, .0580, .0560, .0550),
    (.53, .001, .003, .0590, .0520, .0600),
    (.58, .001, .007, .0585, .0500, .0600),        # the calf
    (.64, .000, .009, .0535, .0465, .0565),
    (.70, .000, .006, .0465, .0425, .0475),
    (.78, .000, .002, .0415, .0410, .0410),
    (.86, .000, .000, .0430, .0430, .0430),
    (.92, .000, .000, .0430, .0430, .0430),
]


def limb(x, t, z, rows, top, end):
    c = np.clip(t, top, end)
    cx, cz, w, a, b = curve(rows, c)
    x, z, over = x - cx, z - cz, t - c
    k = np.sqrt((x / w)**2 + (z / np.where(z < 0, a, b))**2)
    r = np.hypot(x, z)
    size = np.where(r > 1e-4, r / np.maximum(k, 1e-4), np.minimum(w, a))
    return np.sqrt(r * r + over * over) - size


def arm(s):
    q = ARM.to(s)
    return limb(q[:, 0], q[:, 1], q[:, 2], ARMS, -.02, UPPER + FORE)


def leg(s):
    return limb(s[:, 0] - F(HIP[0]), HIP[1] - s[:, 1], s[:, 2], LEGS, -.02, .86)


def soma(p):
    s = mirrored(p)
    d = trunk(p)
    d = smin(d, ellipsoid(s, (.068, .935, .040), (.078, .088, .078)), .05)
    d = smin(d, leg(s), .040)
    # over the collarbone into the arm
    d = smin(d, cone(s, (.045, 1.512, .016), (.175, 1.488, .004), .050, .056), .05)
    return smin(d, arm(s), .045)


PARTS = {
    'soma': dict(fn=soma, material='canvas', lo=(-.72, .02, -.2), hi=(.72, 1.62, .22), tris=30000, h=.004, bone='soft', mirror=False),
}
