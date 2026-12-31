"""The helmet. Three sweeps make its form: a crown that runs brow to nape in one line, and
two sides that lean in to it and draw together behind. Where they meet is its one crease,
and every joint of the shell is laid by that. A kite of dark visor, a jaw that sweeps back
under the ear, and down the middle of the head a channel for what is mounted there."""
import inspect
import field
from field import *
from soma import curve
import crisp, make

PARTS, MADE = {}, {}
CENTRE = V(0, 1.676, .014)
SCALE = F(1.03)
PIVOT = V(0, 1.596, .014)          # the head turns about this; the seal is a ball round it


# The parts' boxes were drawn before the head was let down into the collar.
DOWN = np.array([0, CENTRE[1] - 1.708, CENTRE[2] - .004])


def part(name, material, lo, hi, tris, h=.0010, mirror=False):
    def keep(fn):
        PARTS[name] = dict(fn=fn, material=material, lo=tuple(np.add(lo, DOWN)), hi=tuple(np.add(hi, DOWN)), tris=tris, h=h, bone='head', mirror=mirror)
        return fn
    return keep


def local(p):
    q = (p - CENTRE) / SCALE
    return q, np.abs(q[:, 0]), q[:, 1], q[:, 2]


def wrapped(p):
    """Round the head from dead ahead (metres at the visor's radius), and height."""
    q, ax, y, z = local(p)
    return np.arctan2(ax, -z + .012) * F(.125), y


# The skull from the side: how far out it is at each angle round from straight up, to the
# back. One line, over the crown, round the occiput and in under it to the nape.
KEEL = [(-76, .1640), (-62, .1535), (-45, .1430), (-25, .1345), (0, .1300), (25, .1315), (50, .1360), (72, .1372), (90, .1335), (106, .1250), (122, .1155), (138, .1085), (158, .1060), (180, .1085)]
TURN = np.concatenate([[-180, -110], np.linspace(-76, 180, 513)])
OUT = np.concatenate([[.30, .30], curve(KEEL, np.linspace(-76, 180, 513))[0]])


def crown(p):
    """The band down the middle of the head, brow to nape: how far off its surface, and
    how far along it from the top (metres, backward)."""
    q, ax, y, z = local(p)
    a = np.degrees(np.arctan2(z, y))
    r = np.interp(a, TURN, OUT).astype(F)
    return np.hypot(y, z) - r + F(2.4) * ax * ax * ramp(168, 112, np.abs(a)), np.radians(a).astype(F) * F(.133)


def flank(p):
    """The two sides, which lean in to the crown and draw together behind."""
    q, ax, y, z = local(p)
    back, high, low = np.maximum(z + F(.012), 0), np.maximum(y, 0), np.maximum(-y - F(.01), 0)
    return (ax - F(.1210) + F(3.7) * back * back + F(1.0) * np.minimum(z + F(.012), 0)**2 + F(2.8) * high * high + F(2.6) * low * low) / np.sqrt(1 + (F(7.4) * back)**2 + (F(5.6) * high)**2 + (F(5.2) * low)**2)


def body(p):
    """The whole form before anything is cut into it: two sides and a crown, each one sweep
    of its own, that meet in a single line from the brow back to the nape."""
    q, ax, y, z = local(p)
    s = np.stack([ax, y, z], 1)
    face = facets(s, [
        ((.0, .092, -.9957), .1536),
        ((.693, .07, -.717), .1372, .007),
        ((.946, .0, -.324), .1216, .010),
        ((.0, -.456, -.889), .1587, .006),
        ((.55, -.42, -.72), .1498, .007),
    ], .007, .12)
    d = smax(crown(p)[0], flank(p), .0050)
    d = smax(d, face, .016)
    return smax(d, plane(s, (0, -.993, .115), .1085), .005)


def crease(p):
    """Off the line where crown and side meet: over nought on the crown."""
    return crown(p)[0] - flank(p)


# Outlines on the unrolled shell (s, y) --------------------------------------
VISOR = [(-.2, .064), (0, .064), (.044, .064), (.096, .049), (.146, .031), (.133, .002), (.0885, -.038), (.042, -.090), (.023, -.0985), (0, -.0985), (-.2, -.0985)]
BAND = [(-.2, -.1055), (0, -.1055), (.0265, -.1055), (.0475, -.0960), (.0945, -.0420), (.1400, -.0010), (.1555, .0330), (.1780, .0480), (.2080, .0420), (.2420, .0060), (.2800, -.0420), (.3150, -.0660), (.42, -.0700), (.42, -.4), (-.2, -.4)]


def visor_region(p):
    s, y = wrapped(p)
    return rounded(s, y, VISOR, .004)


def band_region(p):
    s, y = wrapped(p)
    return polygon(s, y, BAND)


def lamp_region(p):
    """The block over the brow."""
    s, y = wrapped(p)
    return rounded(s, y, [(-.2, .0735), (.0270, .0735), (.0370, .0820), (.0300, .0990), (-.2, .0990)], .0015)


# The channel, laid out along the crown (metres back from the top, half its width)
CHANNEL = [(-.0980, -.2), (-.0980, .0130), (-.0840, .0190), (.0400, .0165), (.0880, .0190), (.1100, .0270), (.1980, .0250), (.2130, .0190), (.2130, -.2)]


def channel_region(p):
    q, ax, y, z = local(p)
    return np.maximum(rounded(crown(p)[1], ax, CHANNEL, .003), -z - F(.13))


@part('helmet-core', 'graphite', (-.14, 1.58, -.18), (.14, 1.88, .16), 4500, .0012)
def core(p):
    q, ax, y, z = local(p)
    d = body(p) + F(.0050)
    lip = np.abs(visor_region(p) - F(.0030)) - F(.0019)
    d = smin(d, np.maximum(d - F(.0046), lip), .0015)
    # hollow below, where the seal turns
    ball = np.linalg.norm(p - PIVOT, axis=1) - F(.0900)
    return smax(d, -np.maximum(ball, y + F(.060)), .002)


@part('helmet-shell', 'pearl', (-.14, 1.58, -.18), (.14, 1.88, .18), 15000)
def shell(p):
    q, ax, y, z = local(p)
    s, yy = wrapped(p)
    whole = body(p)
    c, t = crease(p), crown(p)[1]
    # a brow that stands out over the glass, and runs back along the jaw's joint
    brow = np.maximum(visor_region(p) - F(.0150), F(-.004) - yy)
    d = raised(whole, brow, .0030, .0032, .0012)
    d = cut(d, visor_region(p) - F(.0052), .03, .0014)
    d = cut(d, band_region(p) - F(.0012), .03, .0014)
    d = cut(d, lamp_region(p) - F(.0010), .0060, .0009)
    d = cut(d, channel_region(p) - F(.0010), .03, .0014)
    # the crown is a plate by itself: its joint keeps a finger's breadth in from the crease
    plate = smax(F(.0085) - c, F(-.0640) - t, .010)
    d = seam(d, plate, .0022, .0040)
    # the side, broken once behind the ear, square to the crease
    d = seam(d, np.where((c < .0085) & (ax > .03), z - F(.0500) - y * F(.35), .05), .0022, .0040)
    # and pressed in a little ahead of that, as a panel is to stiffen it
    dent = smax(smax(c + F(.0110), z - F(.0400) - y * F(.35), .006), smax(F(-.0560) - z + y * F(.45), F(.0100) - band_region(p), .006), .006)
    d = cut(d, dent, .0016, .0016)
    for z0, y0 in ((-.0480, .0840), (.0600, .0850)):
        r = np.where(ax > .03, np.hypot(z - F(z0), y - F(y0)), .05)
        d = cut(d, r - F(.0032), .0016, .0005)
        d = smin(d, np.maximum(whole + F(.0004), r - F(.0020)), .0004)
    return smax(d, -(whole + F(.0060)), .0010)


def visor(detail=1.):
    """One sheet of glass, bent and not folded: laid out in rows, for a mirror shows every
    crease and every sliver there is. It lies in the form of the shell, whose folds are
    eased over some centimetres, and goes in under the lip that holds it."""
    def go():
        S, Y = np.linspace(-.166, .166, 167), np.linspace(-.114, .080, 98)
        u, h = np.meshgrid(S, Y, indexing='ij')
        turn = u.ravel() / .125
        at = lambda r, t, y: np.stack([r * np.sin(t), y, .012 - r * np.cos(t)], -1) * float(SCALE) + CENTRE
        lo, hi = np.full(u.size, .05), np.full(u.size, .22)
        for _ in range(24):
            mid = (lo + hi) / 2
            over = body(at(mid, turn, h.ravel()).astype(F)) > -.0008
            lo, hi = np.where(over, lo, mid), np.where(over, mid, hi)
        r = ((lo + hi) / 2).reshape(u.shape)
        for axis, soft in ((0, .0125 / (S[1] - S[0])), (1, .0085 / (Y[1] - Y[0]))):
            k = np.arange(-int(soft * 3), int(soft * 3) + 1)
            g = np.exp(-(k / soft)**2 / 2)
            # (carried on past its ends as it was going)
            pad = [(0, 0), (0, 0)]
            pad[axis] = (len(k) // 2,) * 2
            r = np.apply_along_axis(np.convolve, axis, np.pad(r, pad, mode='reflect', reflect_type='odd'), g / g.sum(), 'valid')
        p = at(r, u / .125, h)
        n = np.cross(np.gradient(p, axis=0), np.gradient(p, axis=1))
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        if (n[:, :, 2] * -1).mean() < 0:
            n = -n
        inside = (visor_region(at(r, u / .125, h).reshape(-1, 3).astype(F)) - F(.0012)).reshape(u.shape)
        look = lambda a, i, y: np.stack([np.interp(y, Y, a[i, :, k]) for k in range(3)], 1)
        v, nn, f, rows, last = [], [], [], 26, None
        for i in range(len(S)):
            d = inside[i]
            on = np.flatnonzero(d <= 0)
            if not len(on):
                continue
            a, b = on[0], on[-1]
            y0 = Y[a] - (Y[1] - Y[0]) * d[a] / min(d[a] - d[a - 1], -1e-9)
            y1 = Y[b] + (Y[1] - Y[0]) * -d[b] / max(d[b + 1] - d[b], 1e-9)
            y = y0 + (y1 - y0) * np.linspace(0, 1, rows)
            q, m = look(p, i, y), look(n, i, y)
            m /= np.linalg.norm(m, axis=1, keepdims=True)
            base = len(v) * (rows + 2)
            v.append(np.concatenate([q[:1] - m[:1] * .004, q, q[-1:] - m[-1:] * .004]))
            nn.append(np.concatenate([m[:1], m, m[-1:]]))
            if last is not None:
                for k in range(rows + 1):
                    f += [(last + k, last + k + 1, base + k), (last + k + 1, base + k + 1, base + k)]
            last = base
        v, nn, f = np.concatenate(v).astype(F), np.concatenate(nn).astype(F), np.array(f)
        g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        if (g * nn[f[:, 0]]).sum() < 0:
            f = f[:, ::-1]
        zero = np.zeros(len(v), F)
        return dict(v=v, f=f, n=nn, wear=zero, dirt=zero)
    r = crisp.kept('helmet-visor', go, inspect.getsource(visor), inspect.getsource(body), inspect.getsource(visor_region), str(VISOR))
    return dict(r, material='visor', bone='head', mirror=False, raw=0)


MADE['helmet-visor'] = visor


BLADE = [(.0310, -.1130), (.0510, -.1035), (.0970, -.0505), (.1390, -.0135), (.1390, -.0310), (.1040, -.0680), (.0600, -.1180), (.0340, -.1240)]


@part('helmet-band', 'petrol', (-.14, 1.58, -.18), (.14, 1.80, .16), 13000)
def band(p):
    q, ax, y, z = local(p)
    s, yy = wrapped(p)
    d = body(p) - F(.0014)
    d = cmax(d, band_region(p), .0022, .0008)
    # a blade along the jaw, from the breather up to the hinge
    d = raised(d, rounded(s, yy, BLADE, .0015), .0030, .0024, .0008)
    # the breather in the chin
    d = cut(d, breather_region(s, yy), .0060, .0007)
    # the hinge cover, stepped, its tail running back
    pod = rounded(z, y, [(-.0300, .0290), (-.0080, .0360), (.0560, .0300), (.0720, .0180), (.0360, .0080), (.0160, -.0180), (-.0060, -.0220), (-.0220, -.0060)], .002)
    pod = np.maximum(pod, F(.045) - ax)
    d = raised(d, pod, .0042, .0030, .0009)
    d = cut(d, np.maximum(np.hypot(z - .004, y - .008) - F(.0128), F(.045) - ax), .0034, .0008)
    d = cut(d, np.maximum(rounded(z, y, [(.0290, .0260), (.0540, .0240), (.0600, .0195), (.0330, .0165)], .0012), F(.045) - ax), .0026, .0006)
    # seams: down behind the hinge, and either side of the nape
    d = seam(d, np.where(z > -.03, path(z, y, [(.0160, -.0180), (.0300, -.0560), (.0300, -.2)]), .05), .0020, .0036)
    d = seam(d, np.where(z > .03, np.abs(ax - F(.0360)), .05), .0020, .0036)
    # a groove that goes with its upper edge
    d = seam(d, np.where((z > .012) & (ax > .038), band_region(p) + F(.0095), .05), .0016, .0014)
    return smax(d, -(body(p) + F(.0052)), .0010)


def breather_region(s, yy):
    return rounded(s, yy, [(-.2, -.1125), (.0180, -.1125), (.0235, -.1165), (.0190, -.1262), (-.2, -.1262)], .001)


@part('helmet-breather', 'titanium', (-.05, 1.58, -.19), (.05, 1.65, -.08), 1400, .0008)
def breather(p):
    s, yy = wrapped(p)
    fins = np.abs((s + F(.0021)) % F(.0042) - F(.0021)) - F(.0009)
    d = smax(body(p) + F(.0006), fins, .0006)
    return np.maximum(np.maximum(d, breather_region(s, yy) + F(.0002)), -(body(p) + F(.0050)))


@part('helmet-hinge', 'titanium', (.08, 1.70, -.02), (.16, 1.76, .04), 1300, .0007, mirror=True)
def hinge(p):
    q, ax, y, z = local(p)
    a, b = z - F(.004), y - F(.008)
    c = np.hypot(a, b)
    d = cmax(body(p) - F(.0050), c - F(.0112), .0010, .0004)
    d = cut(d, np.abs(c - F(.0078)) - F(.0008), .0016, .0004)
    d = cut(d, np.maximum(np.abs(a * .5 + b * .866) - F(.0012), c - F(.0058)), .0020, .0004)
    return np.maximum(np.maximum(d, F(.05) - q[:, 0]), -(body(p) + F(.002)))


@part('helmet-tab', 'orange', (.06, 1.72, .02), (.16, 1.77, .08), 500, .0007, mirror=True)
def tab(p):
    q, ax, y, z = local(p)
    d = cmax(body(p) - F(.0046), rounded(z, y, [(.0345, .0240), (.0530, .0225), (.0565, .0200), (.0365, .0180)], .0008), .0008, .0004)
    return np.maximum(np.maximum(d, F(.03) - q[:, 0]), -(body(p) - F(.001)))


@part('helmet-lamps', 'graphite', (-.05, 1.78, -.18), (.05, 1.84, -.08), 3600, .0008)
def lamps(p):
    s, yy = wrapped(p)
    d = cmax(body(p) - F(.0062), lamp_region(p), .0030, .0008)
    d = cut(d, lens(s, yy) - F(.0012), .0120, .0004)     # right through, or its floor would show in the glass
    d = cut(d, np.hypot(s, yy - F(.0868)) - F(.0062), .0050, .0006)
    d = seam(d, np.abs(s) - F(.0095), .0010, .0020)
    return np.maximum(d, -(body(p) + F(.0050)))


LENSES, LENS = ((.0125, .0200), (.0222, .0290)), (.0812, .0920)


def lens(s, yy):
    """Two lamps a side."""
    out = None
    for a, b in LENSES:
        d = rounded(s, yy, [(a, LENS[0]), (b, LENS[0]), (b, LENS[1]), (a, LENS[1])], .0010)
        out = d if out is None else np.minimum(out, d)
    return out


def lamp(detail=1.):
    """Laid out point by point, a millimetre under the rim of its opening: glass has no seam to show."""
    def go():
        v, f = [], []
        # a skirt goes down round each
        steps = lambda a, b, n: np.array([a, *np.linspace(a, b, n), b])
        for a, b in LENSES:
            u, h = np.meshgrid(steps(a - .0006, b + .0006, 7), steps(LENS[0] - .0006, LENS[1] + .0006, 9), indexing='ij')
            deep = np.zeros(u.shape)
            deep[[0, -1]] = deep[:, [0, -1]] = 1
            lo, hi, turn = np.full(u.size, .05), np.full(u.size, .22), u.ravel() / .125
            at = lambda r: (np.stack([r * np.sin(turn), h.ravel(), .012 - r * np.cos(turn)], 1) * SCALE + CENTRE).astype(F)
            to = np.where(deep.ravel() > 0, .0005, .0054)
            for _ in range(24):
                mid = (lo + hi) / 2
                over = body(at(mid)) > to
                lo, hi = np.where(over, lo, mid), np.where(over, mid, hi)
            base, (m, n) = len(v), u.shape
            v += list(at((lo + hi) / 2))
            for i in range(m - 1):
                for k in range(n - 1):
                    q = base + i * n + k
                    f += [(q, q + 1, q + n), (q + 1, q + n + 1, q + n)]
        v, f = np.array(v, F), np.array(f)
        n = field.normals(body, v)
        g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        if (g * n[f[:, 0]]).sum() < 0:
            f = f[:, ::-1]
        zero = np.zeros(len(v), F)
        return dict(v=v, f=f, n=n, wear=zero, dirt=zero)
    r = crisp.kept('helmet-lamp', go, inspect.getsource(lamp), str((LENSES, LENS)))
    return make.mirrored(dict(r, material='lamp', bone='head', mirror=True, raw=0))


MADE['helmet-lamp'] = lamp


@part('helmet-eye', 'visor', (-.012, 1.79, -.18), (.012, 1.83, -.10), 400, .0006)
def eye(p):
    s, yy = wrapped(p)
    r = np.hypot(s, yy - F(.0868))
    d = np.maximum(body(p) - F(.0036) + r * r * F(28), r - F(.0053))
    return np.maximum(d, -(body(p) - F(.0005)))


def along_crown(p):
    q, ax, y, z = local(p)
    return ax, crown(p)[1], z


@part('helmet-rail', 'graphite', (-.045, 1.66, -.12), (.045, 1.88, .18), 6500, .0009)
def rail(p):
    """The floor of the channel, and what stands in it: a rail over the crown, and behind
    it the housing that scrubs the air."""
    ax, t, z = along_crown(p)
    whole = body(p)
    d = cmax(whole + F(.0030), channel_region(p), .0014, .0006)
    tee = rounded(t, ax, [(-.0700, -.2), (-.0700, .0050), (-.0640, .0075), (.0820, .0075), (.0880, .0050), (.0880, -.2)], .001)
    d = raised(d, tee, .0052, .0016, .0006)
    k = (t + F(.0030)) / F(.0120)
    slots = np.maximum(np.maximum(np.abs(k - np.round(k)) * F(.0120) - F(.0026), tee - F(.0008)), np.abs(t - F(.009)) - F(.0680))
    d = cut(d, slots, .0018, .0005)
    pod = rounded(t, ax, HOUSING, .003)
    d = raised(d, pod, .0092, .0040, .0010)
    for n in range(5):
        at = F(.1300 + .0092 * n)
        d = cut(d, np.maximum(np.abs(t - at) - F(.0022), ax - F(.0165 - .0006 * n)), .0080, .0006)
    d = seam(d, np.where(ax < .03, t - F(.1825), .05), .0014, .0020)
    return np.maximum(d, -(whole + F(.0062)))


HOUSING = [(.1080, -.2), (.1080, .0150), (.1180, .0215), (.1880, .0200), (.2010, .0130), (.2010, -.2)]


@part('helmet-beacon', 'orange', (-.02, 1.70, .09), (.02, 1.76, .17), 500, .0006)
def beacon(p):
    """What is pulled to have the helmet off."""
    ax, t, z = along_crown(p)
    d = cmax(body(p) - F(.0138), rounded(t, ax, [(.1862, -.2), (.1862, .0085), (.1945, .0070), (.1945, -.2)], .0008), .0008, .0004)
    return np.maximum(d, -(body(p) - F(.0080)))


@part('helmet-seal', 'rubber', (-.11, 1.535, -.11), (.11, 1.65, .11), 3600, .0010)
def seal(p):
    """The ball that turns in the collar's ring, whichever way the head goes."""
    q = p - PIVOT
    r = np.linalg.norm(q, axis=1)
    a = np.arccos(np.clip(-q[:, 1] / np.maximum(r, 1e-6), -1, 1)) * F(.087)
    rib = F(.0010) * np.cos(a * F(2 * np.pi / .0095))
    d = r - F(.0870) - rib
    d = np.maximum(d, F(.0800) - r)
    return np.maximum(d, q[:, 1] - F(-.022))
