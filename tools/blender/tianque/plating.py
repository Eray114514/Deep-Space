"""Second skin for the broad faces of the hull, 1000 by 500 m a bay.

The great frames read as one block wherever a face runs on for a kilometre.
A bay breaks it into sheets, wells, louvres and plant of one to three hundred
metres, which hold up from the opening orbit down to the last few hundred.
X runs along the bay, Y is out. Every level draws from the same layout.
"""
import math
import random

# Five depths of paint, each with quiet armour and with trenches of plant.
QUIET, BUSY = 2, 2
SKINS = 5*(QUIET+BUSY)
# Sheets keep close to the plate below. Contrast is left to the machinery, or
# the hull turns into a chequerboard.
PAINT = (('steel',)*6+('basalt',)*2+('blue',)*2, ('slate',)*9+('steel',), ('alloy',)*7+('pearl', 'slate'), ('pearl',)*9+('alloy',), ('ivory',)*9+('porcelain',))
PLANT = (('steel', 'slate', 'basalt', 'steel', 'slate'), ('steel', 'steel', 'slate', 'alloy', 'basalt'), ('alloy', 'steel', 'steel', 'pearl', 'slate'), ('alloy', 'slate', 'ivory', 'alloy', 'pearl'), ('alloy', 'slate', 'pearl', 'alloy', 'ivory'))
FLOOR = ('seam', 'basalt', 'slate', 'slate', 'slate')


def slab(f, x0, x1, z0, z1, y0, y1, coat, side=None, lean=0.):
    """Raised block without an underside."""
    a, b, c, d = x0+lean, x1-lean, z0+lean, z1-lean
    lo = [(x0, y0, z1), (x1, y0, z1), (x1, y0, z0), (x0, y0, z0)]
    hi = [(a, y1, d), (b, y1, d), (b, y1, c), (a, y1, c)]
    f.faces.append((coat, hi))
    for i in range(4): f.faces.append((side or coat, [lo[i], lo[i-3], hi[i-3], hi[i]]))


def split(r, x0, x1, z0, z1, busy, level=0):
    """Unequal zones with straight joints. Plant is drawn out along the bay so
    that a row of them reads as one trench."""
    w, h = x1-x0, z1-z0
    if level > 5 or (w < r.uniform(230, 560) and h < (r.uniform(60, 130) if busy else r.uniform(150, 320))): return [(x0, x1, z0, z1)]
    t = r.choice((.5, .42, .58, .34, .66, .27))
    if w > h*(r.uniform(3, 7) if busy else r.uniform(1.2, 2.2)): return split(r, x0, x0+w*t, z0, z1, busy, level+1)+split(r, x0+w*t, x1, z0, z1, busy, level+1)
    return split(r, x0, x1, z0, z0+h*t, busy, level+1)+split(r, x0, x1, z0+h*t, z1, busy, level+1)


def rows(r, a, b, step, share):
    """Uneven stretches along a line."""
    while a < b-step*.6:
        w = min(step*r.uniform(.6, 1.7), b-a)
        if r.random() < share: yield a, a+w*r.uniform(.72, .94)
        a += w


def pipes(f, r, x0, x1, z0, z1, y, level):
    """Mains along a trench, with saddles and valves."""
    z = z0+4
    while z < z1-3:
        d = min(r.choice((4, 6, 6, 9, 14)), z1-z-1)
        c = r.choice(('copper', 'alloy', 'alloy', 'slate', 'pearl'))
        a, b = x0+r.uniform(0, 9), x1-r.uniform(0, 9)
        if level == 'M': f.rod((a, y+d*.6, z+d/2), (b, y+d*.6, z+d/2), d, c, n=6)
        for x in range(int(a)+14, int(b)-6, 38):
            if level == 'M': slab(f, x, x+4, z-1, z+d+1, y, y+d*1.25, 'steel')
            elif r.random() < .8:
                slab(f, x+9, x+14, z+d*.2, z+d*.8, y+d*.9, y+d*1.5, 'alloy')
                slab(f, x+20, x+21, z-1, z+d+1, y, y+d*1.16, 'slate')
        z += d+r.choice((2, 3, 7))


def clutter(f, r, x0, x1, z0, z1, y, tone, size=5., share=.5):
    """Lockers, caps and lamps, a few metres each."""
    z = z0
    while z < z1-size*.5:
        d = size*r.uniform(.5, 1.1)
        for a, b in rows(r, x0, x1, size*1.5, share):
            h = size*r.choice((.14, .2, .3, .5))
            slab(f, a, b, z, min(z1, z+d), y, y+h, r.choice(PLANT[tone]))
            if r.random() < .1: slab(f, a+.6, a+1.6, z+.5, z+1, y+h, y+h+.4, r.choice(('ice', 'gold')))
        z += d+size*r.uniform(.4, 1.4)


def sheet(f, r, zone, tone, level):
    """Armour sheet, often stepped, with hatches along its edges."""
    x0, x1, z0, z1 = zone
    y, c = r.uniform(3, 6.5), r.choice(PAINT[tone])
    w, h = x1-x0, z1-z0
    step = r.random() < .5 and min(w, h) > 70
    m = min(w, h)*r.uniform(.07, .16)
    cut = [m*r.choice((.4, 1, 1, 2.2)) for i in range(4)]
    in_ = (x0+cut[0], x1-cut[1], z0+cut[2], z1-cut[3])
    if level == 'B':
        slab(f, *zone, 0, y, c, 'steel', 1.4)
        if step: slab(f, *in_, y, y+r.uniform(2, 4), c if r.random() < .6 else r.choice(PAINT[tone]), 'slate', 1.2)
        return
    top = y
    long = w > h
    edge = r.choice((0, 1))
    if level == 'M':
        # Raised keepers over the seams, then doors along one side.
        n = max(1, round((w if long else h)/r.uniform(60, 120)))
        for i in range(1, n):
            t = i/n+r.uniform(-.03, .03)
            if long: slab(f, x0+w*t-1.3, x0+w*t+1.3, z0+2, z1-2, top, top+(8 if step else 1.4), 'slate')
            else: slab(f, x0+2, x1-2, z0+h*t-1.3, z0+h*t+1.3, top, top+(8 if step else 1.4), 'slate')
        for a, b in rows(r, x0+6, x1-6, 26, .55):
            z = z0+4 if edge else z1-4-r.uniform(8, 13)
            slab(f, a, b, z, z+r.uniform(7, 12), top, top+r.uniform(1.5, 6), r.choice(PLANT[tone]), 'steel')
        if r.random() < .6 and w > 90:
            a = x0+w*r.uniform(.1, .5)
            z = z0+h*r.uniform(.25, .6)
            slab(f, a, a+w*.3, z, z+min(20, h*.2), top+(5 if step else 0), top+(9 if step else 3), 'basalt', 'alloy')
            for i in range(8): slab(f, a+w*.3*(i+.2)/8, a+w*.3*(i+.7)/8, z+1.4, z+min(20, h*.2)-1.4, top+(8 if step else 2), top+(11 if step else 5), 'alloy')
        return
    clutter(f, r, x0+4, x1-4, z0+2, z0+min(12, h*.2), top, tone, 4.4, .4)
    clutter(f, r, x0+4, x1-4, z1-min(8, h*.2), z1-2, top, tone, 4, .3)
    for q in (z0+1.2, z1-1.2):
        slab(f, x0+3, x1-3, q-.12, q+.12, top+1, top+1.25, 'alloy')
        for i in range(int(w/18)): slab(f, x0+4+i*18, x0+4.3+i*18, q-.12, q+.12, top, top+1.1, 'alloy')


def well(f, r, zone, tone, level):
    """Open bay down to the frames, crossed by mains."""
    x0, x1, z0, z1 = zone
    rim, y = r.uniform(5, 9), r.uniform(6, 11)
    c = r.choice(PAINT[tone])
    if level == 'B':
        slab(f, x0+1, x1-1, z0+1, z1-1, 0, .9, FLOOR[tone])
        for q in ((x0, x1, z0, z0+rim), (x0, x1, z1-rim, z1), (x0, x0+rim, z0+rim, z1-rim), (x1-rim, x1, z0+rim, z1-rim)): slab(f, *q, 0, y, c, 'steel', .8)
    a, b, p, q = x0+rim, x1-rim, z0+rim, z1-rim
    m = p+(q-p)*r.uniform(.35, .6)
    if level != 'B':
        pipes(f, r, a, b, p+1, m, .9, level)
    for u, v in rows(r, a+3, b-3, 44, .8):
        z, d = m+3, (q-m-6)*r.uniform(.6, 1)
        if d < 8: break
        h, k = y*r.uniform(.5, 1.25), r.choice(PLANT[tone])
        if level == 'B' and (v-u)*d > 700: slab(f, u, v, z, z+d, .9, h, k, 'steel', .6)
        if level == 'M':
            if (v-u)*d <= 700: slab(f, u, v, z, z+d, .9, h, k, 'steel')
            slab(f, u+(v-u)*.15, v-(v-u)*.2, z+d*.2, z+d*.75, h, h+2.6, r.choice(PLANT[tone]), 'slate')
        if level == 'F': clutter(f, r, u+1, v-1, z+1, z+d-1, h, tone, 5, .3)
    n = max(1, round((b-a)/r.uniform(48, 90)))
    for i in range(1, n):
        x = a+(b-a)*i/n
        if level == 'M': slab(f, x-1.8, x+1.8, p, q, y*.7, y*.96, 'alloy', 'steel')
        if level == 'F':
            slab(f, x+3, x+4.4, p+1, p+1.5, 1, 2, 'gold' if i % 2 else 'ice')
            for s in (-1.7, 1.7): slab(f, x+s-.1, x+s+.1, p, q, y*.96+1, y*.96+1.2, 'alloy')


def louvres(f, r, zone, tone, level):
    """Banks of radiator blades in a heavy frame."""
    x0, x1, z0, z1 = zone
    y, n = r.uniform(8, 13), max(1, round((x1-x0)/r.uniform(80, 130)))
    c = r.choice(PAINT[tone])
    if level == 'B':
        slab(f, *zone, 0, 3, FLOOR[tone])
        for i in range(n+1):
            x = x0+(x1-x0-7)*i/n
            slab(f, x, x+7, z0, z1, 0, y, c, 'steel', .6)
        for z in (z0, z1-6): slab(f, x0+7, x1-7, z, z+6, 0, y, c, 'steel', .6)
        return
    for i in range(n):
        a, b = x0+(x1-x0-7)*i/n+8, x0+(x1-x0-7)*(i+1)/n-1
        if level == 'M':
            m = max(4, round((z1-z0-14)/7.5))
            for j in range(m):
                z = z0+7+(z1-z0-14)*(j+.2)/m
                slab(f, a, b, z, z+3, 3, y*.8, 'slate' if j % 5 else 'alloy')
            slab(f, (a+b)/2-1.6, (a+b)/2+1.6, z0+7, z1-7, 3, y*.9, 'copper')
        else:
            clutter(f, r, a-7, a-1.6, z0+3, z1-3, y, tone, 3, .4)


def plant(f, r, zone, tone, level):
    """Machine houses on one bed plate."""
    x0, x1, z0, z1 = zone
    if level == 'B': slab(f, *zone, 0, 4, FLOOR[tone], 'basalt', 1)
    z = z0+4
    while z < z1-16:
        d = min(r.uniform(24, 58), z1-4-z)
        for a, b in rows(r, x0+4, x1-4, 52, .86):
            h, c = r.choice((8, 13, 13, 20, 31)), r.choice(PLANT[tone])
            if level == 'B': slab(f, a, b, z, z+d*.88, 4, 4+h, c, 'slate', 1)
            if level == 'M':
                slab(f, a+(b-a)*.2, b-(b-a)*.12, z+d*.16, z+d*.6, 4+h, 7.5+h*1.12, r.choice(PLANT[tone]), 'steel')
                for i in range(5): slab(f, a+(b-a)*(i+.25)/5, a+(b-a)*(i+.6)/5, z-1.6, z+d*.88+1.6, 4, 4+h*.7, 'slate')
            if level == 'F':
                clutter(f, r, a+1, b-1, z+d*.64, z+d*.86, 4+h, tone, 3, .6)
                for i in range(3): slab(f, a+(b-a)*(i+.4)/3, a+(b-a)*(i+.4)/3+1.4, z-1.9, z-1.5, 4+h*.55, 4+h*.62, 'ice' if r.random() < .5 else 'gold')
        z += d+r.uniform(3, 9)


def skylight(f, r, zone, tone, level):
    """Glazed halls between heavy beams."""
    x0, x1, z0, z1 = zone
    y, c = r.uniform(7, 11), r.choice(PAINT[tone])
    n = max(1, round((z1-z0)/46))
    lit = r.choice(('glass', 'atrium', 'office'))
    if level == 'B': slab(f, *zone, 0, 4, 'basalt')
    for i in range(n):
        a, b = z0+(z1-z0)*i/n, z0+(z1-z0)*(i+1)/n
        if level == 'B':
            slab(f, x0, x1, a, a+(b-a)*.42, 0, y, c, 'steel', 1)
            slab(f, x0+6, x1-6, a+(b-a)*.5, b-(b-a)*.1, 3, y*.72, lit, 'steel', 2)
        else:
            m = int((x1-x0)/(26 if level == 'M' else 13))
            w = 1.6 if level == 'M' else .4
            for j in range(m): slab(f, x0+6+j*(x1-x0-12)/m, x0+6+w+j*(x1-x0-12)/m, a+(b-a)*.48, b-(b-a)*.08, 3, y*.72+w, 'alloy' if level == 'M' else 'slate')
            if level == 'F': clutter(f, r, x0+4, x1-4, a+2, a+(b-a)*.36, y, tone, 4, .4)


TRENCH = (sheet,)*3+(well,)*6+(louvres,)*3+(plant,)*6+(skylight,)


def plating(f, k, level):
    tone, k = divmod(k, QUIET+BUSY)
    busy = k >= QUIET
    r = random.Random('tianque/skin/%d/%d' % (tone, k))
    zones = split(r, -500, 500, -250, 250, busy)
    for i, (x0, x1, z0, z1) in enumerate(zones):
        gap = (2, 3, 6) if busy else (1.5, 2, 3)
        zone = (x0+r.choice(gap), x1-r.choice(gap), z0+r.choice(gap), z1-r.choice(gap))
        small = min(zone[1]-zone[0], zone[3]-zone[2]) < 34
        kind = r.choice(TRENCH) if busy and not small else well if not busy and not small and r.random() < .07 else sheet
        kind(f, random.Random('tianque/skin/%d/%d/%d' % (tone, k, i)), zone, tone, level)
