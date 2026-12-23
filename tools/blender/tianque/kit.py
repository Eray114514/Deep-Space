"""The small works of the port: plant, conduit, cladding, cabins and masts.

Each part is drawn once in real metres on its own mounting plane: x along,
y across, z out. `dressing` sets the parts down many thousand times. All of
them wear the paint of the hull, so they read by light and shadow and not
as things stuck on. A part has three layers that add up as a ship comes in:
`shell` holds the bodies, `trim` what breaks them up and `fine` whatever a
passing crew could put a hand on.
"""
from math import cos, hypot, pi, radians, sin, tan, tau
from mathutils import Vector
from armour import DEEP, DOME, HULL, MID, PALE, PANE, STOREY, Sheet, Shop, bounds, rect

DECK = Sheet((0, 1, 0), (0, 0, 0), (1, 0, 0))
FACE = Sheet((0, 0, 1), (0, 0, 0), (1, 0, 0))
LIT = ('atrium', 'hotel', 'atrium'), ('glass', 'office', 'glass')


def tint(coat, k):
    return tuple(c*k for c in coat[:3])+(0,)


SOOT = tint(MID, 1.35)
LIGHT = tint(HULL, 1.5)
BASE = tint(HULL, .9)


class Bench(Shop):
    """Parts laid out on the mounting plane."""
    def __init__(self, name, palette, f=DECK):
        super().__init__(name, palette)
        self.f = f

    def paint(self):
        """Machine greys, some bare metal and now and then a white tank."""
        return self.rng.choice((HULL, HULL, HULL, tint(HULL, .8), tint(HULL, 1.2), tint(HULL, .6), SOOT, LIGHT, LIGHT, tint(HULL, 2.3), 'copper'))

    def put(self, x, y, w, d, z, h, coat, lip=.25, side=None):
        """Box standing on the plane. Large ones carry from afar."""
        big = self.layer == 'trim' and min(w, d) > 7 and max(w, d) > 9 and h > 2.6
        if not big: return self.block(self.f, x-w/2, x+w/2, y-d/2, y+d/2, z, z+h, coat, side or coat, lip)
        with self.on('shell'): self.block(self.f, x-w/2, x+w/2, y-d/2, y+d/2, z, z+h, coat, side or coat, 0)

    def line(self, points, d, coat, n=6):
        self.tube([self.f.at(*p) for p in points], d, coat, n)

    def ring(self, x, y, z, a, b, n=8):
        return [self.f.at(x+cos(tau*(i+.5)/n)*a, y+sin(tau*(i+.5)/n)*b, z) for i in range(n)]

    def pot(self, x, y, z, h, d, coat, n=8):
        """Upright vessel with a stepped lid."""
        self.loft([self.ring(x, y, z+k, q/2, q/2, n) for q, k in ((d, 0), (d, h*.84), (d*.76, h))], coat)

    def keg(self, x0, x1, y, z, d, coat, n=10):
        """Drum lying along x with dished ends."""
        ring = lambda x, q: [self.f.at(x, y+cos(tau*(i+.5)/n)*q/2, z+sin(tau*(i+.5)/n)*q/2) for i in range(n)]
        self.loft([ring(x0, d*.72), ring(x0+d*.16, d), ring(x1-d*.16, d), ring(x1, d*.72)], coat)

    def slats(self, x0, x1, y0, y1, z0, z1, n, coat, fill=.45):
        for i in range(n):
            x, w = x0+(x1-x0)*(i+.5)/n, (x1-x0)/n*fill/2
            self.block(self.f, x-w, x+w, y0, y1, z0, z1, coat, coat)

    def guard(self, a, b, z, step=3.2):
        """Hand rail between two points on a deck."""
        n = max(1, round(hypot(b[0]-a[0], b[1]-a[1])/step))
        for h in (.6, 1.12): self.line([(*a, z+h), (*b, z+h)], .11, 'alloy', 4)
        for i in range(n+1):
            x, y = (a[k]+(b[k]-a[k])*i/n for k in (0, 1))
            self.line([(x, y, z), (x, y, z+1.12)], .1, 'alloy', 4)

    def walk(self, x0, x1, y, z, w=1.7, sides=(-1, 1)):
        """Grating on brackets with rails and a lamp every bay."""
        self.put((x0+x1)/2, y, x1-x0, w, z-.16, .16, 'steel', 0)
        for s in sides: self.guard((x0, y+s*w/2), (x1, y+s*w/2), z)
        n = max(1, round((x1-x0)/9))
        for i in range(n):
            x = x0+(x1-x0)*(i+.5)/n
            self.put(x, y, .4, w*.8, 0 if z < 9 else z-3, z-.16 if z < 9 else 2.84, 'slate', 0)
            if i % 2: self.put(x, y+w*.5, .6, .2, z-.1, .26, 'white', 0)

    def ladder(self, x, y, z0, z1):
        for s in (-1, 1): self.line([(x+s*.32, y, z0), (x+s*.32, y, z1)], .1, 'alloy', 4)
        for i in range(int((z1-z0)/.6)): self.line([(x-.32, y, z0+.4+i*.6), (x+.32, y, z0+.4+i*.6)], .07, 'alloy', 4)

    def gear(self, x0, x1, y0, y1, z, share=.5, scale=1.):
        """Loose rows of boxes, caps, vents and vessels on a deck."""
        r, y = self.rng, y0
        while y < y1-scale*.8:
            d = r.choice((1.2, 1.6, 2.2, 3))*scale
            x = x0+r.uniform(0, 2)*scale
            while x < x1-scale*.8:
                w = r.choice((1, 1.4, 2, 2, 3, 4.6))*scale
                if x+w > x1 or y+d > y1: break
                if r.random() < share:
                    h, k = r.choice((.4, .6, .9, 1.4, 2.1))*scale, r.random()
                    u, v, c = x+w/2, y+d/2, r.choice((self.paint(), self.paint(), 'alloy', 'slate', 'steel'))
                    if k < .1 and w < 2.4*scale: self.pot(u, v, z, h*1.4+.5, min(w, d), c)
                    elif k < .24 and w > 1.6*scale:
                        self.put(u, v, w, d, z, h, c, .08)
                        self.slats(x+w*.06, x+w*.94, y+d*.1, y+d*.9, z+h, z+h+.14*scale, max(3, round(w/.5/scale)), 'steel')
                    elif k < .3 and w > 1.8*scale: self.keg(x, x+w, v, z+min(d, 1.6*scale)*.5, min(d, 1.6*scale), c, 8)
                    else:
                        self.put(u, v, w, d, z, h, c, .1)
                        if k > .66: self.put(u+w*.08, v, w*.6, d*.5, z+h, .24*scale, 'steel' if k > .84 else c, .04)
                    if k > .965: self.put(u, v, .3, .3, z+h, .34, r.choice(('white', 'white', 'gold')), 0)
                x += w+r.choice((.3, .4, .7, 1.4))*scale
            y += d+r.choice((.3, .5, .9))*scale


# ---- plant ------------------------------------------------------------------
def casing(s, x, y, w, d, z, h):
    """Machine housing with an inlet bank on its back."""
    r, c = s.rng, s.paint()
    s.put(x, y, w, d, z, h, c, min(.9, h*.14))
    if w > 12: s.put(x+w*r.uniform(-.22, .22), y, w*r.uniform(.3, .5), d*.66, z+h, h*.2+.5, s.paint(), .3)
    m = max(2, round(w/6))
    for q in (-1, 1):
        for i in range(m):
            if r.random() < .6: s.put(x-w/2+w*(i+.5)/m, y+q*d/2, w/m*.7, 1.2, z, h*r.uniform(.4, .8), r.choice((c, SOOT, tint(HULL, .8))), .15)
    with s.on('fine'):
        n = max(4, round(w/1.5))
        a, b = (-.44, -.04) if r.random() < .5 else (.04, .44)
        s.put(x+w*(a+b)/2, y, w*(b-a), d*.7, z+h, .12, 'steel', 0)
        s.slats(x+w*a, x+w*b, y-d*.32, y+d*.32, z+h, z+h+.5, round(n*.42), c, .5)
        for q in (-1, 1):
            m = max(2, round(w/3.6))
            for i in range(m):
                u, k = x-w/2+w*(i+.5)/m, r.random()
                if k < .4: s.put(u, y+q*(d/2+.5), w/m*.6, .7, z+h*.2, h*.3, r.choice(('steel', 'slate', c)), .1)
                elif k < .55: s.slats(u-w/m*.36, u+w/m*.36, y+q*d/2-.2, y+q*d/2+.9, z+h*.16, z+h*.7, 4, 'steel')
                elif k < .66: s.line([(u, y+q*(d/2+.9), z-.2), (u, y+q*(d/2+.9), z+h*.94), (u, y+q*d*.3, z+h*.94)], .5, 'alloy', 6)
            s.put(x, y+q*(d/2+.1), w*.96, .3, z+h*.8, .3, 'steel', 0)


def drums(s, x, y, w, d, z, h):
    """Pressure hulls half sunk in one block."""
    r, c = s.rng, s.paint()
    n = 3 if d > 15 else 2
    q = min(h*.92, d/n*.9)
    s.put(x, y, w*.96, d, z, q*.44, tint(HULL, .8), .3)
    for i in range(n):
        v = y+(i-(n-1)/2)*d/n
        with s.on('shell' if q > 5 else 'trim'): s.keg(x-w/2, x+w/2, v, z+q*.5, q, c, 10)
        with s.on('fine'):
            m = max(3, round(w/3))
            for k in range(m):
                u = x-w/2+w*(k+.5)/m
                s.keg(u-.22, u+.22, v, z+q*.5, q*1.05, 'steel' if k % 3 else c, 10)
            s.put(x+w*r.uniform(-.3, .3), v, 1.6, 1.6, z+q*.96, 1, 'alloy', .12)
            s.put(x, v, w*.8, .7, z+q*.98, .4, 'steel', .1)


def stack(s, x, y, w, d, z, h):
    """Slabs set back one on another with vents in every reveal."""
    r, c, a = s.rng, s.paint(), 0
    lean = r.choice((-1, 1))*.14*w
    for k, t in ((1, .34), (.84, .28), (.58, .22), (.34, .16)):
        u = x+(1-k)*lean
        s.put(u, y, w*k*.95, d*k*.93, z+a, h*t*.36, 'slate', 0)
        s.put(u, y, w*k, d*k, z+a+h*t*.36, h*t*.64, c, .25)
        with s.on('fine'):
            m = max(3, round(w*k/1.7))
            for q in (-1, 1): s.slats(u-w*k*.49, u+w*k*.49, y+q*d*k*.48-.2, y+q*d*k*.48+.2, z+a, z+a+h*t*.36, m, 'alloy', .3)
            s.gear(u-w*k*.48, u+w*k*.48, y+d*k*.42, y+d*k*.49, z+a+h*t, .5)
        a += h*t


def cells(s, x, y, w, d, z, h):
    """Bank of upright exchanger cells."""
    r, c = s.rng, s.paint()
    n = max(3, round(w/r.uniform(3, 4.4)))
    s.put(x, y, w, d*.84, z, h*.34, tint(HULL, .8), .2)
    for i in range(n):
        u = x-w/2+w*(i+.5)/n
        s.put(u, y, w/n*.7, d*.8, z+h*.34, h*.5, c if i % 5 != 3 else SOOT, .2)
        with s.on('fine'):
            s.put(u, y, w/n*.5, d*.6, z+h*.84, h*.08, 'steel', .1)
            for q in (-.26, 0, .26): s.pot(u, y+q*d, z+h*.92, h*.1, .7, 'alloy', 6)
            for q in (-1, 1): s.put(u, y+q*d*.4, w/n*.44, .3, z+h*.4, h*.32, 'steel', .06)
    with s.on('fine'):
        for q in (-1, 1): s.line([(x-w*.5, y+q*d*.47, z+h*.3), (x+w*.5, y+q*d*.47, z+h*.3)], .55, 'alloy', 6)


def ducts(s, x, y, w, d, z, h):
    """Square trunking that turns over its own supports."""
    r, c = s.rng, s.paint()
    q = min(d*.4, h*.56)
    s.put(x, y, w*.94, d*.9, z, h*.24, SOOT, .2)
    for v, t in ((-.26, 0), (.26, .16)):
        a, b = x-w/2+w*t, x+w/2-w*(.2-t)
        s.put((a+b)/2, y+v*d, b-a, q, z+h*.24, q, c, .4)
        s.put(a+q/2, y+v*d*.4, q, d*.55, z+h*.24, q*.96, c, .4)
        with s.on('fine'):
            m = max(2, round((b-a)/3))
            for i in range(m): s.put(a+(b-a)*(i+.5)/m, y+v*d, .34, q+.44, z+h*.24-.2, q+.42, 'steel', 0)
    with s.on('fine'): s.gear(x-w*.46, x+w*.4, y-d*.06, y+d*.06, z+h*.24, .7)


def plant(s, x, y, w, d, z, h):
    s.rng.choice((casing, casing, casing, stack, stack, cells, ducts, drums))(s, x, y, w, d, z, h)


def skid(s, x0, x1, y0, y1, z, high, share=.94):
    """Fill a deck with plant: a dense spine, lower boxes either side."""
    r, x = s.rng, x0
    while x < x1-8:
        w = min(r.choice((10, 14, 18, 24)), x1-x)
        W = y1-y0
        d = min(W*r.choice((.42, .52, .64)), 21)
        v = (y0+y1)/2+r.uniform(-1, 1)*(W-d)*.24
        if r.random() < share: plant(s, x+w/2, v, w, d, z, high*r.uniform(.5, 1))
        for a, b in ((y0, v-d/2-1), (v+d/2+1, y1)):
            if b-a < 2: continue
            u = x
            while u < x+w-2.4:
                k = min(r.choice((3, 4.4, 6, 8)), x+w-u)
                m = min(r.uniform(2.4, 6), b-a)
                if r.random() < .7: s.put(u+k/2, (a+b)/2+r.uniform(-1, 1)*(b-a-m)/2, k*.86, m, z, high*r.uniform(.12, .42), s.paint(), .2)
                u += k
            with s.on('fine'): s.gear(x, x+w, a, b, z, .5)
        x += w+r.choice((.8, 1.6, 3))


def raft(s, L=96, W=36, high=9.):
    """A skid of plant with a walk down one side."""
    q = s.rng.choice((-1, 1))
    s.put(0, 0, L, W, -1, 2.2, BASE, .4)
    a, b = sorted((q*(W/2-4), -q*(W/2-1.6)))
    skid(s, -L/2+1.6, L/2-1.6, a, b, 1.2, high)
    with s.on('fine'): s.walk(-L/2+1, L/2-1, q*(W/2-2), 2.8)


def shelf(s, L=120, rows=3):
    """Terraced bank for an upright face: every ledge carries a line of like
    parts."""
    r, H = s.rng, 20
    s.put(0, 0, L, H, -1, 1.6, SOOT, .2)
    step = H/rows
    for k in range(rows):
        y0 = -H/2+step*k
        out = 11-k*r.uniform(1.6, 2.6)
        with s.on('shell'): s.block(s.f, -L/2, L/2, y0, y0+1.5, .6, out, HULL if k else tint(HULL, .86), HULL, 0)
        kind = r.choice(('boxes', 'boxes', 'cells', 'kegs', 'rooms', 'ribs'))
        room, y = step-1.5, y0+1.5+(step-1.5)/2
        x = -L/2+1
        while x < L/2-4:
            n, w, c = r.choice((2, 3, 4, 5)), r.choice((4, 5, 7)), s.paint()
            t = out*r.uniform(.5, .84)
            for i in range(n):
                if x+w > L/2-1: break
                if kind == 'kegs': s.keg(x+.3, x+w-.4, y, .6+t*.5, min(room*.9, t*.8), c, 8)
                elif kind == 'rooms':
                    s.put(x+w/2, y, w, room*.96, .6, t*.6, 'slate', 0)
                    s.block(s.f, x+.25, x+w-.25, y-room*.36, y+room*.36, .6+t*.6, .7+t*.6, r.choice(LIT[k % 2]), 'steel', 0)
                elif kind == 'cells': s.put(x+w*.5, y, w*.62, room*.86, .6, t, c, .25)
                elif kind == 'ribs':
                    s.put(x+w*.5, y, w*.24, room, .6, out*.88, c, .1)
                    s.put(x+w*.5, y, w, room*.5, .6, t*.4, SOOT, .1)
                else: s.put(x+w*.46, y, w*.86, room*r.uniform(.5, .92), .6, t*r.uniform(.6, 1), c, .25)
                with s.on('fine'):
                    top = .6+t
                    if kind in ('cells', 'boxes'):
                        s.put(x+w*.46, y+room*.1, w*.4, room*.3, top*.8, top*.24, 'steel', .08)
                        s.put(x+w*.2, y-room*.24, .5, .5, top*.7, top*.36, 'alloy', 0)
                    if i % 2: s.line([(x+w*.9, y-room*.46, .7), (x+w*.9, y-room*.46, out*.92)], .32, 'steel', 5)
                x += w
            x += r.choice((1.2, 2, 5))
        with s.on('fine'):
            y1 = y0+1.52
            for h in (.6, 1.1): s.line([(-L/2, y1+h, out-.3), (L/2, y1+h, out-.3)], .11, 'alloy', 4)
            for i in range(round(L/4)):
                u = -L/2+L*(i+.5)/round(L/4)
                s.line([(u, y1-.1, out-.3), (u, y1+1.1, out-.3)], .1, 'alloy', 4)
                if i % 4 == 1: s.put(u, y0+.7, 1.1, .3, out-.02, .1, 'white' if k % 2 else 'gold', 0)
            s.line([(-L/2, max(y0, -H/2+.4)-.3, out*.8), (L/2, max(y0, -H/2+.4)-.3, out*.8)], .5, 'steel', 6)
    s.put(0, H/2-.7, L, 1.4, .4, 2.6, HULL, .3)


def conduit(s, L=120, W=14, heavy=False):
    """Trunk mains that carry straight on into the next length."""
    r = s.rng
    s.put(0, 0, L, W, -1, 1.5, SOOT, .2)
    lanes = ((-4, 4.6, HULL), (.8, 2.8, 'copper'), (3.8, 1.7, LIGHT), (5.8, 1, 'steel')) if heavy else ((-4.6, 2.8, LIGHT), (-1.5, 2, 'copper'), (.9, 1.5, 'steel'), (3.2, 2.4, tint(HULL, .8)), (5.7, 1, 'alloy'))
    for i, (y, d, c) in enumerate(lanes):
        with s.on('trim' if i else 'shell'): s.line([(-L/2, y, 1.2+d/2), (L/2, y, 1.2+d/2)], d, c, 8 if d > 2 else 6)
    for i in range(3):
        x = L*(-.5+(i+r.uniform(.2, .8))/3)
        w = r.choice((6, 9, 13))
        s.put(x, r.uniform(-1.9, 1.9), w, W*.72, .5, r.uniform(3.6, 6), s.paint(), .5)
        with s.on('fine'): s.gear(x-w*.4, x+w*.4, -W*.24, W*.24, 5, .5)
    with s.on('fine'):
        for i in range(round(L/5)):
            x = -L/2+L*(i+.5)/round(L/5)
            for y, d, c in lanes[:3]: s.put(x, y, .5, d+.5, .5, d+1.1, 'steel' if i % 4 else HULL, .12)
        for y in (-W/2+.5, W/2-1.6): s.line([(-L/2, y, .9), (L/2, y, .9)], .4, 'steel', 5)
        for i in range(4):
            x = L*(-.45+.9*r.random())
            s.line([(x, lanes[0][0], 3), (x, lanes[0][0], 5.4), (x, lanes[-1][0], 5.4), (x, lanes[-1][0], 1.6)], .6, 'alloy', 6)
            s.pot(x+1.6, lanes[1][0], 3, 1.6, 1.3, 'alloy')


def section(s, x, half, high, cut, y0=0., z0=0.):
    """Arch of an armoured duct: six points from one side to the other."""
    return [s.f.at(x, y0+y, z0+z) for y, z in ((half, 0), (half, high-cut), (half-cut, high), (-half+cut, high), (-half, high-cut), (-half, 0))]


def spine(s, L=200, W=28, high=11.):
    """Armoured duct with collars and a railed walk along its back."""
    r = s.rng
    s.put(0, 0, L, W, -1, 1.7, SOOT, .3)
    c = r.choice((HULL, tint(HULL, 1.12), LIGHT))
    half, cut = W*.29, high*.4
    with s.on('shell'):
        n = 5
        for i in range(n):
            a, b = -L/2+L*i/n+.5, -L/2+L*(i+1)/n-.5
            s.loft([section(s, a, half, high, cut), section(s, b, half, high, cut)], c if i % 3 else tint(HULL, .88))
        for i in range(n+1):
            x = max(-L/2+1.6, min(L/2-1.6, -L/2+L*i/n))
            s.loft([section(s, x-1.5, half+1, high+1, cut), section(s, x+1.5, half+1, high+1, cut)], SOOT)
    for q in (-1, 1):
        x = -L/2+2
        while x < L/2-13:
            w = r.choice((5, 8, 12))
            if r.random() < .62: s.put(x+w/2, q*(W/2-2.6), w, 4.4, .4, r.uniform(1.8, 5), s.paint(), .3)
            x += w+r.choice((1, 2, 6))
        s.put(0, q*(half+.2), L, .8, high*.3, high*.12, 'slate', 0)
    with s.on('fine'):
        for i in range(round(L/4)):
            x = -L/2+L*(i+.5)/round(L/4)
            for q in (-1, 1): s.put(x, q*(half+.2), .5, .7, .8, high*.6, 'steel', 0)
        s.walk(-L/2, L/2, 0, high+.5)
        for q in (-1, 1):
            s.line([(-L/2, q*(half+1.6), 1.2), (L/2, q*(half+1.6), 1.2)], .8, 'alloy', 6)
            for i in range(7): s.gear(L*(-.5+i/7)+2, L*(-.5+(i+.7)/7), q*(W/2-2.6)-2, q*(W/2-2.6)+2, 1, .5)


# ---- cladding ---------------------------------------------------------------
def cladding(s, L=160, W=96, size=25):
    """Fitted plates of unequal size and shade over the sheet below."""
    r = s.rng
    for q in s.divide(rect(-L/2, L/2, -W/2, W/2, .3), size, .6):
        k = r.random()
        if k < .12: continue
        x0, x1, y0, y1 = bounds(q)
        h = r.choice((.5, .8, .8, 1.2, 1.7))
        tone = tint(HULL, r.choice((.84, .9, .95, 1, 1, 1.04, 1.08)))
        if k > .96: tone = SOOT
        s.plate(s.f, q, h, 1, .2, tone, tone)
        with s.on('fine'):
            w, d, m = x1-x0, y1-y0, r.random()
            x, y = (x0+x1)/2, (y0+y1)/2
            if m < .34:
                # Split again, a hand's width apart.
                for p in s.divide([(a, b, .06) for a, b, g in q], size*.42, .14): s.plate(s.f, p, h+r.choice((.12, .2, .32)), -h, .06, tint(tone, r.uniform(.93, 1.05)), tone)
            elif m < .56 and min(w, d) > 7:
                for i in range(r.choice((1, 2, 3))): s.put(x0+2+(w-4)*r.random(), y0+2+(d-4)*r.random(), r.choice((1.8, 2.6, 3.4)), r.choice((1.8, 2.6)), h, .22, tint(tone, .84), .08)
            elif m < .68 and min(w, d) > 9:
                a, b = w*.3, min(d*.3, 3.6)
                s.put(x, y, a*2+.8, b*2+.8, h, .16, 'steel', .05)
                s.slats(x-a, x+a, y-b, y+b, h+.1, h+.42, max(4, round(a*2/1.1)), tone, .5)
            elif m < .8: s.gear(x0+1, x1-1, y0+1, y0+min(d-1, 4.4), h, .6)
            elif m < .85: s.put(x0+1.6, y0+1.6, .7, .7, h, .4, 'white', 0)


def vents(s, L=72, W=48, banks=2):
    """Heat rejection: deep slats in heavy frames."""
    c = HULL
    s.put(0, 0, L, W, -1, 1.5, DEEP, .3)
    w = L/banks
    for k in range(banks):
        x = -L/2+w*(k+.5)
        with s.on('shell'):
            for q in (-1, 1):
                s.block(s.f, x-w/2+.7, x+w/2-.7, q*(W/2-2)-2, q*(W/2-2)+2, .4, 5, c, c)
                s.block(s.f, x+q*(w/2-2)-1.5, x+q*(w/2-2)+1.5, -W/2+4, W/2-4, .4, 5, c, c)
        s.slats(x-w/2+3.6, x+w/2-3.6, -W/2+4, W/2-4, .4, 3.4, round(w/4.4), SOOT if k % 2 else tint(HULL, .8), .4)
        with s.on('fine'):
            s.slats(x-w/2+3.6, x+w/2-3.6, -W/2+4, W/2-4, .4, 2.6, round(w/1.4), 'steel', .24)
            s.put(x, 0, w-7, 1.4, 3, 1, 'alloy', .1)
            for q in (-1, 1): s.gear(x-w/2+1.4, x+w/2-1.4, q*(W/2-2)-1.6, q*(W/2-2)+1.6, 5, .5)


def hatch(s, L=80, W=48):
    """Cargo doors: two ribbed leaves in a sunken frame."""
    c = HULL
    for q in (-1, 1):
        with s.on('shell'):
            s.block(s.f, -L/2, L/2, q*(W/2-2.5)-2.5, q*(W/2-2.5)+2.5, -1, 4, c, c)
            s.block(s.f, q*(L/2-2.5)-2.5, q*(L/2-2.5)+2.5, -W/2+5, W/2-5, -1, 4, c, c)
        s.put(q*(L/4-1.2), 0, L/2-7.8, W-11, -1, 2.2, SOOT, .4)
        for i in range(4): s.put(q*(L/4-1.2)+(L/2-9)*(-.5+(i+.5)/4), 0, 1.6, W-13, 1, 1.4, tint(HULL, .8), .3)
        with s.on('fine'):
            s.gear(-L/2+1, L/2-1, q*(W/2-2.5)-2, q*(W/2-2.5)+1.2, 4, .5)
            for i in range(6): s.keg(L*(-.5+(i+.5)/6)-1.4, L*(-.5+(i+.5)/6)+1.4, q*(W/2-6), 2.6, 1.3, 'alloy', 8)
            for i in range(5): s.put(L*(-.42+.84*i/4), q*(W/2-.3), .9, .5, 3, .6, 'gold', 0)
            s.gear(q*(L/4)-(L/4-7), q*(L/4)+(L/4-7), -W*.3, W*.3, 1.2, .16)
            s.guard((-L/2+.5, q*(W/2-.4)), (L/2-.5, q*(W/2-.4)), 4)
    s.put(0, 0, 1.4, W-10, 1, 1, 'steel', .2)
    with s.on('fine'):
        for i in range(10): s.put((-1)**i*1.6, (W-14)*(-.5+(i+.5)/10), 2.2, 1.6, 1.2, .9, 'alloy', .15)


# ---- cabins -----------------------------------------------------------------
def tier(s, x, y, w, d, z, h, coat, warm, lean=9, share=.5, cut=.14):
    """Raked armoured block. Lit slots follow the storeys of the finish.
    Returns the height and the size of its roof."""
    r = s.rng
    k = tan(radians(lean))*h
    c = min(w, d)*cut
    ring = lambda z, i: [s.f.at(x+a, y+b, z) for a, b in ((-w/2+i+c, -d/2+i), (w/2-i-c, -d/2+i), (w/2-i, -d/2+i+c), (w/2-i, d/2-i-c), (w/2-i-c, d/2-i), (-w/2+i+c, d/2-i), (-w/2+i, d/2-i-c), (-w/2+i, -d/2+i+c))]
    lo, hi = ring(z, 0), ring(z+h, k)
    far = 'shell' if min(w, d) > 9 else 'trim'
    with s.on(far):
        s.face(coat, hi)
        for i in range(8): s.face(tint(coat, .9) if i % 2 else coat, [lo[i], lo[(i+1) % 8], hi[(i+1) % 8], hi[i]])
    for i in (0, 2, 4, 6):
        a, b = lo[i], lo[i+1]
        run = b-a
        f = Sheet(run.cross(hi[i]-a), (a+b)/2, run)
        half, slope = run.length/2, h/cos(radians(lean))
        if half < 4: continue
        for y0 in s.rows(f, .1, 1.4, slope-STOREY-.4):
            if r.random() > share: continue
            lit = LIT[0 if r.random() < warm else 1]
            u = -half+1.4+r.uniform(0, half*.5)
            end = half-1.4-r.uniform(0, half*.5)
            while u < end-3:
                n = min(PANE*r.choice((2, 3, 5, 8)), end-u)
                with s.on(far): s.face(r.choice(lit) if r.random() < .85 else 'office', [f.at(*p, .12) for p in ((u, y0+.8), (u+n, y0+.8), (u+n, y0+STOREY-.6), (u, y0+STOREY-.6))])
                u += n+r.choice((.7, .7, 2.4))
            s.block(f, -half+1, half-1, y0+STOREY-.6, y0+STOREY+.3, -.2, 1.3, coat, coat, .15)
            with s.on('fine'):
                s.block(f, -half+1, half-1, y0, y0+.7, -.2, .9, 'slate', 'steel', .1)
                for j in range(int((half-2)/2.2)): s.block(f, -half+2+j*4.4, -half+2.3+j*4.4, y0+.7, y0+STOREY-.6, 0, .5, 'slate', 'steel')
        with s.on('fine'):
            for j in range(round(half/4)):
                v = -half+2+(2*half-4)*r.random()
                t = slope*r.uniform(.08, .8)
                if r.random() < .5: s.block(f, v-.8, v+.8, t, t+r.choice((1, 1.6, 2.2)), -.2, r.uniform(.3, 1), s.paint(), 'steel', .1)
                else: s.block(f, v-.16, v+.16, .3, slope*r.uniform(.4, .95), -.1, .45, 'steel', 'steel')
    return z+h, w-2*k, d-2*k


def crown(s, x, y, w, d, z):
    """Roof of a block: rails, plant, a few aerials."""
    r = s.rng
    if min(w, d) > 12: skid(s, x-w*.4, x+w*.4, y-d*.34, y+d*.34, z, min(4.4, d*.16), .7)
    else:
        with s.on('fine'): s.gear(x-w*.42, x+w*.42, y-d*.4, y+d*.4, z, .5)
    with s.on('fine'):
        for q in (-1, 1):
            s.guard((x-w/2+.6, y+q*(d/2-.6)), (x+w/2-.6, y+q*(d/2-.6)), z, 4)
            s.guard((x+q*(w/2-.6), y-d/2+.6), (x+q*(w/2-.6), y+d/2-.6), z, 4)


def house(s, L=64, W=34, high=(9, 17), warm=.7):
    """Crew block: raked volumes around a yard."""
    r = s.rng
    s.put(0, 0, L, W, -1, 2, tint(HULL, .8), .4)
    x = -L/2+1.6
    while x < L/2-12:
        w = min(r.choice((18, 24, 30, 36)), L/2-1.6-x)
        d, h = W-3-r.choice((0, 5, 10)), r.uniform(*high)
        v = r.choice((-1, 1))*(W-3-d)/2
        top, a, b = tier(s, x+w/2, v, w, d, 1, h, r.choice((HULL, tint(HULL, .9), LIGHT)), warm, r.choice((4, 6, 9)))
        if w > 17 and r.random() < .7:
            top, a, b = tier(s, x+w*r.uniform(.42, .58), v, a*.62, b*.62, top, h*r.uniform(.3, .5), HULL, warm, 11, .8)
        crown(s, x+w/2, v, a, b, top)
        if r.random() < .5: s.line([(x+w*.4, v, top), (x+w*.4, v, top+r.uniform(7, 15))], .6, 'alloy', 6)
        x += w+r.choice((.8, 2.4))
    with s.on('fine'):
        for q in (-1, 1): s.guard((-L/2+.4, q*(W/2-.4)), (L/2-.4, q*(W/2-.4)), 1)


def quarter(s, L=216, W=128, high=34., warm=.7):
    """Superstructure: raked terraces with plant along every step."""
    r = s.rng
    z, w, d, x = -1, L, W, 0
    for k in range(3):
        coat = (tint(HULL, .92), HULL, LIGHT)[k]
        top, a, b = tier(s, x, 0, w, d, z, high*(.3, .4, .3)[k], coat, warm, (17, 11, 14)[k], (.4, .7, 1)[k], .16)
        if k == 2: break
        w, d = a*r.uniform(.6, .74), b*r.uniform(.5, .62)
        nx = x+r.choice((-1, 1))*(a-w)*r.uniform(.16, .4)
        for q in (-1, 1): skid(s, x-a*.47, x+a*.47, *sorted((q*(d/2+1), q*(b/2-1.4))), top, min(8, b*.09), .8)
        for q in (-1, 1):
            u0, u1 = sorted((nx+q*(w/2+1), x+q*(a/2-2)))
            if u1-u0 > 12: skid(s, u0, u1, -d/2, d/2, top, min(8, b*.09), .7)
        with s.on('fine'):
            for q in (-1, 1):
                s.guard((x-a/2+1, q*(b/2-.5)), (x+a/2-1, q*(b/2-.5)), top, 5)
                s.guard((x+q*(a/2-.5), -b/2+1), (x+q*(a/2-.5), b/2-1), top, 5)
        z, x = top, nx
    crown(s, x, 0, a, b, top)
    for i in range(3): vane(s, x+a*r.uniform(-.4, .4), b*r.uniform(-.4, .4), top, r.uniform(18, 40), 3.4)


def ribbon(s, L=92.4, storeys=4, warm=1):
    """Cabin row let into an upright face, floors on whole storeys."""
    r = s.rng
    y1 = STOREY*storeys/2
    y0 = -y1
    with s.on('shell'):
        s.block(s.f, -L/2-1.5, L/2+1.5, y1, y1+1.9, -1, 4.6, HULL, HULL)
        s.block(s.f, -L/2-1.5, L/2+1.5, y0-1.9, y0, -1, 5.4, HULL, HULL)
    x = -L/2
    while x < L/2-1:
        w = min(PANE*r.choice((2, 4, 6, 6, 8)), L/2-x)
        if r.random() < .8:
            with s.on('shell'): s.face(r.choice(LIT[0 if warm else 1]) if r.random() < .84 else 'office', [s.f.at(a, b, .7) for a, b in ((x, y0), (x+w, y0), (x+w, y1), (x, y1))])
        else: s.put(x+w/2, 0, w, y1-y0, -1, r.choice((1.8, 3.4)), r.choice(('slate', SOOT)), .2)
        s.put(x, 0, .9, y1-y0, -1, r.choice((2.6, 3.4)), HULL, .1)
        x += w
    with s.on('fine'):
        for i in range(1, storeys):
            s.put(0, y0+STOREY*i, L, .5, -.5, 2.1, 'slate', .05)
            for k in range(round(L/14)): s.put(-L/2+L*(k+.5)/round(L/14), y0+STOREY*i-.4, 1.2, .2, 1, .3, 'gold' if warm else 'white', 0)
        for h in (.6, 1.1): s.line([(-L/2, y0+h, 4.1), (L/2, y0+h, 4.1)], .11, 'alloy', 4)
        for i in range(round(L/3.6)): s.line([(-L/2+L*(i+.5)/round(L/3.6), y0-.1, 4.1), (-L/2+L*(i+.5)/round(L/3.6), y0+1.1, 4.1)], .1, 'alloy', 4)
        for y in (y0-1, y1+1):
            for i in range(9):
                if r.random() < .6: s.put(L*(-.5+(i+r.uniform(.2, .8))/9), y, r.choice((2, 3, 5)), 1.3, 4, r.uniform(.8, 1.8), s.paint(), .1)


def garden(s, L=110, W=40):
    """Sealed vault over a lit court."""
    s.put(0, 0, L, W, -1, 5, HULL, .8)
    half, high, n = W*.36, 11, 9
    arc = lambda x, k=1.: [s.f.at(x, cos(pi*i/(n-1))*half*k, 4+sin(pi*i/(n-1))*high*k) for i in range(n)]
    with s.on('shell'):
        a, b = arc(-L*.42), arc(L*.42)
        for i in range(n-1): s.face(DOME, [a[i], a[i+1], b[i+1], b[i]])
        for q in (-1, 1): s.block(s.f, *sorted((q*L*.42, q*L*.47)), -half-1, half+1, 3, 16, HULL, HULL)
    for i in range(12):
        x = L*(-.42+.84*i/11)
        w = .9 if i % 4 else 2
        s.loft([arc(x-w/2, 1.03), arc(x+w/2, 1.03)], HULL if i % 4 else LIGHT)
    with s.on('fine'):
        for t in (.25, .5, .75): s.line([(-L*.42, cos(pi*t)*half*1.02, 4+sin(pi*t)*high*1.02), (L*.42, cos(pi*t)*half*1.02, 4+sin(pi*t)*high*1.02)], .6, 'alloy', 5)
        for q in (-1, 1):
            s.gear(-L/2+2, L/2-2, *sorted((q*(half+1.4), q*(W/2-1.6))), 4, .5)
            s.guard((-L/2+.6, q*(W/2-.6)), (L/2-.6, q*(W/2-.6)), 4)


# ---- works the size of a ship -------------------------------------------------
def field(s, L=420, W=180, high=36.):
    """Heavy plant for kilometre hulls: houses in a row, small works between."""
    r = s.rng
    s.put(0, 0, L, W, -1, 5, BASE, .8)
    q = r.choice((-1, 1))
    deep = W*r.uniform(.44, .54)
    v = q*(W/2-deep/2-6)
    x = -L/2+5
    while x < L/2-34:
        w = min(r.choice((42, 56, 78, 96)), L/2-5-x)
        d, h = deep*r.uniform(.72, 1), high*r.uniform(.4, 1)
        if r.random() < .3:
            top, a, b = tier(s, x+w/2, v, w, d, 4, h, s.paint(), .5, 12, .5)
            crown(s, x+w/2, v, a, b, top)
        else: r.choice((casing, casing, stack, stack, cells, drums))(s, x+w/2, v, w, d, 4, h)
        x += w+r.choice((3, 7, 16))
    # A duct down the lane, then lower plant along the far side.
    lane = v-q*(deep/2+13)
    with s.on('shell'):
        n = 4
        for i in range(n): s.loft([section(s, L*(-.5+(i+.03)/n), 7, 15, 5, lane, 4), section(s, L*(-.5+(i+.97)/n), 7, 15, 5, lane, 4)], HULL if i != 2 else LIGHT)
        s.loft([section(s, -L/2, 6, 14, 5, lane, 4), section(s, L/2, 6, 14, 5, lane, 4)], SOOT)
    far = -q*(W/2-3)
    edge = lane-q*11
    half = (far+edge)/2
    for a, b in ((edge, half+q*1.5), (half-q*1.5, far)): skid(s, -L/2+5, L/2-5, *sorted((a, b)), 4, 13, .85)
    with s.on('fine'):
        s.walk(-L/2+2, L/2-2, lane, 19.4)
        for k in (-1, 1): s.guard((-L/2+.6, k*(W/2-.6)), (L/2-.6, k*(W/2-.6)), 4, 5)


def cliff(s, L=480, floors=38, warm=.6):
    """Inhabited wall: buttresses, lit decks and machine shelves in bays that
    stand out by different amounts."""
    r = s.rng
    H = STOREY*floors
    s.put(0, 0, L, H, -1, 2.4, SOOT, .5)
    posts, x = [], -L/2+4
    while x < L/2-30:
        posts.append(x)
        x += r.uniform(48, 108)
    posts.append(L/2-4)
    k = -floors//2
    rows = []
    while k < floors//2:
        n = min(r.choice((2, 3, 3, 4, 5, 6)), floors//2-k)
        rows.append((k, n))
        k += n
    base = [r.uniform(9, 20) for p in posts]
    for j, (k, n) in enumerate(rows):
        y0, y1 = k*STOREY, (k+n)*STOREY
        lit = r.random() < .62
        for i, (a, b) in enumerate(zip(posts, posts[1:])):
            out = max(5, base[i]*(1.25-.7*(j+.5)/len(rows))+r.choice((0, 0, 0, -4, 5)))
            c = r.choice((HULL, HULL, tint(HULL, .86), LIGHT))
            with s.on('shell'):
                s.block(s.f, a, b, y1-1.5, y1, 1, out, c, c)
                if lit and r.random() < .8:
                    s.block(s.f, a, b, y0, y1-1.5, 1, out-4.4, SOOT, SOOT)
                    u = a+r.uniform(2, 9)
                    while u < b-6:
                        w = min(PANE*r.choice((3, 5, 8, 13)), b-3-u)
                        for m in range(n):
                            if r.random() < .8: s.face(r.choice(LIT[0 if r.random() < warm else 1]), [s.f.at(p, q, out-4.2) for p, q in ((u, y0+STOREY*m+.7), (u+w, y0+STOREY*m+.7), (u+w, y0+STOREY*(m+1)-.9), (u, y0+STOREY*(m+1)-.9))])
                        u += w+r.choice((2, 5, 12))
                    deck = True
                else:
                    deck = False
                    if r.random() < .5: s.block(s.f, a, b, y0, y1-1.5, 1, out-r.uniform(.6, 2), c, c)
                    else: s.block(s.f, a, b, y0, y1-1.5, 1, 4, SOOT, SOOT)
            if deck:
                for m in range(1, n): s.block(s.f, a, b, y0+STOREY*m-.7, y0+STOREY*m, out-4.5, out-1.6, 'slate', 'steel', 0)
            else:
                u = a+2
                while u < b-8:
                    w, t = min(r.choice((8, 12, 18)), b-2-u), y1-y0-3
                    if r.random() < .7: s.put(u+w/2, (y0+y1)/2-.6, w*.84, t*r.uniform(.5, .95), 1, out*r.uniform(.5, 1.05), s.paint(), .4)
                    u += w+r.choice((1, 3, 8))
            with s.on('fine'):
                for m in (.6, 1.1): s.line([(a, y0+m, out-1.8), (b, y0+m, out-1.8)], .11, 'alloy', 4)
                for i2 in range(round((b-a)/4)): s.line([(a+4*i2+2, y0-.1, out-1.8), (a+4*i2+2, y0+1.1, out-1.8)], .1, 'alloy', 4)
                for i2 in range(round((b-a)/7)):
                    if r.random() < .5: s.put(a+7*i2+3, y1-.8, r.choice((2, 3, 5)), 1.1, out-.4, r.uniform(.6, 1.6), s.paint(), .1)
                for i2 in range(round((b-a)/16)): s.put(a+16*i2+8, y1-2, 1.4, .3, out-1, .3, 'gold' if r.random() < warm else 'white', 0)
    for i, x in enumerate(posts):
        w = r.choice((6, 6, 9))
        out = max(base[max(0, i-1)], base[i])*1.25+4
        a, b = -H/2-1, H/2+1
        with s.on('shell'):
            f = s.f
            side = lambda x: [f.at(x, a, 0), f.at(x, a, out), f.at(x, b, out*.55), f.at(x, b, 0)]
            s.loft([side(x-w/2), side(x+w/2)], HULL if i % 3 else LIGHT)
        with s.on('fine'):
            for m in range(12): s.put(x, a+(b-a)*(m+.5)/12, w+.8, 1, 0, out*(1-.45*(m+.5)/12)+.6, 'steel', .1)


# ---- masts ------------------------------------------------------------------
def vane(s, x, y, z, h, w):
    """Slim blade aerial with a few yards."""
    s.loft([s.ring(x, y, z, w/2, w*.17, 6), s.ring(x+w*.1, y, z+h*.7, w*.3, w*.1, 6), s.ring(x+w*.22, y, z+h, w*.1, w*.05, 6)], HULL)
    for t in (.5, .72): s.block(s.f, x-w*.08, x+w*.3, y-h*.09/t, y+h*.09/t, z+h*t, z+h*t+w*.1, 'alloy', 'alloy')
    with s.on('fine'): s.line([(x+w*.22, y, z+h), (x+w*.22, y, z+h+.7)], .8, 'strobe', 6)


def mast(s, H=70, base=20):
    """Sensor fin: a raked blade on a plinth, vanes across its trailing edge."""
    r = s.rng
    s.put(0, 0, base, base*.7, -1, 3.4, SOOT, .7)
    top, a, b = tier(s, 0, 0, base*.84, base*.5, 2, H*.09, HULL, .5, 16, .7)
    rows = [(top-1, .32, .085, 0), (H*.4, .25, .06, .05), (H*.78, .15, .034, .12), (H, .05, .014, .17)]
    with s.on('shell'): s.loft([[s.f.at((o+u*q)*base, v*t*base, z) for u, v in ((1, 0), (.3, 1), (-.7, .8), (-1, 0), (-.7, -.8), (.3, -1))] for z, q, t, o in rows], r.choice((HULL, LIGHT)))
    for t, q in ((.34, .3), (.5, .42), (.64, .3), (.8, .2)):
        z, o = H*t, base*(.05+.14*t)
        plan = [(o-base*.16, 0), (o-base*.02, -base*q), (o+base*.07, -base*q), (o+base*.1, 0), (o+base*.07, base*q), (o-base*.02, base*q)]
        s.loft([[s.f.at(u, v, z+k) for u, v in plan] for k in (0, base*.03)], r.choice((SOOT, 'alloy', HULL)))
        with s.on('fine'):
            for k in range(7):
                v = base*q*(-1+2*(k+.5)/7)
                s.line([(o+base*.03, v, z), (o+base*.03, v, z+r.choice((-1, 1, 1))*base*r.uniform(.08, .2))], .24, 'steel', 5)
            for v in (-1, 1): s.put(o+base*.02, v*base*q, base*.1, base*.03, z-base*.02, base*.08, LIGHT, .1)
    s.line([(base*.17, 0, H), (base*.17, 0, H*1.1)], .5, 'alloy', 5)
    s.line([(base*.17, 0, H*1.1), (base*.17, 0, H*1.1+.9)], 1.2, 'strobe', 6)
    with s.on('fine'):
        for q in (-1, 1): s.gear(-base*.48, base*.48, *sorted((q*base*.27, q*base*.34)), 2.4, .7)
        s.ladder(-base*.2, base*.09, H*.09, H*.4)
        for i in range(9): s.put(base*(.02+.012*i), 0, base*.3*(1-i*.08), base*.17*(1-i*.07), H*(.16+.07*i), .3, 'steel', 0)


def aerials(s, L=60, W=30):
    """Phased arrays and vanes on a common deck."""
    r = s.rng
    s.put(0, 0, L, W, -1, 2, SOOT, .3)
    for i in range(3):
        x = L*(-.5+(i+.5)/3)
        for y in (-W*.24, W*.24):
            z = r.uniform(4, 7)
            s.put(x, y, 7, 3, .8, z, tint(HULL, .84), .3)
            p = [s.f.at(x+a*8, y+b*4.8, z+c) for a, b, c in ((-1, -1, -.8), (1, -1, -.8), (1, 1, 4), (-1, 1, 4))]
            q = [v+s.f.n*1.3-s.f.y*.7 for v in p]
            with s.on('shell'): s.loft([p, q], HULL)
            with s.on('fine'):
                g = Sheet((q[1]-q[0]).cross(q[3]-q[0]), sum(q, Vector())/4, q[1]-q[0])
                for k in range(8): s.block(g, -7.6+15.2*k/8, -7.6+15.2*(k+.8)/8, -4.8, 4.8, 0, .3, 'slate', 'steel', .06)
    for i in range(4): vane(s, L*(-.42+.28*i), 0, .8, r.uniform(9, 19), 2.4)
    with s.on('fine'):
        s.gear(-L/2+2, L/2-2, -2.6, 2.6, 1, .7)
        for q in (-1, 1): s.guard((-L/2+.4, q*(W/2-.4)), (L/2-.4, q*(W/2-.4)), 1)


# ---- traffic ----------------------------------------------------------------
def tender(s, at):
    """Crew shuttle, 23 m. `at` maps nose, side and height to a point."""
    rows = ((-11, 1.8, 1.6, 2.9), (-7, 2.9, 1.1, 4.4), (3, 2.9, 1, 4.6), (8, 2, 1.2, 3.6), (12, .7, 1.7, 2.5))
    s.loft([[at(u, -w, a), at(u, -w*.8, a-.3), at(u, w*.8, a-.3), at(u, w, a), at(u, w*.7, b), at(u, -w*.7, b)] for u, w, a, b in rows], PALE)
    for k in (-1, 1):
        wing = [at(-8, k*2.6, 2), at(1, k*2.6, 2), at(-4, k*9, 2.2), at(-9, k*9, 2.2)]
        s.face(HULL, wing if k < 0 else wing[::-1])
        s.face(MID, wing[::-1] if k < 0 else wing)
        s.loft([[at(u, k*3.6+cos(tau*(i+.5)/8)*d/2, 2.9+sin(tau*(i+.5)/8)*d/2) for i in range(8)] for u, d in ((-12, 1.7), (-10, 2.2), (-5, 1.9))], 'slate')
    with s.on('fine'):
        s.face('glass', [at(10.6, .8, 2.95), at(10.6, -.8, 2.95), at(8.1, -1.3, 3.65), at(8.1, 1.3, 3.65)][::-1])
        for u, v in ((-6, -2.4), (-6, 2.4), (6, 0)): s.tube([at(u, v, 0), at(u, v, 1.4)], .5, 'steel', 6)


def pad(s, L=112, W=70):
    """Open stand with a tender on it."""
    r = s.rng
    s.put(0, 0, L, W, -1, 3.4, tint(HULL, .84), .5)
    s.put(-L*.14, 0, L*.62, W-9, 1.6, 1, 'basalt', .2)
    u, v, a = -L*.14+r.uniform(-6, 6), r.uniform(-4, 4), r.choice((0, pi))+r.uniform(-.3, .3)
    c, q = cos(a), sin(a)
    tender(s, lambda x, y, z: s.f.at(u+x*c-y*q, v+x*q+y*c, z+2.6))
    top, a, b = tier(s, L*.34, -W*.2, L*.26, W*.46, 2.4, 11, HULL, .8, 9, 1)
    crown(s, L*.34, -W*.2, a, b, top)
    vane(s, L*.42, -W*.3, top, 14, 2.4)
    skid(s, L*.24, L*.47, W*.08, W*.44, 2.4, 7)
    s.put(L*.19, W*.06, 3, W*.5, 2.4, 8, SOOT, .4)
    s.put(L*.12, W*.2, 13, 2.2, 8.6, 1.8, 'alloy', .2)
    with s.on('fine'):
        for i in range(16):
            for q in (-1, 1): s.put(L*(-.43+.58*i/15), q*(W/2-5.6), .8, .8, 2.5, .3, 'white' if i % 5 else 'gold', 0)
        for i in range(9):
            for u in (-.43, .15): s.put(L*u, (W-12)*(-.5+i/8), .8, .8, 2.5, .3, 'white', 0)
        for q in (-1, 1): s.guard((-L/2+.4, q*(W/2-.4)), (L/2-.4, q*(W/2-.4)), 2.4)
        s.guard((-L/2+.4, -W/2+.4), (-L/2+.4, W/2-.4), 2.4)


def boom(s, reach=96):
    """Mooring arm standing off a wall, two tenders alongside."""
    r, f = s.rng, s.f
    s.put(0, 0, 40, 30, -1, 5, HULL, .8)
    s.put(0, 0, 26, 20, 3, 9, tint(HULL, .84), .8)
    ring = lambda z, a, b: [f.at(x, y, z) for x, y in ((-a, -b*.5), (-a*.6, -b), (a*.6, -b), (a, -b*.5), (a, b*.5), (a*.6, b), (-a*.6, b), (-a, b*.5))]
    with s.on('shell'): s.loft([ring(8, 5.4, 4.6), ring(reach*.72, 4, 3.4), ring(reach, 2.6, 2.4)], HULL)
    for i in range(7):
        z = 16+(reach-26)*i/6
        s.loft([ring(z, 5.9-i*.42, 5.1-i*.36), ring(z+2.2, 5.8-i*.42, 5-i*.36)], SOOT if i % 2 else LIGHT)
    s.loft([ring(reach, 1.4, 1.3), ring(reach+3, 1, 1)], 'strobe')
    for k, z in ((-1, reach*.42), (1, reach*.7)):
        s.put(k*9, 0, 9, 3, z-1.6, 3.2, 'alloy', .3)
        # Moored nose out, belly to the arm.
        tender(s, lambda u, v, h, k=k, z=z: f.at(k*(12+h), k*v, z+u))
    for q in (-1, 1): s.line([(0, q*7, 4), (0, q*4.4, reach*.5), (0, q*2.8, reach*.96)], .9, 'alloy', 6)
    with s.on('fine'):
        s.gear(-19, 19, -14, -10, 4, .6)
        s.gear(-19, 19, 10, 14, 4, .6)
        for i in range(round(reach/5)):
            z = 10+(reach-14)*i/round(reach/5)
            for q in (-1, 1):
                s.block(Sheet(f.y*q, f.at(0, q*(4.7-2.2*z/reach), z), f.n), -.8, .8, -2, 2, 0, .5, s.paint(), 'steel', .1)
                if i % 3 == 0: s.block(Sheet(f.x*q, f.at(q*(5.3-2.6*z/reach), 0, z), f.n), -.6, .6, -.2, .2, 0, .3, 'white', 'steel')


def railway(s, L=160, W=20):
    """Rail for the service cars that work on the hull."""
    r = s.rng
    s.put(0, 0, L, W, -1, 1.7, SOOT, .3)
    for y in (-5.4, 5.4): s.put(0, y, L, 1.6, .4, 1.7, 'alloy', .2)
    x = L*r.uniform(-.3, .2)
    s.put(x, 0, 18, 15, 2.2, 3, HULL, .6)
    s.put(x-3, 0, 9, 10, 5.2, 4.2, LIGHT, .8)
    s.put(x+16, 3, 26, 2, 8, 1.8, HULL, .2)
    s.put(x+3, 3, 3.4, 3.4, 5.2, 5, SOOT, .3)
    for q in (-1, 1):
        for i in range(6):
            if r.random() < .6: s.put(L*(-.5+(i+.5)/6), q*8.6, r.choice((7, 12, 18)), 2.6, .5, r.uniform(1.6, 3.6), s.paint(), .3)
    with s.on('fine'):
        for i in range(round(L/3.2)): s.put(-L/2+L*(i+.5)/round(L/3.2), 0, .9, 13.4, .4, .5, 'steel', 0)
        for i in range(8): s.put(x+4+i*3.2, 3, .4, 2.5, 7.8, 2.2, 'steel', 0)
        s.put(x-7.5, 0, .3, 7, 6.4, 1.8, 'atrium', 0)
        s.put(x+28.5, 3, 3, 3, 4.6, 3.6, 'steel', .3)
        s.gear(x-7, x+7, -7, 7, 5.2, .3)
        for i in range(round(L/20)): s.put(-L/2+L*(i+.5)/round(L/20), 7, .8, .8, .4, 1.5, 'white', 0)


def parapet(s, L=120, W=9):
    """Edge of an armour shell, outside at +y: a low wall, lockers, davits,
    lamps and cable trays."""
    r = s.rng
    with s.on('shell'): s.block(s.f, -L/2, L/2, -W/2+2, W/2, -1, 2.2, HULL, HULL)
    for i in range(8):
        x = L*(-.5+(i+r.uniform(.2, .8))/8)
        w = r.choice((4, 6, 8, 11))
        s.put(x, 0, w, W*r.choice((.6, .8, .9)), -1, r.choice((3.6, 4.6, 6, 7.4)), s.paint(), .5)
        with s.on('fine'):
            s.gear(x-w*.4, x+w*.4, -W*.3, W*.3, 3.2, .4)
            if i % 3 == 0:
                s.line([(x+w*.7, 2, 1), (x+w*.7, 2, 6), (x+w*.7, -3.4, 7.4)], .4, 'alloy', 6)
                s.put(x+w*.7, -3.4, 1.2, .5, 6.9, .3, 'white', 0)
    with s.on('fine'):
        s.guard((-L/2, -W/2+.5), (L/2, -W/2+.5), .4)
        s.slats(-L/2, L/2, W/2-1.8, W/2-.2, 2.2, 2.6, round(L/3), 'steel', .16)


# ---- catalogue ----------------------------------------------------------------
# Name, how it is drawn, its footprint along and across, and what it may
# stand on: any face, decks only ('d') or upright walls only ('w').
PARTS = []


def stock(name, draw, L, W, where, *looks):
    for i, look in enumerate(looks): PARTS.append((name+(str(i) if len(looks) > 1 else ''), draw, look, L, W, where))


stock('raft', raft, 96, 36, '', *(dict(high=h) for h in (9, 9, 11, 7, 10, 6)))
stock('bed', raft, 60, 18, '', *(dict(L=60, W=18, high=h) for h in (5, 6, 7, 5)))
stock('shelf', shelf, 120, 20, 'w', {}, {}, {}, {}, dict(rows=2))
stock('conduit', conduit, 120, 14, '', {}, {}, dict(heavy=True))
stock('spine', spine, 200, 28, '', {}, dict(high=8))
stock('trunk', spine, 480, 60, '', dict(L=480, W=60, high=26))
stock('field', field, 420, 180, '', {}, dict(high=26), dict(high=46))
stock('cliff', cliff, 480, 184, 'w', {}, dict(warm=.2), dict(warm=.9))
stock('clad', cladding, 160, 96, '', {}, {}, {}, {})
stock('patch', cladding, 80, 48, '', *2*[dict(L=80, W=48, size=17)])
stock('vents', vents, 72, 48, '', {}, dict(banks=3))
stock('hatch', hatch, 80, 48, '', {}, {})
stock('house', house, 64, 34, 'd', dict(high=(8, 12), warm=.9), dict(high=(10, 17)), dict(high=(14, 24), warm=.4), dict(high=(7, 10)))
stock('ribbon', ribbon, 95.4, 23, 'w', {}, dict(warm=0))
stock('strip', ribbon, 95.4, 13.4, 'w', dict(storeys=2), dict(storeys=2, warm=0))
for h, b in ((46, 14), (70, 20), (104, 27), (150, 36)): PARTS.append(('mast%d' % (b//9), mast, dict(H=h, base=b), b, b*.84, 'd'))
stock('aerials', aerials, 60, 30, 'd', {})
stock('garden', garden, 110, 40, 'd', {})
stock('pad', pad, 112, 70, 'd', {}, {})
stock('boom', boom, 40, 30, 'w', {}, dict(reach=64))
stock('railway', railway, 160, 20, '', {})
for i, (l, w, h, warm) in enumerate(((216, 128, 38, .8), (168, 112, 46, .4), (240, 96, 30, .7), (190, 140, 26, .6))): PARTS.append(('quarter%d' % i, quarter, dict(L=l, W=w, high=h, warm=warm), l, w, 'd'))
stock('parapet', parapet, 120, 9, '', {}, {})
# Short lengths that finish a row where the long ones no longer fit.
stock('mains', conduit, 44, 14, '', dict(L=44), dict(L=44, heavy=True))
stock('ledge', shelf, 48, 20, 'w', dict(L=48), dict(L=48), dict(L=48, rows=2))
stock('slot', ribbon, 45, 13.4, 'w', dict(L=42, storeys=2), dict(L=42, storeys=2, warm=0))
stock('bank', ribbon, 45, 23, 'w', dict(L=42), dict(L=42, warm=0))
stock('skid', raft, 46, 36, '', dict(L=46, high=9), dict(L=46, high=6))
stock('tray', raft, 30, 18, '', dict(L=30, W=18, high=5), dict(L=30, W=18, high=7))
stock('stub', conduit, 22, 14, '', dict(L=22), dict(L=22, heavy=True))
stock('berth', ribbon, 24, 13.4, 'w', dict(L=21, storeys=2))
FILL = {'conduit': ('mains', 'stub'), 'shelf': ('ledge',), 'strip': ('slot', 'berth'), 'ribbon': ('bank',), 'raft': ('skid',), 'bed': ('tray',)}
INDEX = {row[0]: i for i, row in enumerate(PARTS)}
# Height over the mounting plane, for the ones that stand well clear of it.
TALL = {**{row[0]: 14 if row[0][:5] in ('shelf', 'ledge') else 8 for row in PARTS if row[0].rstrip('0123456789') in ('shelf', 'ledge', 'ribbon', 'bank', 'strip', 'slot', 'berth', 'conduit', 'mains', 'stub', 'patch')}, 'mast1': 52, 'mast2': 78, 'mast3': 116, 'mast4': 166, 'boom0': 100, 'boom1': 68, 'quarter0': 71, 'quarter1': 81, 'quarter2': 61, 'quarter3': 61,
        'field0': 42, 'field1': 31, 'field2': 52, 'trunk': 28, 'pad0': 29, 'pad1': 29, 'house0': 28, 'house1': 28, 'house2': 34, 'house3': 24}


def corners(name, at, x, y):
    """Box around a part as it is set down, eight points."""
    L, W = PARTS[INDEX[name]][3:5]
    n, side, h = (x.cross(y), y, 30) if PARTS[INDEX[name]][5] == 'w' else (y, x.cross(y), 14)
    h = TALL.get(name, h)
    return [at+x*a*L/2+side*b*W/2+n*c*h for a in (-1, 1) for b in (-1, 1) for c in (0, 1)]


def family(prefix):
    return [row[0] for row in PARTS if row[0].rstrip('0123456789') == prefix]


def part(palette, index):
    name, draw, look, *_, where = PARTS[index]
    bench = Bench('kit/'+name, palette, FACE if where == 'w' else DECK)
    draw(bench, **look)
    return bench
