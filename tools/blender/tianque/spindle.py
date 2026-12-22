"""The axis of the port, the arms that carry the rings, the collector sails
and the ring line. Station metres, +Y along the axis.

A lit shaft stands inside armour staves, crossed by a few broad eaves. Three
long blades and three piers close around it like a bud: the arms of the fixed
rings spring from the piers, so every load path ends in something thick.
Each arm of the equator is a pair of hulls with a flight lane between them.
"""
from math import atan2, cos, degrees, pi, radians, sin, tan, tau
from mathutils import Matrix, Vector
from armour import ASH, Block, Sheet, Shop, prism, rect
from gatehouse import DEEP, HULL, MID, PALE, band
from rings import SHELL, decks, outline
from terminal import Hull, plate, shells


def bearing(a):
    return Matrix.Rotation(a, 4, 'Y')


def upright(a):
    """Frame of a hull laid out along Z, stood on end: Z up, Y outward."""
    out, up = Vector((sin(a), 0, cos(a))), Vector((0, 1, 0))
    x = out.cross(up)
    return Matrix((x, out, up)).transposed().to_4x4()


def facets(r, n, turn=0.):
    k = r/cos(pi/n)
    return [(k*sin(tau*(i+.5)/n+turn), k*cos(tau*(i+.5)/n+turn)) for i in range(n)]


def big(size, coat=HULL, **kw):
    return plate(size, coat, **dict(dict(fine=size*.55, course=round(size*.36)), **kw))


WIDE = dict(bay=(320, 700), decks=18, walk=44)


def staves(shop, y0, y1, r0, r1, n, gap, thick, coat=MID, warm=.7, turn=0., size=900):
    """Armour staves around a lit shaft, tapering with height."""
    lean = degrees(atan2(r0-r1, y1-y0))
    t = tan(pi/n)
    for i in range(n):
        a = turn+tau*i/n
        out, side = Vector((sin(a), cos(a))), Vector((cos(a), -sin(a)))
        ri = min(r0, r1)-thick
        at = lambda u, r: tuple(side*u+out*r)
        plan = [at(-r0*t+gap/2, r0), at(r0*t-gap/2, r0), at(ri*t-gap/2, ri), at(-ri*t+gap/2, ri)]
        prism(shop, plan, y0, y1, y0, (lean, 0, 0, 0), {'*': big(size, coat), 1: big(size*.7, DEEP), 3: big(size*.7, DEEP), 2: None}, chamfer=thick*.16).build()
        a += pi/n
        out, side = Vector((sin(a), 0, cos(a))), Vector((cos(a), 0, -sin(a)))
        k = radians(lean)
        f = Sheet(out*cos(k)+Vector((0, sin(k), 0)), out*((r0-thick*.62)/cos(pi/n))+Vector((0, y0, 0)), side)
        shop.strip(f, rect(-gap*.62, gap*.62, 0, (y1-y0)/cos(k)), dict(kind='strip', warm=warm, bay=(900, 900), decks=24, walk=40, recess=0))


def eave(shop, y, r, reach, n=18, warm=.8, size=560, coat=HULL):
    """Two broad decks around the shaft, the lower one wider, each a dark
    soffit, a lit gallery and a sloped roof."""
    for k, y in ((r+reach, y), (r+reach*.62, y+reach*.62)):
        h, deep = reach*.13, reach*.34
        prism(shop, facets(k, n), y, y, y-deep, -57, {'*': big(size, DEEP), 'top': None, 'bottom': None}, chamfer=0).build()
        prism(shop, facets(k*1.025, n), y+h, y+h+deep, y+h, 62, {'*': big(size*.8, coat, course=round(reach*.13)), 'top': big(size, MID), 'bottom': big(size, DEEP, fine=0)}, chamfer=reach*.016).build()
        ring = facets(k-34, n)
        for p, q in zip(ring, ring[1:]+ring[:1]): band(shop, p, q, (y, y), (y+h, y+h), 30, decks(warm, bay=(260, 520), walk=24, decks=8), 1, None)


def drum(shop, r, y0, y1, n, coat=HULL, lean=0, size=700, chamfer=30):
    prism(shop, facets(r, n), y0, y1, y0, lean, {'*': big(size, coat), 'bottom': big(size, MID)}, chamfer=chamfer).build()


def finial(shop, hull, z0, z1, size, coat, rake=30, flare=8):
    """Closing steps of a hull: two shells, each set back over a lit storey,
    then masts. Faces that all ran to one point would read as a small cone."""
    a, sign, span = hull.at(z0), 1 if z1 > z0 else -1, abs(z1-z0)
    top, low = a[1]-tan(radians(rake))*(a[2]-a[3])*.94, a[1]-tan(radians(flare))*(a[4]-a[5])
    mid = (a[3]+a[4])/2
    loop = ((a[1], a[4]), (a[1], a[3]), (top, a[2]), (-top, a[2]), (-a[1], a[3]), (-a[1], a[4]), (-low, a[5]), (low, a[5]))
    ring = lambda k, z: [Vector((x*k, mid+(y-mid)*k, z)) for x, y in loop]
    z = z0+sign*30
    for k0, k1, length in ((1, .7, .4), (.6, .34, .24)):
        end = z+sign*span*length
        lo, hi = ring(k0, z), ring(k1, end)
        planes = {'base': ((0, 0, -sign), lo[0], big(size, DEEP)), 'cap': ((0, 0, sign), hi[0], big(size*.6, MID))}
        for i in range(8): planes[i] = ((lo[(i+1) % 8]-lo[i]).cross(hi[i]-lo[i])*sign, lo[i], big(size, coat))
        Block(shop, planes, chamfer=30*k0, sharp=(1, 4, 0, 5)).build()
        z = end+sign*span*.022
        lo, hi = ring(k1*.8, end-sign*10), ring(k1*.8, z+sign*10)
        for i in range(8):
            wall = [lo[i], lo[(i+1) % 8], hi[(i+1) % 8], hi[i]]
            shop.mass('atrium', wall if sign > 0 else wall[::-1])
    slab = ring(.4, z)
    shop.loft([slab, ring(.33, z+sign*span*.012)] if sign > 0 else [ring(.33, z-span*.012), slab], coat)
    for x, y, reach, d in ((0, 0, 1, 34), (.16, .1, .62, 20), (-.12, -.14, .45, 20)):
        at = lambda h: (x*a[1], mid+y*(a[2]-a[5]), h)
        tip = z+(z1-z)*reach
        shop.tube([at(z), at(tip)], d, 'alloy', 8)
        if reach == 1: shop.tube([at(tip-20), at(tip+20)], 70, 'strobe', 8)


def standing(palette, name, rows, cuts, tips, size=1., split=0, coat=HULL, grain=1.3):
    """Vertical hull between two points. Rows give height, half-width and
    four radii from the outer face in: back, seam, seam, inner face."""
    sub, hull = Shop(name, palette), Hull(rows)
    for _ in shells(sub, hull, cuts, 0, 9, (30, 8), chamfer=46*size, joint=60, warm=.7, seam=size, coat=coat, grain=grain, split=split, look=dict(WIDE), ends=False): pass
    for z, tip in ((cuts[0], tips[0]), (cuts[-1], tips[1])): finial(sub, hull, z, tip, 480*grain, coat)
    return sub


LONG = [(-6400, 1080, 6900, 5650, 5330, 4600), (-2400, 1560, 8300, 6520, 6120, 5100), (3400, 1620, 9000, 7180, 6760, 5600),
        (8400, 1260, 8500, 6960, 6600, 5640), (12800, 640, 6900, 6020, 5780, 5100)]
PIER = [(-21600, 860, 6500, 5600, 5340, 4600), (-16600, 1240, 7300, 5950, 5600, 4500), (-9000, 1060, 7300, 6100, 5800, 4500),
        (-1200, 1620, 7700, 6150, 5750, 4200), (2400, 1560, 7600, 6100, 5720, 4200), (7000, 1000, 6700, 5700, 5450, 4500)]
HORN = [(22600, 600, 4500, 3600, 3360, 2500), (28800, 860, 6100, 4900, 4600, 3500), (36500, 700, 6500, 5500, 5240, 4300),
        (42000, 400, 6300, 5640, 5470, 4900)]


def spindle(palette):
    shop = Shop('Spindle', palette)
    # Shaft, from the keel up. The rotating ring turns on the gap at 17800.
    for y0, y1, r0, r1, n, gap, thick in (
            (-41800, -32200, 240, 900, 6, 90, 150), (-28200, -13400, 1500, 2900, 9, 420, 420), (-10800, 12200, 3150, 2950, 9, 640, 560),
            (24600, 34600, 1500, 900, 6, 240, 300), (35800, 41200, 640, 260, 6, 90, 130)):
        staves(shop, y0, y1, r0, r1, n, gap, thick, size=900 if r1 > 2000 else 560)
    # Collars where rings turn, arms land and one length meets the next.
    for y, r, reach, n in ((-32100, 900, 760, 12), (-28500, 1700, 1000, 18), (-12300, 2950, 1200, 18), (13400, 2850, 1500, 18), (23500, 1650, 1200, 18), (35000, 700, 560, 12)):
        eave(shop, y, r, reach, n, size=560 if r > 1200 else 360)
    for r, y0, y1, n, lean in ((3000, 12200, 16900, 9, 7), (2150, 18700, 23800, 9, 7), (1700, -31400, -28000, 9, 0)):
        drum(shop, r, y0, y1, n, MID, lean)
    shop.tube([(0, 16900, 0), (0, 18700, 0)], 4000, 'seam', 18)
    shop.tube([(0, -44600, 0), (0, -41800, 0)], 150, 'alloy', 10)
    shop.tube([(0, 41200, 0), (0, 44900, 0)], 90, 'alloy', 10)
    for y in (-44600, 44900): shop.tube([(0, y-14, 0), (0, y+14, 0)], 150, 'strobe', 10)
    long = standing(palette, 'Blade', LONG, [-6400, -1500, 3400, 8400, 12800], (-11600, 16700), 1.5, 130, ASH)
    pier = standing(palette, 'Pier', PIER, [-21600, -16600, -11800, -6200, -1200, 2400, 7000], (-26200, 12400), 1.5, 130)
    for k in range(3):
        shop.take(long, upright(tau*k/3+pi/3))
        shop.take(pier, upright(tau*k/3))
    horn = standing(palette, 'Horn', HORN, [22600, 28800, 33800, 38800, 42000], (18950, 45600), 1.1, 80, ASH, 1.2)
    fold = lambda y: 19300+(y-19300)*.74
    short = standing(palette, 'Horn2', [(fold(y), w*.86, *(p*.94 for p in rest)) for y, w, *rest in HORN], [fold(y) for y in (22600, 28800, 34200, 39000, 42000)], (18950, 38700), 1., 70, HULL, 1.2)
    shop.take(horn, upright(1.08+pi))
    shop.take(short, upright(1.08))
    # Struts tie the blades and horns to the shaft.
    for name, rows, r0, r1, turns in (('Ties', ((4900, 800, 1100), (-3300, 860, 1200), (9900, 460, 620)), 6300, 2500, [pi/3+tau*k/3 for k in range(3)]),
                                      ('Ties2', ((27400, 330, 560), (32600, 250, 440)), 4300, 900, (1.08, 1.08+pi))):
        ties = Shop(name, palette)
        for y, w, h in rows:
            prism(ties, [(-w, r0), (w, r0), (w*.7, r1), (-w*.7, r1)], y, y+h/2, y-h/2, (0, 16, 0, 16), {'*': big(520, MID), 0: None, 2: None}, chamfer=30).build()
        for a in turns: shop.take(ties, bearing(a))
    return shop


# ---- arms --------------------------------------------------------------------
def single(palette, name, rows, cuts, y, first=0., size=1., warm=.6, coat=HULL, root=None):
    arm, shop = Shop(name+'/arm', palette), Shop(name, palette)
    if root:
        shoulder = Hull([(z, w, *(y+k for k in rest)) for z, w, *rest in root])
        for _ in shells(arm, shoulder, [root[0][0], root[-1][0]], 0, 15, (17, 15), chamfer=44, warm=warm, seam=1.1, coat=coat, grain=1.4): pass
    for _ in shells(arm, Hull([(z, w, *(y+k for k in rest)) for z, w, *rest in rows]), cuts, chamfer=22*size, warm=warm, seam=size, coat=coat): pass
    for k in range(3): shop.take(arm, bearing(first+tau*k/3))
    return shop


def equator(palette):
    """Twin hulls either side of an open lane, tied by lit bridges."""
    arm, shop = Shop('Equator/arm', palette), Shop('Equator', palette)
    hull = Hull([(6900, 560, 860, 150, -70, -820), (11500, 420, 540, 120, -60, -520), (19000, 390, 470, 110, -60, -460), (26000, 520, 660, 150, -60, -640), (30500, 660, 900, 300, 60, -800)])
    cuts = [6900, 9300, 11900, 14300, 17000, 19600, 22000, 24700, 27400, 30500]
    for s in (-1, 1):
        for _ in shells(arm, hull, cuts, s*930, 14, chamfer=20, warm=.65, seam=.8): pass
    # A shoulder of the same make grips the pier.
    for _ in shells(arm, Hull([(6300, 2080, 1980, 190, -110, -1880), (9250, 1640, 980, 150, -90, -930)]), [6300, 9250], 0, 15, (17, 15), chamfer=52, warm=.7, seam=1.3, grain=1.5): pass
    for z, w, y, h in ((8100, 700, 420, 260), (13100, 420, 300, 190), (15700, 640, -330, -210), (20800, 460, 300, 180), (23300, 760, -400, -230), (26100, 560, 420, 210)):
        lo, hi = sorted((y, y+h))
        third = (hi-lo)/3
        for a, b, lean in ((lo, lo+third, -14), (hi-third, hi, 14)):
            prism(arm, [(-640, z-w), (640, z-w), (640, z+w), (-640, z+w)], (a+b)/2, b, a, (lean, 0, lean, 0), {'*': plate(260), 1: None, 3: None, 'bottom': plate(260, MID)}, chamfer=12).build()
        for p, q in (((-640, z+w-30), (640, z+w-30)), ((640, z-w+30), (-640, z-w+30))):
            band(arm, p, q, (lo+third-8, lo+third-8), (hi-third+4, hi-third+4), 30, decks(.8, walk=18), 1, None)
    for k in range(3): shop.take(arm, bearing(tau*k/3))
    sails(shop, palette)
    outline(shop, 'Equator')
    return shop


def residence(palette):
    shop = single(palette, 'Residence', [(3000, 900, 640, 130, -130, -620), (7600, 620, 440, 100, -100, -430), (14500, 520, 380, 90, -90, -370), (20200, 700, 470, 110, -110, -460), (22600, 900, 620, 130, -130, -610)],
                  [3000, 5600, 8600, 11600, 14600, 17600, 20200, 22600], 17800, .654, .9, .75, SHELL)
    # The hub turns between two fixed drums.
    eave(shop, 17700, 2500, 1500, 12, coat=SHELL)
    drum(shop, 3300, 17060, 18540, 12, SHELL)
    outline(shop, 'Residence')
    return shop


def works(palette):
    shop = single(palette, 'Works', [(6600, 760, 600, 110, -110, -600), (11500, 540, 440, 90, -90, -440), (20500, 520, 420, 90, -90, -420), (25400, 700, 520, 100, -100, -540), (27760, 900, 640, 90, -60, -700)],
                  [6600, 9000, 11600, 14200, 17000, 19800, 22600, 25200, 27760], -16600, 0, .8, .85, MID, [(5900, 1660, 1500, 150, -150, -1500), (8400, 1120, 800, 120, -120, -800)])
    shop.take(single(palette, 'Keel', [(1500, 460, 380, 80, -80, -380), (5200, 340, 290, 60, -60, -290), (9800, 340, 290, 60, -60, -290), (12600, 520, 380, 56, -38, -420)],
                     [1500, 4200, 7000, 9800, 12600], -29700, .61, .6, .85, MID), Matrix.Identity(4))
    outline(shop, 'Works')
    return shop


def sails(shop, palette):
    """Three sets of collector petals on the outer rim."""
    sub = Shop('Sails', palette)
    prism(sub, [(-1500, 36200), (1500, 36200), (980, 38300), (560, 39700), (-560, 39700), (-980, 38300)], -330, -120, -700, (6, 14, 14, 20, 14, 14), {'*': plate(330), 'bottom': plate(330, MID)}, chamfer=20).build()
    for turn, reach in ((0, 8600), (-15, 7400), (15, 7400)):
        a, tilt = radians(turn), radians(33)
        out = Vector((sin(a)*cos(tilt), -sin(tilt), cos(a)*cos(tilt)))
        side = Vector((cos(a), 0, -sin(a)))
        n = out.cross(side).normalized()
        if n.y < 0: side, n = -side, -n
        root = Vector((sin(a)*2300, -430, 38600+(cos(a)-1)*2300))
        f = Sheet(n, root, side)
        sub.box(root+out*reach*.5, side, n, out, (130, 170, reach+500), HULL, 26)
        rows = round(reach/860)
        for i in range(rows):
            y0, y1 = 620+(reach-620)*i/rows+18, 620+(reach-620)*(i+1)/rows-18
            w = 1120*(1-.28*abs(2*(i+.5)/rows-.8)**2)
            sign = 1 if f.y.dot(out) > 0 else -1
            for s in (-1, 1):
                x0, x1 = sorted((s*96, s*w))
                a0, a1 = sorted((sign*y0, sign*y1))
                sub.mass('cells', [f.at(x, y, 26) for x, y in ((x0, a0), (x1, a0), (x1, a1), (x0, a1))])
                sub.mass('slate', [f.at(x, y, -26) for x, y in ((x0, a1), (x1, a1), (x1, a0), (x0, a0))])
                for x in (x0, x1): sub.box(f.at(x, (a0+a1)/2, 0), f.x, f.n, f.y, (26, 62, y1-y0+20), HULL, 5)
                for y in (a0, a1): sub.box(f.at((x0+x1)/2, y, 0), f.y, f.n, f.x, (26, 62, x1-x0+20), HULL, 5)
                for k in range(1, 5): sub.bar(f, x0+(x1-x0)*k/5-3, x0+(x1-x0)*k/5+3, a0, a1, 20, 34, 'alloy', upright=True)
        tip = root+out*(reach+250)
        sub.tube([tip, tip+out*160], 26, 'strobe', 8)
    for k in range(3): shop.take(sub, bearing((k*2+.86)*pi/3))


# ---- ring line -----------------------------------------------------------------
def train(palette):
    """Eight trains under the equator, nine cars each."""
    car, shop = Shop('Car', palette), Shop('Train', palette)
    for i in range(9):
        turn = (i-4)*.006
        m = bearing(turn)
        f = lambda x, y, z: m @ Vector((x, y, 34838+z))
        ax = [m.to_3x3() @ Vector(v) for v in ((0, 0, 1), (0, 1, 0), (1, 0, 0))]
        nose = i in (0, 8)
        car.box(f(0, -2068, 0), *ax, (54, 46, 192), HULL if i % 4 else PALE, 15, 'steel')
        car.box(f(0, -2040, 0), *ax, (22, 24, 150), 'slate', 3)
        for s in (-1, 1): car.box(f(0, -2062, s*27), *ax, (1.4, 13, 176), 'atrium' if i % 3 else 'office')
        car.box(f(0, -2091.5, 0), *ax, (8, 1.2, 170), 'gold')
        if nose:
            s = -1 if i == 0 else 1
            car.box(f(s*97, -2066, 0), *ax, (34, 18, 4), 'white' if s > 0 else 'hot', 4)
    for k in range(8): shop.take(car, bearing(tau*k/8))
    return shop
