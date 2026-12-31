"""What is worn on the trunk: collar, breastplate, harness, pack and belt."""
import inspect
from field import *
import crisp, make
from soma import soma, trunk, mirrored, curve

PARTS, MADE = {}, {}


def part(name, material, lo, hi, tris, h=.0014, mirror=False, bone='chest'):
    def keep(fn):
        PARTS[name] = dict(fn=fn, material=material, lo=lo, hi=hi, tris=tris, h=h, bone=bone, mirror=mirror)
        return fn
    return keep


def split(p):
    return np.abs(p[:, 0]), p[:, 1], p[:, 2]


# Breast -------------------------------------------------------------------
def breast(p):
    """One hard plate, folded down the middle like a prow and close to the ribs."""
    ax, y, z = split(p)
    s = np.stack([ax, y - F(1.360), z], 1)
    return facets(s, [
        ((.24, .00, -.971), .1370, .006),
        ((.18, .46, -.87), .1452, .007),
        ((.22, -.24, -.945), .1590, .007),
        ((.80, .04, -.60), .1725, .009),
        ((.985, .02, -.17), .1900, .012),
    ], .007, .10)


def sided(p):
    """Which way is the wearer's right matters here: the two sides differ."""
    return p[:, 0], np.abs(p[:, 0]), p[:, 1], p[:, 2]


PLATE = [(-.4, 1.4460), (.0300, 1.4460), (.0560, 1.4660), (.1280, 1.4640), (.1630, 1.4320), (.1720, 1.3760), (.1560, 1.3140), (.1240, 1.2560), (.0620, 1.2440), (-.4, 1.2440)]
GUARD = [(-.4, 1.2620), (.0600, 1.2620), (.1220, 1.2740), (.1520, 1.3240), (.1700, 1.3240), (.1700, 1.2680), (.1480, 1.2040), (.1020, 1.1700), (.0420, 1.1580), (-.4, 1.1580)]
PANEL = [(.0220, 1.2980), (.0220, 1.3960), (.0320, 1.4070), (.1080, 1.4070), (.1250, 1.3900), (.1190, 1.3180), (.1010, 1.2980)]
SCREEN = [(.0330, 1.3400), (.0330, 1.3930), (.0380, 1.3980), (.1010, 1.3980), (.1080, 1.3910), (.1050, 1.3480), (.0970, 1.3400)]
PORTS_AT = ((.0560, 1.3580), (.1010, 1.3580))


def panel_region(p):
    x, ax, y, z = sided(p)
    return np.maximum(rounded(-x, y, PANEL, .002), x)


def dock_region(p):
    x, ax, y, z = sided(p)
    return np.maximum(rounded(x, y, [(.0260, 1.3180), (.0260, 1.3880), (.0360, 1.3980), (.1200, 1.3980), (.1310, 1.3860), (.1230, 1.3340), (.1080, 1.3180)], .002), -x)


@part('chest-plate', 'pearl', (-.21, 1.22, -.2), (.21, 1.49, .06), 13000, .0011)
def plate(p):
    x, ax, y, z = sided(p)
    d = breast(p) - F(.0020)
    d = cmax(d, rounded(ax, y, PLATE, .003), .0042, .0010)
    # the closure runs down off the centre, and one seam crosses it
    d = seam(d, path(x, y, [(.0120, 1.6), (.0120, 1.4180), (-.0080, 1.3980), (-.0080, 1.1)]), .0022, .0044)
    d = seam(d, np.where(x < 0, path(-x, y, [(.0080, 1.4180), (.1330, 1.4180), (.1500, 1.4000), (.3, 1.4000)]), path(x, y, [(.0120, 1.4180), (.1330, 1.4180), (.1500, 1.4000), (.3, 1.4000)])), .0022, .0044)
    d = seam(d, path(x, y, [(-.0080, 1.2820), (.1120, 1.2820), (.1380, 1.3140), (.3, 1.3140)]), .0022, .0044)
    d = cut(d, panel_region(p) - F(.0012), .0060, .0010)
    d = cut(d, dock_region(p), .0046, .0014)
    for x0, y0 in ((.0300, 1.4320), (.1480, 1.4240), (.1480, 1.3300), (.0250, 1.2580), (.1080, 1.2660)):
        c = np.hypot(ax - F(x0), y - F(y0))
        d = cut(d, c - F(.0040), .0018, .0006)
        d = smin(d, np.maximum(breast(p) - F(.0014), c - F(.0026)), .0004)
    # vents low on the flank
    for k in range(3):
        d = cut(d, np.maximum(rounded(-x - (y - 1.28) * .5, y, [(.0900 + .0110 * k, 1.2600), (.0945 + .0110 * k, 1.2600), (.0945 + .0110 * k, 1.2800), (.0900 + .0110 * k, 1.2800)], .0012), x), .0050, .0007)
    return smax(d, -(breast(p) + F(.0060)), .001)


@part('chest-guard', 'petrol', (-.21, 1.13, -.2), (.21, 1.35, .06), 6500, .0012)
def guard(p):
    x, ax, y, z = sided(p)
    d = breast(p) + F(.0052)
    d = cmax(d, rounded(ax, y, GUARD, .003), .0034, .0010)
    d = seam(d, path(ax, y, [(-.4, 1.2120), (.0560, 1.2120), (.0960, 1.2300), (.3, 1.2420)]), .0024, .0044)
    d = cut(d, rounded(ax, y, [(-.4, 1.1760), (.0240, 1.1760), (.0300, 1.1820), (.0300, 1.1960), (-.4, 1.1960)], .0015), .0024, .0010)
    return smax(d, -(breast(p) + F(.0115)), .001)


# seen from the side, (z, y): behind the ribs the frame draws in to a strap that ends under the pack
WING = [(-.3, 1.10), (-.3, 1.52), (-.0500, 1.52), (-.0180, 1.4120), (.0220, 1.3480), (.1500, 1.3300), (.1500, 1.2760), (.0260, 1.2620), (-.0240, 1.2060), (-.0560, 1.10)]


@part('chest-core', 'graphite', (-.21, 1.13, -.2), (.21, 1.49, .12), 5600, .0014)
def chest_core(p):
    """The padded frame the plates bolt to."""
    x, ax, y, z = sided(p)
    outline = rounded(ax, y, [(-.4, 1.4440), (.0300, 1.4440), (.0560, 1.4700), (.1320, 1.4700), (.1720, 1.4360), (.1840, 1.3700), (.1820, 1.2600), (.1540, 1.1960), (.1040, 1.1640), (.0420, 1.1520), (-.4, 1.1520)], .004)
    d = cmax(breast(p) + F(.0105), outline, .003, .001)
    over, wing = soma(p), rounded(z, y, WING, .010)
    # flat behind the plates; past them it lies as close as the cloth lets it
    d = smax(d, over - F(.0125) - F(.0500) * ramp(-.0060, -.0560, z), .006)
    d = cmax(d, wing, .0030, .0012)
    return smax(d, -(over - F(.0010)), .001)


@part('chest-panel', 'graphite', (-.14, 1.28, -.2), (0, 1.42, -.06), 5200, .0009)
def panel(p):
    """The controls, on the wearer's left where the right hand falls."""
    x, ax, y, z = sided(p)
    d = breast(p) - F(.0130) - .0040 * ramp(1.32, 1.40, y)
    d = cmax(d, panel_region(p), .0040, .0010)
    d = cut(d, np.maximum(rounded(-x, y, SCREEN, .0015), x), .0030, .0008)
    for k in range(4):
        w = np.maximum(np.abs(-x - F(.0385 + .0125 * k)) - F(.0046), np.abs(y - F(1.3175)) - F(.0064))
        d = cut(d, w - F(.0010), .0022, .0005)
        d = smin(d, cmax(d - F(.0018 + .0022), w, .0008, .0004), .0003)
    c = np.hypot(-x - F(.0965), y - F(1.3180))
    d = cut(d, c - F(.0108), .0026, .0006)
    return np.maximum(d, -(breast(p) + F(.0050)))


@part('chest-knob', 'titanium', (-.115, 1.30, -.2), (-.08, 1.335, -.08), 1300, .0007)
def knob(p):
    x, ax, y, z = sided(p)
    a, b = -x - F(.0965), y - F(1.3180)
    c = np.hypot(a, b)
    g = np.arctan2(b, a) / F(np.pi / 9)
    d = cmax(breast(p) - F(.0215), c - F(.0088) + F(.0006) * np.cos(g * F(np.pi) * 2), .0010, .0004)
    d = cut(d, np.maximum(np.abs(a) - F(.0009), F(.0020) - b), .0012, .0004)
    return np.maximum(d, -(breast(p) - F(.0100)))


@part('chest-screen', 'screen', (-.115, 1.33, -.2), (-.02, 1.41, -.08), 500, .0009)
def chest_screen(p):
    x, ax, y, z = sided(p)
    lift = breast(p) - .0040 * ramp(1.32, 1.40, y)
    d = np.maximum(lift - F(.0118), rounded(-x, y, SCREEN, .0015) - F(.0004))
    return np.maximum(np.maximum(d, -(lift - F(.0090))), x)


def port_frame(x0, y0):
    n = unit((.24, 0, -.971))
    z = np.linspace(-.25, 0, 1200, dtype=F)
    q = np.stack([np.full(1200, x0, F), np.full(1200, y0, F), z], 1)
    return Frame((x0, y0, float(z[np.argmax(breast(q) < 0)]) + .0030), n)


DOCKS = [port_frame(*a) for a in PORTS_AT]


@part('chest-ports', 'titanium', (.03, 1.33, -.2), (.13, 1.39, -.08), 4200, .0007)
def ports(p):
    out = None
    for k, fr in enumerate(DOCKS):
        q = fr.to(p)
        r, y = np.hypot(q[:, 0], q[:, 2]), q[:, 1]
        a = np.arctan2(q[:, 2], q[:, 0])
        d = cmax(np.abs(y - F(.003)) - F(.0070), r - F(.0180), .0014, .0005)
        g = a / F(np.pi / 4)
        d = cut(d, np.maximum(np.abs(g - np.round(g)) * F(np.pi / 4) * r - F(.0017), F(.0140) - r), .0030, .0004)
        if k == 0:
            d = smin(d, cmax(np.abs(y - F(.012)) - F(.0100), r - F(.0118), .0012, .0004), .0010)
            d = seam(d, y - F(.0160), .0014, .0012, .0003)
        else:
            d = cut(d, r - F(.0112), .0050, .0005)
            d = smin(d, cmax(y - F(.0085), r - F(.0100), .0012, .0004), .0004)
            d = cut(d, np.maximum(np.abs(q[:, 0]) - F(.0016), r - F(.0085)), .0024, .0004)
        out = d if out is None else np.minimum(out, d)
    return out


@part('chest-pull', 'orange', (.03, 1.29, -.2), (.12, 1.35, -.08), 900, .0008)
def pull(p):
    """The master release under the ports."""
    x, ax, y, z = sided(p)
    d = breast(p) - F(.0050)
    d = cmax(d, rounded(x, y, [(.0400, 1.3240), (.0940, 1.3240), (.0980, 1.3275), (.0940, 1.3310), (.0400, 1.3310), (.0360, 1.3275)], .0010), .0016, .0005)
    d = cut(d, np.maximum(np.abs(y - F(1.3275)) - F(.0010), np.abs(x - F(.067)) - F(.020)), .0012, .0004)
    return np.maximum(d, -(breast(p) + F(.003)))


@part('zip', 'rubber', (-.06, 1.01, -.15), (.06, 1.19, -.07), 2600, .0011, bone='waist')
def zip_tape(p):
    """The airtight closure: a tape welded to the cloth, a lip each side of the teeth."""
    x, ax, y, z = sided(p)
    u = np.abs(x + F(.0080))
    g = soma(p) - F(.0045)
    d = cmax(np.abs(g) - F(.0026), np.maximum(u - F(.0190), np.abs(y - F(1.100)) - F(.080)), .0016, .0007)
    d = smin(d, np.maximum(np.hypot(u - F(.0072), g - F(.0026)) - F(.0026), np.abs(y - F(1.100)) - F(.080)), .0012)
    return np.maximum(d, z + F(.03))


@part('zip-teeth', 'titanium', (-.03, 1.01, -.15), (.02, 1.19, -.07), 3600, .0008, bone='waist')
def zip_teeth(p):
    x, ax, y, z = sided(p)
    u = x + F(.0080)
    g = soma(p) - F(.0078)
    k = y / F(.0046)
    d = np.maximum(np.maximum(np.abs(g) - F(.0014), np.abs(u) - F(.0040)), np.abs(k - np.round(k)) * F(.0046) - F(.0013))
    d = np.maximum(d, np.abs(y - F(1.104)) - F(.072))
    # the slider, at the bottom where it is run home
    v = y - F(1.0400)
    s = cmax(np.abs(g - F(.0016)) - F(.0034), rounded(np.abs(u), v, [(-.2, -.0110), (.0056, -.0110), (.0078, .0060), (.0050, .0110), (-.2, .0110)], .0012), .0012, .0004)
    s = smin(s, np.maximum(np.maximum(np.abs(g - F(.0058)) - F(.0011), np.abs(np.hypot(u, np.maximum(np.abs(v + F(.0150)) - F(.0070), 0)) - F(.0042)) - F(.0011)), v - F(.002)), .0006)
    return np.maximum(np.minimum(d, s), z + F(.03))


@part('cinch', 'webbing', (.04, 1.02, -.13), (.20, 1.16, .16), 2900, .0012, mirror=True, bone='waist')
def cinch(p):
    """A tape each side that takes in the waist, from in under the pack."""
    ax, y, z = split(p)
    t = y - F(1.0850) - z * F(.22)
    d = cmax(np.abs(soma(p) - F(.0062)) - F(.0020), np.abs(t) - F(.0095), .0009, .0005)
    d = np.maximum(d, np.abs(z - F(.040)) - F(.120))
    return np.maximum(d, F(.05) - ax)


@part('cinch-buckle', 'titanium', (.10, 1.04, -.08), (.20, 1.13, .03), 1500, .0008, mirror=True, bone='waist')
def cinch_buckle(p):
    ax, y, z = split(p)
    t = y - F(1.0850) - z * F(.22)
    w = z + F(.030)
    g = soma(p) - F(.0088)
    ladder = np.abs(np.maximum(np.abs(t) - F(.0120), np.abs(w) - F(.0130))) - F(.0020)
    bar = np.maximum(np.abs(w - F(.002)) - F(.0018), np.abs(t) - F(.0120))
    return np.maximum(cmax(np.abs(g) - F(.0020), np.minimum(ladder, bar), .0008, .0004), F(.05) - ax)


@part('braces', 'webbing', (.03, 1.0, -.16), (.12, 1.20, -.04), 2600, .0012, mirror=True, bone='waist')
def braces(p):
    """Straps from the guard down to the belt."""
    ax, y, z = split(p)
    x0 = F(.0780) + (y - F(1.10)) * F(.10)
    d = cmax(np.abs(soma(p) - F(.0080)) - F(.0022), np.abs(ax - x0) - F(.0165), .0010, .0006)
    d = seam(d, np.abs(ax - x0) - F(.0125), .0010, .0008, .0005)
    d = np.maximum(d, np.abs(y - F(1.0950)) - F(.0950))
    return np.maximum(d, z + F(.03))


@part('brace-buckles', 'graphite', (.03, 1.06, -.16), (.12, 1.13, -.06), 2600, .0009, mirror=True, bone='waist')
def brace_buckles(p):
    ax, y, z = split(p)
    x0 = F(.0780) + (y - F(1.10)) * F(.10)
    u, v = ax - x0, y - F(1.0950)
    g = soma(p) - F(.0120)
    d = cmax(np.abs(g) - F(.0042), rounded(u, v, [(-.0200, -.0150), (.0200, -.0150), (.0225, -.0100), (.0225, .0120), (.0180, .0190), (-.0180, .0190), (-.0225, .0120), (-.0225, -.0100)], .002), .0018, .0006)
    d = cut(d, np.maximum(np.abs(u) - F(.0130), np.abs(v - F(.0085)) - F(.0030)), .0040, .0006)
    d = cut(d, np.maximum(np.abs(u) - F(.0130), np.abs(v + F(.0075)) - F(.0022)), .0030, .0006)
    return np.maximum(d, z + F(.03))


# Collar --------------------------------------------------------------------
def ringed(p, y0, rx, rz, zc=.010, tilt=.10):
    """Round the neck: how far out, and how high above a ring leaning forward."""
    q = np.hypot(p[:, 0] * F(rz / rx), p[:, 2] - F(zc)) - F(rz)
    return q, p[:, 1] - F(y0) - F(tilt) * (p[:, 2] - F(zc))


def collar_form(p):
    ax, y, z = split(p)
    q, h = ringed(p, 1.5460, .1015, .1005, .015, .10)
    # leans outward, stands highest behind, dips for the chin
    out = q - F(.06) * h - F(.06) * np.maximum(h, 0) * ramp(-.06, .03, z) + F(.55) * np.maximum(-h - F(.012), 0) * ramp(-.01, .06, z)
    top = F(.0145) + .0130 * ramp(-.050, .055, z) - .002 * ramp(-.03, -.085, z)
    d = np.maximum(np.abs(out) - F(.0052), -h - F(.030) - .02 * ramp(.06, .13, ax) - .034 * ramp(.03, .09, z))
    d = cmax(d, h - top, .0035, .0010)
    # its broad facets
    d = smax(d, plane(np.stack([ax, z - F(.016)], 1), (.80, -.60), .1050), .008)
    d = smax(d, plane(np.stack([ax, z - F(.020)], 1), (.80, .60), .1085 + .04 * np.maximum(h, 0)), .008)
    d = seam(d, z - F(.030) + ax * .25, .0022, .0045)
    d = seam(d, z + F(.052) + ax * .15, .0022, .0045)
    return d, h - F(.0030) + F(.10) * np.maximum(F(.02) - z, 0), out


@part('collar', 'pearl', (-.17, 1.43, -.15), (.17, 1.65, .18), 9000, .0011)
def collar(p):
    """One ring of shell round the neck."""
    d, h, out = collar_form(p)
    d = cmax(d, F(-.0090) - h, .0024, .0008)
    return seam(d, h - F(.0020) - .004 * ramp(.02, .10, p[:, 2]), .0014, .0012, .0005)


@part('collar-base', 'graphite', (-.17, 1.43, -.15), (.17, 1.62, .18), 5000, .0012)
def collar_base(p):
    """And the seat it stands on, down to the harness."""
    d, h, out = collar_form(p)
    d = smax(d + F(.0020), h + F(.0065), .0010)
    return seam(d, h + F(.0170), .0020, .0020)


@part('collar-inner', 'rubber', (-.14, 1.47, -.13), (.14, 1.59, .15), 3500, .0014)
def inner(p):
    """The gasketed shoulder of the neck, under the ring."""
    q, h = ringed(p, 1.5330, .0920, .0920, .012, .05)
    # bellows, so that it gives when the head goes down
    d = np.maximum(q - F(.0016) * np.cos(h * F(2 * np.pi / .0092)), np.abs(h - F(.001)) - F(.030)) * F(.8)
    lip = np.hypot(q + F(.004), h - F(.026)) - F(.0062)
    return smin(d, lip, .004)


@part('neck-ring', 'titanium', (-.11, 1.535, -.105), (.11, 1.58, .125), 6000, .0008)
def ring(p):
    q, h = ringed(p, 1.5560, .0860, .0860, .012, .05)
    d = cmax(np.abs(q) - F(.0070), np.abs(h) - F(.0075), .0022, .0006)
    a = np.arctan2(p[:, 0], -(p[:, 2] - F(.010)))
    k = a / F(2 * np.pi / 14)
    notch = np.maximum(np.abs(k - np.round(k)) * F(2 * np.pi / 14 * .080) - F(.0055), np.abs(h) - F(.0028))
    d = cut(d, notch, .0022, .0006)
    return seam(d, h - F(.0042), .0011, .0016, .0004)


# Pack ----------------------------------------------------------------------
# It is made as the helmet is: a back that goes down in one line, deepest at the shoulder
# blades and drawn in to the waist, and two flanks that lean in to it. An engine is let
# into either flank; a dark channel goes down the middle, under the one in the helmet.
FORM = [                            # height, how far back, half its width
    (1.070, .150, .056), (1.110, .168, .062), (1.170, .192, .074), (1.240, .213, .089), (1.310, .226, .102),
    (1.370, .229, .108), (1.420, .221, .107), (1.455, .204, .100), (1.480, .180, .090), (1.500, .150, .080)]
ENGINE = [(.1180, 1.4200, .1400), (.0920, 1.1050, .1500)]        # the axis of the right one, top and mouth
BORE = .0400


def pack_sides(p):
    ax, y, z = split(p)
    deep, wide = curve(FORM, y)
    slope = (curve(FORM, y + F(.002))[0] - deep) / F(.002)
    back = (z - deep + F(3.0) * ax * ax) / np.sqrt(1 + slope * slope + (F(6.0) * ax)**2)
    return back, (ax - wide + F(.42) * (z - F(.170))) / F(1.085)


def pack(p):
    back, flank = pack_sides(p)
    d = smax(back, flank, .006)
    d = smax(d, p[:, 1] - F(1.486), .014)
    d = smax(d, F(1.092) - p[:, 1], .012)
    return smax(d, F(.080) - p[:, 2], .008)


def engine_axis(p):
    """Out from the engine's axis, and down along it from its top."""
    a, b = V(*ENGINE[0]), V(*ENGINE[1])
    s = mirrored(p)
    n = unit(b - a)
    t = (s - a) @ n
    return np.linalg.norm(s - a - t[:, None] * n, axis=1), t


LONG = float(np.linalg.norm(np.subtract(*ENGINE)))
KEEL = [(-.2, 1.4660), (.0150, 1.4660), (.0215, 1.4560), (.0215, 1.4200), (.0330, 1.4020), (.0330, 1.2960), (.0215, 1.2780), (.0170, 1.1500), (.0110, 1.1360), (-.2, 1.1360)]
CHEVRON = [(-.2, 1.2560), (.0215, 1.2560), (.0330, 1.2640), (.1200, 1.3080), (.2, 1.3300), (.2, 1.0), (-.2, 1.0)]


def keel(p):
    ax, y, z = split(p)
    return np.maximum(rounded(ax, y, KEEL, .003), F(.14) - z)


@part('pack-frame', 'graphite', (-.16, 1.08, .06), (.16, 1.52, .25), 8000, .0016)
def frame(p):
    ax, y, z = split(p)
    d = pack(p) + F(.0070)
    # the padded back against the wearer, up to the shoulders
    d = smin(d, np.maximum(np.abs(soma(p) - F(.004)) - F(.006), np.maximum(rounded(ax, y, [(-.2, 1.12), (.10, 1.12), (.125, 1.20), (.118, 1.45), (.10, 1.49), (-.2, 1.49)], .02), F(.02) - z)), .008)
    # the cradles the engines lie in
    r, t = engine_axis(p)
    cradle = np.maximum(r - F(BORE + .0035), np.minimum(np.abs(t - F(.070)), np.abs(t - F(.232))) - F(.0110))
    return smin(d, cradle, .003)


@part('pack-cover', 'pearl', (-.15, 1.24, .08), (.15, 1.51, .25), 12000, .0012)
def cover(p):
    """The two shells over the shoulder blades."""
    ax, y, z = split(p)
    whole = pack(p)
    back, flank = pack_sides(p)
    r, t = engine_axis(p)
    lower = rounded(ax, y, CHEVRON, .003)
    d = whole - F(.0030)
    d = cut(d, keel(p) - F(.0012), .05, .0016)
    d = cut(d, np.maximum(lower - F(.0014), F(.10) - z), .05, .0016)
    d = cut(d, np.maximum(r - F(BORE + .0030) - .0052 * ramp(.080, .070, t), F(-.0240) - t), .09, .0016)
    # a joint inside the crease, and a pressed field on the back between it and the keel
    d = seam(d, np.where(y < 1.462, back - flank - F(.0080), .05), .0020, .0040)
    field_ = smax(smax(F(.0240) - (back - flank), F(.0090) - keel(p), .005), smax(F(.0120) - lower, y - F(1.4380), .005), .005)
    d = cut(d, field_, .0022, .0018)
    for x0, y0 in ((.0520, 1.4500), (.0880, 1.3180), (.0440, 1.2920)):
        c = np.where(z > .16, np.hypot(ax - F(x0), y - F(y0)), .05)
        d = cut(d, c - F(.0034), .0018, .0005)
        d = smin(d, np.maximum(whole - F(.0024), c - F(.0022)), .0004)
    d = np.maximum(d, F(.105) - z)
    return np.maximum(d, -(whole + F(.0060)))


@part('pack-side', 'petrol', (-.13, 1.08, .08), (.13, 1.35, .25), 9000, .0012)
def side(p):
    """The lower shell, folded in to the waist."""
    ax, y, z = split(p)
    whole = pack(p)
    back, flank = pack_sides(p)
    r, t = engine_axis(p)
    lower = rounded(ax, y, CHEVRON, .003)
    d = cmax(whole - F(.0010), lower, .0030, .0010)
    d = cut(d, keel(p) - F(.0012), .05, .0014)
    d = cut(d, r - F(BORE + .0030), .09, .0014)
    d = seam(d, np.where(z > .12, lower + F(.0300), .05), .0020, .0036)
    # slots that let the heat out, along the fold
    for k in range(3):
        u = lower + F(.0400 + .0085 * k)
        d = cut(d, np.maximum(np.maximum(np.abs(u) - F(.0018), np.maximum(F(.0290) - ax, ax - F(.0560 - .003 * k))), F(.14) - z), .0060, .0007)
    d = np.maximum(d, F(.100) - z)
    return np.maximum(d, -(whole + F(.0075)))


@part('pack-keel', 'graphite', (-.045, 1.12, .12), (.045, 1.49, .26), 9000, .0010)
def pack_keel(p):
    """What the shells close on: fins that give off heat, and the locks below them."""
    ax, y, z = split(p)
    whole = pack(p)
    d = cmax(whole + F(.0020), keel(p), .0014, .0006)
    house = rounded(ax, y, [(-.2, 1.4080), (.0190, 1.4080), (.0275, 1.3960), (.0275, 1.3020), (.0190, 1.2900), (-.2, 1.2900)], .002)
    d = raised(d, house, .0100, .0042, .0010)
    k = (y - F(1.3500)) / F(.0100)
    fins = np.maximum(np.maximum(np.abs(k - np.round(k)) * F(.0100) - F(.0025), ax - F(.0205)), np.abs(y - F(1.3500)) - F(.0430))
    d = cut(d, fins, .0110, .0007)
    d = seam(d, np.where(ax < .0205, ax, .05), .0024, .0016)
    # a spine of blocks down to the waist
    low = rounded(ax, y, [(-.2, 1.2700), (.0135, 1.2700), (.0105, 1.1560), (-.2, 1.1560)], .0015)
    d = raised(d, low, .0060, .0024, .0008)
    for at in (1.2420, 1.2140, 1.1860):
        d = seam(d, np.where(ax < .03, y - F(at) + ax * F(.35), .05), .0030, .0050)
    top = rounded(ax, y, [(-.2, 1.4560), (.0130, 1.4560), (.0130, 1.4260), (-.2, 1.4260)], .002)
    d = raised(d, top, .0050, .0020, .0008)
    return np.maximum(d, -(whole + F(.0090)))


@part('pack-lock', 'titanium', (-.02, 1.18, .14), (.02, 1.29, .26), 900, .0008)
def lock(p):
    ax, y, z = split(p)
    c = np.hypot(ax, y - F(1.2565))
    d = cmax(pack(p) - F(.0062), c - F(.0078), .0010, .0004)
    d = cut(d, np.maximum(np.abs(ax) - F(.0011), c - F(.0056)), .0014, .0004)
    return np.maximum(d, -(pack(p) - F(.0010)))


@part('pack-grip', 'orange', (-.06, 1.45, .10), (.06, 1.53, .22), 1600, .0010)
def grip(p):
    ax, y, z = split(p)
    pts = [(-.036, 1.476, .150), (-.030, 1.503, .149), (.030, 1.503, .149), (.036, 1.476, .150)]
    d, _ = tube(p, pts, .0054)
    return smax(d, np.abs(z - F(.1495)) - F(.0044), .002)


def tank(detail=1.):
    """An engine's casing. Off a lathe, as it is: cut out of a field its round side came out in flats."""
    a, b = V(*ENGINE[0]), V(*ENGINE[1])
    fr, L, R = Frame(a, b - a), LONG * 1000, BORE * 1000
    turn = np.radians(np.arange(0, 91, 9))
    end = [(9. + (R - 9.) * np.sin(t), 26. - 26. * np.cos(t)) for t in turn]                # (r, along), from the cap out to its side
    ring = lambda y, w=1.6, k=1.4: [(R, y - w), (R - k, y - w + .5), (R - k, y + w - .5), (R, y + w)]
    line = [(0., 0.), *end, *ring(36), *ring(58), *ring(L * .52, 2.6, 2.), *ring(L - 92), *ring(L - 70), (R, L - 26), (R - 3.4, L - 4), (R - 3.4, L), (0., L)]
    # (in lengths no longer than its clamps are wide: what is hidden goes face by face)
    pts = [q for a, b in zip(line, line[1:]) for k in [int(np.ceil(abs(b[1] - a[1]) / 14)) or 1] for q in [(a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k) for j in range(k)]] + line[-1:]
    def go():
        r = crisp.turned([(r, y) for r, y in reversed(pts)], 60)
        axes = fr.m[:, [0, 2, 1]].T.astype(F)
        v, n, f = (r['v'] / F(1000)) @ axes + fr.o, r['n'] @ axes, r['f']
        g = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        if (g * n[f[:, 0]]).sum(1).mean() < 0:
            f = f[:, ::-1]
        out = v - (fr.o + ((v - fr.o) @ axes[2])[:, None] * axes[2])
        if (out * n).sum() < 0:
            n, f = -n, f[:, ::-1]
        return dict(r, v=v.astype(F), n=n.astype(F), f=f)
    r = crisp.kept('tank', go, str(pts), str(ENGINE), inspect.getsource(tank))
    return make.mirrored(dict(r, wear=r['wear'] * F(.5), material='graphite', bone='chest', mirror=True, raw=0))


MADE['tank'] = tank


def hood_form(p):
    """The head of an engine: round as the casing is, cut off aslant so that it faces up, out and back."""
    r, t = engine_axis(p)
    s = mirrored(p) - V(*ENGINE[0])
    slope = s @ unit((.42, 1., .34))
    return r, t, slope, cmax(r - F(BORE + .0050), slope - F(.0190), .0080, .0016)


@part('tank-hood', 'pearl', (.06, 1.33, .08), (.18, 1.46, .20), 6500, .0010, mirror=True)
def hood(p):
    r, t, slope, d = hood_form(p)
    s = mirrored(p) - V(*ENGINE[0])
    # its lower edge comes to a point on the outer side
    d = cmax(d, t - F(.0640) + F(.55) * np.maximum(np.abs(s[:, 2]) - F(.0080), 0), .0028, .0010)
    d = cut(d, r - F(.0268), .0120, .0010)
    d = seam(d, t - F(.0300), .0018, .0030)
    return np.maximum(d, F(BORE + .0006) - np.maximum(r, F(BORE + .0010) * (slope > F(.004))))


@part('tank-intake', 'graphite', (.07, 1.38, .09), (.17, 1.46, .19), 3600, .0009, mirror=True)
def intake(p):
    """The grille let into it."""
    r, t, slope, _ = hood_form(p)
    s = mirrored(p) - V(*ENGINE[0])
    u = s @ unit(np.cross((.42, 1., .34), (1., 0., .3)))
    k = u / F(.0086)
    vanes = np.abs(k - np.round(k)) * F(.0086) - F(.0014)
    d = smax(slope - F(.0168), np.minimum(vanes, F(.0225) - r), .0005)
    d = np.minimum(d, slope - F(.0085))
    d = smax(d, r - F(.0264), .0005)
    return np.maximum(d, F(.0060) - slope)


@part('tank-cowl', 'pearl', (.05, 1.09, .09), (.17, 1.37, .21), 9000, .0011, mirror=True)
def cowl(p):
    """The faired half of an engine, on its outer side: drawn out long above, square to the mouth below."""
    fr = Frame(ENGINE[0], np.subtract(ENGINE[1], ENGINE[0]), (0, 0, 1))
    q = fr.to(p)
    r, t = np.hypot(q[:, 0], q[:, 2]), q[:, 1]
    # round from straight out to the side, the way the arm looks at it
    side = p[:, 0] - F(ENGINE[0][0]) - (t / F(LONG)) * F(ENGINE[1][0] - ENGINE[0][0])
    a = np.arctan2(p[:, 2] - F(.145), side) * F(BORE)
    edge = rounded(a - F(.0120), t, [(-.0340, .1500), (-.0140, .1080), (.0220, .1080), (.0420, .1500), (.0420, .2560), (.0330, .2700), (-.0260, .2700), (-.0340, .2600)], .0030)
    d = cmax(np.abs(r - F(BORE + .0010) + F(.05) * np.maximum(t - F(.235), 0)) - F(.0042), edge, .0026, .0009)
    d = seam(d, edge + F(.0070), .0014, .0012, .0005)
    d = seam(d, t - F(.2280), .0020, .0036)
    for k in range(3):
        at = F(.1500 + .0100 * k)
        d = cut(d, np.maximum(np.abs(t - at) - F(.0020), np.abs(a - F(.0120)) - F(.0130 + .0022 * k)), .0060, .0006)
    return np.maximum(d, F(.02) - side - F(.045))


# The hoses: the breathing line from the pack's flank up to the port, and a thin
# cable from the controls over the other shoulder ------------------------------
HOSE = [(.060, 1.196, .118), (.118, 1.166, .104), (.166, 1.160, .064), (.183, 1.198, .016), (.180, 1.252, -.050), (.158, 1.312, -.122), (.106, 1.354, -.1640), (.0605, 1.3580, -.1560)]
CABLE = [(-.0700, 1.4020, -.1390), (-.0760, 1.4240, -.1440), (-.0980, 1.4560, -.1260), (-.1180, 1.4900, -.0820), (-.1240, 1.5160, -.0250), (-.1180, 1.5140, .0420), (-.1000, 1.4900, .1000), (-.0780, 1.4500, .1450)]


def bend(points, n=10):
    pts = np.asarray(points, float)
    k = np.arange(len(pts))
    f = np.linspace(0, len(pts) - 1, n * (len(pts) - 1) + 1)
    m = np.gradient(pts, axis=0)
    i = np.clip(np.floor(f).astype(int), 0, len(pts) - 2)
    t = (f - i)[:, None]
    return (2 * t**3 - 3 * t**2 + 1) * pts[i] + (t**3 - 2 * t**2 + t) * m[i] + (-2 * t**3 + 3 * t**2) * pts[i + 1] + (t**3 - t**2) * m[i + 1]


@part('hose', 'rubber', (.03, 1.12, -.19), (.23, 1.38, .20), 9000, .0011)
def hose(p):
    d, along = tube(p, bend(HOSE, 7), .0104)
    return (d - F(.0014) * np.cos(along * F(2 * np.pi / .0074))) * F(.70)


@part('hose-ends', 'titanium', (.03, 1.12, -.19), (.23, 1.38, .20), 1500, .0009)
def hose_ends(p):
    pts = bend(HOSE, 7)
    d, along = tube(p, pts, .0128)
    run = float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())
    d = np.minimum(np.maximum(d, along - F(.018)), np.maximum(d, F(run - .014) - along))
    return np.maximum(d, -(along - F(.0005)))


@part('cable', 'rubber', (-.15, 1.38, -.17), (-.05, 1.54, .17), 2600, .0010)
def cable(p):
    d, along = tube(p, bend(CABLE, 7), .0046)
    clip = np.maximum(d - F(.0022), np.abs(np.abs(along - F(.150)) - F(.060)) - F(.0050))
    # a boot where it goes in through the cloth
    boot = np.maximum(d - F(.0010) - F(.0042) * ramp(.144, .170, along), np.abs(along - F(.160)) - F(.017))
    return smin(np.minimum(d, clip), boot, .0008)


# Harness and belt -----------------------------------------------------------
@part('harness', 'webbing', (.03, 1.38, -.16), (.15, 1.56, .16), 2600, .0012, mirror=True)
def harness(p):
    ax, y, z = split(p)
    x0 = F(.098) - .018 * ramp(.0, .12, z) - .010 * ramp(-.03, -.12, z)
    d = smax(np.abs(soma(p) - F(.0065)) - F(.0022), np.abs(ax - x0) - F(.0200), .0014)
    d = np.maximum(d, F(1.43) - y)
    return np.maximum(d, F(.01) - p[:, 0])


@part('harness-bridge', 'graphite', (.05, 1.40, -.10), (.15, 1.57, .17), 6000, .0011, mirror=True)
def bridge(p):
    """What hangs the pack on the shoulders: a stiff arm from its top, over and down to the breastplate."""
    ax, y, z = split(p)
    x0 = F(.098) - .018 * ramp(.0, .12, z) - .010 * ramp(-.03, -.12, z)
    half = F(.0255) - .0060 * ramp(-.01, -.08, z) + .0080 * ramp(.05, .12, z)
    u = np.abs(ax - x0) - half
    g = soma(p)
    d = cmax(g - F(.0150) + .0040 * ramp(-.02, -.085, z), u, .0044, .0010)
    d = np.maximum(d, F(.0030) - g)
    d = cmax(d, np.maximum(F(-.0820) - z, F(1.432) - y), .0030, .0008)
    # its pad shows at either edge; plates along the top, that let it bend
    for at in (-.0450, -.0120, .0210, .0540):
        d = seam(d, np.where(g > .006, z - F(at), .05), .0026, .0050)
    d = cut(d, np.maximum(u + F(.0125), np.abs(z - F(.0045)) - F(.0085)), .0024, .0008)
    return np.maximum(d, z - F(.150))


def round_belt(p, out):
    """The belt rides on what is under it, evenly."""
    q = p.copy()
    q[:, 1] = np.clip(q[:, 1], .985, 1.03)
    return soma(q) - F(out)


@part('belt', 'webbing', (-.22, .96, -.16), (.22, 1.05, .17), 5000, .0014, bone='pelvis')
def belt(p):
    y = p[:, 1] - F(1.006) + p[:, 2] * F(.06)
    d = cmax(np.abs(round_belt(p, .0100)) - F(.0036), np.abs(y) - F(.0215), .0016, .0008)
    return seam(d, np.abs(y) - F(.0150), .0012, .0009, .0006)


@part('belt-clasp', 'titanium', (-.05, .96, -.16), (.05, 1.05, -.08), 3000, .0009, bone='pelvis')
def clasp(p):
    ax, y, z = split(p)
    h = y - F(1.006) + z * F(.06)
    b = round_belt(p, .0150)
    d = cmax(np.abs(b) - F(.0050), rounded(ax, h, [(-.2, -.0225), (.0280, -.0225), (.0360, -.0140), (.0360, .0140), (.0280, .0225), (-.2, .0225)], .002), .0030, .0008)
    d = cut(d, rounded(ax, h, [(-.2, -.0125), (.0190, -.0125), (.0240, -.0070), (.0240, .0070), (.0190, .0125), (-.2, .0125)], .0015), .0026, .0007)
    return d


@part('belt-release', 'orange', (-.03, .98, -.16), (.03, 1.03, -.08), 700, .0008, bone='pelvis')
def release(p):
    ax, y, z = split(p)
    h = y - F(1.006) + z * F(.06)
    d = cmax(round_belt(p, .0205), rounded(ax, h, [(-.2, -.0085), (.0140, -.0085), (.0180, -.0045), (.0180, .0045), (.0140, .0085), (-.2, .0085)], .001), .0012, .0004)
    d = cut(d, np.maximum(np.abs(h) - F(.0011), ax - F(.0110)), .0014, .0004)
    return np.maximum(d, -round_belt(p, .0150))


def hip_case(p, at, size, out=.016, r=.007):
    """A hard case that sits on the belt at an angle round the body."""
    a = np.arctan2(p[:, 0], -p[:, 2])
    base = round_belt(p, 0)
    s = (a - F(at)) * F(.150)
    y = p[:, 1] - F(1.000) + p[:, 2] * F(.06)
    q = np.stack([s, y, base - F(out)], 1)
    return s, y, box(q, (0, 0, size[2]), (size[0], size[1], size[2]), r), base - F(out)


@part('hip-case', 'petrol', (.10, .92, -.14), (.26, 1.08, .10), 4000, .0012, mirror=True, bone='pelvis')
def case(p):
    s, y, d, o = hip_case(p, 1.42, (.042, .040, .016))
    d = smax(d, (np.abs(s) + np.abs(y)) * F(.707) - F(.0490), .003)
    d = seam(d, y - F(.0130), .0022, .0040)
    d = raised(d, rounded(s, y, [(-.0110, .0060), (.0110, .0060), (.0110, .0200), (-.0110, .0200)], .001), .0030, .0014, .0006)
    d = cut(d, np.maximum(np.abs(s) - F(.026), np.abs(y + F(.0140)) - F(.0100)), .0020, .0010)
    return d


@part('back-pouch', 'canvas', (-.10, .93, .07), (.10, 1.08, .22), 3500, .0014, bone='pelvis')
def pouch(p):
    s, y, d, o = hip_case(p * V(1, 1, -1), 0, (.070, .042, .019), .013, .014)
    d = d - F(.0016) * np.sin(s * 90) * np.sin(y * 70 + 1)
    flap = np.maximum(y - F(.050), -(y - F(.004) - np.abs(s) * .10))
    d = smin(d, np.maximum(d - F(.0032), np.maximum(flap, np.abs(s) - F(.0660))), .0012)
    return np.maximum(d, F(.02) - p[:, 2])
