"""Flight-deck shell fitted to the Isobath skin.

The cockpit fit-out was drawn against the earlier expedition hull, so its
roof, the nose either side of the coaming and the aft bulkhead shoulders are
closed here. Everything is derived from the Isobath loft itself (isobath.P and
the canopy grid), so the liner and the frames follow the skin wherever the
exterior goes.

Game metres: +Y up, -Z forward. Flight deck floor at y = 1.04, its aft
pressure bulkhead at z = -4.88. The canopy is one curved roof light between
two rails that widen aft from the windscreen toe, a quarter light each side
forward of the raked post, and two side lights aft of it; the roof glass ends
at the ring frame behind the pilot (z = -6.10).
"""
import bmesh
from mathutils import Vector

from . import foredeck, prims
from .common import G, sharp_by_angle
from .surfacing import metric_uv

Z_AFT = -4.90             # tucks into the pressure bulkhead (fwd face -4.96)
AXIS_Y = 2.3              # liner offsets pull toward this cockpit axis
FLOOR = 1.04
Z_ROOF = -6.10            # aft edge of the roof glazing (isobath.CANOPY_HOOP)
Z_BRIDGE = -8.48          # overhead switch bridge (expedition_assemblies.glare_shield)
Z_DASH = -12.64           # windscreen-side edge of the coaming


def skin(z, u, inset=0.0):
    """Isobath skin point (starboard) in game x, y; pulled `inset` toward the cockpit axis."""
    from . import isobath          # imported late: it builds the hull on import
    v = isobath.P(1, z, u)
    x, y = v.x, v.z
    if inset:
        d = Vector((-x, AXIS_Y - y))
        d.normalize()
        x, y = x + d.x * inset, y + d.y * inset
    return x, y


def u_at_height(z, y, lo=2.0, hi=4.0):
    """Arch parameter on the side glass (u in lo..hi) where the skin is at height y."""
    for _ in range(40):
        mid = (lo + hi) / 2
        if skin(z, mid)[1] > y:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def sill_height(z):
    """Inside sill line of the side glazing, as cockpit_liner lays it."""
    pts = [(-9.95, 1.72), (-8.50, 1.84), (-6.60, 1.90), (-4.88, 2.10)]
    if z <= pts[0][0]:
        return pts[0][1]
    for (a, ya), (b, yb) in zip(pts, pts[1:]):
        if z <= b:
            return ya + (yb - ya) * (z - a) / (b - a)
    return pts[-1][1]


def coaming_y(z):
    """Outer edge of the coaming (glare_shield stations at x = 2.60): .78 at its back, .56 at the toe."""
    t = max(0.0, min(1.0, (z + 9.35) / (-12.65 + 9.35)))
    return 0.78 + (0.56 - 0.78) * t


def _rows(z0, z1, step):
    n = max(1, round((z1 - z0) / step))
    return [z0 + (z1 - z0) * i / n for i in range(n + 1)]


def _strip(k, key, z0, z1, u0, u1, inset, name, zstep=0.20, ustep=0.125, uv=False):
    """Liner band over the skin between arch params u0..u1, both sides."""
    us = _rows(u0, u1, ustep)
    zs = _rows(z0, z1, zstep)
    for s in (-1, 1):
        q = []
        for za, zb in zip(zs, zs[1:]):
            for ua, ub in zip(us, us[1:]):
                pts = [skin(za, ua, inset), skin(za, ub, inset), skin(zb, ub, inset), skin(zb, ua, inset)]
                zz = (za, za, zb, zb)
                q.append([(s * x, y, z) for (x, y), z in zip(pts, zz)])
        o = k.quads(key, q, toward=(0, AXIS_Y, (z0 + z1) / 2), name=name)
        if uv:
            metric_uv(o)


def _roof(z, u, inset):
    """Point on the roof liner (starboard) and the unit direction from it into the cockpit."""
    x, y = skin(z, u)
    d = Vector((-x, AXIS_Y - y, 0.0))
    d.normalize()
    return Vector((x + d.x * inset, y + d.y * inset, z)), d


def _game(v):
    """Isobath design point (beam, aft, height) -> game (x, y up, z aft)."""
    return (v.x, v.z, v.y)


def _inner(eta, us, inset):
    """Game point `inset` inside the skin at a canopy grid point, and the inward direction."""
    from . import isobath as iso
    n = -iso.canopy_normal(eta, us)
    return Vector(_game(iso.Qs(eta, us) + n * inset)), Vector(_game(n))


def _emit(k, key, verts, faces, name, sharp=28):
    """A pre-wound indexed mesh in game space as one kit part."""
    bm = bmesh.new()
    vs = [bm.verts.new(G(*p)) for p in verts]
    for f in faces:
        try:
            bm.faces.new([vs[i] for i in f])
        except ValueError:
            pass
    o = prims._finish(name, bm, k.col, k.M[key], smooth=True)
    sharp_by_angle(o, sharp)
    k.parts.append(o)
    return o


def headliner(k):
    """Overhead of the aft crew bay.

    The roof is glass from the windscreen back to the ring frame behind the
    pilot. Only the aft bay keeps a lined ceiling: black suede panels with
    rolled edges and a service channel each side."""
    za, zb = Z_ROOF + 0.05, Z_AFT
    _strip(k, 'rubber', Z_ROOF + 0.01, Z_AFT, 0.0, 2.02, 0.06, 'headliner-backing', zstep=0.32, ustep=0.25)
    _strip(k, 'fabric', za, zb, 0.0, 0.40, 0.105, 'headliner-panel', uv=True)
    _strip(k, 'fabric', za, zb, 0.60, 1.84, 0.115, 'headliner-panel', uv=True)
    _strip(k, 'metalDark', za, zb, 0.40, 0.60, 0.078, 'headliner-channel')
    _strip(k, 'lampNeutral', za + 0.22, zb - 0.30, 0.488, 0.512, 0.084, 'headliner-light', ustep=0.024)
    for s in (-1, 1):
        for u, inset in ((0.392, 0.110), (0.608, 0.120), (1.848, 0.120)):
            pts = [_roof(z, u, inset)[0] for z in _rows(za, zb, 0.25)]
            k.tube('cushion', [(s * p.x, p.y, p.z) for p in pts], 0.008, 8, name='headliner-piping')
        # Aft-row fittings in the channel: a reading light and an air outlet.
        for z, kind in ((-5.86, 'light'), (-5.10, 'air')):
            p, d = _roof(z, 0.50, 0.084)
            o, n = (s * p.x, p.y, p.z), (s * d.x, d.y, 0.0)
            if kind == 'light':
                k.rev('metal', [(0.026, 0.0), (0.040, 0.0), (0.040, 0.010), (0.034, 0.016), (0.026, 0.012)], o, n, 24,
                      name='reading-light')
                k.rev('lampWarm', [(0.0, 0.0), (0.026, 0.0), (0.026, 0.006), (0.0, 0.008)], o, n, 20, name='reading-lens')
            else:
                k.rev('metalDark', [(0.020, 0.0), (0.036, 0.0), (0.036, 0.008), (0.030, 0.020), (0.020, 0.024)], o, n, 24,
                      name='air-outlet')
                k.rev('rubber', [(0.0, 0.0), (0.020, 0.0), (0.020, 0.010), (0.0, 0.016)], o, n, 16, name='air-outlet-ball')
        # Grab handle on the shoulder panel of the aft bay.
        z0 = -5.80
        pts = [_roof(z, 1.50, inset)[0] for z, inset in ((z0, 0.120), (z0 + 0.03, 0.175), (z0 + 0.39, 0.175), (z0 + 0.42, 0.120))]
        k.tube('metal', [(s * p.x, p.y, p.z) for p in pts], 0.012, 12, name='grab-handle')
        for z in (z0, z0 + 0.42):
            p, d = _roof(z, 1.50, 0.115)
            k.rev('metalDark', [(0.0, 0.0), (0.026, 0.0), (0.026, 0.008), (0.016, 0.014), (0.0, 0.014)],
                  (s * p.x, p.y, p.z), (s * d.x, d.y, 0.0), 16, name='grab-boss')


# Inner frame sections (half width, depth) in metres. The glass is bonded to a
# black band; each member is a flat chamfered capping with a retaining strip
# let into its face. The two rails carry the bow: deep box beams on a wide
# glazing flange. The ring frame is deep too: it ends the headliner.
FRAME = {'rail': (0.098, 0.172), 'sill': (0.050, 0.056), 'chin': (0.046, 0.052), 'spine': (0.085, 0.072),
         'toe': (0.070, 0.070), 'post': (0.062, 0.100), 'bpost': (0.052, 0.070), 'aft': (0.055, 0.058),
         'hoop': (0.075, 0.135)}


def _capping(w, d):
    c = min(0.014, w * 0.3)
    return [(-w, 0.003), (-w, d - 0.018), (-w + c, d), (-0.019, d), (-0.015, d - 0.006),
            (0.015, d - 0.006), (0.019, d), (w - c, d), (w, d - 0.018), (w, 0.003)]


def _box_beam(w, d, grow=0.0):
    """Rail section: glazing flange, web standing in from it, chamfered inner flange."""
    half = [(w, 0.003), (w, 0.018), (w - 0.008, 0.026), (w - 0.030, 0.029), (w - 0.036, 0.038),
            (w - 0.043 + grow, 0.046), (w - 0.043 + grow, d - 0.020 + grow), (w - 0.061 + grow, d + grow)]
    return [(-a, h) for a, h in half] + half[::-1]


def rail_sleeves(k, run):
    """Splice sleeves on the rail: where two lengths of the beam are joined."""
    from . import isobath as iso
    w, d = FRAME['rail']
    for eta in (-12.55, -11.30, -10.10, -8.05, -7.00):
        us = min(run, key=lambda q: abs(q[0] - eta))[1]
        vs, fs = iso.canopy_sweep([(eta - 0.075, us), (eta, us), (eta + 0.075, us)], 'long', _box_beam(w, d, 0.007)[4:-4],
                                  inward=True, xf=_game)
        _emit(k, 'metalDark', vs, fs, 'rail-sleeve')
        for de in (-0.045, 0.045):
            p, n = _inner(eta + de, us, d + 0.007)
            k.rev('metal', [(0.0085, -0.002), (0.0085, 0.0030), (0.0060, 0.0048), (0.0, 0.0048)], p, n, 8, name='sleeve-bolt')


def canopy_frames(k):
    """Glazing frames and their node fittings, on the lines the outer fairings follow."""
    from . import isobath as iso
    members = iso.canopy_members(True)
    for name, (kind, path, mirrored) in members.items():
        w, d = FRAME[name]
        scale = iso._spine_taper if name == 'spine' else None
        runs = [path, [(e, -u) for e, u in path]] if mirrored else [path]
        for run in runs:
            section = _box_beam(w, d) if name == 'rail' else _capping(w, d)
            vs, fs = iso.canopy_sweep(run, kind, section, inward=True, xf=_game, scale=scale)
            _emit(k, 'panelGrey', vs, fs, 'canopy-frame-' + name)
            if name == 'rail':
                rail_sleeves(k, run)
            band = [(-w - 0.016, 0.0030), (w + 0.016, 0.0030), (w + 0.016, 0.0010), (-w - 0.016, 0.0010)]
            vs, fs = iso.canopy_sweep(run, kind, band, inward=True, xf=_game, scale=scale, closed=True)
            _emit(k, 'rubber', vs, fs, 'canopy-seal-' + name)
            strip = [(-0.0125, d - 0.0062), (-0.0125, d - 0.0026), (0.0125, d - 0.0026), (0.0125, d - 0.0062)]
            vs, fs = iso.canopy_sweep(run, kind, strip, inward=True, xf=_game, scale=scale)
            _emit(k, 'trim', vs, fs, 'canopy-retainer-' + name)
            # Countersunk screws along the retaining strip.
            every = 3 if kind == 'long' else 7
            for i in range(every // 2 + 1, len(run) - 1, every):
                if scale and scale(i / (len(run) - 1))[0] < 0.9:
                    continue
                p, n = _inner(run[i][0], run[i][1], d - 0.0026)
                k.rev('metalDark', [(0.0048, -0.001), (0.0048, 0.0006), (0.0026, 0.0012), (0.0, 0.0012)], p, n, 6,
                      name='canopy-screw')
    for eta, us, mirrored, (cross, long) in iso.canopy_nodes():
        # Where the members actually cross once the edge members are moved onto the glass.
        cpath, lpath = members[cross][1], members[long][1]
        us = min(lpath, key=lambda q: abs(q[0] - eta))[1] if long != 'spine' else 0.0
        eta = min(cpath, key=lambda q: abs(q[1] - us))[0]
        depth = max(FRAME[cross][1], FRAME[long][1]) + 0.006
        for sign in ((1, -1) if mirrored else (1,)):
            vs, fs, bolts = iso.canopy_pad(eta, us * sign, FRAME[cross][0] + 0.024, FRAME[long][0] + 0.024, depth,
                                           inward=True, xf=_game, chamfer=0.010)
            _emit(k, 'trim', vs, fs, 'canopy-node')
            for p, n in bolts:
                k.rev('metalDark', [(0.0075, -0.002), (0.0075, 0.0020), (0.0050, 0.0034), (0.0, 0.0034)], p, n, 8,
                      name='canopy-node-bolt')
    # The flight deck's own light: a slot down the inboard chamfer of each rail,
    # behind the pilot's eye line (z -7.42) so it never crosses the forward view.
    w, d = FRAME['rail']
    for sign in (1, -1):
        slot = [(-sign * (w - 0.0445), d - 0.0160), (-sign * (w - 0.0575), d - 0.0016)]
        run = [(e, sign * 2.0) for e in _rows(-7.25, Z_ROOF - 0.22, 0.2)]
        vs, fs = iso.canopy_sweep(run, 'long', slot, inward=True, xf=_game, caps=False)
        _emit(k, 'lampNeutral', vs, fs, 'rail-light')
        # Pilot's air outlet on the rail, abeam the seat.
        p, n = _inner(-7.62, sign * 2.0, d)
        k.rev('metalDark', [(0.018, 0.0), (0.030, 0.0), (0.030, 0.006), (0.025, 0.014), (0.018, 0.016)], p, n, 24,
              name='air-outlet')
        k.rev('rubber', [(0.0, 0.0), (0.018, 0.0), (0.018, 0.007), (0.0, 0.011)], p, n, 16, name='air-outlet-ball')


def overhead_yoke(k):
    """The overhead switch bridge hangs from the dorsal spine on one cast yoke."""
    top = skin(Z_BRIDGE + 0.04, 0.0)[1] - FRAME['spine'][1] + 0.012
    base = 3.735                                     # top of the bridge box
    h = top - base
    k.box('metalDark', (0.82, h, 0.26), (0, base + h / 2, Z_BRIDGE + 0.04), bevel=0.012, taper=(0.15, 0.72),
          name='overhead-yoke')
    k.box('trim', (0.90, 0.014, 0.20), (0, base + 0.006, Z_BRIDGE + 0.04), bevel=0.004, name='overhead-yoke-foot')
    for x in (-0.36, 0.36):
        for dz in (-0.06, 0.06):
            k.bolt((x, base + 0.013, Z_BRIDGE + 0.04 + dz), (0, 1, 0), 0.009, 'metalDark')


def nose_shelves(k):
    """Close the nose between the coaming's outer edge and the glazing, either side."""
    zs = _rows(-12.62, -9.95, 0.18)
    for s in (-1, 1):
        q = []
        for za, zb in zip(zs, zs[1:]):
            row = []
            for z in (za, zb):
                y = coaming_y(z) - 0.03
                gx, gy = skin(z, u_at_height(z, y, 2.6, 4.0))
                row.append(((s * 2.52, y, z), (s * (gx + 0.02), gy, z)))
            (a, b), (c, d) = row
            q.append([a, b, d, c])
        k.quads('panelDark', q, toward=(0, 3, -11), name='nose-side-shelf')
    # The sidewall ends at z -9.95. Its own section carries on from there and sinks
    # into the deck pan in one long fall, the padded window rail with it, so
    # nothing stands up square against the glass.
    from .expedition_assemblies import pan_point
    from .flight_sidewall import KNEE, frame, sill_at, wall
    z0, run, steps = -9.945, 1.25, 14
    w, h = sill_at(z0)
    gx = skin(z0, u_at_height(z0, h))[0]
    section = [(1.92, 0.80), *KNEE[1:], (w - 0.16, h - 0.04), (w - 0.06, h + 0.005), (gx + 0.02, h + 0.02)]

    def pan(x, z):
        u = max(0.0, min(1.0, (x - 1.75) / 0.85))
        p, q = pan_point(u, 0.0), pan_point(u, 1.0)
        return p.y + (q.y - p.y) * max(0.0, min(1.0, (z - p.z) / (q.z - p.z)))

    def fall(x, y, t):
        z, e = z0 - run * t, t * t * (3 - 2 * t)
        low = min(y, pan(x, z) - 0.035)
        y = y + (low - y) * e
        return min(x, skin(z, u_at_height(z, y))[0] + 0.02) if x > 2.5 else x, y, z

    for s in (-1, 1):
        rows = [[fall(x, y, i / steps) for x, y in section] for i in range(steps + 1)]
        rows = [[(s * x, y, z) for x, y, z in r] for r in rows]
        q = [[a[j], a[j + 1], b[j + 1], b[j]] for a, b in zip(rows, rows[1:]) for j in range(len(section) - 1)]
        o = k.quads('panelDark', q, toward=(0, 3.5, -10.4), name='ledge-fall')
        for f in o.data.polygons:
            f.use_smooth = True
        sharp_by_angle(o, 24)
        frame(k, s, z0 + 0.028)
        rail = [fall(w - 0.06, h - 0.012, i / steps) for i in range(steps + 1)]
        k.tube('rubber', [(s * x, y, z) for x, y, z in rail], 0.050, 14, name='ledge-rail')


def foredeck_shelf(k):
    """Anti-glare shelf from the coaming forward to the windscreen toe.

    The windscreen is raked well ahead of the coaming, so the deck under it is
    closed: a Coons patch between the coaming's edge, the toe frame and the
    chin of the quarter lights."""
    from . import isobath as iso
    toe = iso.CANOPY_TOE
    toe_u = iso.chin_u(toe)
    # Outer edge: along the chin line from the toe back to the coaming's edge.
    lo, hi = toe, toe + 3.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if iso.Y(mid, iso.chin_u(mid)) < Z_DASH:
            lo = mid
        else:
            hi = mid
    eta_end = lo

    def edge(t):
        e = toe + (eta_end - toe) * t
        return _inner(e, iso.chin_u(e), 0.022)[0]

    dash = [Vector((x, y - 0.05, Z_DASH)) for x, y in ((0.0, 1.36), (0.91, 1.14), (1.75, 0.76), (2.60, 0.56))]
    dash.append(edge(1.0))
    span = [0.0]
    for a, b in zip(dash, dash[1:]):
        span.append(span[-1] + (b - a).length)

    def back(f):
        d = f * span[-1]
        for i in range(len(dash) - 1):
            if d <= span[i + 1] or i == len(dash) - 2:
                return dash[i].lerp(dash[i + 1], (d - span[i]) / max(1e-6, span[i + 1] - span[i]))

    def front(f):
        return _inner(toe, f * toe_u, 0.022)[0]

    nf, nt = 16, 8

    def patch(f, t):
        return front(f).lerp(back(f), t) + (edge(t) - front(1.0).lerp(back(1.0), t)) * f

    grid = [[patch(i / nf, j / nt) for j in range(nt + 1)] for i in range(nf + 1)]
    for s in (-1, 1):
        q = [[(s * p.x, p.y, p.z) for p in (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])]
             for i in range(nf) for j in range(nt)]
        k.quads('panelDark', q, toward=(0, 5.0, -13.0), name='foredeck-shelf')


def quarter_liners(k):
    """Line the skin where the glazing's raked edges leave it bare inside."""
    from . import isobath as iso

    def panel(us, z_from, z_to, inset, name):
        for s in (-1, 1):
            q = []
            for ua, ub in zip(us, us[1:]):
                n = min(len(_rows(z_from(ua), z_to, 0.22)), len(_rows(z_from(ub), z_to, 0.22)))
                za = [z_from(ua) + (z_to - z_from(ua)) * i / (n - 1) for i in range(n)]
                zb = [z_from(ub) + (z_to - z_from(ub)) * i / (n - 1) for i in range(n)]
                for i in range(n - 1):
                    pts = [(skin(za[i], ua, inset), za[i]), (skin(zb[i], ub, inset), zb[i]),
                           (skin(zb[i + 1], ub, inset), zb[i + 1]), (skin(za[i + 1], ua, inset), za[i + 1])]
                    q.append([(s * x, y, z) for (x, y), z in pts])
            o = k.quads('panelDark', q, toward=(0, AXIS_Y, (z_from(us[0]) + z_to) / 2), name=name)
            # Sheared quads over a curved skin: flat shading shows every diagonal as a sawtooth.
            for f in o.data.polygons:
                f.use_smooth = True
            sharp_by_angle(o, 40)

    # Below the sill, between the forward post and the side liner's forward cap.
    post = iso.CANOPY_POST
    panel(_rows(iso.sill_u(post) - 0.04, iso.chin_u(post) + 0.05, 0.08),
          lambda u: iso.Y(post, u) - 0.03, -9.94, 0.03, 'post-kick-liner')
    # Aft of the last side light, up to the pressure bulkhead.
    aft = iso.CANOPY_AFT
    panel(_rows(1.96, iso.sill_u(aft) + 0.14, 0.10), lambda u: min(iso.Y(aft, u) - 0.03, Z_AFT - 0.02), Z_AFT, 0.045,
          'aft-quarter-liner')


def stair_closure(k):
    """No daylight beside or beneath the stair: aprons from stringer to cheek and a well floor."""
    # Stringer top line (expedition_decks): z -3.31 at y .03 rising to z -5.05 at y 1.08.
    def top(z):
        return 0.03 + (1.08 - 0.03) * (z + 3.31) / (-5.05 + 3.31) - 0.05
    za, zb = -3.30, -4.86
    for s in (-1, 1):
        k.quads('panelDark', [[(s * 0.80, top(za), za), (s * 1.10, top(za), za),
                               (s * 1.10, top(zb), zb), (s * 0.80, top(zb), zb)]],
                toward=(0, 3, -4), name='stair-apron')
    k.box('rubber', (2.20, 0.02, 1.56), (0, -0.04, -4.08), bevel=0.0, name='stairwell-floor')


def build(k):
    foredeck.build(k)
    headliner(k)
    canopy_frames(k)
    overhead_yoke(k)
    nose_shelves(k)
    foredeck_shelf(k)
    quarter_liners(k)
    stair_closure(k)


def bulkhead_outline(z=-4.88, inset=0.03):
    """Aft pressure bulkhead outline (ccw from +z): the skin's own section above the deck line."""
    right = [skin(z, u, inset) for u in _rows(0.0, 4.0, 0.25)[::-1]][:-1]
    x4 = right[0][0]
    top = skin(z, 0.0, inset)[1]
    return [(-x4, -0.16), (x4, -0.16)] + right + [(0.0, top)] + [(-x, y) for x, y in right[::-1]]
