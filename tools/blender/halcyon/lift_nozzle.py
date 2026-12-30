"""One lift nozzle of the HALCYON VII: the cassette that comes down out of its
well when she hovers.

A box of heat shield with a rectangular throat through it. Burners stand in the
roof of the throat; four turning vanes and a spine divide the mouth into ten
cells, and the gas leaves between them. The game's flame (lift-flame-wgsl.js)
takes its slots from the same numbers: keep SLOT, HALF_U and HALF_V in step
with src/halcyon/ship/lift-shape.js.

ISOBATH coordinates: (beam, aft, height) in metres, normals by the right hand.
"""
from math import cos, sin, pi

from . import isobath as h
from .isobath import ablator, bronze, gunmetal, alloy, mesh, seal, ti

HALF_U, HALF_V = .478, .688                # the mouth, between its walls
SLOT = .2752                               # pitch of the vanes along the ship
OUTER_U, OUTER_V, CORNER = .615, .825, .165
ROOF, FLOOR = .285, -.143                  # of the cassette, from its pivot
BURNER = .205                              # the plate the burners stand on


def outline(u, v, corner, seg=5):
    """Rounded and chamfered rectangle, anticlockwise from above."""
    raw = [(u, -v + corner), (u, v - corner), (u - corner, v), (-u + corner, v),
           (-u, v - corner), (-u, -v + corner), (-u + corner, -v), (u - corner, -v)]
    out, n, r = [], len(raw), corner * .28
    for i in range(n):
        a, b, c = raw[i - 1], raw[i], raw[(i + 1) % n]

        def toward(p):
            d = ((p[0] - b[0]) ** 2 + (p[1] - b[1]) ** 2) ** .5
            return (b[0] + (p[0] - b[0]) * r / d, b[1] + (p[1] - b[1]) * r / d)
        p, q = toward(a), toward(c)
        for j in range(seg + 1):
            t = j / seg
            out.append(tuple(p[k] * (1 - t) ** 2 + b[k] * 2 * t * (1 - t) + q[k] * t * t for k in (0, 1)))
    return out


def loft(name, at, rings, smooth=True):
    """Bands between outlines of equal count, [(material, outline, height)].
    Down the outside, in across the bottom and up the inside they face out."""
    x, y, z = at
    for (m0, a, za), (m, b, zb) in zip(rings, rings[1:]):
        n = len(a)
        vs = [(x + u, y + v, z + za) for u, v in a] + [(x + u, y + v, z + zb) for u, v in b]
        mesh(name, vs, [(n + i, n + (i + 1) % n, (i + 1) % n, i) for i in range(n)], m, smooth=smooth)


def build(x, y, z):
    at = (x, y, z)
    outer = lambda d: outline(OUTER_U - d, OUTER_V - d, CORNER - d * .4)  # noqa: E731
    # The mouth stands .137 in from the box all round.
    inner = lambda d: outline(HALF_U + d, HALF_V + d, .062 + d * .4)      # noqa: E731
    loft('Lift cassette', at, [(gunmetal, outer(0), ROOF), (gunmetal, outer(0), FLOOR + .115), (seal, outer(.012), FLOOR + .108),
                               (seal, outer(.012), FLOOR + .096), (gunmetal, outer(0), FLOOR + .089), (gunmetal, outer(0), FLOOR + .036),
                               (gunmetal, outer(.022), FLOOR + .008), (gunmetal, outer(.030), FLOOR + .004), (seal, inner(.026), FLOOR + .004)])
    top = [(x + u, y + v, z + ROOF) for u, v in outer(0)]
    mesh('Lift cassette', top, [tuple(range(len(top)))], gunmetal)
    # Lip and liner: the metal nearest the fire has turned colour.
    loft('Lift liner', at, [(alloy, inner(.028), FLOOR + .006), (alloy, inner(.024), FLOOR - .006), (alloy, inner(.012), FLOOR - .008),
                            (bronze, inner(.004), FLOOR + .002), (bronze, inner(.0), FLOOR + .030), (bronze, inner(-.010), .02),
                            (gunmetal, inner(-.014), .09), (gunmetal, inner(-.014), BURNER)])
    roof = [(x + u, y + v, z + BURNER) for u, v in inner(-.014)]
    mesh('Burner plate', roof, [tuple(reversed(range(len(roof))))], seal)
    # Ceramic pads on the bottom face, with the gaps they need to grow in.
    pad_u, pad_v = (OUTER_U + HALF_U + .026) / 2 - .002, (OUTER_V + HALF_V + .026) / 2 - .002
    wide = OUTER_U - HALF_U - .026 - .040

    def pad(cu, cv, su, sv):
        vs = [(x + cu + a * (su / 2 - e), y + cv + b * (sv / 2 - e), z + d)
              for d, e in ((FLOOR + .006, 0), (FLOOR - .004, 0), (FLOOR - .009, .005)) for a, b in ((1, -1), (1, 1), (-1, 1), (-1, -1))]
        fs = [(4 * (i + 1) + j, 4 * (i + 1) + (j + 1) % 4, 4 * i + (j + 1) % 4, 4 * i + j) for i in (0, 1) for j in range(4)]
        ob = mesh('Lip tile', vs, fs + [(11, 10, 9, 8)], ablator)
        h.tone(ob, lambda f: (cu * 3.1 + x, cv * 1.7 + y, 0))
        h.rod('Lip pin', (x + cu, y + cv, z + FLOOR), (x + cu, y + cv, z + FLOOR - .0105), .011, ti, 10)
    n = 5
    run = 2 * (OUTER_V - CORNER - .015) / n
    for s in (-1, 1):
        for i in range(n):
            pad(s * pad_u, (i - (n - 1) / 2) * run, wide, run - .009)
        for i in range(3):
            w = 2 * (OUTER_U - CORNER - .015) / 3
            pad((i - 1) * w, s * pad_v, w - .009, wide)
    # Turning vanes: a round nose up in the stream, a thin tail at the mouth.
    section = []
    for i in range(13):
        t = i / 12
        section.append((t, .0175 * (2.9 * t ** .5 * (1 - t) ** .9 + .10 * (1 - t))))
    nose, tail = .085, FLOOR + .014
    for k in range(4):
        lean = (k - 1.5) * .045                # the outer ones splay the stream a little
        mid = (k - 1.5) * SLOT
        loop = [(mid + lean * (.45 - t) * -.35 + w, nose + (tail - nose) * t) for t, w in section]
        loop += [(mid + lean * (.45 - t) * -.35 - w, nose + (tail - nose) * t) for t, w in reversed(section[1:-1])]
        for part, m in ((lambda t: t < .52, alloy), (lambda t: t >= .52, bronze)):
            m_n = len(loop)
            vs = [(x + u, y + v, z + w) for u in (-HALF_U - .004, 0, HALF_U + .004) for v, w in loop]
            fs = []
            for c in (0, 1):
                for i in range(m_n):
                    j = (i + 1) % m_n
                    t = (nose - (loop[i][1] + loop[j][1]) / 2) / (nose - tail)
                    if part(t):
                        fs.append((c * m_n + i, (c + 1) * m_n + i, (c + 1) * m_n + j, c * m_n + j))
            mesh('Turning vane', vs, fs, m, smooth=True)
        for s in (-1, 1):                      # the trunnion each turns on
            h.rod('Vane trunnion', (x + s * (OUTER_U - .002), y + mid, z + .012), (x + s * (OUTER_U + .010), y + mid, z + .012), .034, ti, 20)
            h.rod('Vane trunnion', (x + s * (OUTER_U + .008), y + mid, z + .012), (x + s * (OUTER_U + .014), y + mid, z + .012), .017, seal, 12)
    # The spine they are pinned through.
    a = [(-.011, .070), (.011, .070), (.013, 0), (.004, FLOOR + .030), (-.004, FLOOR + .030), (-.013, 0)]
    vs = [(x + u, y + v, z + w) for v in (-HALF_V - .004, HALF_V + .004) for u, w in a]
    mesh('Mouth spine', vs, [(i, (i + 1) % 6, (i + 1) % 6 + 6, i + 6) for i in range(6)], alloy)
    # Burners: a cup with a dark bore, four to a cell.
    for k in range(5):
        for i in range(8):
            u, v = (i - 3.5) * .1145 + (.012 if i > 3 else -.012), (k - 2) * SLOT
            ring = lambda r: [(u + r * cos(2 * pi * j / 14), v + r * sin(2 * pi * j / 14)) for j in range(14)]  # noqa: E731,B023
            loft('Burner', at, [(bronze, ring(.036), BURNER), (bronze, ring(.034), BURNER - .034), (alloy, ring(.031), BURNER - .040),
                                (alloy, ring(.022), BURNER - .040), (seal, ring(.019), BURNER - .030), (seal, ring(.017), BURNER - .001)])
        for s in (-1, 1):
            h.rod('Fuel rail', (x + s * .235 - .20, y + (k - 2) * SLOT + .062, z + BURNER - .012), (x + s * .235 + .20, y + (k - 2) * SLOT + .062, z + BURNER - .012), .008, ti, 8)
    # Slides the cassette runs down on.
    for s in (-1, 1):
        for v in (-.43, .43):
            h.box('Lift slide', (x + s * (OUTER_U + .012), y + v, z + .115), (.030, .075, .300), alloy, .006)
