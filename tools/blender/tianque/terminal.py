"""The three terminals. Station metres, +Z along the terminal, +Y up.

A 13 km hull in two shells, with one lit seam from the orbital line down to
the berth. Two outriggers carry free-standing dock towers: pairs of blades
around a lit shaft, standing either side of the approach like gate towers.
Every number here is structural. Windows keep their 4.2 x 4.8 m panes.
"""
from math import hypot, tau
from mathutils import Matrix, Vector
from armour import Block, Sheet, Shop, prism, rect
from gatehouse import DEEP, HULL, MID, PALE, band, between

OXIDE = (.176, .083, .047, 0)
TEAL = (.030, .082, .104, 0)


def plate(size, coat=HULL, fine=170, **kw):
    """Kilometre sheets: thin joints, low relief, long seams."""
    works = 1.5 if size >= 250 and fine and coat is not DEEP else 0
    style = dict(size=size, coat=coat, fine=fine, gap=1.2+size*.0024, depth=10+size*.022, lip=.9+size*.0034, edge=size*2.4, works=works,
                 rise=2+size*.008, course=round(size*.6), step=1.7, ease=1.1, slit=.8, fit=0, storeys=3, open=0 if works else .24, accent=MID if coat is HULL else None)
    style.update(kw)
    return style


def level(y0, z0, y1, z1, sign):
    return (0, sign, -sign*(y1-y0)/(z1-z0)), (0, y0, z0)


class Hull:
    """Half-widths and heights of the shells at stations along Z."""
    def __init__(self, rows):
        self.rows = rows

    def at(self, z):
        rows = self.rows
        for a, b in zip(rows, rows[1:]):
            if z <= b[0]:
                t = max(0, (z-a[0])/(b[0]-a[0]))
                return [p+(q-p)*t for p, q in zip(a, b)]
        return list(rows[-1])


def decks(shop, p, q, low, high, recess, warm, near=False, bays=1, look=None):
    """Coarse decks along the hull; the full set where ships pass close by."""
    look = dict(warm=warm, bay=(50, 120), decks=6, rails=False, ledges=False, walk=recess*.5, lift=0) if near else \
        dict(dict(kind='strip', warm=warm, bay=(90, 190), walk=recess*.5), **(look or {}))
    band(shop, p, q, low, high, recess, look, bays, None)


def shells(shop, hull, cuts, x=0, rake=13, flare=(16, 13), chamfer=26, joint=34, seam=1., warm=.6, coat=HULL, grain=1., split=0, look=None, ends=True):
    """Armour lengths above and below a continuous band of decks. `split`
    opens a lit slot of that half-width along the crown; `ends` glazes the
    first and the last bulkhead."""
    n = len(cuts)-1
    for i, (z0, z1) in enumerate(zip(cuts, cuts[1:])):
        a, b = hull.at(z0+joint/2), hull.at(z1-joint/2)
        size = (260+(a[1]+b[1])*.09)*grain
        cut = lambda size, coat=HULL: plate(size, coat, 170*grain)
        slope = lambda k, sign: level(a[k], a[0], b[k], b[0], sign)
        plan = lambda g: [(x-a[1]*g, a[0]), (x+a[1]*g, a[0]), (x+b[1]*g, b[0]), (x-b[1]*g, b[0])]
        coats = {'*': cut(size, coat), 'top': cut(size*1.15, coat), 'bottom': cut(size*1.15, MID), 0: cut(size*.8, DEEP), 2: cut(size*.8, coat)}
        lean = lambda g, s: (-s*rake, g, s*rake, g)
        low = prism(shop, plan(1), (a[4]+b[4])/2, slope(4, 1), slope(5, -1), lean(-flare[1], -1), dict(coats, top=cut(size*.6, DEEP)), chamfer=chamfer)
        above = dict(coats, bottom=cut(size*.6, DEEP))
        if split:
            for s in (-1, 1):
                side = [(x+s*split, a[0]), (x+s*a[1], a[0]), (x+s*b[1], b[0]), (x+s*split, b[0])]
                prism(shop, side, (a[3]+b[3])/2, slope(2, 1), slope(3, -1), (-rake, flare[0], rake, 0), dict(above, **{'3': None}), chamfer=chamfer).build()
            deep = 170*seam
            m, long = Vector((x, (a[2]+b[2])/2-deep, (a[0]+b[0])/2)), hypot(b[0]-a[0], b[2]-a[2])
            floor = Sheet((0, b[0]-a[0], a[2]-b[2]), m, (1, 0, 0))
            shop.strip(floor, rect(-split-20, split+20, -long/2, long/2), dict(kind='strip', recess=0, warm=warm, **(look or dict(bay=(90, 190), walk=30*seam))))
        else: prism(shop, plan(1), (a[3]+b[3])/2, slope(2, 1), slope(3, -1), lean(flare[0], 1), above, chamfer=chamfer).build()
        low.build()
        yield i
    # The seam runs through every joint.
    zs = [cuts[0]]
    while zs[-1] < cuts[-1]-900*seam: zs.append(zs[-1]+720*seam)
    zs.append(cuts[-1])
    for z0, z1 in zip(zs, zs[1:]):
        a, b = hull.at(z0), hull.at(z1)
        for s in (-1, 1):
            p, q = (x+s*a[1], z0), (x+s*b[1], z1)
            lo, hi = (a[4], b[4]), (a[3], b[3])
            if s > 0: p, q, lo, hi = q, p, lo[::-1], hi[::-1]
            decks(shop, p, q, lo, hi, 58*seam, warm, z0 > 41400 and not look, 1, look)
    # Ribs carry the upper shell over the band.
    for z in zs[1:-1]:
        a = hull.at(z)
        for s in (-1, 1):
            shop.box((x+s*(a[1]-40*seam), (a[3]+a[4])/2, z), (0, 0, 1), (1, 0, 0), (0, 1, 0), (54*seam, 62*seam, a[3]-a[4]+20), coat, 9*seam)
    if not ends: return
    for k, s in ((0, -1), (-1, 1)):
        a = hull.at(cuts[k])
        p, q = (x-s*a[1], cuts[k]), (x+s*a[1], cuts[k])
        decks(shop, p, q, (a[4], a[4]), (a[3], a[3]), 58*seam, warm, cuts[k] > 41400 and not look, 1, look)


def blade(shop, x, z0, z1, half, y0, y1, rake, taper, cut, foot, style=None):
    """Tower slab with a raked bow, a sloped crown and a keel below."""
    m = (z0-z1)*.24
    plan = [(x-half*.26, z0), (x+half*.26, z0), (x+half, z0-m), (x+half, z1+m*.5), (x+half*.36, z1), (x-half*.36, z1), (x-half, z1+m*.5), (x-half, z0-m)]
    look = {'*': plate(390), 'bottom': None, 0: plate(300), 'top': plate(200, PALE)}
    look.update(style or {})
    lean = (rake, rake*.82, taper, taper*1.2, 1, taper*1.2, taper, rake*.82)
    up = prism(shop, plan, y0, ((0, 1, cut), (0, y1, z1)), y0-20, lean, look, chamfer=15)
    if foot is not None:
        low = prism(shop, plan, y0, y0+20, ((0, -1, cut*.7), (0, foot, z1)), [-1.5*k for k in lean], dict(look, top=None, bottom=plate(200, MID)), chamfer=15)
        return [up, low]
    return [up]


def tower(shop, x, z, side, height, warm, livery):
    """Dock tower: main blade outboard, a shorter one inboard, lit shaft
    between. The leading edges wear the colour of the terminal."""
    s = side
    bow = {0: plate(300, livery, works=0)}
    parts = blade(shop, x+s*190, z+560, z-640, 150, 260, height, 5.2, 1.7, .5, -1500, bow)
    parts += blade(shop, x-s*150, z+380, z-560, 112, 260, height*.66, 6, 1.9, .5, -980, bow)
    parts += blade(shop, x+s*20, z+240, z-420, 66, 260, height*.84, 3, .5, .2, -1180, {'*': plate(280, DEEP, 0)})
    for t in parts: t.build()
    # Shaft glazing faces both ways out of the slot.
    top = height*.6
    for d, sign in ((292, 1), (-470, -1)):
        a, b = x+s*20-64, x+s*20+64
        p, q = ((a, z+d), (b, z+d)) if sign > 0 else ((b, z+d), (a, z+d))
        decks(shop, p, q, (300, 300), (top, top), 14, warm)
    # Cantilevered decks, like the eaves of a gate tower.
    for y, k, drop in ((height*.60, 1., 150), (height*.33, 1.22, 190)):
        w, f, r = 400*k, 700*k, 720*k
        plan = [(x-w*.8, z-r*.72), (x-w*.34, z-r), (x+w*.34, z-r), (x+w*.8, z-r*.72), (x+w, z+f*.1), (x+w*.42, z+f), (x-w*.42, z+f), (x-w, z+f*.1)]
        n = len(plan)
        prism(shop, plan, y, y, y-drop, -44, {'*': plate(210, HULL), 'top': None, 'bottom': plate(210, DEEP)}, chamfer=0).build()
        prism(shop, plan, y+46, y+96, y+46, 34, {'*': plate(190, HULL), 'top': plate(210, HULL), 'bottom': plate(210, DEEP)}, chamfer=8).build()
        for i in range(n):
            decks(shop, plan[(i+1) % n], plan[i], (y, y), (y+44, y+44), 16, .8, True)
    for u, h in ((.0, .19), (.35, .1)):
        px, pz = x+s*190, z-420-u*300
        shop.tube([(px, height*.9, pz), (px, height*(1+h), pz)], 26-16*u, 'alloy', 8)
        shop.tube([(px, height*(1+h), pz), (px, height*(1+h)+16, pz)], 34-10*u, 'strobe', 8)


def outrigger(shop, x, side, reach, warm):
    """Remote dock hull and the wing that joins it to the terminal."""
    hull = Hull([(33300, 520, 420, 210, 40, -560), (35600, 900, 900, 300, 60, -900), (37600, 820, 930, 330, 90, -760),
                 (39700, 520, 720, 340, 130, -330), (reach-900, 400, 640, 330, 150, -180), (reach, 300, 520, 320, 160, -60)])
    cuts = [33300, 35700, 37900, 39900, (39900+reach)/2, reach]
    for _ in shells(shop, hull, cuts, x, 15, chamfer=20, warm=warm, seam=.8): pass
    s = side
    for z0, z1, y0, y1, back in ((38500, 40150, 330, 560, 120), (36100, 37500, 260, 520, 60)):
        inner = 900 if z0 > 38000 else 2100
        a, b = sorted((s*inner, s*(abs(x)-200)))
        for lo, hi, lean in ((y1-150, y1, 16), (y0-170, y0-20, -16)):
            prism(shop, [(a, z0), (b, z0+back), (b, z1+back), (a, z1)], (lo+hi)/2, hi, lo, (lean, 0, lean, 0),
                  {'*': plate(330), 1: None, 3: None, 'bottom': plate(330, MID)}, chamfer=16).build()
        for p, q in (((a, z1), (b, z1+back)), ((b, z0+back), (a, z0))):
            decks(shop, p, q, (y0-20, y0-20), (y1-150, y1-150), 60, warm, bays=2)


def terminal(palette, index):
    shop = Shop('Terminal%d' % index, palette)
    warm = (.7, .6, .35)[index]
    livery = (TEAL, PALE, OXIDE)[index]
    #             z    half  roof  band top/bottom  keel
    hull = Hull([(30400, 1750, 900, 330, 60, -800), (32900, 2820, 1620, 400, 40, -1500), (35100, 3080, 2150, 440, 20, -1760),
                 (37400, 2380, 2060, 440, 40, -1420), (39200, 1240, 1420, 400, 80, -800), (41400, 780, 820, 330, 110, -440), (43120, 632, 520, 268, 128, -276)])
    cuts = [30400, 32700, 35000, 37200, 39000, 40700, 42100, 43120]
    if index == 2:
        # No berth at the tip of this one: the shells close into a bow.
        hull.rows.append((44300, 300, 330, 236, 146, -120))
        cuts.append(44300)
    for _ in shells(shop, hull, cuts, warm=warm): pass
    # Dorsal and ventral ridges, offset so the hull is not a mirror image.
    for z0, z1, x, w, y0, y1, up in ((31600, 34500, -500, 900, 1300, 2300, 1), (34700, 38300, -380, 760, 1700, 2720, 1), (38450, 40600, -240, 640, 900, 1780, 1),
                                    (32300, 36800, 420, 1000, -1500, -2350, -1), (36950, 39900, 300, 620, -900, -1760, -1)):
        flat = y1 if up > 0 else y0
        a, b = (y1, y1-(z1-z0)*.12) if up > 0 else (y1, y1+(z1-z0)*.16)
        top = level(a, z0, b, z1, 1) if up > 0 else y0
        base = y0 if up > 0 else level(a, z0, b, z1, -1)
        ridge = prism(shop, [(x-w, z0), (x+w, z0), (x+w*.7, z1), (x-w*.7, z1)], y0, top, base, (12, 17, 32, 17) if up > 0 else (-12, -17, -32, -17),
                      {'*': plate(430), 'bottom': None if up > 0 else plate(430, MID), 'top': plate(430) if up > 0 else None}, chamfer=30)
        if z1 > 38000:
            # Lounges under the crest look out over the berths.
            lo, hi = sorted((b-up*250, b-up*110))
            ridge.open(2, ridge.at(2, .16, lo), ridge.at(2, .84, hi), dict(kind='strip', recess=50, warm=warm, bay=(90, 190), walk=24), 14)
        ridge.build()
    for s in (-1, 1):
        reach = 45010 if index == 0 and s == 1 else 42840 if index == 0 else 44200 if index == 1 else 40400
        x = s*(3260 if index == 0 else 4190 if index == 1 else 5360)
        outrigger(shop, x, s, reach, warm)
        height = 5200 if index == 0 and s == 1 else 3600 if index == 0 else 4300 if s > 0 else 3300
        tower(shop, x, reach-770, s, height, warm, livery)
    # Everything above is laid out along +Z. Turn it to its own bearing.
    if not index: return shop
    turned = Shop(shop.seed, palette)
    turned.take(shop, Matrix.Rotation(index*tau/3, 4, 'Y'))
    return turned
