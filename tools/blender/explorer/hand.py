"""The bones of a hand and the flesh on them, as every glove is cut to.

The right hand, in its own frame and metres: the fingers go along -z, y is out
of its back and the thumb is toward -x; the wrist turns about (0, 0, WRIST).
A hand is posed by its joints: the same numbers bend the glove in the game
(src/surface/explorer/glove.js has the same table).
"""
from field import *

WRIST = .006
# where each finger leaves the palm, its three bones, half its width at the two
# ends of each of them, and how it is held while it is made: spread, then bends
FINGERS = [
    dict(base=(-.0334, -.0024, -.0865), bones=(.0494, .0291, .0260), wide=(.0104, .0094, .0085, .0068), rest=(.075, .20, .30, .18)),
    dict(base=(-.0108, .0014, -.0895), bones=(.0514, .0314, .0262), wide=(.0106, .0096, .0087, .0070), rest=(.012, .22, .32, .19)),
    dict(base=(.0114, -.0006, -.0860), bones=(.0476, .0296, .0256), wide=(.0101, .0091, .0083, .0067), rest=(-.050, .25, .34, .20)),
    dict(base=(.0320, -.0064, -.0772), bones=(.0372, .0222, .0230), wide=(.0091, .0081, .0073, .0060), rest=(-.135, .28, .34, .20)),
]
# the thumb is told by the way each bone of it goes, and the way its nail looks
THUMB = dict(base=(-.0218, -.0095, -.0075), bones=(.0445, .0338, .0296), wide=(.0134, .0109, .0101, .0076),
             rest=((-.655, -.36, -.665), (-.44, -.40, -.80), (-.29, -.41, -.865)), nail=(-.80, .56, -.10))


def turned(axis, a):
    c, s = np.cos(a), np.sin(a)
    x, y, z = axis
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
                     [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
                     [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def pointed(way, nail):
    """The frame of a bone that goes `way`: x to its side, y out of its back, z back along it."""
    z = -unit(way).astype(float)
    y = np.asarray(nail, float) - z * (np.asarray(nail, float) @ z)
    y /= np.linalg.norm(y)
    return np.stack([np.cross(y, z), y, z], 1)


class Digit:
    """A finger in some pose: where its joints are and the frames of its bones."""

    def __init__(self, spec, pose=None):
        self.spec, self.bones, self.wide = spec, spec['bones'], spec['wide']
        self.thumb = 'nail' in spec
        pose = spec['rest'] if pose is None else pose
        at = np.array(spec['base'], float)
        self.at, self.turn = [], []
        q = None
        for k in range(3):
            if self.thumb:
                q = pointed(pose[k], spec['nail'])
            else:
                q = (turned((0, 1, 0), pose[0]) if k == 0 else q) @ turned((1, 0, 0), -pose[k + 1])
            self.at.append(at.copy())
            self.turn.append(q)
            at = at - q[:, 2] * self.bones[k]
        self.tip = at
        self.length = sum(self.bones)

    def local(self, p, k):
        """x across, y out of the back, and how far along the bone from its joint."""
        q = (p - self.at[k].astype(F)) @ self.turn[k].astype(F)
        return q[:, 0], q[:, 1], -q[:, 2]

    def which(self, p):
        """The bone each point goes with: the joints are cut across in the middle of their bend."""
        k = np.zeros(len(p), int)
        for j in (1, 2):
            n = -(unit(self.turn[j - 1][:, 2]) + unit(self.turn[j][:, 2]))
            k = np.where((k == j - 1) & ((p - self.at[j].astype(F)) @ n.astype(F) > 0), j, k)
        return k

    def unrolled(self, p):
        """Round the finger from the middle of its back, in radians, and along it from the knuckle, in metres."""
        k = self.which(p)
        a, s = np.empty(len(p), F), np.empty(len(p), F)
        run = 0.
        for j in range(3):
            m = k == j
            if m.any():
                x, y, t = self.local(p[m], j)
                a[m] = np.arctan2(x, y)
                # over the outside of a bend the pattern is held, not torn
                s[m] = run + np.clip(t, 0 if j else -1, self.bones[j] if j < 2 else 1)
            run += self.bones[j]
        return a, s, k


def section(x, y, z, w, up, down, e=2.4, ahead=1.):
    """Distance to a limb's side, wider than deep or not, that ends in a dome."""
    h = np.where(y > 0, up, down)
    k = np.sqrt((np.abs(x / w)**e + np.abs(y / h)**e)**(2 / e) + (z / (w * ahead))**2)
    r = np.sqrt(x * x + y * y + z * z)
    return r * (1 - 1 / np.maximum(k, 1e-3))


def finger(p, d):
    """One finger's flesh: knuckles, the soft pads between them, the tip."""
    out = None
    w = d.wide
    for k in range(3):
        L = d.bones[k]
        x, y, t = d.local(p, k)
        c = np.clip(t, 0, L if k < 2 else L - w[3] * 1.16)
        u = c / F(L)
        r = F(w[k]) + (F(w[k + 1]) - F(w[k])) * u
        # narrower between its knuckles than at them, seen from above; the pad fuller below
        waist = np.sin(np.pi * np.clip(u, 0, 1))
        if k < 2:
            half = r * (1 - F(.032) * waist)
            up = r * (F(.94) - F(.042) * waist)
            down = r * (F(.90) + F(.10) * waist)
        else:
            half = r * (1 + F(.03) * np.sin(np.pi * np.clip(u * 1.2, 0, 1)))
            up = r * (F(.93) - F(.13) * u)
            down = r * (F(.90) + F(.14) * np.sin(np.pi * np.clip(u * 1.25, 0, 1)))
        if d.thumb and k == 2:
            half, up = half * F(1.05), up * F(.92)
        s = section(x, y, t - c, half, up, down, 2.3 if k < 2 else 2.15, 1.0 if k < 2 else 1.30)
        out = s if out is None else smin(out, s, .0020)
    return out


def triangle(p, a, b, c):
    a, b, c = V(*a), V(*b), V(*c)
    ba, cb, ac = b - a, c - b, a - c
    pa, pb, pc = p - a, p - b, p - c
    n = np.cross(ba, ac)
    def side(e, q):
        return q @ np.cross(e, n).astype(F)
    def edge(e, q):
        g = q - e * np.clip((q @ e) / (e @ e), 0, 1)[:, None]
        return (g * g).sum(1)
    inside = (np.sign(side(ba, pa)) + np.sign(side(cb, pb)) + np.sign(side(ac, pc))) >= 2
    flat = (pa @ n)**2 / (n @ n)
    return np.sqrt(np.where(inside, flat, np.minimum(np.minimum(edge(ba, pa), edge(cb, pb)), edge(ac, pc))))


class Hand:
    def __init__(self, fingers=None, thumb=None):
        self.fingers = [Digit(s, fingers and fingers[i]) for i, s in enumerate(FINGERS)]
        self.thumb = Digit(THUMB, thumb)
        self.digits = self.fingers + [self.thumb]

    def palm(self, p):
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        out = None
        # four bones side by side, in an arch
        for k, f in enumerate(FINGERS):
            b = f['base']
            r = (.0118, .0122, .0118, .0106)[k]
            d = cone(p, (b[0] * .54, .0032 - .0016 * abs(k - 1.3), -.0030), (b[0], b[1] - .0004, b[2] + .003), .0118, r)
            out = d if out is None else smin(out, d, .0100)
        wrist = stack(x, z, y, [
            (-.058, -.0020, .0120, .0080, .0080, 2.0),
            (-.041, -.0014, .0244, .0165, .0120, 2.1),
            (-.024, -.0014, .0272, .0190, .0142, 2.1),
            (-.010, -.0012, .0262, .0194, .0162, 2.2),
            (.004, -.0014, .0258, .0182, .0170, 2.3),
            (.030, -.0020, .0284, .0176, .0176, 2.3),
        ])
        out = smin(out, wrist, .012)
        # over the back the heads of the bones stand out, and the cords that run to them from the wrist
        for k, f in enumerate(FINGERS):
            b = V(*f['base'])
            knob = ellipsoid(p, b + V(.0003, .0032, .0028), (.0088 - .0008 * (k == 3), .0106, .0120))
            out = smin(out, knob, .0056)
            cord = cone(p, b + V(0, .0112, .0110), (f['base'][0] * .36 + .0015, .0164 - .0008 * abs(k - 1.3), -.0200), .0021, .0014)
            out = smin(out, cord, .0042)
        # the muscle that shuts the thumb against the first of them
        out = smin(out, ellipsoid(p, (-.0314, .0008, -.0520), (.0106, .0106, .0245)), .010)
        # and the end of the forearm's outer bone
        out = smin(out, ellipsoid(p, (.0170, .0080, .0170), (.0080, .0082, .0090)), .009)
        # the heel of the hand, and the pads under the knuckles
        out = smin(out, ellipsoid(p, (.0256, -.0118, -.0410), (.0128, .0138, .0272)), .012)
        out = smin(out, cone(p, (-.0312, -.0105, -.0766), (.0312, -.0120, -.0690), .0088, .0084), .012)
        return out

    def ball(self, p):
        """The ball of the thumb, about its first bone."""
        x, y, t = self.thumb.local(p, 0)
        c = np.clip(t, -.004, .040)
        fat = np.sin(np.pi * np.clip((t + .010) / .056, 0, 1))
        r = F(.0126) + F(.0052) * fat
        return section(x, y + F(.0030) * fat, t - c, r, r * F(.92), r * F(1.08), 2.2)

    def web(self, p):
        """What is stretched between the thumb and the first finger, its free edge hollow."""
        t, f = self.thumb, self.fingers[0]
        a = np.array(FINGERS[0]['base']) + [.0030, -.0010, .0230]
        b = t.at[1] + t.turn[0][:, 2] * .004
        root = (np.array(FINGERS[0]['base']) * .60 + [0, 0, -.0030] + t.at[0]) / 2 + [0, -.002, 0]
        d = triangle(p, root, a, b) - F(.0058)
        m = (a + b) / 2
        out = m - root
        out /= np.linalg.norm(out)
        side = (b - a) / np.linalg.norm(b - a)
        hole = m + out * .0185
        n = np.cross(out, side)
        q = p - hole.astype(F)
        r = np.hypot(q @ out.astype(F), (q @ side.astype(F)) * F(.82))
        return smax(d, F(.0225) - r, .006)

    def flesh(self, p):
        d = self.palm(p)
        d = smin(d, self.ball(p), .010)
        d = smin(d, self.web(p), .009)
        # each runs into the palm, and beside one another they do not run together
        out = smin(d, finger(p, self.thumb), .0075)
        for f in self.fingers:
            out = smin(out, smin(d, finger(p, f), .0062), .0012)
        return out


from soma import stack  # noqa: E402  (the outline by heights, which the trunk is made with)
