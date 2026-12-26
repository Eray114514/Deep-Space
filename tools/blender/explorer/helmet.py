"""The helmet: long folded planes from brow to nape, a kite of dark visor, and
one band of second shell running from the chin round to the back."""
from field import *

PARTS = {}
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


def body(p):
    """The whole form before anything is cut into it."""
    q, ax, y, z = local(p)
    s = np.stack([ax, y, z], 1)
    top = facets(s, [
        ((.10, .992, -.075), .1300),
        ((.0, .803, -.596), .1400),
        ((.42, .70, -.58), .1452),
        ((.734, .680, .02), .1220, .009),
        ((.52, .60, .61), .1395, .008),
        ((.0, .756, .655), .1420),
    ], .006, .22)
    side = facets(s, [
        ((.998, .05, .0), .1200),
        ((.832, .0, .555), .1322, .009),
        ((.0, -.11, .994), .1268, .008),
        ((.60, -.30, .742), .1285, .008),
        ((.0, -.339, .941), .1250, .008),
        ((.916, -.401, .02), .1212, .008),
    ], .007, .18)
    face = facets(s, [
        ((.0, .092, -.9957), .1536),
        ((.693, .07, -.717), .1372, .007),
        ((.946, .0, -.324), .1216, .010),
        ((.0, -.456, -.889), .1587, .006),
        ((.55, -.42, -.72), .1498, .007),
    ], .007, .12)
    d = smax(top, side, .007)
    d = smax(d, face, .006)
    return smax(d, plane(s, (0, -.993, .115), .1085), .005)


# Outlines on the unrolled shell (s, y) --------------------------------------
VISOR = [(-.2, .064), (0, .064), (.044, .064), (.096, .049), (.146, .031), (.133, .002), (.0885, -.038), (.042, -.090), (.023, -.0985), (0, -.0985), (-.2, -.0985)]
BAND = [(-.2, -.1055), (0, -.1055), (.0265, -.1055), (.0475, -.0960), (.0945, -.0420), (.1400, -.0010), (.1555, .0330), (.1780, .0500), (.3050, .0330), (.42, .0290), (.42, -.4), (-.2, -.4)]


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


def rail_region(p):
    q, ax, y, z = local(p)
    return np.maximum(np.maximum(ax - F(.0125) - .006 * ramp(.0, .10, z), np.abs(z - F(.026)) - F(.0880)), -y)


@part('helmet-core', 'graphite', (-.14, 1.58, -.18), (.14, 1.88, .16), 4500, .0012)
def core(p):
    q, ax, y, z = local(p)
    d = body(p) + F(.0050)
    lip = np.abs(visor_region(p) - F(.0030)) - F(.0019)
    d = smin(d, np.maximum(d - F(.0046), lip), .0015)
    # hollow below, where the seal turns
    ball = np.linalg.norm(p - PIVOT, axis=1) - F(.0900)
    return smax(d, -np.maximum(ball, y + F(.060)), .002)


@part('helmet-shell', 'pearl', (-.14, 1.58, -.18), (.14, 1.88, .16), 13000)
def shell(p):
    q, ax, y, z = local(p)
    s, yy = wrapped(p)
    d = body(p)
    d = cut(d, visor_region(p) - F(.0052), .03, .0012)
    d = cut(d, band_region(p) - F(.0011), .03, .0012)
    d = cut(d, lamp_region(p) - F(.0010), .0060, .0009)
    d = cut(d, rail_region(p) - F(.0010), .0050, .0009)
    # three seams: across behind the brow, and one down either flank
    d = seam(d, path(z, y, [(-.0660, .20), (-.0660, .118), (-.0480, .085), (-.0480, .030)]), .0020, .0036)
    flank = path(z, y, [(-.0480, .085), (.0640, .092), (.0900, .070), (.0900, .020)])
    d = seam(d, np.where(ax > .03, flank, .05), .0020, .0036)
    for z0, y0 in ((-.0570, .0560), (.0790, .0580), (-.0400, .0950)):
        c = np.where(ax > .03, np.hypot(z - F(z0), y - F(y0)), .05)
        d = cut(d, c - F(.0034), .0016, .0005)
        d = smin(d, np.maximum(body(p) + F(.0004), c - F(.0022)), .0004)
    return smax(d, -(body(p) + F(.0060)), .0010)


@part('helmet-visor', 'visor', (-.14, 1.60, -.18), (.14, 1.80, .04), 6000)
def visor(p):
    d = body(p) + F(.0008)
    d = cmax(d, visor_region(p), .0022, .0008)
    return smax(d, -(body(p) + F(.0048)), .0008)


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
    # seams, and the exhaust behind
    d = seam(d, np.where(z > -.03, path(z, y, [(.0160, -.0180), (.0300, -.0560), (.0300, -.2)]), .05), .0020, .0036)
    d = seam(d, np.where(z > .03, np.abs(ax - F(.0330)), .05), .0020, .0036)
    for k in range(4):
        yk = F(.008 - .0125 * k)
        w = F(.0230 - .0012 * k)
        d = cut(d, np.maximum(np.maximum(np.abs(y - yk) - F(.0026), ax - w), F(.05) - z), .0060, .0007)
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
    d = cut(d, lens(s, yy) - F(.0010), .0046, .0006)
    d = cut(d, np.hypot(s, yy - F(.0868)) - F(.0062), .0050, .0006)
    d = seam(d, np.abs(s) - F(.0095), .0010, .0020)
    return np.maximum(d, -(body(p) + F(.0050)))


def lens(s, yy):
    """Two lamps a side."""
    out = None
    for a, b in ((.0125, .0200), (.0222, .0290)):
        d = rounded(s, yy, [(a, .0812), (b, .0812), (b, .0920), (a, .0920)], .0010)
        out = d if out is None else np.minimum(out, d)
    return out


@part('helmet-lamp', 'lamp', (-.05, 1.78, -.18), (.05, 1.84, -.08), 1000, .0006)
def lamp(p):
    s, yy = wrapped(p)
    return np.maximum(cmax(body(p) - F(.0044), lens(s, yy) + F(.0002), .0006, .0003), -(body(p) - F(.0002)))


@part('helmet-eye', 'visor', (-.012, 1.79, -.18), (.012, 1.83, -.10), 400, .0006)
def eye(p):
    s, yy = wrapped(p)
    r = np.hypot(s, yy - F(.0868))
    d = np.maximum(body(p) - F(.0036) + r * r * F(28), r - F(.0053))
    return np.maximum(d, -(body(p) - F(.0005)))


@part('helmet-rail', 'graphite', (-.04, 1.78, -.08), (.04, 1.88, .14), 3600, .0009)
def rail(p):
    """A mounting rail along the crown."""
    q, ax, y, z = local(p)
    d = cmax(body(p) - F(.0030), rail_region(p), .0022, .0007)
    tee = np.maximum(ax - F(.0065), np.abs(z - F(.026)) - F(.0720))
    d = raised(d, tee, .0040, .0016, .0006)
    k = (z + F(.046)) / F(.0120)
    slots = np.maximum(np.maximum(np.abs(k - np.round(k)) * F(.0120) - F(.0030), tee - F(.0006)), np.abs(z - F(.026)) - F(.0640))
    d = cut(d, slots, .0034, .0006)
    return np.maximum(d, -(body(p) + F(.0046)))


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
