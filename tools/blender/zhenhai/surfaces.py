"""Paint schedule and composite surface builders for the Zhenhai dockyard."""
import math
import numpy as np
from kit import Frame, Soup, face_frame, unit, shade


def paint(r, g, b, kind=0.):
    return np.array([r, g, b, kind], 'f')


# Linear reflectance. The yard is battleship grey over graphite with safety
# orange machinery, oxide-red boot topping and white stencils.
P = {
    'hull': paint(.285, .30, .315),
    'hull2': paint(.215, .228, .242),
    'pale': paint(.50, .515, .52),
    'white': paint(.74, .74, .71),
    'graphite': paint(.066, .070, .078),
    'dark': paint(.125, .132, .142),
    'gap': paint(.030, .032, .036),
    'orange': paint(.72, .215, .028),
    'oxide': paint(.265, .066, .042),
    'yellow': paint(.70, .48, .035),
    'blue': paint(.045, .12, .30),
    'teal': paint(.035, .20, .19),
    'steel': paint(.40, .41, .42, .25),
    'rail': paint(.22, .225, .23, .25),
    'primer': paint(.36, .115, .075),
    'foil': paint(.52, .35, .09, .75),
    'radiator': paint(.022, .024, .028, 2.),
    'solar': paint(.012, .020, .055, 2.5),
    'glass': paint(1., .78, .52, 1.),
    'glass_cool': paint(.72, .86, 1., 1.),
    'hazard': paint(.72, .46, .03, 3.),
    'lamp_warm': paint(1., .62, .26, -2.),
    'lamp_cool': paint(.80, .90, 1., -2.),
    'beacon': paint(1., .06, .03, -10.),
    'strip': paint(.95, .55, .16, -1.),
}

WARM, COOL = 0, 1
AMBER = (1., .58, .22)
WHITE = (.82, .90, 1.)
RED = (1., .08, .04)
GREEN = (.15, 1., .35)


def tones(rng, base, n, spread=.012, alt=None, alt_rate=.1, accent=None, accent_rate=0.):
    """Per-panel paint lots. Mostly one batch, some repainted or bare."""
    coat = np.repeat(np.asarray(base, 'f')[None], n, axis=0)
    coat[:, :3] *= (1 + spread * rng.standard_normal((n, 1))).clip(.72, 1.25).astype('f')
    if alt is not None and alt_rate:
        pick = rng.random(n) < alt_rate
        coat[pick, :3] = .71 * coat[pick, :3] + .29 * np.asarray(alt[:3], 'f')
    if accent is not None and accent_rate:
        pick = rng.random(n) < accent_rate
        coat[pick] = np.asarray(accent, 'f')
    return coat


def skin(s, f, w, h, base, module=90., gap=.16, lift=(1.2, 2.4, 4.2), alt=None, alt_rate=.06,
         accent=None, accent_rate=0., fittings=.16, lamps=.0, under=None, rng=None, c=0., groove=0.):
    """Local removable covers on the piers and dock. Horizontal runs stop at
    the jambs. Keep gaskets and chamfers small even on large pressure walls."""
    rng = rng or s.rng
    gap = min(gap, .06 if module < 32 else .16)
    if w < 2 * gap or h < 2 * gap:
        s.rect(f, 0, 0, w, h, c, base)
        return
    if groove and h > groove * 1.6:
        rows = int(round(h / groove))
        hh = h / rows
        s.rect(f, 0, 0, w, h, c - 5., P['gap'])
        for r in range(rows):
            skin(s, f.moved(0, r * hh + 3.5), w, hh - 7., base, module, gap, lift, alt, alt_rate, accent, accent_rate,
                 fittings, lamps, under, rng, c)
            s.rect(Frame(f.at(0, r * hh + 3.5, c - 5.), f.u, f.n), 0, 0, w, 5., 0, shade(base, .5))
            s.rect(Frame(f.at(w, r * hh + hh - 3.5, c - 5.), -f.u, f.n), 0, 0, w, 5., 0, shade(base, .5))
        return
    s.rect(f, 0, 0, w, h, c, shade(base, .52) if under is None else under)
    def spans(length, pitch):
        x = 0.
        while x < length:
            end = min(length, x+pitch*rng.uniform(.63, 1.38))
            if length-end < .5*pitch:
                end = length
            yield x, end
            x = end
    cells = np.array([(x, y, x1, y1) for y, y1 in spans(h, min(58, module))
                      for x, x1 in spans(w, min(74, module*2.35))])
    n = len(cells)
    a0, b0 = cells[:, :2].T + gap*.5
    a1, b1 = cells[:, 2:].T - gap*.5
    top = lift[0] + np.minimum(.24, np.asarray(lift)[rng.integers(len(lift), size=n)]-lift[0])
    coat = tones(rng, base, n, alt=alt, alt_rate=alt_rate, accent=accent, accent_rate=accent_rate)
    s.slab(f, a0, b0, a1, b1, c, c + top, coat, inset=np.minimum(top * .37, gap*.9))
    if module >= 42 and w > 100:
        # A continuous recessed gasket and turned lip run along each gallery.
        lip = min(3., h*.06)
        s.slab(f, 0, lip, w, 2.6*lip, c, c+lift[0]+.81, P['graphite'], inset=.18)
        s.slab(f, 0, 1.2*lip, w, 1.6*lip, c+lift[0]+.72, c+lift[0]+1.3, P['rail'], inset=.11)
    if not fittings:
        return
    # Second order: housings on a share of the sheets.
    pick = np.nonzero(rng.random(n) < fittings)[0]
    for i in pick:
        pw, ph = a1[i] - a0[i], b1[i] - b0[i]
        if min(pw, ph) < 18:
            continue
        kind = rng.random()
        z0 = c + top[i]
        g = f.moved(a0[i], b0[i], z0)
        if kind < .42:
            # Equipment houses. Two or three stepped volumes.
            for _ in range(int(rng.integers(1, 4))):
                bw = pw * rng.uniform(.16, .46)
                bh = ph * rng.uniform(.16, .46)
                x = rng.uniform(.08 * pw, .92 * pw - bw)
                y = rng.uniform(.08 * ph, .92 * ph - bh)
                hgt = min(bw, bh) * rng.uniform(.18, .55)
                tone = P['dark'] if rng.random() < .6 else P['pale'] if rng.random() < .5 else P['steel']
                s.slab(g, x, y, x + bw, y + bh, 0, hgt, tone, inset=hgt * .12)
                if rng.random() < .4:
                    s.slab(g, x + bw * .2, y + bh * .2, x + bw * .8, y + bh * .8, hgt, hgt * 1.5, P['graphite'])
        elif kind < .64:
            # Louvre bank across the short side.
            m = int(rng.integers(4, 9))
            along = pw >= ph
            L, S = (pw, ph) if along else (ph, pw)
            pitch = L * .72 / m
            for k in range(m):
                t0 = L * .14 + k * pitch
                if along:
                    s.slab(g, t0, S * .2, t0 + pitch * .55, S * .8, 0, pitch * .28, P['graphite'], inset=pitch * .08)
                else:
                    s.slab(g, S * .2, t0, S * .8, t0 + pitch * .55, 0, pitch * .28, P['graphite'], inset=pitch * .08)
        elif kind < .80:
            # Access hatch with coaming.
            hw = min(pw, ph) * rng.uniform(.3, .5)
            x = rng.uniform(.1 * pw, .9 * pw - hw)
            y = rng.uniform(.1 * ph, .9 * ph - hw)
            s.slab(g, x, y, x + hw, y + hw, 0, hw * .07, P['steel'], inset=hw * .05)
            s.rect(g, x + hw * .16, y + hw * .16, x + hw * .84, y + hw * .84, hw * .075, P['hazard'] if rng.random() < .3 else P['dark'])
        elif kind < .93:
            # Pipe run with saddles along the long side.
            along = pw >= ph
            L, S = (pw, ph) if along else (ph, pw)
            r = min(S * .06, 3.5)
            for k in range(int(rng.integers(1, 4))):
                off = S * (.25 + .2 * k)
                p0 = g.at(L * .06, off, r * 1.4) if along else g.at(off, L * .06, r * 1.4)
                p1 = g.at(L * .94, off, r * 1.4) if along else g.at(off, L * .94, r * 1.4)
                s.tube(p0, p1, r, P['steel'] if k % 2 else P['pale'], seg=6, caps=False)
        else:
            # Mast.
            x, y = pw * .5, ph * .5
            hgt = min(pw, ph) * rng.uniform(.8, 1.8)
            s.stick(g.at(x, y, 0), g.at(x, y, hgt), min(pw, ph) * .035, P['steel'])
            s.sprite(g.at(x, y, hgt * 1.02), f.n, RED, 2.2, 2)
    if lamps:
        pick = np.nonzero(rng.random(n) < lamps)[0]
        for i in pick:
            x = (a0[i] + a1[i]) * .5
            y = b1[i]
            flood(s, f.moved(x, y, c + top[i]), reach=min(420., 3.2 * module), warm=rng.random() < .75)


def flood(s, f, reach=260., warm=True, power=1., throw=(0, -1, .32)):
    """Bracketed floodlight washing the wall below it (frame -v) by default."""
    size = max(1.2, reach * .012)
    arm = size * 3.2
    s.stick(f.at(0, 0, 0), f.at(0, 0, arm), size * .5, P['rail'])
    head = f.moved(-size, -size * .6, arm)
    s.slab(head, 0, 0, 2 * size, 1.2 * size, 0, size * .8, P['dark'])
    d = unit(throw[0] * f.u + throw[1] * f.v + throw[2] * f.n)
    lens = f.at(0, -size * .7, arm + size * .4)
    s.lamp(lens, d, WARM if warm else COOL, power, reach)
    s.sprite(lens, d, AMBER if warm else WHITE, size * .9, 0)


def glazing(s, f, w, h, rows=None, warm=True, c=0., frame=P['dark'], mullion=24.):
    """Curtain wall behind a deep frame. Each strip is one glass quad: the
    shader draws storeys, mullions and lit rooms from metric coordinates."""
    s.rect(f, 0, 0, w, h, c, frame)
    n = max(1, int(round(w / mullion / 6)))
    bay = w / n
    g = P['glass'] if warm else P['glass_cool']
    for i in range(n):
        s.rect(f, i * bay + 1.6, 1.6, (i + 1) * bay - 1.6, h - 1.6, c + .6, g)
        s.slab(f, i * bay - 1.6, 0, i * bay + 1.6, h, c, c + 3.2, frame)
    s.slab(f, w - 1.6, 0, w, h, c, c + 3.2, frame)


def trench(s, f, w, h, depth, rng=None, pipes=5, lit=True, floor=None, glow=.5):
    """Service canyon cut below the frame plane: pipe racks, cross frames,
    plant and sodium lighting. The long axis follows u."""
    rng = rng or s.rng
    wall = P['dark'] if floor is None else floor
    s.rect(f, 0, 0, w, h, -depth, P['graphite'])
    # Walls face into the canyon.
    lo = Frame(f.at(0, 0, 0), f.u, -f.n)
    s.rect(lo, 0, 0, w, depth, 0, wall)
    hi = Frame(f.at(w, h, 0), -f.u, -f.n)
    s.rect(hi, 0, 0, w, depth, 0, wall)
    left = Frame(f.at(0, h, 0), -f.v, -f.n)
    s.rect(left, 0, 0, h, depth, 0, wall)
    right = Frame(f.at(w, 0, 0), f.v, -f.n)
    s.rect(right, 0, 0, h, depth, 0, wall)
    g = f.moved(0, 0, -depth)
    r = min(h * .045, depth * .16)
    for k in range(pipes):
        y = h * (.12 + .76 * k / max(1, pipes - 1))
        rr = r * rng.uniform(.55, 1.25)
        s.tube(g.at(0, y, rr * 1.5), g.at(w, y, rr * 1.5), rr,
               [P['pale'], P['steel'], P['oxide'], P['dark'], P['orange']][int(rng.integers(0, 5))], seg=8, caps=False)
    pitch = max(h * 1.6, 120.)
    m = max(1, int(w / pitch))
    xs = (np.arange(m) + .5) * (w / m)
    # Cross frames bridge the canyon at the surface.
    s.slab(f, xs - h * .04, 0, xs + h * .04, h, -depth * .22, 0, P['hull2'], bottom=True)
    for x in xs:
        if rng.random() < .55:
            bw = pitch * rng.uniform(.18, .4)
            bh = h * rng.uniform(.25, .5)
            y = rng.uniform(.05, .45) * h
            s.slab(g, x + pitch * .1, y, x + pitch * .1 + bw, y + bh, 0, depth * rng.uniform(.35, .7),
                   P['dark'] if rng.random() < .5 else P['hull'], inset=1.)
        if lit and rng.random() < glow:
            p = g.at(x - pitch * .25, h * .5, depth * .6)
            s.lamp(p, -f.n, WARM, 1., max(h, depth) * 2.4)
            s.sprite(p, f.n, AMBER, max(1.5, h * .012), 3)


def ribs(s, f, w, h, pitch, depth, width, coat, c=0.):
    """External stiffeners across the short direction."""
    n = max(2, int(round(w / pitch)) + 1)
    xs = np.linspace(0, w - width, n)
    s.slab(f, xs, 0, xs + width, h, c, c + depth, coat, inset=min(depth * .3, width * .3))


def chamfer_box(s, mn, mx, c, faces, edge=None, skip=''):
    """Axis-aligned mass with 45 degree corners. faces maps '+x'.. to a
    callable(frame, w, h) that dresses the inset face; missing faces are bare."""
    mn = np.asarray(mn, 'd')
    mx = np.asarray(mx, 'd')
    edge = P['hull2'] if edge is None else edge
    for face in ('+x', '-x', '+y', '-y', '+z', '-z'):
        if face in skip:
            continue
        f, w, h = face_frame(mn, mx, face)
        g = f.moved(c, c)
        draw = faces.get(face) or faces.get('*')
        if draw is None:
            s.rect(g, 0, 0, w - 2 * c, h - 2 * c, 0, P['hull'])
        else:
            draw(g, w - 2 * c, h - 2 * c)
    if c <= 0:
        return
    centre = (mn + mx) * .5
    half = (mx - mn) * .5
    eye = np.eye(3)
    # Twelve edge strips.
    for a in range(3):
        b, d = (a + 1) % 3, (a + 2) % 3
        for sb in (-1, 1):
            for sd in (-1, 1):
                if ('+-'[sb < 0] + 'xyz'[b]) in skip or ('+-'[sd < 0] + 'xyz'[d]) in skip:
                    continue
                def pt(ta, on_b):
                    p = centre.copy()
                    p[a] += ta * (half[a] - c)
                    p[b] += sb * (half[b] - (0 if on_b else c))
                    p[d] += sd * (half[d] - (c if on_b else 0))
                    return p
                q = np.array([pt(-1, True), pt(1, True), pt(1, False), pt(-1, False)])
                nrm = np.cross(q[1] - q[0], q[3] - q[0])
                if nrm @ (sb * eye[b] + sd * eye[d]) < 0:
                    q = q[::-1]
                s.add(q, edge)
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                sg = np.array([sx, sy, sz], 'd')
                if any(('+-'[int(sg[i] < 0)] + 'xyz'[i]) in skip for i in range(3)):
                    continue
                tri = []
                for a in range(3):
                    p = centre + sg * (half - c)
                    p[a] = centre[a] + sg[a] * half[a]
                    tri.append(p)
                tri = np.array(tri)
                if np.cross(tri[1] - tri[0], tri[2] - tri[0]) @ sg < 0:
                    tri = tri[::-1]
                s.add(tri, edge)


def lattice(s, p0, p1, wy, wz, bay, chord, coat, brace=None, up=(0, 1, 0)):
    """Open box girder between two points: four chords, frames and diagonals."""
    p0 = np.asarray(p0, 'd')
    p1 = np.asarray(p1, 'd')
    d = p1 - p0
    L = np.linalg.norm(d)
    d = d / L
    upv = np.asarray(up, 'd')
    if abs(d @ upv) > .95:
        upv = np.array([0., 0., 1.])
    z = unit(np.cross(d, upv))
    y = np.cross(z, d)
    n = max(1, int(round(L / bay)))
    brace = chord * .62 if brace is None else brace
    corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
    cp = [p0 + sy * y * wy * .5 + sz * z * wz * .5 for sy, sz in corners]
    s.stick(np.array(cp), np.array(cp) + d * L, chord, coat)
    t = np.linspace(0, L, n + 1)
    for i in range(4):
        j = (i + 1) % 4
        a = cp[i][None] + d * t[:, None]
        b = cp[j][None] + d * t[:, None]
        s.stick(a, b, brace, coat)
        # Alternate diagonals on each face.
        flip = (np.arange(n) + i) % 2 == 0
        da = np.where(flip[:, None], a[:-1], b[:-1])
        db = np.where(flip[:, None], b[1:], a[1:])
        s.stick(da, db, brace * .8, coat)


def containers(s, f, nx, ny, nz, rng=None, cell=(62., 26., 26.), fill=.82, detailed=False):
    """Stacks of freight boxes on a frame: u along their length, n stacks up."""
    rng = rng or s.rng
    cols = [P['orange'], P['blue'], P['teal'], P['pale'], P['oxide'], P['hull'], P['white'], P['yellow']]
    L, W, H = cell
    A0, B0, C0, coat = [], [], [], []
    for i in range(nx):
        for j in range(ny):
            hgt = int(round(nz * rng.uniform(.35, 1.))) if rng.random() < fill else 0
            for k in range(hgt):
                A0.append(i * (L + 6))
                B0.append(j * (W + 3))
                C0.append(k * H)
                coat.append(cols[int(rng.integers(0, len(cols)))])
    if not A0:
        return
    A0, B0, C0 = map(np.array, (A0, B0, C0))
    coat = np.array(coat, 'f')
    coat[:, :3] *= rng.uniform(.75, 1.08, (len(coat), 1)).astype('f')
    if not detailed:
        s.slab(f, A0, B0, A0 + L, B0 + W, C0, C0 + H, coat)
        return
    # Recessed corrugated sides, corner castings and twin locking bars.
    # Small stacks near the D04 cranes can be seen end-on and broadside.
    s.slab(f, A0+.12, B0+.13, A0+L-.12, B0+W-.13, C0+.10, C0+H-.10, coat, bottom=True)
    for z in (C0, C0+H-.21):
        s.slab(f, A0, B0, A0+L, B0+W, z, z+.21, P['dark'], bottom=True)
    for y in (B0, B0+W-.23):
        for x in (A0, A0+L-.23):
            s.slab(f, x, y, x+.23, y+.23, C0+.2, C0+H-.2, P['rail'])
        for dx in np.arange(.7, L-.65, .89):
            s.slab(f, A0+dx, y+.04, A0+dx+.38, y+.19, C0+.3, C0+H-.3, coat)
    for x in (A0+.03, A0+L-.18):
        for y in (B0+W*.28, B0+W*.72):
            s.slab(f, x, y-.08, x+.15, y+.08, C0+.16, C0+H-.16, P['steel'])


def prism_block(s, plan, y0, y1, sides, top=None, bottom=None, cornice=0., edge=None):
    """Vertical-walled mass on an arbitrary convex plan [(x, z), ...].
    sides[i] dresses the wall from plan[i] to plan[i+1]; a callable(frame, w, h).
    cornice adds a projecting roof and keel plate that throw a shadow line."""
    plan = np.asarray(plan, 'd')
    k = len(plan)
    centre = plan.mean(axis=0)
    edge = P['hull2'] if edge is None else edge
    for i in range(k):
        a, b = plan[i], plan[(i + 1) % k]
        d = b - a
        L = np.linalg.norm(d)
        u = np.array([d[0], 0., d[1]]) / L
        f = Frame((a[0], y0, a[1]), u, (0, 1, 0))
        mid = (a + b) * .5 - centre
        if f.n[0] * mid[0] + f.n[2] * mid[1] < 0:
            f = Frame((b[0], y0, b[1]), -u, (0, 1, 0))
        draw = sides[i] if isinstance(sides, (list, tuple)) else sides
        if draw is None:
            s.rect(f, 0, 0, L, y1 - y0, 0, P['hull'])
        else:
            draw(f, L, y1 - y0)
    # Caps: fans keep a convex plan exact. Dressing is left to the caller.
    ring = np.stack([plan[:, 0], np.full(k, y1), plan[:, 1]], axis=1)
    up = np.cross(ring[1] - ring[0], ring[2] - ring[0])[1]
    if top is not None:
        s.add((ring if up > 0 else ring[::-1])[None], top)
    if bottom is not None:
        lo = ring.copy()
        lo[:, 1] = y0
        s.add((lo[::-1] if up > 0 else lo)[None], bottom)
    if cornice:
        grow = plan + (plan - centre) / np.linalg.norm(plan - centre, axis=1, keepdims=True) * cornice
        for y, t in ((y1, cornice * .55), (y0 - cornice * .55, cornice * .55)):
            lo = np.stack([grow[:, 0], np.full(k, y), grow[:, 1]], axis=1)
            hi = lo + (0, t, 0)
            order = np.arange(k) if up > 0 else np.arange(k)[::-1]
            lo, hi = lo[order], hi[order]
            s.add(hi[None], edge)
            s.add(lo[::-1][None], edge)
            nxt = (np.arange(k) + 1) % k
            s.add(np.stack([lo, lo[nxt], hi[nxt], hi], axis=1), edge)
