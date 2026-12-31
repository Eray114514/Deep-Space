"""What is worn on the arms and legs. Made for the right side and mirrored."""
import inspect
from field import *
import crisp, make
from soma import curve, ARM, UPPER, FORE, HIP, KNEE, ANKLE, soma, arm, leg

PARTS, MADE = {}, {}


def part(name, material, lo, hi, tris, h=.0012, bone='', mirror=True, flip=False):
    def keep(fn):
        PARTS[name] = dict(flip=flip, fn=fn, material=material, lo=lo, hi=hi, tris=tris, h=h, bone=bone, mirror=mirror)
        return fn
    return keep


def crisply(name, h, tris, worn=1.):
    """What lies about the projector is seen from as near as it is: its edges are kept."""
    p = PARTS.pop(name)
    def made(detail=1.):
        r = crisp.kept(name, lambda: crisp.carve(p['fn'], p['lo'], p['hi'], h, tris), inspect.getsource(p['fn']), inspect.getsource(gauntlet_form), str((h, tris)))
        return make.mirrored(dict(r, wear=r['wear'] * F(worn), material=p['material'], bone=p['bone'], mirror=True, raw=0))
    MADE[name] = made


def along(p):
    """In the arm: x to its outer side, t down it, z behind."""
    q = ARM.to(p)
    return q, q[:, 0], q[:, 1], q[:, 2]


# Shoulder ------------------------------------------------------------------
MUSCLE = [(-.10, .020), (-.08, .036), (-.06, .0525), (-.04, .0615), (-.02, .0665), (0, .0685), (.02, .0692), (.04, .0690), (.06, .0675), (.08, .0630), (.10, .0605), (.13, .0580)]


def sweeps(q, k=0.):
    """The shell of the shoulder, close over its muscle the whole way in to the neck: a band
    over the top and one down before and behind, each a sweep, with a crease between."""
    x, t, az = q[:, 0], q[:, 1], np.abs(q[:, 2])
    r = curve(MUSCLE, t)[0]
    lean = np.sqrt(1 + ((curve(MUSCLE, t + F(.002))[0] - r) / F(.002))**2)
    out = []
    for deg, more in ((0, .0115), (64, .0110), (122, .0100)):
        c, n = F(np.cos(np.radians(deg))), F(np.sin(np.radians(deg)))
        u, v = x * c + az * n, az * c - x * n
        out.append((u - r - F(more + k) + F(3.2) * v * v) / lean)
    return out


def cap(q, k=0.):
    a, b, c = sweeps(q, k)
    return smax(smax(a, b, .0030), c, .010)


def around(q):
    return np.arctan2(np.abs(q[:, 2]), q[:, 0]) * F(.090)


PLATE = [(-.0440, -.4), (-.0440, .0420), (-.0300, .0880), (.0040, .1240), (.0300, .1240), (.0560, .0800), (.0720, .0300), (.0720, -.4)]


@part('pauldron', 'pearl', (.13, 1.36, -.11), (.38, 1.62, .11), 9000, .0011, 'shoulder')
def pauldron(p):
    q, x, t, z = along(p)
    a, b, _ = sweeps(q)
    d = cmax(cap(q), rounded(t, around(q), PLATE, .004), .0036, .0010)
    # its joint goes by the crease, as those of the helmet do
    d = seam(d, np.where(x > .02, a - b - F(.0085), .05), .0020, .0036)
    d = seam(d, np.where(b > a - F(.0060), t - F(.0180) - (around(q) - F(.05)) * F(.45), .05), .0020, .0034)
    d = cut(d, np.maximum(rounded(t, z, [(.0490, -.0050), (.0655, -.0050), (.0655, .0050), (.0490, .0050)], .002), F(.05) - x), .0026, .0008)
    return smax(d, -(cap(q, -.0046)), .001)


@part('pauldron-pad', 'rubber', (.12, 1.36, -.11), (.38, 1.62, .11), 3600, .0012, 'shoulder')
def pad(p):
    """The lining the shells rest on: a lip of it shows all round."""
    q, x, t, z = along(p)
    a = around(q)
    edge = np.minimum(rounded(t, a, PLATE, .004), rounded(t, a, NECK, .004)) - F(.0024)
    d = smax(cap(q, -.0054), edge, .0036)
    return np.maximum(d, F(.0010) - soma(p))


NECK = [(-.0670, -.4), (-.0670, .0300), (-.0560, .0720), (-.0260, .1060), (-.0060, .1060), (-.0060, -.4)]


@part('pauldron-neck', 'petrol', (.12, 1.38, -.11), (.30, 1.62, .11), 4000, .0011, 'shoulder')
def neck_lame(p):
    """A plate that slides in under it on the side of the neck."""
    q, x, t, z = along(p)
    d = cmax(cap(q, -.0050), rounded(t, around(q), NECK, .003), .0028, .0009)
    return smax(d, -(cap(q, -.0088)), .001)


@part('pauldron-lame', 'petrol', (.18, 1.34, -.10), (.40, 1.56, .10), 4500, .0011, 'shoulder')
def lame(p):
    q, x, t, z = along(p)
    d = cap(q, -.0048)
    d = cmax(d, rounded(t, around(q), [(.0200, -.4), (.0200, .1180), (.0480, .1120), (.0860, .0700), (.0980, .0280), (.0980, -.4)], .003), .0030, .0009)
    d = seam(d, t - F(.0850) + around(q) * F(.22), .0016, .0024)
    return smax(d, -(cap(q, -.0094)), .001)


@part('arm-tag', 'orange', (.20, 1.38, -.02), (.40, 1.58, .02), 300, .0009, 'shoulder')
def tag(p):
    q, x, t, z = along(p)
    d = np.maximum(cap(q) - F(.0014), rounded(t, z, [(.0505, -.0036), (.0640, -.0036), (.0640, .0036), (.0505, .0036)], .001))
    return np.maximum(np.maximum(d, F(.05) - x), -(cap(q) + F(.003)))


# Upper arm, elbow ------------------------------------------------------------
def sleeve(p):
    return arm(p)


@part('arm-band', 'webbing', (.28, 1.24, -.09), (.46, 1.42, .09), 2400, .0012, 'upperArm')
def band(p):
    q, x, t, z = along(p)
    d = cmax(np.abs(sleeve(p) - F(.0040)) - F(.0024), np.abs(t - F(.172)) - F(.0135), .0012, .0006)
    # its buckle, lying on it
    out = sleeve(p) - F(.0040)
    lug = cmax(np.abs(out - F(.0022)) - F(.0036), np.maximum(rounded(t - F(.172), z, [(-.0165, -.0130), (.0165, -.0130), (.0165, .0130), (-.0165, .0130)], .0025), -x), .0016, .0006)
    return smin(d, cut(lug, np.maximum(np.abs(t - F(.172)) - F(.0090), np.abs(z) - F(.0070)), .0022, .0006), .001)


def elbow_form(q, k=0.):
    k = k - .0035
    s = np.stack([np.abs(q[:, 0] - F(.004)), q[:, 1] - F(UPPER), q[:, 2]], 1)
    return facets(s, [
        ((0, .10, 1), .0660 + k, .010),
        ((0, -.42, .90), .0690 + k, .010),
        ((0, .62, .78), .0700 + k, .010),
        ((.74, .05, .67), .0640 + k, .010),
        ((.98, 0, .20), .0610 + k, .010),
    ], .010, .8)


@part('elbow', 'graphite', (.32, 1.17, -.03), (.50, 1.36, .10), 4200, .0011, 'elbow')
def elbow(p):
    q, x, t, z = along(p)
    u, v = np.abs(x - F(.004)), t - F(UPPER)
    d = elbow_form(q)
    d = cmax(d, rounded(u, v, [(-.2, -.066), (.026, -.066), (.047, -.036), (.047, .026), (.030, .056), (-.2, .056)], .004), .0036, .0010)
    d = np.maximum(d, F(.006) - z)
    d = raised(d, np.maximum(rounded(u, v, [(-.2, -.042), (.016, -.042), (.028, -.022), (.028, .016), (.016, .034), (-.2, .034)], .003), F(.03) - z), .0032, .0022, .0009)
    for k in (-.010, .002, .014):
        d = cut(d, np.maximum(np.maximum(np.abs(v - F(k)) - F(.0015), u - F(.014)), F(.03) - z), .0020, .0006)
    return smax(d, -(elbow_form(q, -.0050)), .001)


@part('elbow-strap', 'webbing', (.30, 1.15, -.08), (.52, 1.38, .08), 2600, .0012, 'elbow')
def elbow_strap(p):
    q, x, t, z = along(p)
    d = sleeve(p)
    a = cmax(np.abs(d - F(.0036)) - F(.0022), np.abs(t - F(UPPER - .044) - z * .10) - F(.0085), .0010, .0006)
    b = cmax(np.abs(d - F(.0036)) - F(.0022), np.abs(t - F(UPPER + .038) + z * .10) - F(.0085), .0010, .0006)
    return np.minimum(a, b)


# Forearm --------------------------------------------------------------------
G0, G1 = .366, .536


def gauntlet_form(q, k=0.):
    """Six-sided, tapering to the wrist."""
    t = q[:, 1]
    r = F(.0600) - F(.0165) * ramp(G0 - .02, G1 + .02, t)
    a, b = np.abs(q[:, 0]), np.abs(q[:, 2])
    k1 = a * F(.97) + b * F(.24) - r
    k2 = a * F(.42) + b * F(.907) - r * F(.985)
    return smax(k1, k2, .007) - F(k)


@part('gauntlet', 'petrol', (.36, 1.04, -.08), (.64, 1.32, .08), 7500, .0011, 'forearm')
def gauntlet(p):
    q, x, t, z = along(p)
    d = gauntlet_form(q)
    # the outer half, swept back toward the elbow
    d = cmax(d, F(-.010) - x + np.abs(z) * .16, .0024, .0009)
    ends = np.maximum(F(G0) - t - (x - F(.03)) * .55, t - F(G1) + np.abs(z) * .22)
    d = cmax(d, ends, .0034, .0010)
    step = rounded(t, np.abs(z), [(G0 + .006, -.2), (G0 + .006, .016), (G0 + .030, .027), (G1 - .052, .024), (G1 - .030, .012), (G1 - .030, -.2)], .003)
    d = raised(d, np.maximum(step, F(.02) - x), .0036, .0026, .0009)
    d = seam(d, np.where(x > 0, np.abs(t - F(G1 - .022) + np.abs(z) * .5), .05), .0020, .0040)
    d = cut(d, np.maximum(np.maximum(np.abs(np.abs(z) - F(.0068)) - F(.0018), np.abs(t - F(.440)) - F(.030)), F(.02) - x), .0034, .0008)
    return smax(d, -gauntlet_form(q, -.0050), .001)


crisply('gauntlet', .0009, 2600, .66)


@part('gauntlet-under', 'graphite', (.34, 1.02, -.07), (.62, 1.30, .07), 4200, .0012, 'forearm')
def under(p):
    q, x, t, z = along(p)
    d = gauntlet_form(q, -.0016)
    d = cmax(d, x + F(.0125) - np.abs(z) * .16, .0024, .0009)
    d = cmax(d, np.maximum(F(G0 + .016) - t, t - F(G1 - .004)), .0030, .0009)
    d = seam(d, z, .0024, .0040)
    for k in range(2):
        d = cut(d, np.maximum(np.abs(t - F(.418 + .056 * k)) - F(.0085), x - F(-.015)), .0024, .0009)
    return smax(d, -gauntlet_form(q, -.0066), .001)


@part('gauntlet-buckles', 'titanium', (.34, 1.02, -.07), (.62, 1.30, .07), 1800, .0009, 'forearm')
def buckles(p):
    q, x, t, z = along(p)
    out = None
    for k in range(2):
        d = np.maximum(np.abs(gauntlet_form(q, -.0010)) - F(.0024), np.abs(t - F(.418 + .056 * k)) - F(.0060))
        d = cmax(d, np.maximum(x + F(.020), np.abs(z) - F(.0150)), .0008, .0004)
        out = d if out is None else np.minimum(out, d)
    return out


def lathe(name, material, worn=0.):
    """About the axis of the forearm, millimetres down it from the shoulder."""
    def keep(fn):
        def made(detail=1.):
            r = crisp.kept(name, lambda: crisp.turned(*fn()), inspect.getsource(fn))
            # x to the outer side of the arm, y behind, z down it
            axes = ARM.m[:, [0, 2, 1]].T.astype(F)
            return make.mirrored(dict(r, v=(r['v'] / F(1000)) @ axes + ARM.o, n=r['n'] @ axes, wear=r['wear'] * F(worn), material=material, bone='forearm', mirror=True, raw=0))
        MADE[name] = made
        return fn
    return keep


@lathe('wrist-ring', 'titanium', 1.)
def ring():
    """Ten flats are let in for the glove's catches."""
    a = ((np.arange(10)[:, None] + V(-.36, -.24, -.160, -.135, 0, .135, .160, .24, .36, .5)) * 2 * np.pi / 10).ravel()
    def flat(a, r, z):
        t = np.abs((a * 10 / (2 * np.pi) + .5) % 1 - .5)
        return np.where((r > 43.7) & (z > 556) & (z < 562), r - 1.6 * (t < .14), r)
    return [(36.4, 546.6), (37.2, 545.5), (42.2, 545.5), (43.4, 545.9), (44, 546.8), (44, 550.7), (42.6, 551.1), (42.6, 551.9), (44, 552.3), (44, 555.9), (43.99, 556.1), (43.99, 561.9), (44, 562.1), (44, 564.1),
            (43.4, 565.0), (41.8, 565.4), (37.2, 565.4), (36.4, 564.6)], a, flat


@lathe('wrist-index', 'orange', .5)
def index():
    return [(39, 565.5), (42.0, 565.5), (42.7, 566.1), (42.7, 568.5), (42.0, 569.1), (37.6, 569.1)], 60


@lathe('wrist-bellows', 'rubber', .5)
def bellows():
    """What joins the ring to the sleeve in the gauntlet, and is seen between the two."""
    out = [(30, 504)]
    for z in np.arange(508, 547, 6.5):
        out += [(35.4, z), (37.4, z + 2.3), (37.4, z + 3.3), (35.4, z + 5.6)]
    return out + [(35.4, 552), (12, 553)], 48


@lathe('wrist-seal', 'rubber', .8)
def seal():
    """A soft lip drawn in from the ring to the wrist, as flat as the wrist is where it ends."""
    a = np.arange(96) * 2 * np.pi / 96
    def drawn(a, r, z):
        t = ramp(567., 581., z)
        return r / np.sqrt((np.cos(a) / (1 - .245 * t))**2 + (np.sin(a) / (1 + .03 * t))**2)
    out = [(40.6, 565.6), (40.5, 568.6), (40.1, 570.6)]
    # two fine lines round it, where it folds when the hand bends
    for z, r in ((572.2, 39.5), (575.2, 37.7)):
        out += [(r + .12, z - .35), (r - .55, z - .12), (r - .60, z + .12), (r - .10, z + .40)]
    return out + [(36.3, 577.4), (34.6, 579.5), (33.2, 581.2), (32.6, 581.9), (31.8, 582.2), (31.1, 582.0), (30.7, 581.3), (30.4, 579.4), (28.5, 574.0), (8, 566)], a, drawn


# Thigh ---------------------------------------------------------------------
def thigh_form(p, k=0.):
    s = np.stack([p[:, 0] - F(.103), p[:, 1] - F(.745), p[:, 2]], 1)
    return facets(s, [
        ((1, -.10, 0), .0940 + k, .012),
        ((.76, -.09, -.65), .0990 + k, .012),
        ((.20, -.10, -.98), .1020 + k, .012),
        ((.80, -.08, .60), .0950 + k, .012),
    ], .010, .3)


def thigh_polar(p):
    x, z = p[:, 0] - F(.095), p[:, 2]
    return np.arctan2(-z, x) * F(.105)          # 0 at the side, forward positive


@part('thigh-pad', 'leather', (.08, .60, -.16), (.24, .88, .12), 3600, .0014, 'thigh', mirror=False)
def thigh_pad(p):
    """What the plate rests on, quilted, its edge showing all round."""
    a, y = thigh_polar(p), p[:, 1]
    g = leg(p)
    outline = rounded(a, y, [(-.066, .806), (-.036, .856), (.066, .856), (.114, .818), (.114, .694), (.080, .640), (-.020, .640), (-.066, .684)], .010)
    fill = np.maximum(thigh_form(p, -.0050), F(.0010) - g)
    d = smax(np.minimum(np.abs(g - F(.0050)) - F(.0040), fill), outline, .004)
    d = seam(d, outline + F(.0060), .0016, .0012, .0008)
    return d


@part('thigh-plate', 'petrol', (.08, .60, -.16), (.24, .88, .10), 6500, .0012, 'thigh', mirror=False)
def thigh(p):
    a, y = thigh_polar(p), p[:, 1]
    d = thigh_form(p, -.0010)
    d = cmax(d, rounded(a, y, [(-.052, .796), (-.026, .842), (.058, .842), (.100, .810), (.100, .702), (.072, .654), (-.010, .654), (-.052, .692)], .0025), .0036, .0011)
    # a rail for a tool, two bolts, and a grip let into the lower half
    rail = rounded(a, y, [(.006, .722), (.030, .722), (.030, .816), (.006, .816)], .0015)
    d = raised(d, rail, .0040, .0016, .0007)
    k = (y - F(.7300)) / F(.0130)
    d = cut(d, np.maximum(np.maximum(np.abs(k - np.round(k)) * F(.0130) - F(.0030), rail - F(.001)), np.abs(y - F(.769)) - F(.040)), .0030, .0006)
    d = seam(d, path(a, y, [(-.2, .716), (-.010, .716), (.006, .702), (.050, .702), (.066, .716), (.2, .716)]), .0022, .0044)
    d = cut(d, rounded(a, y, [(.006, .668), (.046, .668), (.052, .674), (.046, .686), (.006, .686), (.000, .680)], .0015), .0036, .0014)
    for a0, y0 in ((-.036, .790), (.084, .798), (-.036, .700), (.084, .708)):
        c = np.hypot(a - F(a0), y - F(y0))
        d = cut(d, c - F(.0042), .0018, .0006)
        d = smin(d, np.maximum(thigh_form(p, -.0016), c - F(.0027)), .0004)
    return smax(d, -(thigh_form(p, -.0060)), .001)


@part('thigh-pocket', 'canvas', (.08, .60, -.16), (.24, .88, .12), 5000, .0014, 'thigh', mirror=False, flip=True)
def pocket(p):
    """A bellows pocket with a buttoned flap."""
    a, y = thigh_polar(p), p[:, 1]
    g = leg(p)
    a = a - F(.010)
    puff = F(.0135) - .06 * np.abs(a) - .10 * np.abs(y - F(.725)) + F(.0014) * np.sin(a * 130 + 1) * np.sin(y * 95)
    d = smax(g - puff, rounded(a, y, [(-.052, .650), (.052, .650), (.054, .800), (-.054, .800)], .006), .007)
    d = seam(d, np.where(np.abs(a) < .046, np.abs(a) - F(.0380), .05), .0030, .0030, .0020)
    flap = np.maximum(rounded(a, y, [(-.057, .772), (-.040, .752), (.040, .752), (.057, .772), (.057, .826), (-.057, .826)], .004), 0 * a - 1)
    d = smin(d, smax(np.abs(g - puff - F(.0026)) - F(.0018), flap, .002), .0014)
    d = smin(d, smax(np.abs(g - F(.0040)) - F(.0024), rounded(a, y, [(-.060, .640), (.060, .640), (.060, .832), (-.060, .832)], .004), .001), .0018)
    return np.maximum(d, -(g - F(.0004)))


@part('pocket-snaps', 'titanium', (.08, .60, -.16), (.24, .88, .12), 500, .0009, 'thigh', mirror=False, flip=True)
def snaps(p):
    a, y = thigh_polar(p) - F(.010), p[:, 1]
    g = leg(p) - F(.0180) + .06 * np.abs(a) + .10 * np.abs(y - F(.725))
    c = np.hypot(np.abs(a) - F(.030), y - F(.765))
    return cmax(np.abs(g) - F(.0022), c - F(.0056), .0010, .0004)


@part('thigh-straps', 'webbing', (.0, .70, -.13), (.24, .80, .13), 2200, .0014, 'thigh')
def thigh_straps(p):
    y = p[:, 1] + (p[:, 0] - F(.095)) * F(.10)
    g = leg(p)
    return cmax(np.abs(g - F(.0040)) - F(.0024), np.abs(y - F(.748)) - F(.0125), .0012, .0006)


# Knee ------------------------------------------------------------------------
def knee_form(p, k=0.):
    k = k - .0055
    s = np.stack([np.abs(p[:, 0] - F(.095)), p[:, 1] - F(.520), p[:, 2]], 1)
    return facets(s, [
        ((0, .06, -1), .0860 + k, .010),
        ((0, .56, -.83), .0850 + k, .010),
        ((0, -.62, -.78), .0830 + k, .010),
        ((.66, 0, -.75), .0840 + k, .010),
        ((.97, 0, -.24), .0760 + k, .012),
    ], .010, .6)


@part('knee', 'petrol', (.01, .43, -.12), (.19, .61, .03), 5000, .0012, 'knee')
def knee(p):
    x, y, z = np.abs(p[:, 0] - F(.095)), p[:, 1] - F(.520), p[:, 2]
    d = knee_form(p)
    d = cmax(d, rounded(x, y, [(-.2, .052), (.030, .052), (.054, .026), (.060, -.012), (.038, -.054), (-.2, -.054)], .004), .0038, .0011)
    d = np.maximum(d, z + F(.018))
    step = rounded(x, y, [(-.2, .034), (.020, .034), (.034, .014), (.036, -.010), (.022, -.036), (-.2, -.036)], .003)
    d = raised(d, np.maximum(step, z + F(.05)), .0040, .0026, .0010)
    d = cut(d, np.maximum(rounded(x, y, [(-.2, .010), (.014, .010), (.020, .000), (.014, -.018), (-.2, -.018)], .002), z + F(.05)), .0024, .0010)
    return smax(d, -(knee_form(p, -.0055)), .001)


@part('knee-lames', 'graphite', (.01, .40, -.12), (.19, .66, .03), 5200, .0012, 'knee')
def knee_lames(p):
    x, y, z = np.abs(p[:, 0] - F(.095)), p[:, 1] - F(.520), p[:, 2]
    f = knee_form(p, -.0068)
    up = cmax(f, rounded(x, y, [(-.2, .076), (.026, .076), (.050, .050), (.060, .016), (.060, -.02), (-.2, -.02)], .003), .0030, .0009)
    dn = cmax(f, rounded(x, y, [(-.2, .02), (.062, .02), (.062, -.030), (.040, -.076), (-.2, -.076)], .003), .0030, .0009)
    d = np.maximum(np.minimum(up, dn), z + F(.010))
    pin = np.hypot(y - F(.002), z + F(.030))
    # a pin at either side, lying on the leg
    on = leg(p) - F(.0030)
    d = smin(d, np.maximum(cmax(np.abs(on) - F(.0046), pin - F(.0115), .0012, .0005), F(.02) - x), .002)
    d = cut(d, np.maximum(pin - F(.0062), F(.02) - x), .0022, .0006)
    # moulded down on to the cloth, not a shell with daylight behind it
    return np.maximum(d, F(-.0010) - leg(p))


@part('knee-strap', 'webbing', (.0, .40, -.10), (.19, .64, .10), 3000, .0014, 'knee')
def knee_strap(p):
    y = p[:, 1] - p[:, 2] * F(.12)
    g = leg(p)
    a = cmax(np.abs(g - F(.0040)) - F(.0024), np.abs(y - F(.578)) - F(.0105), .0012, .0006)
    b = cmax(np.abs(g - F(.0040)) - F(.0024), np.abs(y - F(.462)) - F(.0105), .0012, .0006)
    return np.minimum(a, b)


# Shin --------------------------------------------------------------------------
def shin_form(p, k=0.):
    y = p[:, 1]
    k = k - .0062
    s = np.stack([np.abs(p[:, 0] - F(.095)), y - F(.32), p[:, 2]], 1)
    return facets(s, [
        ((.20, .03, -.98), .0655 + k, .009),
        ((.74, -.03, -.67), .0660 + k, .010),
        ((.99, -.06, .10), .0625 + k, .012),
    ], .009, .12)


@part('shin', 'petrol', (.01, .17, -.12), (.19, .47, .06), 6500, .0012, 'shin')
def shin(p):
    x, y, z = np.abs(p[:, 0] - F(.095)), p[:, 1], p[:, 2]
    d = shin_form(p)
    d = cmax(d, polygon(z, y, [(-.3, .438), (-.050, .438), (.004, .418), (.016, .390), (-.018, .220), (-.040, .196), (-.3, .196)]), .0036, .0011)
    step = rounded(x, y, [(-.2, .420), (.024, .420), (.036, .398), (.028, .262), (.016, .236), (-.2, .236)], .003)
    d = raised(d, np.maximum(step, z + F(.03)), .0036, .0026, .0010)
    d = seam(d, np.where(z < -.02, path(x, y, [(.0, .300), (.026, .300), (.040, .322), (.2, .330)]), .05), .0022, .0044)
    for k in range(3):
        d = cut(d, np.maximum(np.maximum(np.abs(y - F(.374 - .012 * k)) - F(.0020), x - F(.0165)), z + F(.04)), .0032, .0008)
    return smax(d, -(shin_form(p, -.0055)), .001)


def calf_form(p, k=0.):
    s = np.stack([np.abs(p[:, 0] - F(.095)), p[:, 1] - F(.36), p[:, 2] - F(.012)], 1)
    return facets(s, [
        ((0, -.10, 1), .0690 + k, .014),
        ((.70, -.09, .71), .0690 + k, .014),
        ((1, -.05, 0), .0622 + k, .012),
    ], .012, .9)


# Where the jet on the calf has its mouth, and the way it blows (jets.py)
JET = dict(at=(.1635, .2900, .0190), way=(.075, -1, .06), size=.50, bone='shin')


def blown(p, d):
    """What is under the jet makes way for the cup, and for what comes out of it."""
    q = Frame(JET['at'], JET['way'], (0, 0, 1)).to(p)
    t = q[:, 1]
    r = np.hypot(q[:, 0], q[:, 2]) - F(.0136) - F(.05) * np.maximum(t, 0)
    return smax(d, -np.maximum(np.maximum(r, F(-.0220) - t), t - F(.080)), .0014)


@part('calf', 'leather', (.01, .18, -.06), (.19, .46, .13), 5000, .0013, 'shin')
def calf(p):
    x, y, z = np.abs(p[:, 0] - F(.095)), p[:, 1], p[:, 2]
    d = calf_form(p)
    d = cmax(d, polygon(z, y, [(.3, .430), (.044, .430), (.012, .400), (-.012, .300), (.010, .256), (.3, .270)]), .0032, .0010)
    d = np.maximum(d, F(-.02) - z)
    d = seam(d, np.where(z > .03, x, .05), .0024, .0040)
    d = seam(d, y - F(.352) + z * .2, .0020, .0036)
    return blown(p, smax(d, -calf_form(p, -.0050), .001))


@part('shin-pad', 'leather', (.01, .22, -.10), (.19, .47, .11), 3600, .0013, 'shin')
def shin_pad(p):
    """The lining both guards lie on: no daylight between them and the leg."""
    y = p[:, 1]
    g = leg(p)
    rim = F(.4465) - np.maximum(p[:, 2], 0) * F(.12)
    d = smax(np.abs(g - F(.0030)) - F(.0042), y - rim, .004)
    d = smax(d, F(.236) - y, .004)
    # quilted across, where it shows beside the guards
    k = (y - F(.250)) / F(.0145)
    return blown(p, cut(d, np.abs(k - np.round(k)) * F(.0145) - F(.0008), .0016, .0009))


# Boot ----------------------------------------------------------------------------
SOLE = [(-.034, .080), (-.041, .050), (-.036, .000), (-.043, -.070), (-.047, -.120), (-.038, -.172), (-.014, -.208), (.012, -.214), (.036, -.186), (.049, -.130), (.049, -.080), (.041, .000), (.043, .050), (.036, .080), (.018, .092), (-.016, .092)]


def footprint(p, k=0.):
    return rounded(p[:, 0] - F(.095), p[:, 2], SOLE, .010) - F(k)


def upper_line(z):
    """How high the boot stands at each place along the foot."""
    return curve_z(z)


def curve_z(z):
    k = np.array([-.23, -.205, -.17, -.12, -.07, -.03, .01, .06, .10])
    v = np.array([.052, .060, .074, .088, .114, .150, .170, .170, .150])
    return np.interp(z, k, v).astype(F)


def boot_form(p, k=0.):
    y, z = p[:, 1], p[:, 2]
    s = np.stack([np.abs(p[:, 0] - F(.095)), y, z], 1)
    d = footprint(p, -.002 + k) + np.maximum(y - F(.05), 0) * F(.22)
    top = (y - curve_z(z) - F(k)) * F(.80)
    foot = smax(d, top, .034)
    foot = smax(foot, plane(s, (.80, .60, 0), .0790 + k), .012)
    foot = smax(foot, plane(s, (.30, .72, -.62), .1990 + k), .014)
    shaft = np.maximum(leg(p) - F(.0120 + k), y - F(.300))
    return smin(foot, shaft, .030)


@part('boot', 'leather', (.02, .02, -.24), (.17, .30, .12), 11000, .0012, 'foot')
def boot(p):
    y, z, x = p[:, 1], p[:, 2], p[:, 0] - F(.095)
    d = boot_form(p)
    d = smax(d, y - F(.262) - z * .16, .006)
    d = smax(d, F(.030) - y, .002)
    # flex creases over the instep and at the ankle
    w = np.exp(-((z + .105) / .030)**2) * ramp(.05, .075, y)
    d = d + F(.0016) * w * np.sin((z + y * .5) * F(2 * np.pi / .0135))
    w = ramp(.120, .140, y) * ramp(.215, .190, y)
    d = d + F(.0022) * w * np.cos((y + z * .30) * F(2 * np.pi / .0185))
    d = seam(d, np.where(np.abs(x) > .012, path(z, y, [(-.142, .03), (-.120, .062), (-.066, .098), (-.030, .128)]), .05), .0016, .0018)
    return smax(d, -(boot_form(p, -.0065)), .002)


@part('boot-shell', 'petrol', (.02, .02, -.24), (.17, .22, .12), 7000, .0012, 'foot')
def boot_shell(p):
    """Hard toe, and the counter that holds the heel."""
    y, z, x = p[:, 1], p[:, 2], np.abs(p[:, 0] - F(.095))
    d = boot_form(p, .0034)
    toe = polygon(z, y, [(-.3, .2), (-.176, .2), (-.150, .066), (-.106, .050), (-.090, .034), (-.090, 0), (-.3, 0)])
    heel = polygon(z, y, [(.3, .134), (.066, .134), (.036, .108), (.022, .060), (-.014, .046), (-.026, .034), (-.026, 0), (.3, 0)])
    a = cmax(d, toe, .0024, .0009)
    b = cmax(d, heel, .0024, .0009)
    b = seam(b, path(z, y, [(.046, .118), (.046, .070), (.1, .056)]), .0018, .0026)
    d = np.minimum(a, b)
    d = seam(d, np.where(z < -.1, np.abs(z + F(.188)), .05), .0016, .0024)
    d = smax(d, F(.031) - y, .001)
    return np.maximum(d, -(boot_form(p, -.0010)))


def scatter(i, j):
    """A steady random number for each lug."""
    h = np.sin(i * F(127.1) + j * F(311.7)) * F(43758.5453)
    return h - np.floor(h)


@part('boot-sole', 'rubber', (.02, -.004, -.24), (.17, .05, .12), 12000, .0011, 'foot')
def sole(p):
    y, z, x = p[:, 1], p[:, 2], p[:, 0] - F(.095)
    f = footprint(p, .0040)
    rise = F(.013) * ramp(-.145, -.222, z) + F(.006) * ramp(.060, .098, z)
    d = smax(smax(f, y - F(.0330) - rise * .4, .003), rise - y, .002)
    d = seam(d, y - F(.0245) - rise * .4, .0018, .0022)
    # lugs in slanting rows, no two quite alike and some worn down
    v = (z + np.abs(x) * .62) / F(.0125)
    row = np.floor(v)
    u = x / F(.0150) + scatter(row, row * 0) * F(.9)
    col = np.floor(u)
    s = scatter(row, col)
    gap = F(.0014) + F(.0010) * s
    lug = np.maximum(gap - (F(.5) - np.abs(v - row - F(.5))) * F(.0125), gap - (F(.5) - np.abs(u - col - F(.5))) * F(.0150))
    waist = np.minimum(z + F(.060), F(.006) - z)       # plain under the arch
    d = cut(d, np.maximum(np.maximum(-lug, waist), y - rise - F(.0062)), .02, .0008)
    d = np.maximum(d, rise + F(.0016) * s * s - y + np.where(lug < 0, 0, -1))
    # a few cuts where the rand meets the ground
    k = (z + F(.4)) / F(.0168)
    side = np.maximum(np.maximum(np.abs(k - np.round(k)) * F(.0168) - F(.0020), np.abs(y - F(.0120) - rise) - F(.0060)), -f - F(.0026))
    return cut(d, side, .0022, .0007)


@part('boot-strap', 'webbing', (.02, .05, -.12), (.17, .25, .12), 3600, .0012, 'foot')
def boot_strap(p):
    y, z = p[:, 1], p[:, 2]
    g = boot_form(p) - F(.0021)     # close down on it: no daylight under a strap
    a = cmax(np.abs(g) - F(.0031), np.abs((y - F(.108)) * .80 - (z + F(.045)) * .60) - F(.0105), .0010, .0006)
    a = np.maximum(a, np.maximum(z - F(.040), F(.045) - y))
    b = cmax(np.abs(g) - F(.0032), np.abs(y - F(.232) - z * .16) - F(.0115), .0010, .0006)
    return np.minimum(a, b)


@part('boot-ratchet', 'titanium', (.10, .05, -.10), (.18, .26, .06), 2600, .0009, 'foot')
def ratchet(p):
    y, z = p[:, 1], p[:, 2]
    g = boot_form(p) - F(.0062)
    u, v = (y - F(.106)) * .80 - (z + F(.042)) * .60, (y - F(.106)) * .60 + (z + F(.042)) * .80
    a = cmax(np.abs(g) - F(.0032), rounded(u, v, [(-.0125, -.0130), (.0125, -.0130), (.0100, .0180), (-.0100, .0180)], .002), .0012, .0005)
    a = cut(a, np.maximum(np.abs(u) - F(.0050), np.abs(v - F(.002)) - F(.0090)), .0018, .0005)
    w = y - F(.232) - z * .16
    b = cmax(np.abs(boot_form(p) - F(.0062)) - F(.0030), np.maximum(np.abs(w) - F(.0130), np.abs(z + F(.004)) - F(.0110)), .0012, .0005)
    b = cut(b, np.maximum(np.abs(w) - F(.0022), np.abs(z + F(.004)) - F(.0075)), .0018, .0005)
    return np.maximum(np.minimum(a, b), F(.03) - (p[:, 0] - F(.095)))
