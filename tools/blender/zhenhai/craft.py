"""Small craft and ground gear of the harbour decks.

A craft stands on a Member: d is where its nose points, n is up, and the
member's origin lies on the deck under the middle of the hull. Metres.
"""
import math
import numpy as np
from kit import Frame, Soup, cap, loft, shade, unit
from surfaces import P
from works import COLD, FIRE, LIT, Member, box, fine, prism

CANOPY = np.array([.012, .016, .022, .25], 'f')
GREEN = (.15, 1., .35, -3.2)


def ring(w, h, y, flat=.62, n=20):
    """Section of a hull: round above, flattened under the keel."""
    a = (np.arange(n) + .5) * 2 * math.pi / n - math.pi * .5
    c, q = np.cos(a), np.sin(a)
    r = lambda v, e: np.sign(v) * np.abs(v) ** e
    return np.stack([r(c, .72) * w * .5, y + np.where(q < 0, r(q, .5) * flat, r(q, .86)) * h * .5], 1)


def launch(s, m, L=34., tone='pale', trim='rust'):
    """Harbour launch, twenty seats: a round hull on a flat keel, shoulders
    that carry the two drives, and skids that fold into the belly."""
    s = fine(s)
    k = L / 34.
    W, H, y0 = 7.4 * k, 6.4 * k, 4.5 * k
    at = np.array([-.5, -.485, -.44, -.30, -.05, .13, .25, .34, .41, .455, .482, .496])
    wide = np.array([.60, .70, .82, .97, 1., 1., .96, .87, .72, .54, .36, .14])
    tall = np.array([.56, .66, .80, .97, 1., 1., .95, .84, .67, .49, .32, .13])
    drop = np.array([.10, .08, .05, .0, .0, .0, -.02, -.07, -.14, -.205, -.25, -.28])
    rings = np.array([m.at(q[:, 0], q[:, 1], t * L) for q, t in ((ring(W * a, H * b, y0 + d * H), t) for a, b, d, t in zip(wide, tall, drop, at))])
    n = rings.shape[1]

    def side(p, i, j):
        # j counts from the keel round to starboard, over the back and down.
        up = min(j, n - 1 - j) / (n * .5 - .5)
        if 6 <= i <= 8 and up > .62: coat = CANOPY
        elif up < .30: coat = P['graphite']
        elif up < .40: coat = P[trim]
        elif i in (0, 3) : coat = shade(P[tone], .55)
        else: coat = P[tone]
        s.add(np.array(p.c)[None], coat, smooth=True)
    loft(s, rings, side)
    cap(s, rings[0], P['graphite'], -m.d)
    cap(s, rings[-1], P['graphite'], m.d)
    # Canopy frames, door, roof keel.
    for q in (-1, 1):
        f = Frame(m.at(q * W * .5 * 1.004, y0 - H * .12, L * .015), m.d * q, m.n)
        s.slab(f, -1.15 * k, -1.2 * k, 1.15 * k, 1.35 * k, -.25 * k, .05 * k, shade(P[tone], .8), inset=.12 * k)
        s.slab(f, -.62 * k, .28 * k, .62 * k, .92 * k, .05 * k, .09 * k, CANOPY)
        for u in np.arange(3., 9., 1.7):
            x = -q * u * k
            s.slab(f, x - .42 * k, .34 * k, x + .42 * k, .86 * k, -.2 * k, .05 * k, CANOPY, inset=.1 * k)
    prism(s, m, box(0, y0 + H * .5, .7 * k, .7 * k, .2 * k), -L * .42, L * .14, shade(P[tone], .7), k=(1., .5))
    # Shoulders and drives.
    for q in (-1, 1):
        root, tip = q * W * .42, q * W * .98
        a, b = y0 + H * .13, y0 + H * .20
        lo = np.array([m.at(root, a, -L * .36), m.at(tip, b, -L * .37), m.at(tip, b, -L * .17), m.at(root, a, -L * .06)])
        hi = lo + m.n * .55 * k
        if q < 0: lo, hi = lo[::-1], hi[::-1]
        for i in range(4):
            j = (i + 1) % 4
            quad = np.array([lo[i], lo[j], hi[j], hi[i]])
            out = quad.mean(0) - lo.mean(0)
            s.add((quad if np.cross(quad[1] - quad[0], quad[2] - quad[1]) @ out > 0 else quad[::-1])[None], P[tone])
        cap(s, hi, P[tone], m.n)
        cap(s, lo, P['graphite'], -m.n)
        c = lambda t: m.at(tip, b + .25 * k, t * L)
        for t0, t1, r0, r1, coat in ((-.45, -.41, .82, 1.02, P['graphite']), (-.41, -.20, 1.12, 1.18, P[tone]), (-.20, -.13, 1.18, .92, P[trim]), (-.13, -.10, .92, .55, P['graphite'])):
            s.tube(c(t0), c(t1), r0 * k, coat, seg=16, r1=r1 * k)
        s.tube(c(-.451), c(-.43), .70 * k, P['gap'], seg=16)
        # Fin over each drive, raked aft.
        fin = np.array([m.at(tip, b + 1.2 * k, -L * .40), m.at(tip, b + 1.2 * k, -L * .25), m.at(tip + q * .5 * k, b + 4. * k, -L * .39), m.at(tip + q * .5 * k, b + 4. * k, -L * .435)])
        for sg in (-1, 1):
            quad = fin + m.e * sg * .14 * k
            s.add((quad if np.cross(quad[1] - quad[0], quad[2] - quad[1]) @ m.e * sg > 0 else quad[::-1])[None], P[tone])
        for i in range(4):
            j = (i + 1) % 4
            quad = np.array([fin[i] - m.e * .14 * k, fin[j] - m.e * .14 * k, fin[j] + m.e * .14 * k, fin[i] + m.e * .14 * k])
            out = quad.mean(0) - fin.mean(0)
            s.add((quad if np.cross(quad[1] - quad[0], quad[2] - quad[1]) @ out > 0 else quad[::-1])[None], P[trim])
        s.slab(Frame(m.at(tip + q * 1.2 * k, b + .1 * k, -L * .3), m.d, m.n) if q > 0 else Frame(m.at(tip - 1.2 * k, b + .1 * k, -L * .3), -m.d, m.n), -.3 * k, 0, .3 * k, .3 * k, 0, .12 * k, GREEN if q > 0 else FIRE)
        # Skid on two legs.
        x = q * W * .36
        for t in (-.24, .16):
            s.tube(m.at(x * .8, y0 - H * .26, t * L), m.at(x, .45 * k, t * L), .24 * k, P['steel'], seg=8, caps=False)
            s.tube(m.at(x * .8, y0 - H * .24, (t + .05) * L), m.at(x, .9 * k, t * L), .13 * k, P['rail'], seg=6, caps=False)
        prism(s, m, box(x, .22 * k, .9 * k, .44 * k, .1 * k), -L * .29, L * .22, P['graphite'])
    prism(s, m, box(0, y0 - H * .33, 2.2 * k, .5 * k, .15 * k), -L * .2, L * .1, P['dark'])


def cart(s, m, rng):
    """Low electric tractor of the ground crew, five metres."""
    s = fine(s)
    tone = P[('pale', 'rust', 'hull')[int(rng.integers(3))]]
    prism(s, m, box(0, .75, 2.2, .7, .18), -2.5, 2.5, tone)
    prism(s, m, box(0, 1.55, 1.9, 1., .3), -.4, 1.3, CANOPY, k=(1., .86))
    prism(s, m, box(0, 2.1, 1.9, .16, .05), -.6, 1.2, tone)
    prism(s, m, box(0, 1.3, 1.9, .4, .1), -2.3, -.7, P['graphite'])
    for q in (-1, 1):
        for t in (-1.6, 1.6): s.tube(m.at(q * 1.18, .45, t), m.at(q * .8, .45, t), .45, P['gap'], seg=10)
        s.slab(Frame(m.at(q * .75, .8, 2.5), m.e, m.n), -.22, -.12, .22, .12, 0, .05, COLD)


def stand(s, f, rng, half=(15., 21.)):
    """Marked stand: a hair raised, corners and lead-in painted, tie-downs and
    a service pit at each side. f lies on the deck, v is the way in."""
    s = fine(s)
    a, b = half
    s.slab(f, -a, -b, a, b, 0, .34, P['dark'], inset=.3)
    for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        for w, h in ((5., .4), (.4, 5.)):
            x0, x1 = sorted((x * (a - 1.2), x * (a - 1.2 - w)))
            y0, y1 = sorted((y * (b - 1.2), y * (b - 1.2 - h)))
            s.rect(f, x0, y0, x1, y1, .37, P['white'])
    s.rect(f, -.2, -b + 2, .2, b - 2, .37, P['yellow'])
    s.rect(f, -3., b * .42, 3., b * .42 + .4, .37, P['yellow'])
    for x in (-a + .7, a - .7):
        y = np.linspace(-b + 2.4, b - 2.4, 7)
        s.slab(f, x - .22, y - .34, x + .22, y + .34, .3, .46, COLD, inset=.06)
    for q in (-1, 1):
        for y in (-.55, .1): s.slab(f, q * a * .78 - .7, b * y - .7, q * a * .78 + .7, b * y + .7, .3, .42, P['steel'], inset=.1)
        x = q * (a + 2.4)
        s.slab(f, x - .9, -3.4, x + .9, 3.4, 0, 1.5, P['hull2'], inset=.18)
        s.slab(f, x - .5, -2.8, x + .5, 2.8, 1.5, 1.7, P['graphite'], inset=.1)
        s.rect(f, x - .3, 1.6, x + .3, 2.3, 1.73, GREEN)


def gallery(s, a, b, up, wide=5.2, high=4.6):
    """Glazed passage between two buildings, on short piers."""
    m = Member(a, b, up)
    prism(s, m, box(0, .5, wide, 1., .2), 0, m.L, P['hull2'])
    prism(s, m, box(0, high, wide + .8, .9, .3), 0, m.L, P['pale'])
    g = fine(s)
    prism(g, m, box(0, high * .5 + .3, wide - .7, high - 1.1), 0, m.L, CANOPY, ends=(False, False))
    n = max(3, round(m.L / 6.))
    for t in np.linspace(.4, m.L - .4, n + 1):
        for q in (-1, 1): prism(g, m, box(q * (wide * .5 - .2), high * .5 + .2, .5, high - .6), t - .2, t + .2, P['hull2'])
    t = np.arange(2., m.L - 5, 7.)
    for q in (-1, 1):
        x = -q * (t + 2.2)
        g.rect(Frame(m.at(q * (wide * .5 - .33), 1.25, 0), m.d * -q, m.n), x - 2.2, 0, x + 2.2, .22, .05, LIT)


def rail(s, a, b, up, high=1.15):
    """Guard rail with mid wire."""
    s = fine(s)
    a, b, up = (np.asarray(v, 'd') for v in (a, b, up))
    n = max(2, round(np.linalg.norm(b - a) / 3.))
    p = a + (b - a) * np.linspace(0, 1, n + 1)[:, None]
    s.stick(p, p + up * high, .1, P['rail'])
    for h in (high, high * .55): s.stick(a + up * h, b + up * h, .1 if h == high else .06, P['pale'] if h == high else P['rail'])
