"""The four small jets: a pair under the pack and one down the outside of each calf.

Each is a cup let into what it is mounted on, with a throat of bare metal inside
that the game can heat. MOUNTS says where they are and which way they blow; the
game is given the same places as named nodes. Made for the right and mirrored.
"""
import inspect
from field import *
import crisp, make
from torso import BORE, ENGINE
from soma import leg
from limbs import JET, calf_form

PARTS, MADE = {}, {}
MOUNTS = {
    # the middle of its mouth, the way it blows, the scale of its cup, and the bone that carries it
    'back': dict(at=(.0902, 1.0830, .1507), way=tuple(np.subtract(ENGINE[1], ENGINE[0]) + (.045, 0, .050)), size=1.22, bone='chest'),
    'calf': JET,
}


def frame(m):
    """y along the way it blows, from the mouth."""
    return Frame(m['at'], m['way'], (0, 0, 1))


FRAMES = {k: frame(m) for k, m in MOUNTS.items()}


def part(name, material, lo, hi, tris, bone, h=.0010):
    def keep(fn):
        PARTS[name] = dict(fn=fn, material=material, lo=lo, hi=hi, tris=tris, h=h, bone=bone, mirror=True)
        return fn
    return keep


def bored(d, q, r, deep):
    """The well the cup sits in."""
    return smax(d, -np.maximum(np.hypot(q[:, 0], q[:, 2]) - F(r), -q[:, 1] - F(deep)), .0008)


@part('pack-jet-shroud', 'graphite', (.035, 1.055, .09), (.145, 1.15, .215), 4600, 'chest')
def shroud(p):
    """The collar an engine ends in, notched where the nozzle is let go."""
    q = FRAMES['back'].to(p)
    r, t = np.hypot(q[:, 0], q[:, 2]), q[:, 1]
    d = smax(r - F(BORE - .0016) + F(.10) * np.maximum(t + F(.018), 0), t + F(.0035), .0016)
    d = cmax(d, -t - F(.050), .002, .001)
    a = np.arctan2(q[:, 0], q[:, 2]) / F(np.pi / 6)
    d = cut(d, np.maximum(np.abs(a - np.round(a)) * F(np.pi / 6) * r - F(.0032), np.abs(t + F(.0150)) - F(.0062)), .0030, .0008)
    d = seam(d, t + F(.0275), .0018, .0026)
    return bored(d, q, .0322, .0440)


@part('calf-jet-pod', 'petrol', (.125, .235, -.035), (.195, .425, .070), 5200, 'shin')
def pod(p):
    """A slim housing that runs down the outside of the calf to the cup."""
    q = FRAMES['calf'].to(p)
    t, w = -q[:, 1], np.abs(q[:, 2])                 # up from the mouth, and to either side
    # its outline from beside, and how far it stands out
    side = rounded(t, w, [(.0026, -.1), (.0026, .0132), (.0100, .0160), (.0560, .0160), (.1080, .0088), (.1240, .0030), (.1240, -.1)], .003)
    top = np.interp(t, [.0, .010, .044, .086, .124], [.0128, .0140, .0126, .0072, .0008]).astype(F)
    # (the frame's x looks in at the leg)
    out = -q[:, 0]
    lean = out - top + F(.55) * np.maximum(w - F(.0080), 0)
    d = cmax(lean, side, .0020, .0007)
    # it widens into a foot that lies on the guard
    foot = cmax(cmax(calf_form(p, .0014), side - F(.0042), .002, .0007), F(-.030) - out, .002, .0007)
    d = np.maximum(smin(d, foot, .0040), F(-.0010) - leg(p))
    # a lid over the valve, and two slots that let it breathe
    d = seam(d, np.where(t > .012, rounded(t, w, [(.0230, -.1), (.0230, .0088), (.0640, .0088), (.0730, .0044), (.0730, -.1)], .002), .05), .0012, .0018)
    for k in range(2):
        d = cut(d, np.maximum(np.maximum(np.abs(t - F(.0810 + .0070 * k)) - F(.0012), w - F(.0052)), F(.004) - out), .0020, .0005)
    return bored(d, q, .0134, .0215)


# What is turned on a lathe: millimetres out from the axis, and along it from the mouth ------
LIP = [(26.0, -34.0), (26.0, -5.0), (25.4, -4.2), (24.6, -4.2), (24.6, -3.0), (25.4, -2.4), (25.4, -.6), (24.6, .4), (22.0, .4), (21.0, -.6), (20.7, -1.6)]
BELL = [(20.7, -1.6), (19.6, -5.0), (17.8, -10.0), (15.4, -15.0), (12.6, -19.5), (10.6, -23.0), (10.0, -25.5), (10.6, -28.0), (12.2, -30.5), (12.4, -33.0), (0.0, -33.0)]
# a plug on the axis, that the flow comes round
PLUG = [(6.4, -33.0), (6.4, -27.0), (5.8, -23.0), (4.4, -18.0), (2.6, -13.5), (1.0, -10.8), (0.0, -10.4)]


def turned(name, material, mount, profile, count, notch=None):
    m, fr = MOUNTS[mount], FRAMES[mount]
    def made(detail=1.):
        def go():
            pts = [(r * m['size'], z * m['size']) for r, z in profile]
            r = crisp.turned(pts, count if m['size'] > .7 else count // 2, notch)
            axes = fr.m[:, [0, 2, 1]].T.astype(F)       # x, z, and y along the axis
            v, n, f = (r['v'] / F(1000)) @ axes + fr.o, r['n'] @ axes, r['f']
            # outward, whichever hand the frame is of
            g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
            if (g * n[f[:, 0]]).sum(1).mean() < 0:
                f = f[:, ::-1]
            return dict(r, v=v.astype(F), n=n.astype(F), f=f)
        r = crisp.kept(name, go, str((profile, count, sorted(m.items()))), inspect.getsource(turned))
        return make.mirrored(dict(r, wear=r['wear'] * F(.5), material=material, bone=m['bone'], mirror=True, raw=0))
    MADE[name] = made


def ribbed_lip(a, r, z):
    """Eight shallow bites out of its rim, to turn it in by."""
    k = a / (np.pi / 4)
    return r - 1.1 * ((np.abs(k - np.round(k)) < .10) & (z > -2.6) & (r > 25))


for mount, kind in (('back', 'pack-jet'), ('calf', 'calf-jet')):
    turned(f'{kind}-lip', 'titanium', mount, LIP, 64)
    turned(f'{kind}-bell', 'nozzle', mount, BELL, 48)
    turned(f'{kind}-plug', 'nozzle', mount, PLUG, 24)


def nodes():
    """For the game: where each blows from, and its way as -z."""
    out = []
    for key, m in MOUNTS.items():
        for side, s in (('L', -1), ('R', 1)):
            way = unit(m['way']).astype(float) * [s, 1, 1]
            at = np.array(m['at'], float) * [s, 1, 1]
            out.append(dict(name=f'jet.{key}.{side}', bone=m['bone'] if m['bone'] == 'chest' else f"{m['bone']}:{'left' if s < 0 else 'right'}",
                            at=at.round(5).tolist(), way=way.round(6).tolist(), radius=round(.0205 * m['size'], 5)))
    return out
