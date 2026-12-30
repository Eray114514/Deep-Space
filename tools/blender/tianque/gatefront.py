"""The front of A01: a dark rampart between the two wings with the lock let
into it, the white brow above, and the two leaves of the outer door. Berth
metres, origin in the middle of the opening, +Z outbound, +Y up.

Three shades and few large faces. The brow is white armour, the rampart is
graphite, everything sunk is near black. Detail lies in joints and channels.

What stands behind z = -.98 and the armour on the hall side of the leaves
belong to hangar/. The seam of the leaves follows the same teeth on both
sides: TEETH here and `leaf` in hangar/threshold.py.
"""
from functools import lru_cache
from math import cos, hypot, radians, sin, sqrt
from pathlib import Path
import random
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt
from armour import FLOOR, MID, Sheet, Shop, area, bounds, clip, edges, mitre, rect, shrink

WHITE = (.43, .434, .420, 0)
RIM = (.40, .406, .400, 0)
STEEL = (.200, .207, .212, 0)
GRAPHITE = (.080, .085, .091, 0)
BARE = (.24, .245, .25, .25)     # machined, unpainted
GUNMETAL = (.118, .124, .130, 0)
IRON = (.060, .065, .070, 0)
INK = (.020, .023, .026, 0)
PRINT = (.115, .120, .126, 0)
CHALK = (.36, .365, .36, 0)

FACE = 36.                      # rampart
LIP = 40.                       # bright rim of the mouth
MOUTH = (78., 52., 26.)         # half width, height and corner cut
FLANGE = (53., 27., 8.93)
THROAT = (48., 22., 6.)
STEP = 9.                       # the reveal ends here, on a ledge round the throat
SLOT = 3.                       # the leaves run between the hall and this plane
SILL = -22.
NOSE = 15.                      # outer edge of the threshold
RIMMED, MOAT = 4.2, 9.5         # width of the rim, and out to the rampart
BROW = 102., 60.                # lower edge of the lintel, y and z
LEAN = 21.
FOLD, SPLAY = 124., 10.         # the rampart turns towards the wings
UP, OUT = Vector((0, 1, 0)), Vector((0, 0, 1))


def lamp(k, warm=False):
    """Luminous finish. Strength 3.7 is a tube."""
    return (1., .81, .60, -k) if warm else (.80, .92, 1., -k)


def arch(shape, floor, d=0.):
    """Outline from the foot on the right over the top to the foot on the
    left, moved outwards by d."""
    x, y, c = shape
    k = (sqrt(2)-1)*d
    right = [(x+d, floor), (x+d, y-c+k), (x-c+k, y+d)]
    return right+[(-a, b) for a, b in right[::-1]]


def pairs(ring):
    return list(zip(ring, ring[1:]))


# ---- casting -------------------------------------------------------------
def inside(p, ring):
    odd = False
    for a, b in zip(ring, ring[1:]+ring[:1]):
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < a[0]+(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1]): odd = not odd
    return odd


def fill(rings, grid=0.):
    """Triangles over an outline and its holes, with points on a lattice for
    baked light."""
    points, runs = [], []
    for ring in rings:
        n = len(points)
        points += [Vector(p[:2]) for p in ring]
        runs += [(n+i, n+(i+1) % len(ring)) for i in range(len(ring))]
    if grid:
        x, y = [p[0] for p in rings[0]], [p[1] for p in rings[0]]
        near = [(a[0], a[1], b[0]-a[0], b[1]-a[1]) for ring in rings for a, b in zip(ring, ring[1:]+ring[:1])]
        for i in range(int(min(x)//grid), int(max(x)//grid)+2):
            for j in range(int(min(y)//grid), int(max(y)//grid)+2):
                p = i*grid, j*grid
                if not inside(p, rings[0]) or any(inside(p, r) for r in rings[1:]): continue
                if any(hypot(p[0]-ax-dx*t, p[1]-ay-dy*t) < grid*.25 for ax, ay, dx, dy in near
                       for t in (max(0, min(1, ((p[0]-ax)*dx+(p[1]-ay)*dy)/max(1e-9, dx*dx+dy*dy))),)): continue
                points.append(Vector(p))
    verts, _, faces, *_ = delaunay_2d_cdt(points, runs, [], 0, 1e-5)
    out = []
    for f in faces:
        q = [tuple(verts[i]) for i in f]
        c = sum(p[0] for p in q)/3, sum(p[1] for p in q)/3
        if not inside(c, rings[0]) or any(inside(c, r) for r in rings[1:]): continue
        s = area(q)
        if abs(s) > 1e-5: out.append(q if s > 0 else q[::-1])
    return out


def split(ring, grid):
    """Extra corners along the edges, the same share of each on every ring."""
    return [max(1, round(hypot(b[0]-a[0], b[1]-a[1])/grid)) if grid else 1 for a, b in zip(ring, ring[1:]+ring[:1])]


def walk(ring, counts):
    return [(a[0]+(b[0]-a[0])*k/n, a[1]+(b[1]-a[1])*k/n) for a, b, n in zip(ring, ring[1:]+ring[:1], counts) for k in range(n)]


def casting(shop, f, outline, top, thick, lip, coat, wall=None, grid=0., holes=(), far=True, rough=1.):
    """One heavy plate of any outline: walls, a real chamfer and a flat."""
    shade = lambda c, k: tuple(v*k for v in c[:3])+(c[3],)
    coat = shade(coat, rough)
    wall = wall or shade(coat, .8)
    inner = []
    for ring in [outline, *holes]:
        marked = [(x, y, 1) for x, y in ring]
        core = [p[:2] for p in mitre(marked, lip)]
        counts = split(core, grid)
        a, b = walk(ring, counts), walk(core, counts)
        lo, mid, hi = [f.at(x, y, top-thick) for x, y in a], [f.at(x, y, top-lip) for x, y in a], [f.at(x, y, top) for x, y in b]
        for i in range(len(a)):
            j = (i+1) % len(a)
            if thick > lip: shop.face(wall, [lo[i], lo[j], mid[j], mid[i]])
            shop.face(shade(coat, 1.05), [mid[i], mid[j], hi[j], hi[i]])
        inner.append(b)
    for q in fill(inner, grid): shop.face(coat, [f.at(*p, top) for p in q])
    if far:
        for q in fill([outline, *holes]): shop.mass(coat, [f.at(*p, top-.4) for p in q])


def quad(shop, f, x0, x1, y0, y1, z, coat, mass=False):
    q = [f.at(x, y, z) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    (shop.mass if mass else shop.face)(coat, q)


def rail(shop, f, section, x0, x1, coats, caps=True, mass=False):
    """Section in (height, depth) drawn along x, up the front and back over
    the top. One paint, or one for every side."""
    n = len(section)
    put = shop.mass if mass else shop.face
    for i in range(n):
        coat = coats[i] if isinstance(coats, list) else coats
        if not coat: continue
        a, b = section[i], section[(i+1) % n]
        put(coat, [f.at(x0, *a), f.at(x1, *a), f.at(x1, *b), f.at(x0, *b)])
    if not caps: return
    end = next(c for c in coats if c) if isinstance(coats, list) else coats
    # Depth runs to the left when looking along x.
    flat = [(-w, v) for v, w in section]
    for q in fill([flat]):
        put(end, [f.at(x0, v, -u) for u, v in q][::-1])
        put(end, [f.at(x1, v, -u) for u, v in q])


def strip(shop, f, a, b, z, width, power, reach, aim, bright=3.4, run=26., off=1.6):
    """A long light with hardly a joint, and its baked wash from `off` metres
    in front of it."""
    length = hypot(b[0]-a[0], b[1]-a[1])
    x, y = (b[0]-a[0])/length, (b[1]-a[1])/length
    n = max(1, round(length/run))
    for k in range(n):
        lo, hi = length*k/n+.25, length*(k+1)/n-.25
        shop.face(lamp(bright), [f.at(a[0]+x*t-y*s*width/2, a[1]+y*t+x*s*width/2, z) for t, s in ((lo, -1), (hi, -1), (hi, 1), (lo, 1))])
    m = max(1, round(length/11))
    for k in range(m):
        t = length*(k+.5)/m
        shop.lamp(f.at(a[0]+x*t, a[1]+y*t, z)+Vector(aim).normalized()*off, aim, power, reach, -1.1)


# ---- print ---------------------------------------------------------------
FONTS = Path(__file__).resolve().parents[3]/'assets/fonts'


@lru_cache(None)
def letters(text, weight=600, spacing=1.):
    """Triangles of a line of text one capital high, from its lower left."""
    import bpy
    curve = bpy.data.curves.new('Print', 'FONT')
    curve.font = bpy.data.fonts.load(str(FONTS/('barlow-semi-condensed-latin-%d-normal.woff2' % weight)), check_existing=True)
    curve.body, curve.space_character, curve.resolution_u = text, spacing, 6
    ob = bpy.data.objects.new('Print', curve)
    bpy.context.scene.collection.objects.link(ob)
    mesh = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    mesh.calc_loop_triangles()
    at = [v.co for v in mesh.vertices]
    x, y = min(v.x for v in at), min(v.y for v in at)
    k = 1/(max(v.y for v in at)-y)
    out = []
    for t in mesh.loop_triangles:
        q = [((at[i].x-x)*k, (at[i].y-y)*k) for i in t.vertices]
        s = area(q)
        if abs(s) > 1e-7: out.append(q if s > 0 else q[::-1])
    bpy.data.objects.remove(ob)
    return out


def printed(shop, f, text, x, y, height, coat, weight=600, spacing=1.):
    """Lay paint on the sheets that `shop` is about to fit to this face."""
    shop.print(f, [[(x+u*height, y+v*height) for u, v in q] for q in letters(text, weight, spacing)], coat)


# ---- long rooms ----------------------------------------------------------
def room(k):
    """A lit surface of this strength inside a long room."""
    return (1.*k/.62, .81*k/.62, .60*k/.62, -.62)


def gallery(shop, f, x0, x1, y0, y1, face, deep, power=.36, bay=7.2):
    """One long lit deck behind mullions, from floor y0 to ceiling y1. Seen
    from below it shows its ceiling, so the lamps run there."""
    back, h = face-deep, y1-y0
    r = random.Random('gallery/%.0f/%.0f' % (f.at(x0, y0).x, f.at(x0, y0).y))
    level = lambda y, za, zb, up: [f.at(x, y, z) for x, z in ((x0, za), (x1, za), (x1, zb), (x0, zb))][::-1 if up else 1]
    shop.face(MID, level(y0, back, face, True))
    shop.face(room(power*.5), level(y1, back, face, False))
    for k in (.24, .68):
        z = back+deep*k
        shop.face(lamp(2.6, True), level(y1-.12, z-.16, z+.16, False))
    for x, flip in ((x0, False), (x1, True)):
        q = [f.at(x, y, z) for y, z in ((y0, face), (y0, back), (y1, back), (y1, face))]
        shop.face(IRON, q[::-1] if flip else q)
    quad(shop, f, x0, x1, y0, y1, back-.4, room(power*.8), True)
    # Rooms of a few bays each. Some are dark.
    n = max(1, round((x1-x0)/bay))
    at = lambda i: x0+(x1-x0)*i/n
    i = 0
    while i < n:
        j = min(n, i+r.choice((2, 3, 5, 8, 11)))
        if n-j < 2: j = n
        k = power*r.choice((1, 1, .8, .55, .55, .3, .07))
        for a, b, m in ((0, .42, .55), (.42, .84, .85), (.84, 1, 1.5)): quad(shop, f, at(i), at(j), y0+h*a, y0+h*b, back, room(k*m))
        if j < n: shop.block(f, at(j)-.2, at(j)+.2, y0, y1, back, face-1.2, IRON, IRON)
        with shop.on('fine'):
            x = at(i)+r.uniform(1, 4)
            while x < at(j)-6:
                w = r.choice((1.4, 2.2, 3.4, 5.2))
                shop.block(f, x, x+w, y0, y0+min(h*.34, r.choice((1.1, 1.1, 1.3, 2.1))), back+.8, back+2, GRAPHITE, IRON)
                x += w+r.choice((1.5, 3, 6, 11, 17))
        i = j
    for i in range(1, n):
        wide = .42 if i % 6 == 0 else .11
        shop.bar(f, at(i)-wide, at(i)+wide, y0, y1, face-1.1, face-.35, BARE, IRON, upright=True)
    shop.bar(f, x0, x1, y0+h*.76, y0+h*.76+.18, face-.9, face-.45, IRON)
    n = max(1, round((x1-x0)/30))
    for i in range(n): shop.lamp(f.at(x0+(x1-x0)*(i+.5)/n, (y0+y1)/2, face+1.5), f.n*.5-f.y*.86, power*.8, 34, -.4)


def decks(shop, f, poly, style):
    """A few long lit decks one above the other and blank wall between them.
    `layers` gives the heights of the lit ones, the same all round a hull."""
    x0, x1, y0, y1 = bounds(poly)
    deep, layers = style['recess'], [(a-f.o.y, b-f.o.y) for a, b in style['layers']]
    r = random.Random('decks/%.0f/%.0f' % (f.at(x0, y0).x, f.at(x0, y0).z))
    front = -deep*.34
    look = dict(size=90, coat=GRAPHITE, fine=18, gap=.4, depth=deep, lip=.4, rise=0, slit=.16, step=.3, fit=0, open=0, ease=.1)
    quad(shop, f, x0-9, x1+9, y0-9, y1+9, -deep-.6, INK, True)
    floor = y0
    # The run may end under a sloping hull.
    rows = list(edges(poly))
    def under(q):
        for m, n, c, _ in rows:
            if abs(n) > .5 and abs(m) > 1e-3 and len(q) > 2: q = clip(q, m, n, c, .2)
        return q
    def reach(y):
        a, b = x0, x1
        for m, n, c, _ in rows:
            if abs(m) < 1e-3: continue
            if m > 0: b = min(b, (c-n*y)/m)
            else: a = max(a, (c-n*y)/m)
        return a, b
    def blank(a, b):
        if b-a < 2: return
        x = x0
        while x < x1-1:
            w = r.uniform(58, 120)
            if x1-x-w < 26: w = x1-x
            q = under(rect(x, x+w, a, b, .2))
            if len(q) > 2: shop.sheet(f, q, look, GRAPHITE, front+r.choice((0, 0, -1.2)), r.choice((.86, .95, 1, 1.05)))
            x += w
    for a, b in layers:
        if a < y0+1 or b > y1-1: continue
        blank(floor, a-1.3)
        lo, hi = reach(b+3)
        shop.block(f, lo, hi, a-1.3, a, -deep, front+2.2, STEEL, IRON, .3)
        x = lo
        while x < hi-1:
            w = r.uniform(70, 170)
            if hi-x-w < 40: w = hi-x
            shut = r.choice((9, 14, 22))
            gallery(shop, f, x, x+w-shut, a, b, front-1.4, min(7, deep*.5), style.get('glow', .36))
            shop.block(f, x+w-shut, x+w, a, b, -deep, front-.6, IRON, INK, .3)
            x += w
        shop.block(f, lo, hi, b, b+.9, -deep, front+.9, GRAPHITE, IRON, .25)
        floor = b+.9
    blank(floor, y1)


def mains(shop, f, x0, x1, y0, y1, floor, seed):
    """Pipes, a duct, their saddles and now and then a set along a channel."""
    r = random.Random('mains/'+seed)
    h, busy = y1-y0, x0
    y, limit, rows = y0+.5, y1-max(1.2, h*.24), []
    while y < limit:
        d = min(h*.3, r.choice((.6, .9, .9, 1.4, 2.2, 3.6 if h > 20 else 1.4)))
        if y+d > limit: break
        rows.append((y+d/2, d, d > 3, r.choice((MID, MID, STEEL, IRON))))
        y += d+r.choice((.3, .5, 1.6))
    for q, d, duct, coat in rows:
        if duct: shop.block(f, x0, x1, q-d/2, q+d/2, floor, floor+d*.9, coat, IRON, .5)
        else: shop.tube([f.at(x0, q, floor+d*.72), f.at(x1, q, floor+d*.72)], d, coat, 10)
    n = max(1, round((x1-x0)/19))
    for i in range(n):
        x = x0+(x1-x0)*(i+.5)/n
        for q, d, duct, coat in rows:
            if duct: shop.block(f, x-.4, x+.4, q-d/2-.2, q+d/2+.2, floor, floor+d*.9+.2, IRON, INK, .1)
            else: shop.tube([f.at(x-.45, q, floor+d*.72), f.at(x+.45, q, floor+d*.72)], d*1.16, IRON, 10)
        shop.block(f, x-.8, x+.8, y0, y, floor, floor+.6, IRON, INK, .1)
        if r.random() < .3 and x > busy:
            w, k = r.choice((4, 9, 13, 21)), r.choice((.36, .5, .66))
            shop.block(f, x+3, x+3+w, y0+h*.08, y0+h*k, floor, floor+min(5, h*.34), GRAPHITE, IRON, .3)
            busy = x+3+w+60


def channel(shop, f, x0, x1, y0, y1, depth, seed, light=True, coat=GRAPHITE):
    """A run sunk between two courses, open at both ends."""
    wall = tuple(c*.55 for c in coat[:3])+(0,)
    for y, flip in ((y0, False), (y1, True)):
        q = [f.at(x, y, z) for x, z in ((x0, 0), (x1, 0), (x1, -depth), (x0, -depth))]
        shop.face(wall, q[::-1] if flip else q)
    quad(shop, f, x0, x1, y0, y1, -depth, INK)
    quad(shop, f, x0, x1, y0, y1, -depth-.3, INK, True)
    mains(shop, f, x0, x1, y0, y1, -depth, seed)
    if light:
        g = Sheet(-f.y, f.at(0, y1, 0), f.x)
        z = (-depth*.38)
        # In this sheet y runs along the normal of the wall.
        s = 1 if g.y.dot(f.n) > 0 else -1
        strip(shop, g, (x0, s*z), (x1, s*z), .12, .42, .42, 22, -f.y*.8-f.n*.6)


# ---- rampart -------------------------------------------------------------
def notch(y):
    """Half width of the recess round the mouth at a height."""
    (_, _), (x, y1), (x2, y2), *_ = arch(MOUTH, -70, MOAT)
    return x if y <= y1 else x-(y-y1) if y < y2-.01 else 0


SHOULDER, HEAD = (arch(MOUTH, -70, MOAT)[i][1] for i in (1, 2))


def facets():
    """The three faces of the rampart as (sheet, x0, x1)."""
    a = radians(SPLAY)
    right = Sheet((-sin(a), 0, cos(a)), (FOLD, 0, FACE), (cos(a), 0, sin(a)))
    left = Sheet((sin(a), 0, cos(a)), (-FOLD, 0, FACE), (cos(a), 0, -sin(a)))
    return left, Sheet(OUT, (0, 0, FACE), (1, 0, 0)), right


def rampart(shop):
    left, mid, right = facets()
    far = 132.
    look = dict(size=80, coat=GRAPHITE, fine=18, gap=.42, depth=3.4, lip=.5, rise=0, slit=.16, step=.34, fit=0, open=0, ease=.1)
    r = random.Random('A01/rampart')
    # Lower edge, upper edge, how far it stands out, shade, joints per face.
    courses = [(-72, -47, 2.4, .80, (34,), (70,)), (-47, -25, 2.4, .86, (), (46,)), (-18.5, 6, 0, 1., (), (84,)), (6, 16, 0, .96, (), (22,)),
               (16, SHOULDER, 0, 1.04, (), (58,)), (SHOULDER, HEAD, 2.6, .94, (), (64,)), (75, 101, 1.2, 1., (-70, 46), (74,))]
    # The one long window on each side.
    window = {-1: (-116., -12.), 1: (52., 131.)}
    bed = lambda f, q: (shop.face(INK, [f.at(x, y, -3) for x, y, *_ in q]), shop.mass(INK, [f.at(x, y, -3.4) for x, y, *_ in q]))
    for y0, y1, rise, shade, inner, outer in courses:
        style = look
        for s in (-1, 1):
            f, sign = (left, -1) if s < 0 else (right, 1)
            cuts = [0., *outer, far]
            row = [(min(a*sign, b*sign), max(a*sign, b*sign)) for a, b in zip(cuts, cuts[1:])]
            if y0 == 6:
                a, b = window[s]
                row = [q for q in ((min(0, far*s), a), (b, max(0, far*s))) if q[1]-q[0] > 4]
                gallery(shop, f, a, b, y0+1.3, y1-1.5, -1.6, 6.5)
                for u, v in ((y0, y0+1.3), (y1-1.5, y1)): shop.block(f, a, b, u+.1, v-.1, -8, 0, GRAPHITE, IRON, .25)
            for a, b in row:
                bed(f, rect(a, b, y0, y1))
                shop.sheet(f, rect(a, b, y0, y1, .21), style, GRAPHITE, rise, shade*r.choice((.94, .98, 1, 1.03)))
        if y0 >= HEAD:
            cuts = [-FOLD, *inner, FOLD]
            bed(mid, rect(-FOLD, FOLD, y0, y1))
            for a, b in zip(cuts, cuts[1:]): shop.sheet(mid, rect(a, b, y0, y1, .21), style, GRAPHITE, rise, shade*r.choice((.95, 1, 1.04)))
            continue
        lo, hi = notch(y0+.01), notch(y1-.02)
        for s in (-1, 1):
            q = [(lo, y0, .21), (FOLD, y0, .21), (FOLD, y1, .21), (hi, y1, .21)]
            if s < 0: q = [(-x, y, g) for x, y, g in q[::-1]]
            bed(mid, q)
            for cut in [*inner, None]:
                part = q
                if cut:
                    part, q = clip(q, s, 0, cut, .21), clip(q, -s, 0, -cut, .21)
                if len(part) > 2: shop.sheet(mid, part, style, GRAPHITE, rise, shade*r.choice((.96, 1, 1.03)))
    # Two runs cut through from wing to wing. The upper one passes over the
    # mouth and takes in the head of its recess.
    for f, a, b, k in ((left, -far, 0, 'l'), (right, 0, far, 'r')):
        channel(shop, f, a, b, -25, -18.5, 5.5, 'low/'+k)
        channel(shop, f, a, b, HEAD, 75, 8, 'high/'+k, True)
    for s in (-1, 1):
        a, b = sorted((s*notch(-20), s*FOLD))
        channel(shop, mid, a, b, -25, -18.5, 5.5, 'low/%d' % s)
    channel(shop, mid, -FOLD, FOLD, HEAD, 75, 8, 'high')


def rim(shop):
    """Bright rim of the mouth, and the dark recess between it and the wall."""
    floor = -70.
    f = Sheet(OUT, (0, 0, 0), (1, 0, 0))
    a, b, c = (arch(MOUTH, floor, d) for d in (0, RIMMED, MOAT))
    joints = {0: (.36, .70), 1: (), 2: (.21, .47, .80), 3: (), 4: (.30, .64)}
    for i in range(5):
        cuts = [0, *joints[i], 1]
        for t0, t1 in zip(cuts, cuts[1:]):
            at = lambda ring, t: tuple(ring[i][k]+(ring[i+1][k]-ring[i][k])*t for k in (0, 1))
            q = [(*at(a, t0), .09), (*at(b, t0), .09), (*at(b, t1), .09), (*at(a, t1), .09)]
            q = q if area(q) > 0 else q[::-1]
            casting(shop, f, [p[:2] for p in shrink(q)], LIP, 13, .6, RIM, tuple(v*.5 for v in RIM[:3])+(0,), 9)
        # Floor of the recess, with a line of light and the mains.
        p, q = [Vector((*v[i], 0)) for v in (b, c)], [Vector((*v[i+1], 0)) for v in (b, c)]
        flat = [(*b[i],), (*c[i],), (*c[i+1],), (*b[i+1],)]
        flat = flat if area(flat) > 0 else flat[::-1]
        shop.face(INK, [f.at(*v, FACE-8) for v in flat])
        shop.mass(INK, [f.at(*v, FACE-8.4) for v in flat])
        outer = [f.at(*c[i], FACE), f.at(*c[i+1], FACE), f.at(*c[i+1], FACE-8), f.at(*c[i], FACE-8)]
        shop.face(IRON, outer)
    g = lambda d, z: [f.at(*p, z) for p in arch(MOUTH, floor, d)]
    shop.tube(g(RIMMED+3.9, FACE-7), 1.5, MID, 12)
    shop.tube(g(RIMMED+2.5, FACE-7.2), .8, STEEL, 10)
    ring = arch(MOUTH, floor, RIMMED+1.0)
    for p, q in pairs(ring): strip(shop, f, p, q, FACE-6.6, .55, .55, 20, (0, 0, 1), 3.6, 40)


def funnel(shop):
    """Reveal from the mouth in to the ledge: two courses of slabs with a
    single line of light between them."""
    a, b = arch(MOUTH, -70), arch(FLANGE, -70)
    front = LIP-1.
    for i in range(5):
        c, d = Vector((*a[i], front)), Vector((*a[i+1], front))
        e, h = Vector((*b[i], STEP)), Vector((*b[i+1], STEP))
        run = (d-c).normalized()
        n = run.cross(e-c).normalized()
        if n.z < 0: n = -n
        g = Sheet(n, c, run)
        flat = [g.local(p) for p in (c, d, h, e)]
        flat = flat if area(flat) > 0 else flat[::-1]
        at = lambda u, t: g.local(c.lerp(d, u).lerp(e.lerp(h, u), t))
        deep = [g.local(p) for p in (c, d, h.lerp(d, -.14), e.lerp(c, -.14))]
        deep = deep if area(deep) > 0 else deep[::-1]
        for z, put, coat in ((-1.6, shop.face, INK), (-2, shop.mass, IRON)): put(coat, [g.at(*p, z) for p in deep])
        legs = i in (0, 4)
        for t0, t1, cuts, top, coat in ((.035, .52, (.36, .66) if legs else (.23, .56, .81) if i == 2 else (), 1.0, STEEL),
                                        (.60, .985, (.52,) if legs else (.38, .68) if i == 2 else (), 0., GRAPHITE)):
            if i == 4: cuts = tuple(1-c for c in cuts[::-1])
            cuts = [0, *cuts, 1]
            for u0, u1 in zip(cuts, cuts[1:]):
                q = [at(u, t) for u, t in ((u0, t0), (u1, t0), (u1, t1), (u0, t1))]
                q = q if area(q) > 0 else q[::-1]
                q = [p[:2] for p in shrink([(*p, .24) for p in q])]
                casting(shop, g, q, top, 2.2, .3, coat, None, 9)
        p, q = at(0, .56), at(1, .56)
        strip(shop, g, p, q, -1.2, .6, .5, 24, tuple(n), 3.4, 44)


def throat(shop):
    """Ledge, jambs and the slot the leaves run in."""
    f = Sheet(OUT, (0, 0, 0), (1, 0, 0))
    x, y, c = THROAT
    full = [(x, SILL+c), (x, y-c), (x-c, y), (-x+c, y), (-x, y-c), (-x, SILL+c), (-x+c, SILL), (x-c, SILL)]
    lip, flange = arch(THROAT, SILL+c), arch(FLANGE, SILL)
    # Ledge, on a backing that closes it to the reveal.
    b = 9.
    hole = [(u, v) for u, v in full]
    for put, z in ((shop.face, STEP-2.4), (shop.mass, STEP-2.8)):
        for q in fill([[(FLANGE[0]+b, SILL-b), (FLANGE[0]+b, FLANGE[1]+b), (-FLANGE[0]-b, FLANGE[1]+b), (-FLANGE[0]-b, SILL-b)], hole]): put(INK, [f.at(*p, z) for p in q])
    for i in range(5):
        cuts = {0: (0, .55, 1), 2: (0, .30, .74, 1), 4: (0, .45, 1)}.get(i, (0, 1))
        for u0, u1 in zip(cuts, cuts[1:]):
            at = lambda ring, u: tuple(ring[i][k]+(ring[i+1][k]-ring[i][k])*u for k in (0, 1))
            q = [at(lip, u0), at(flange, u0), at(flange, u1), at(lip, u1)]
            q = q if area(q) > 0 else q[::-1]
            casting(shop, f, [p[:2] for p in shrink([(*p, .1) for p in q])], STEP, 2.4, .3, STEEL, None, 5)
    for s in (-1, 1):
        # Cut corners on the threshold.
        q = [(s*x, SILL+c), (s*(x-c), SILL), (s*FLANGE[0], SILL), (s*FLANGE[0], SILL+c)]
        q = q if area(q) > 0 else q[::-1]
        casting(shop, f, q, STEP-.3, 2, .3, STEEL, None, 5)
    # Jambs with a groove of light that washes the face of the door.
    for (a, b) in zip(full, full[1:]+full[:1]):
        if a[1] == b[1] == SILL: continue
        p, q = Vector((*a, 0)), Vector((*b, 0))
        run = (q-p).normalized()
        g = Sheet(OUT.cross(run), p, run)
        w = (q-p).length
        lit = not (a[1] <= SILL+c and b[1] <= SILL+c)
        # y of this sheet runs into the station.
        for z0, z1, coat in ((SLOT, 4.9, STEEL), (6.3, STEP-.2, STEEL)): quad(shop, g, 0, w, -z1, -z0, 0, coat)
        quad(shop, g, 0, w, -STEP, -SLOT, -.9, INK, True)
        for z, flip in ((4.9, False), (6.3, True)):
            wall = [g.at(u, -z, d) for u, d in ((0, 0), (w, 0), (w, -.8), (0, -.8))]
            shop.face(IRON, wall if flip else wall[::-1])
        quad(shop, g, 0, w, -6.3, -4.9, -.8, INK)
        if lit: strip(shop, g, (.3, -5.6), (w-.3, -5.6), -.6, .8, .72, 30, tuple(g.n*.7-OUT*.7), 3.6, 60)
    # Slot. The walls lie clear of the leaves over their whole stroke.
    end, top, low, back = 101.6, 23.5, -23.4, -.98
    n = Sheet((0, 0, -1), (0, 0, SLOT), (-1, 0, 0))
    for q in fill([[(-end, low), (end, low), (end, top), (-end, top)], [(-u, v) for u, v in full]]):
        shop.face(INK, [n.at(*p) for p in q])
        shop.mass(INK, [n.at(*p, -.2) for p in q])
    # A screen behind the closed leaves. It stands where they pass, out of
    # sight, and keeps the sky out of the gap at their outer edge.
    for s in (-1, 1):
        a, b = sorted((s*50.2, s*end))
        quad(shop, f, a, b, low, top, -.9, INK)
        quad(shop, f, a, b, low, top, -.9, INK, True)
    for put, d in ((shop.face, 0), (shop.mass, .2)):
        roof = [(-end, top+d, back), (end, top+d, back), (end, top+d, SLOT), (-end, top+d, SLOT)]
        put(INK, [Vector(p) for p in roof])
        for s in (-1, 1):
            q = [(s*x, low-d, back), (s*end, low-d, back), (s*end, low-d, SLOT), (s*x, low-d, SLOT)]
            put(INK, [Vector(p) for p in (q[::-1] if s > 0 else q)])
            q = [(s*(end+d), low, back), (s*(end+d), top, back), (s*(end+d), top, SLOT), (s*(end+d), low, SLOT)]
            put(INK, [Vector(p) for p in (q[::-1] if s > 0 else q)])
            q = [(s*x, low, back), (s*x, SILL, back), (s*x, SILL, SLOT), (s*x, low, SLOT)]
            put(INK, [Vector(p) for p in (q if s > 0 else q[::-1])])


def threshold(shop):
    """Level sill out to the nose, and the block it stands on."""
    f = Sheet(UP, (0, SILL, 0), (1, 0, 0))       # y runs into the station
    x = THROAT[0]
    slope = (MOUTH[0]-FLANGE[0])/(LIP-1-STEP)
    wide = lambda z: FLANGE[0]+(z-STEP)*slope
    track = 0, 1.4
    # Tread, with a slot for the keel of the leaves.
    for z0, z1, cuts in ((-.98, track[0], (-x, -9, x)), (track[1], NOSE-3.4, (-x, -27, 14, x))):
        for a, b in zip(cuts, cuts[1:]):
            grid = 6 if z1 > 3 else 0
            for q in fill([walk([(a+.03, -z1), (b-.03, -z1), (b-.03, -z0), (a+.03, -z0)], split([(a, -z1), (b, -z1), (b, -z0), (a, -z0)], 6 if grid else 0))], grid):
                shop.face(FLOOR, [f.at(*p) for p in q])
        quad(shop, f, -x, x, -z1, -z0, -.12, INK)
    quad(shop, f, -x, x, -NOSE, .98, -.5, FLOOR, True)
    quad(shop, f, -x, x, -track[1], -track[0], -1.4, INK)
    for z, flip in ((track[0], False), (track[1], True)):
        q = [f.at(u, -z, d) for u, d in ((-x, 0), (x, 0), (x, -1.4), (-x, -1.4))]
        shop.face(MID, q if flip else q[::-1])
    for z in (track[0]-.2, track[1]+.2): quad(shop, f, -x, x, -z-.16, -z+.16, .012, BARE)
    for s in (-1, 1):
        q = [(s*x, -STEP), (s*wide(STEP), -STEP), (s*wide(NOSE), -NOSE), (s*x, -NOSE)]
        q = q if area(q) > 0 else q[::-1]
        for p in fill([q]):
            shop.face(FLOOR, [f.at(*v) for v in p])
            shop.mass(FLOOR, [f.at(*v, -.5) for v in p])
    # Nose: a bright edge the whole width, then the face down to the ramp.
    a, b = -wide(NOSE), wide(NOSE)
    cuts = [a, -31, 22, b]
    for p, q in zip(cuts, cuts[1:]):
        rail(shop, Sheet(OUT, (0, SILL, 0), (1, 0, 0)), [(-2.6, NOSE-3.4), (-2.6, NOSE-.3), (-2.3, NOSE), (-.35, NOSE), (0, NOSE-.35), (0, NOSE-3.4)], p+.06, q-.06, STEEL)
    foot = 39.
    y1 = -57-(foot-22)*.4067/.9135-1.5
    top, bottom = Vector((0, SILL-2.6, NOSE-1.6)), Vector((0, y1, foot))
    run = Vector((1, 0, 0))
    n = run.cross(top-bottom).normalized()
    g = Sheet(n, bottom, run)
    high = (top-bottom).length
    half = lambda v: wide(bottom.z+(top.z-bottom.z)*v/high)+1.4
    for z, put, coat in ((-2, shop.face, INK), (-2.4, shop.mass, IRON)): put(coat, [g.at(u, v, z) for u, v in ((-half(0), 0), (half(0), 0), (half(high), high), (-half(high), high))])
    for v0, v1, cuts, top_, coat in ((0, high*.60, (-48, 9, 52), 0, GRAPHITE), (high*.68, high-1.2, (-30, 40), 0, GRAPHITE)):
        edge = [None, *cuts, None]
        for p, q in zip(edge, edge[1:]):
            left = (-half(v0), -half(v1)) if p is None else (p, p)
            right = (half(v0), half(v1)) if q is None else (q, q)
            o = shrink([(left[0], v0, .24), (right[0], v0, .24), (right[1], v1, .24), (left[1], v1, .24)])
            casting(shop, g, [w[:2] for w in o], top_, 2.2, .3, coat, None, 9)
    v = high*.64
    strip(shop, g, (-half(v)+3, v), (half(v)-3, v), -1.4, .6, .5, 24, tuple(n), 3.4, 44)


# ---- brow ----------------------------------------------------------------
def brow(shop):
    """White lintel, its long control room and the number of the berth."""
    y, z = BROW
    top, a = 196., radians(LEAN)
    face = Sheet((0, sin(a), cos(a)), (0, y, z), (1, 0, 0))
    v = lambda h: (h-y)/cos(a)
    depth, half = 5., 262.
    look = dict(size=110, coat=WHITE, fine=17, gap=.5, depth=depth, lip=.42, rise=0, slit=.14, step=.34, fit=0, open=0, ease=.1)
    r = random.Random('A01/brow')
    # The number of the berth stands on the lower course, near its left end.
    band = v(126)
    printed(shop, face, 'A01', -222, 3.7, 17.6, PRINT, 600)
    printed(shop, face, 'FLIGHT DECK', -178.5, 13.6, 5.2, PRINT, 600, 1.04)
    printed(shop, face, 'TIANQUE  /  RHEA ORBIT', -178.2, 6.6, 3.5, PRINT, 600, 1.06)
    for y0, y1, rise, cuts in ((0, band, .8, (-182, -104, 30, 150)), (v(156), v(173), 0, (-170, -40, 74, 186)), (v(173), v(top)-1, .9, (-204, -92, 60, 150))):
        cuts = [-half, *cuts, half]
        shop.face(INK, [face.at(*p, -depth+.6) for p in ((-half, y0), (half, y0), (half, y1), (-half, y1))])
        shop.mass(IRON, [face.at(*p, -depth) for p in ((-half, y0), (half, y0), (half, y1), (-half, y1))])
        for p, q in zip(cuts, cuts[1:]):
            # The sheet with the small print stays whole.
            plain = dict(look, fine=0) if y0 == 0 and p == -182 else look
            shop.sheet(face, rect(p, q, y0, y1, .25), plain, WHITE, rise, r.choice((.95, .98, 1, 1.02)))
    # Underside, turned out towards the ramp, with a line of light.
    n = Vector((0, -1, .42)).normalized()
    soffit = Sheet(n, (0, y, z), (1, 0, 0))
    s = 1 if soffit.y.z < 0 else -1              # towards the rampart
    deep = 27.
    q = rect(-half, half, min(0, s*deep), max(0, s*deep))
    shop.face(INK, [soffit.at(u, w, -1.6) for u, w, g in q])
    shop.mass(IRON, [soffit.at(u, w, -2) for u, w, g in q])
    for w0, w1, cuts, coat in ((.1, 8.6, (-150, -20, 96), WHITE), (10.6, deep, (-96, 40, 170), STEEL)):
        cuts = [-half, *cuts, half]
        for p, q in zip(cuts, cuts[1:]):
            o = [(p+.25, s*w0), (q-.25, s*w0), (q-.25, s*w1), (p+.25, s*w1)]
            casting(shop, soffit, o if area(o) > 0 else o[::-1], 0, 2, .3, coat, None, 8)
    strip(shop, soffit, (-250, s*9.6), (250, s*9.6), -1.0, .7, .17, 60, tuple(n), 3.4, 52, off=11)
    # Back, top and the ends stay out of sight inside the wings.
    lid = [Vector(p) for p in ((-half, top, z-(top-y)*sin(a)/cos(a)), (half, top, z-(top-y)*sin(a)/cos(a)), (half, top, -60), (-half, top, -60))]
    shop.face(MID, lid)
    shop.mass(MID, [p-UP*.4 for p in lid])
    # One channel from end to end.
    channel(shop, face, -half, half, band, v(156), 8, 'brow', False, WHITE)
    bridge(shop, face, -206., 70., band+4.4, v(156)-4.6)


def bridge(shop, f, x0, x1, y0, y1):
    """Control room, a long shell carried out of the channel. The glass leans
    out over the ramp under a deep visor."""
    h = y1-y0
    a, b = y0+h*.30, y0+h*.66
    lower = [(y0, -8), (y0, 1.6), (y0+.7, 2.4), (a-.6, 4.6), (a, 4.2), (a, 1.0), (a, -8)]
    upper = [(b, -8), (b, 3.4), (b-.5, 7.4), (b+.5, 8.2), (b+1.7, 8.0), (y1-.6, 2.2), (y1, 1.4), (y1, -8)]
    cuts = [x0, x0+62, x0+150, x0+226, x1]
    for section in (lower, upper):
        for p, q in zip(cuts, cuts[1:]): rail(shop, f, section, p+.1, q-.1, WHITE)
        rail(shop, f, [(u+(.4 if i < len(section)/2 else -.4), w-.5) for i, (u, w) in enumerate(section)], x0+.6, x1-.6, WHITE, True, True)
    gallery(shop, f, x0+7, x1-7, a+.12, b-.12, 2.6, 7.5, .5, 6.4)
    for x, y in ((x0, x0+7), (x1-7, x1)):
        shop.block(f, x+.2, y-.2, a-.2, b+.2, -8, 2.2, WHITE, IRON, .4)
    # Wash over the number below.
    under = Sheet(-f.y, f.at(0, y0, 0), f.x)
    s = 1 if under.y.dot(f.n) > 0 else -1
    strip(shop, under, (x0+3, 0), (x1-3, 0), .1, .5, .55, 40, tuple(-f.y+f.n*.25), 3.4, 46)


# ---- door ----------------------------------------------------------------
REACH = 1.7
BEVEL = .16
LAND = 1.05                     # flat of the leaf beside the seam
TEETH = ((-24, 1), (-13.8, 1), (-12.12, -1), (-.8, -1), (.88, 1), (12, 1), (13.68, -1), (24, -1))


def seam(y):
    """x of the joint between the leaves at a height."""
    for (a, s), (b, t) in zip(TEETH, TEETH[1:]):
        if y <= b: return REACH*(s+(t-s)*(y-a)/(b-a))
    return REACH*TEETH[-1][1]


def leaf(palette, name):
    """One leaf of the outer door. The left one is the right one turned half
    round, so the great joint runs through the seam as one line."""
    shop = Shop(name, palette)
    s = 1 if name == 'LeafR' else -1
    f = Sheet(OUT, (0, 0, 0), (1, 0, 0))
    top, low, edge = 22.85, -21.94, 49.8
    level = lambda y: max(low, min(top, y)) if abs(y) < 21.9 else top if y > 0 else low
    own = lambda q: [(s*x, level(s*y)) for x, y in q]
    # Core in level courses, one for every flank of a tooth.
    steps = [low, *(y for y, _ in TEETH if low < y < top), top]
    bed = .9
    for y0, y1 in zip(steps, steps[1:]):
        q = [(seam(y0), y0), (s*edge, y0), (s*edge, y1), (seam(y1), y1)]
        q = q if s > 0 else q[::-1]
        shop.face(INK, [f.at(*p, bed) for p in q])
        shop.face(IRON, [f.at(*p, -.56) for p in q[::-1]])
        # The edge that meets the other leaf: a rebated face with two seals.
        a, b = Vector((seam(y0), y0, 0)), Vector((seam(y1), y1, 0))
        run = (b-a).normalized()
        g = Sheet(run.cross(OUT)*-s, a, run)
        g = g if g.n.x*s < 0 else Sheet(-g.n, a, run)
        k = 1 if g.y.z > 0 else -1
        w = (b-a).length
        for z0, z1, d, coat in ((-.56, -.18, 0, STEEL), (-.18, .02, -.12, INK), (.02, .30, .0, BARE), (.30, .50, -.12, INK), (.50, 1.35-BEVEL, 0, STEEL)):
            quad(shop, g, 0, w, min(k*z0, k*z1), max(k*z0, k*z1), d, coat)
        # Land beside the seam.
        c = LAND
        for u, v, zu, zv in ((0, BEVEL, 1.35-BEVEL, 1.35), (BEVEL, c, 1.35, 1.35)):
            q = [(seam(y0)+s*u, y0, zu), (seam(y0)+s*v, y0, zv), (seam(y1)+s*v, y1, zv), (seam(y1)+s*u, y1, zu)]
            shop.face(BARE, [f.at(*p) for p in (q if s > 0 else q[::-1])])
        a, b = a+Vector((s*c, 0, 0)), b+Vector((s*c, 0, 0))
        q = [Vector((a.x, a.y, bed)), Vector((b.x, b.y, bed)), Vector((b.x, b.y, 1.35)), Vector((a.x, a.y, 1.35))]
        shop.face(IRON, q if s > 0 else q[::-1])
    # Outer edges and the keel in the slot of the threshold.
    for q, n in (([(0, low), (edge, low)], (0, -1)), ([(0, top), (edge, top)], (0, 1)), ([(edge, low), (edge, top)], (1, 0))):
        p = [Vector((s*x, y, z)) for (x, y), z in ((q[0], -.56), (q[1], -.56), (q[1], bed), (q[0], bed))]
        out = (p[1]-p[0]).cross(p[3]-p[0]).dot(Vector((n[0]*s, n[1], 0)))
        shop.face(IRON, p if out > 0 else p[::-1])
    keel = Sheet(OUT, (0, 0, 0), (1, 0, 0))
    a, b = sorted((s*2.2, s*edge))
    rail(shop, keel, [(-23, .55), (-23, 1.25), (low, 1.25), (low, .55)], a, b, IRON)
    # Plates. The great joint: level from the seam, up a ramp, level again.
    g, bend = .75, (17.5, 25.)
    rise = 7.5
    d = g*.4142
    e = LAND+.5
    upper = [(REACH+e, g), (bend[0]-d, g), (bend[1]-d, rise+g), (49.5, rise+g), (49.5, 23), (-REACH+e, 23), (-REACH+e, 13.68+.4), (REACH+e, 12+.4)]
    lower = [(REACH+e, -23), (32, -23), (32, rise-g), (bend[1]+d, rise-g), (bend[0]+d, -g), (-REACH+e, -g), (-REACH+e, -12.12-.2), (REACH+e, -13.8-.2)]
    outer = [(33.1, -23), (49.5, -23), (49.5, rise-g), (33.1, rise-g)]
    slab(shop, f, own(upper), 2.4, STEEL, s*34)
    slab(shop, f, own(lower), 2.1, GUNMETAL, None)
    slab(shop, f, own(outer), 1.9, GUNMETAL, None)
    fit_leaf(shop, f, s)
    mark = 'A01  R' if s > 0 else 'A01  L'
    stamp(shop, f, mark, 5.6 if s > 0 else -9.8, -19.6, 1.35, 2.1 if s > 0 else 2.4, CHALK if s > 0 else PRINT)
    # The jambs wash the closed door.
    for x in (4, 15, 26, 37, 46): shop.lamp((s*x, 20, 6.2), (0, -.62, -.78), .62, 34, -.6)
    for y in (-14, -3, 8): shop.lamp((s*46.5, y, 6.2), (-s*.62, 0, -.78), .5, 26, -.6)
    return shop


def slab(shop, f, outline, top, coat, cut, grid=3):
    """Armour of the door: a body with a bolted ledge all round and the thick
    field standing on it. `cut` is the x of a fine joint in the field."""
    ledge, margin = top-.3, 1.15
    casting(shop, f, outline, ledge, ledge-.75, .2, coat, IRON, grid, far=False, rough=.86)
    field = [p[:2] for p in mitre([(x, y, 1) for x, y in outline], margin)]
    parts = [field]
    if cut:
        q = [(x, y, 1) for x, y in field]
        parts = [[p[:2] for p in clip(q, k, 0, k*cut, 1)] for k in (1, -1)]
        gap = lambda ring, k: [(x-k*.05 if abs(x-cut) < 1e-6 else x, y) for x, y in ring]
        parts = [gap(parts[0], 1), gap(parts[1], -1)]
    for q in parts: casting(shop, f, q, top, .5, .16, coat, IRON, grid, far=False)
    with shop.on('fine'):
        for a, b in zip(outline, outline[1:]+outline[:1]):
            if abs(a[1]) > 21.9 and abs(b[1]) > 21.9: continue
            length = hypot(b[0]-a[0], b[1]-a[1])
            x, y = (b[0]-a[0])/length, (b[1]-a[1])/length
            n = int((length-2)/2.7)
            for i in range(n):
                k = 1+(length-2)*(i+.5)/n
                u, v = a[0]+x*k-y*margin*.55, a[1]+y*k+x*margin*.55
                if abs(v) < 21.4 and abs(u) < 48.6: stud(shop, f, u, v, ledge, .44)


def stud(shop, f, x, y, z, d):
    ring = lambda q, h: [f.at(x+cos(radians(30*i+15))*q/2, y+sin(radians(30*i+15))*q/2, h) for i in range(12)]
    a, b, c = ring(d, z), ring(d, z+.09), ring(d*.8, z+.13)
    for p, q in ((a, b), (b, c)):
        for i in range(12): shop.face(BARE, [p[i], p[(i+1) % 12], q[(i+1) % 12], q[i]])
    shop.face(BARE, c)


def stamp(shop, f, text, x, y, height, z, coat):
    """A line of paint on one flat face."""
    for q in letters(text): shop.face(coat, [f.at(x+u*height, y+v*height, z+.03) for u, v in q])


def fit_leaf(shop, f, s):
    """What lies in the joints: a drawbar, its guides and one signal."""
    at = lambda x, y: (s*x, s*y)
    def box(x0, x1, y0, y1, z0, z1, coat, lip=.06):
        a, b = at(x0, y0), at(x1, y1)
        shop.block(f, min(a[0], b[0]), max(a[0], b[0]), min(a[1], b[1]), max(a[1], b[1]), z0, z1, coat, INK, lip)
    box(3.4, 16.6, -.26, .26, .9, 1.35, BARE, .1)
    for x in (4.4, 10, 15.6): box(x-.5, x+.5, -.62, .62, .9, 1.55, IRON)
    box(26.5, 48, 7.3, 7.7, .9, 1.3, IRON)
    box(20.6, 21.5, 3.5, 3.9, .9, 1.2, lamp(1.6, True))


def build(shop):
    rampart(shop)
    rim(shop)
    funnel(shop)
    throat(shop)
    threshold(shop)
    brow(shop)
