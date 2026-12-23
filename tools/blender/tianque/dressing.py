"""Where the small works go.

A hull is mostly quiet armour. What crowds it runs in lines: channels sunk
between two strakes, one or two rows of plant beside a duct, terraces of
superstructure along the back, galleries on the walls. `trench` fills a
channel and `dress` lays out the strakes left between them. Parts are only
recorded here; `kit` draws them and the game sets them down.
"""
from math import pi
import random
from armour import Block, Sheet, area, bounds, clip, edges
from kit import FILL, INDEX, PARTS, family

SIZE = {row[0]: (row[3], row[4]) for row in PARTS}
CLAD, PATCH = family('clad'), family('patch')
PLANT = 3*family('raft')+family('vents')+family('hatch')
BED = family('bed')
CREW = 2*family('house')+family('garden')+family('pad')
WALL = 3*family('shelf')+2*family('ribbon')+2*family('strip')+family('conduit')


def reach(poly, y0, y1):
    """Run of a band that stays inside a convex outline."""
    band = clip(clip(poly, 0, 1, y1, 0), 0, -1, -y0, 0)
    if len(band) < 3 or bounds(band)[3]-bounds(band)[2] < y1-y0-.1: return 0, 0
    lo, hi = [], []
    y0, y1 = max(y0, bounds(band)[2]), min(y1, bounds(band)[3])
    for y in (y0, y1):
        x = [p[0]+(q[0]-p[0])*(y-p[1])/(q[1]-p[1]) if abs(q[1]-p[1]) > 1e-6 else p[0]
             for p, q in zip(poly, poly[1:]+poly[:1]) if min(p[1], q[1])-1e-4 <= y <= max(p[1], q[1])+1e-4]
        lo.append(min(x))
        hi.append(max(x))
    return max(lo), min(hi)


class Yard:
    """One flat stretch of hull, x along the run of its plates."""
    def __init__(self, shop, f, poly, z, tone, r):
        self.shop, self.f, self.poly, self.z, self.tone, self.r = shop, f, poly, z, tone, r
        self.up = f.n.y
        self.used = []
        self.wall = abs(self.up) < .5
        self.deck = self.up > .9

    def set(self, name, x, y, turn=0., z=0.):
        """Set down one part if there is hull under all of it."""
        L, W = SIZE[name]
        if any(abs(x-u) < (L+l)/2-1 and abs(y-v) < (W+w)/2-1 for u, v, l, w in self.used): return False
        if self.shop.covered([self.f.at(x+a*L*.4, y+b*W*.4, self.z+z+3) for a, b in ((0, 0), (-1, -1), (1, -1), (1, 1), (-1, 1))]): return False
        if not self.shop.place(name, self.f, x, y, self.z+z, turn, self.tone*self.r.uniform(.86, 1.1)): return False
        self.used.append((x, y, L, W))
        return True

    def fits(self, name):
        where = PARTS[INDEX[name]][5]
        return where == '' or (where == 'w') == self.wall and (where == 'w' or self.up > .9)

    def row(self, y, depth, names, cover=.6, z=0., run=(260, 900), margin=6, turn=True):
        """Parts nose to tail along one line, in stretches."""
        r = self.r
        names = [n for n in names if self.fits(n) and SIZE[n][1] <= depth+2]
        a, b = reach(self.poly, y-depth/2, y+depth/2)
        a, b = a+margin, b-margin
        if not names or b-a < 22: return
        spare = [n for k in sorted({n.rstrip('0123456789') for n in names} & set(FILL)) for kind in FILL[k] for n in family(kind) if self.fits(n) and SIZE[n][1] <= depth+2]
        x, on = a, r.random() < cover
        while x < b-21:
            stop = min(b, x+r.uniform(*run)*(1 if on else (1-cover)/max(cover, .1)))
            if on:
                # Doors and heat sinks come in sets, plant never repeats.
                kin = r.random() < .4 and r.choice(names)
                kin = kin and kin[:4] in ('vent', 'hatc', 'ribb', 'stri') and kin
                n = None
                while x < stop:
                    n = kin or r.choice([m for m in names if m != n] or names)
                    L, W = SIZE[n]
                    if x+L > b:
                        short = [m for m in names+spare if x+SIZE[m][0] <= b]
                        if not short: break
                        n = r.choice(short)
                        L, W = SIZE[n]
                    put = lambda n: self.set(n, x+SIZE[n][0]/2, y+r.uniform(-1, 1)*max(0, depth-SIZE[n][1])*.4, pi if turn and not self.wall and r.random() < .5 else 0, z)
                    if not put(n):
                        # Something in the way: a short part, or move along.
                        n = spare and r.choice(spare)
                        if not n or x+SIZE[n][0] > b or not put(n):
                            x += 12
                            continue
                    x += SIZE[n][0]+r.choice((0, 0, 2, 5))
            x, on = max(x, stop), not on

    def main(self, y, name, z=0., margin=4):
        """One duct or rail from end to end, joint to joint."""
        L, W = SIZE[name]
        a, b = reach(self.poly, y-W/2, y+W/2)
        n = int((b-a-2*margin)/L)
        kin = ('conduit0', 'conduit1') if name == 'conduit0' else (name,)
        for i in range(n): self.set(self.r.choice(kin), (a+b)/2+(i-(n-1)/2)*L, y, 0, z)

    def cladding(self, cover, z=0.):
        """Plates over part of the sheet, on the grid of the strake."""
        r = self.r
        x0, x1, y0, y1 = bounds(self.poly)
        names = CLAD if y1-y0 > 104 else PATCH if y1-y0 > 52 else None
        if not names: return
        L, W = SIZE[names[0]]
        n = int((y1-y0-6)/W)
        for j in range(n):
            y = (y0+y1)/2+(j-(n-1)/2)*W
            a, b = reach(self.poly, y-W/2, y+W/2)
            m = int((b-a-6)/L)
            for i in range(m):
                if r.random() < cover: self.set(r.choice(names), (a+b)/2+(i-(m-1)/2)*L, y, r.choice((0, pi)), z)

    def rim(self, share=.7):
        """Parapets along the outer edges of a strake."""
        for p, q, (a, b, c, n) in zip(self.poly, self.poly[1:]+self.poly[:1], edges(self.poly)):
            if p[2] >= 0 or n < 140 or abs(b) < .8: continue
            e = Sheet(self.f.n, self.f.at((p[0]+q[0])/2-a*7, (p[1]+q[1])/2-b*7, self.z), self.f.x*b-self.f.y*a)
            m = int((n-20)/120)
            for i in range(m):
                if self.r.random() > share: continue
                x = (i-(m-1)/2)*120
                u, v = self.f.local(e.at(x, 0))
                self.used.append((u, v, 120, 12+abs(a)*120))
                self.shop.place(self.r.choice(family('parapet')), e, x, 0, 0, 0, self.tone*self.r.uniform(.9, 1.08))


def terrace(shop, yard, style):
    """A long low platform on a broad deck. Returns its top as a new yard."""
    r = yard.r
    x0, x1, y0, y1 = bounds(yard.poly)
    w = min((y1-y0)*r.uniform(.52, .74), 330)
    y = (y0+y1)/2+r.uniform(-1, 1)*(y1-y0-w)*.3
    a, b = reach(yard.poly, y-w/2, y+w/2)
    if b-a < 420: return None
    n = min((b-a)*r.uniform(.4, .8), 2200)
    x = a+30+(b-a-60-n)*r.random()
    h, f = r.uniform(.05, .1)*w+7, yard.f
    look = dict(style, size=style['size']*.6, course=round(style['size']*.42), works=0, open=.35, depth=min(style['depth'], h*.6), fine=0)
    side = lambda d, k, at: (d*(1-k)+f.n*k, at, dict(look, size=look['size']*.8))
    solid = Block(shop, {'top': (f.n, f.at(0, 0, yard.z+h), look), 'base': (-f.n, f.at(0, 0, yard.z-3), None),
                         'a': side(-f.x, .55, f.at(x, y, yard.z)), 'b': side(f.x, .55, f.at(x+n, y, yard.z)),
                         'c': side(-f.y, .3, f.at(x, y-w/2, yard.z)), 'd': side(f.y, .3, f.at(x, y+w/2, yard.z))}, chamfer=min(5, h*.24))
    yard.used.append((x+n/2, y, n+8, w+8))
    now = shop.block_now
    solid.build()
    shop.block_now = now
    g, poly = solid.faces()[0]
    # Same axes as the strake below it.
    top = Sheet(f.n, f.at(0, 0, yard.z+h), f.x)
    flat = [(*top.local(g.at(p[0], p[1])), -1) for p in poly]
    if area(flat) < 0: flat = flat[::-1]
    return Yard(shop, top, flat, 0, yard.tone, r)


def busy(yard, lean):
    """Rows of plant, crew blocks or superstructure over a whole deck."""
    r = yard.r
    x0, x1, y0, y1 = bounds(yard.poly)
    width, mid = y1-y0, (y0+y1)/2
    if width > 200:
        # Kilometre hulls carry works to match, with a fringe of small ones.
        n = min(2, int((width-10)/186))
        for i in range(n): yard.row(mid+(i-(n-1)/2)*190, 184, family('field')+(family('quarter') if yard.deck else []), .56, run=(420, 1700))
        if width > n*190+80: yard.row(y0+24, 36, PLANT, .4)
        return
    if width > 128 and yard.deck and r.random() < .7: return yard.row(mid, 140, family('quarter'), .62, run=(200, 700))
    if width < 56:
        for s in (-1, 1): yard.row(mid+s*width/4, width/2-1, BED, .6)
        return
    rows = max(1, min(3, int((width-8)/44)))
    for i in range(rows):
        crew = yard.deck and r.random() < .3+lean
        yard.row(mid+(i-(rows-1)/2)*48, 48, CREW if crew else PLANT, .66 if rows < 3 or i == 1 else .4)


def galleries(yard, share):
    """Lit rows and ledges stacked on a wall."""
    r = yard.r
    x0, x1, y0, y1 = bounds(yard.poly)
    width, mid = y1-y0, (y0+y1)/2
    if width > 196:
        n = min(2, int((width-8)/188))
        for i in range(n): yard.row(mid+(i-(n-1)/2)*188, 184, family('cliff'), share*.8, run=(480, 2000))
        return
    n = min(int((width-6)/23), r.choice((1, 2, 2, 3, 4)))
    base = mid+r.uniform(-1, 1)*max(0, width-n*23-8)/2
    for i in range(n): yard.row(base+(i-(n-1)/2)*23, 23, WALL, share, run=(300, 1100))


def dress(shop, f, poly, z, tone, style, seed):
    """Lay out one strake of armour. Returns the ground it took."""
    r = random.Random(seed)
    yard = Yard(shop, f, poly, z, tone, r)
    lay_out(shop, yard, poly, style, r)
    return yard.used


def lay_out(shop, yard, poly, style, r):
    x0, x1, y0, y1 = bounds(poly)
    width, mid, works = y1-y0, (y0+y1)/2, style['works']
    if width < 15 or x1-x0 < 70: return
    grand = width > 200
    if yard.deck: yard.rim(.36 if grand else .7)
    k = r.random()/works
    if yard.wall:
        if k < .42: galleries(yard, .74)
        elif k < .64:
            yard.main(y0+(34 if grand else 14), 'trunk' if grand else 'conduit0')
            if width > 60: yard.row(mid+6, 48, family('vents')+family('hatch')+PATCH, .34)
        elif k < .76 and width > 40:
            a, b = reach(poly, mid-15, mid+15)
            n = int((b-a)/r.uniform(260, 520))
            for i in range(n): yard.set(r.choice(family('boom')), a+(b-a)*(i+.5)/n, mid)
        yard.cladding(.1 if grand else .2)
        return
    if k < .28 and width > 170 and yard.deck and style['size'] > 150:
        top = terrace(shop, yard, style)
        if top: busy(top, .1)
        s = r.choice((-1, 1))
        yard.main(mid+s*(width/2-(34 if grand else 22)), r.choice(('trunk', 'spine0') if grand else ('spine0', 'conduit0', 'railway')))
    elif k < .56 and width > 44: busy(yard, 0)
    elif k < .82:
        # One main and what hangs off it.
        s = r.choice((-1, 1))
        name = 'trunk' if grand else r.choice(('spine0', 'spine0', 'conduit0', 'conduit2', 'railway')) if width > 40 else 'conduit0'
        w = SIZE[name][1]
        y = mid+s*(width/2-w/2-r.uniform(5, max(6, min(30, width*.2))))
        yard.main(y, name)
        if width > w+56: yard.row(y-s*(w/2+26), 48, PLANT, .36)
    elif yard.deck and width > 40: masts(yard)
    yard.cladding(.05 if grand else .2)


def masts(yard):
    """A stand of sensor fins with their arrays."""
    r = yard.r
    x0, x1, y0, y1 = bounds(yard.poly)
    a, b = reach(yard.poly, (y0+y1)/2-20, (y0+y1)/2+20)
    if b-a < 90: return
    x = a+(b-a)*r.uniform(.2, .8)
    for i in range(r.choice((2, 3, 4))):
        yard.set(r.choice(family('mast')), x+i*r.uniform(34, 60), (y0+y1)/2+r.uniform(-14, 14))
    yard.set('aerials', x-50, (y0+y1)/2)
    yard.row((y0+y1)/2, 36, PLANT, .3)


def line(shop, f, poly, tone, seed, *rows):
    """Lay out one sheet by hand. Rows are (height, depth, parts, cover), a
    single name runs from end to end."""
    yard = Yard(shop, f, poly, 0, tone, random.Random(seed))
    for y, depth, names, cover in rows:
        if isinstance(names, str): yard.main(y, names)
        else: yard.row(y, depth, names, cover, run=(180, 620), margin=3)


def trench(shop, f, poly, depth, tone, style, seed):
    """Fill a sunken channel with plant from wall to wall."""
    r = random.Random(seed)
    x0, x1, y0, y1 = bounds(poly)
    width, mid = y1-y0, (y0+y1)/2
    yard = Yard(shop, f, poly, -depth+1.4, tone*.8, r)
    if yard.wall and width > 188: return yard.row(mid, 184, family('cliff'), .9, run=(900, 3000), margin=3)
    if yard.wall and width < 24: return yard.row(mid, width-.5, 2*family('conduit')+family('strip'), .95, run=(900, 3000), margin=3)
    if yard.wall:
        n = max(1, min(3, int((width-1)/22)))
        order = [r.choice(('conduit', 'shelf', 'shelf', 'ribbon')) for i in range(n)]
        for i, name in enumerate(order):
            y = mid+(i-(n-1)/2)*(width-20)/max(1, n-1) if n > 1 else mid
            yard.row(y, 23, family(name)+(family('strip') if name == 'ribbon' else []), .95, run=(900, 3000), margin=3)
        return
    if width < 19: return yard.main(mid, 'conduit0', margin=2)
    if width < 52: return yard.row(mid, width-1, PLANT if width > 39 else BED, .95, run=(900, 3000), margin=3)
    # Duct along one wall, plant in the rest.
    s = r.choice((-1, 1))
    name = 'trunk' if width > 190 else r.choice(('spine0', 'spine0', 'railway', 'conduit0'))
    w = SIZE[name][1]
    yard.main(mid+s*(width/2-w/2-2), name, margin=2)
    rest = width-w-5
    if rest > 178: return yard.row(mid-s*(w+3)/2, rest, family('field'), .8, run=(900, 3000), margin=3)
    if yard.deck and rest > 140 and r.random() < .5: return yard.row(mid-s*(w+3)/2, rest, family('quarter'), .8, run=(500, 1500), margin=3)
    n = max(1, min(2, int(rest/40)))
    for i in range(n): yard.row(mid-s*(w+3)/2+(i-(n-1)/2)*min(50, rest/n), min(48, rest/n), PLANT, .86, run=(700, 2400), margin=3)
