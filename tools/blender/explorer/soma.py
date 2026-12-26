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
    (.920, .004, .144, .098, .104, 2.2),
    (.965, .004, .156, .106, .112, 2.3),
    (1.010, .002, .156, .106, .106, 2.3),
    (1.065, .000, .154, .105, .099, 2.3),
    (1.120, -.002, .154, .105, .098, 2.3),
    (1.190, -.002, .160, .109, .104, 2.3),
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


ARM_R = [(-.05, .052), (0, .066), (.05, .067), (.12, .060), (.20, .053), (.27, .049), (.30, .049), (.34, .051), (.39, .050), (.46, .043), (.54, .036), (.60, .034), (.66, .032)]
LEG_R = [(-.05, .080), (0, .087), (.08, .092), (.18, .087), (.28, .075), (.38, .066), (.44, .064), (.48, .061), (.56, .064), (.62, .062), (.70, .052), (.78, .044), (.86, .043), (.92, .043)]


def arm(s):
    q = ARM.to(s)
    t = np.clip(q[:, 1], -.02, UPPER + FORE)
    r = curve(ARM_R, t)[0]
    # the biceps to the front, the point of the elbow behind
    dz = q[:, 2] + .008 * np.exp(-((t - .15) / .09)**2) - .005 * np.exp(-((t - .30) / .035)**2)
    return np.linalg.norm(np.stack([q[:, 0], q[:, 1] - t, dz], 1), axis=1) - r


def leg(s):
    t = np.clip(HIP[1] - s[:, 1], -.02, .86)
    r = curve(LEG_R, t)[0]
    dx = s[:, 0] - F(HIP[0]) - .006 * np.exp(-((t - .10) / .12)**2)
    # quads ahead, calf behind, the kneecap
    dz = s[:, 2] + .012 * np.exp(-((t - .20) / .12)**2) + .006 * np.exp(-((t - .435) / .04)**2) - .014 * np.exp(-((t - .57) / .08)**2)
    return np.linalg.norm(np.stack([dx, HIP[1] - s[:, 1] - t, dz], 1), axis=1) - r


def soma(p):
    s = mirrored(p)
    d = trunk(p)
    d = smin(d, ellipsoid(s, (.068, .935, .040), (.078, .088, .078)), .05)
    d = smin(d, leg(s), .040)
    # over the collarbone into the arm
    d = smin(d, cone(s, (.05, 1.500, .012), (.175, 1.488, .004), .045, .056), .05)
    return smin(d, arm(s), .045)


PARTS = {
    'soma': dict(fn=soma, material='canvas', lo=(-.72, .02, -.2), hi=(.72, 1.62, .22), tris=30000, h=.004, bone='soft', mirror=False),
}
