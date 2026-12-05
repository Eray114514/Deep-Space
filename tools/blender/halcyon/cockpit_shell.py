"""Flight-deck shell fitted to the Isobath skin.

The cockpit fit-out was drawn against the earlier expedition hull; the Isobath
canopy is taller and wider, so its roof, the nose either side of the coaming
and the aft bulkhead shoulders were left open to the skin (unlit from inside,
or straight through the glazing to the sky). Everything here is derived from
the Isobath loft itself (isobath.P), so the liner follows the skin wherever
the exterior goes.

Game metres: +Y up, -Z forward. Flight deck floor at y = 1.04, its aft
pressure bulkhead at z = -4.88. Isobath glazing: the whole arch (u 0..4) is
glass from the windscreen toe back to z = -6.10 - windscreen forward of the
joint at z = -9.95, roof and side panes aft of it - and the side glass
(u 2..4) runs on to z = -4.50.
"""
from mathutils import Vector


from .surfacing import metric_uv

Z_HEADER = -9.95          # windscreen / roof joint
Z_AFT = -4.90             # tucks into the pressure bulkhead (fwd face -4.96)
AXIS_Y = 2.3              # liner offsets pull toward this cockpit axis
FLOOR = 1.04
Z_ROOF = -6.10            # aft edge of the roof glazing (isobath.ROOF_GLASS_AFT)
Z_BRIDGE = -8.48          # ring frame over the pilot (isobath.ROOF_BOW)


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
    """Inside sill line of the side glazing, as cockpit_liner lays it (1.72 fwd .. 2.10 aft)."""
    return 1.72 + (2.10 - 1.72) * max(0.0, min(1.0, (z + 9.95) / (9.95 - 4.88)))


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


def _bow(k, key, z, u1, inset, r, name='canopy-bow'):
    """Frame member following the arch at station z, port u1 over the crown to starboard u1."""
    pts = []
    for u in _rows(-u1, u1, 0.125):
        x, y = skin(z, abs(u), inset)
        pts.append((x if u >= 0 else -x, y, z))
    k.tube(key, pts, r, 12, name=name)


def _roof(z, u, inset):
    """Point on the roof liner (starboard) and the unit direction from it into the cockpit."""
    x, y = skin(z, u)
    d = Vector((-x, AXIS_Y - y, 0.0))
    d.normalize()
    return Vector((x + d.x * inset, y + d.y * inset, z)), d


def u_at_x(z, x, lo=0.0, hi=2.0):
    """Arch parameter over the roof (u in lo..hi) where the skin is x off the centreline."""
    for _ in range(40):
        mid = (lo + hi) / 2
        if skin(z, mid)[0] < x:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def headliner(k):
    """Overhead of the flight deck.

    The roof is glass from the windscreen back to the aft crew bay, so the
    pilot looks up through it: three slim ring frames, the canopy rails with
    their light slots, and the overhead switch bridge hung from the middle
    frame. Only the aft bay keeps a lined ceiling: black suede panels with
    rolled edges and a service channel each side."""
    za, zb = Z_ROOF + 0.05, Z_AFT
    _strip(k, 'rubber', Z_ROOF + 0.01, Z_AFT, 0.0, 2.06, 0.06, 'headliner-backing', zstep=0.32, ustep=0.25)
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
        # Canopy rail where the roof glass meets the side glass. It carries the
        # flight deck's own light - a slot along its inboard face, aft of the
        # pilot - the pilot's air outlets and a grab handle.
        rail = [(s * skin(z, 1.93, 0.09)[0], skin(z, 1.93, 0.09)[1], z) for z in _rows(Z_HEADER, Z_AFT, 0.25)]
        k.tube('metalDark', rail, 0.05, 12, name='canopy-rail')
        # The slot starts behind the pilot's eye line (z -7.42) so it lights the
        # deck without drawing a bright line across the forward view.
        slot = [_roof(z, 1.87, 0.142)[0] for z in _rows(-7.25, Z_ROOF - 0.25, 0.22)]
        k.tube('lampNeutral', [(s * p.x, p.y, p.z) for p in slot], 0.005, 8, name='rail-light')
        for z in (-8.10, -6.95):
            p, d = _roof(z, 1.93, 0.138)
            k.rev('metalDark', [(0.020, 0.0), (0.036, 0.0), (0.036, 0.008), (0.030, 0.020), (0.020, 0.024)],
                  (s * p.x, p.y - 0.012, p.z), (s * d.x, d.y, 0.0), 24, name='air-outlet')
            k.rev('rubber', [(0.0, 0.0), (0.020, 0.0), (0.020, 0.010), (0.0, 0.016)],
                  (s * p.x, p.y - 0.012, p.z), (s * d.x, d.y, 0.0), 16, name='air-outlet-ball')
        z0 = -7.72
        pts = [_roof(z, 1.93, inset)[0] for z, inset in ((z0, 0.135), (z0 + 0.03, 0.195), (z0 + 0.39, 0.195), (z0 + 0.42, 0.135))]
        k.tube('metal', [(s * p.x, p.y, p.z) for p in pts], 0.012, 12, name='grab-handle')
        # Grab handle on the shoulder panel of the aft bay.
        z0 = -5.80
        pts = [_roof(z, 1.50, inset)[0] for z, inset in ((z0, 0.120), (z0 + 0.03, 0.175), (z0 + 0.39, 0.175), (z0 + 0.42, 0.120))]
        k.tube('metal', [(s * p.x, p.y, p.z) for p in pts], 0.012, 12, name='grab-handle')
        for z in (z0, z0 + 0.42):
            p, d = _roof(z, 1.50, 0.115)
            k.rev('metalDark', [(0.0, 0.0), (0.026, 0.0), (0.026, 0.008), (0.016, 0.014), (0.0, 0.014)],
                  (s * p.x, p.y, p.z), (s * d.x, d.y, 0.0), 16, name='grab-boss')
    # Ring frames: slim at the windscreen joint and over the pilot, heavy where
    # the glass ends and the lining begins.
    _bow(k, 'metalDark', Z_HEADER, 1.93, 0.070, 0.036, name='windscreen-header')
    _bow(k, 'metalDark', Z_BRIDGE, 1.93, 0.066, 0.032, name='roof-bow')
    _bow(k, 'metalDark', Z_ROOF, 1.93, 0.085, 0.062, name='roof-aft-bow')
    # The overhead switch bridge (glare_shield) hangs from the middle frame.
    for x in (-0.60, 0.60):
        top = skin(Z_BRIDGE, u_at_x(Z_BRIDGE, abs(x)), 0.066)[1]
        k.tube('metalDark', [(x, 3.70, Z_BRIDGE), (x, top, Z_BRIDGE)], 0.022, 12, name='overhead-hanger')
        k.box('metalDark', (0.07, 0.035, 0.09), (x, top - 0.03, Z_BRIDGE), bevel=0.008, name='overhead-clamp')


def side_bows(k):
    """Bows down the side glazing from the canopy rail to the sill."""
    for z, r in ((Z_HEADER, 0.038), (Z_BRIDGE, 0.032), (Z_ROOF, 0.038)):
        u1 = u_at_height(z, sill_height(z) + 0.02)
        for s in (-1, 1):
            pts = [(s * skin(z, u, 0.055)[0], skin(z, u, 0.055)[1], z) for u in _rows(1.93, u1, 0.1)]
            k.tube('metalDark', pts, r, 12, name='canopy-side-bow')


def nose_shelves(k):
    """Close the nose between the coaming's outer edge and the glazing, either side."""
    # Coaming outer edge (glare_shield stations at x = 2.60): height runs .78 at
    # its back (z -9.35) to .56 at the windscreen toe (z -12.65).
    def coaming_y(z):
        t = max(0.0, min(1.0, (z + 9.35) / (-12.65 + 9.35)))
        return 0.78 + (0.56 - 0.78) * t
    zs = _rows(-12.62, Z_HEADER, 0.18)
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
    # The flight deck's side liner starts at the windscreen header: cap its open
    # forward end down to the shelf so the step reads as a closed console end.
    for s in (-1, 1):
        y_sill = sill_height(Z_HEADER)
        gx_sill = skin(Z_HEADER, u_at_height(Z_HEADER, y_sill))[0]
        y_shelf = coaming_y(Z_HEADER) - 0.03
        gx_shelf = skin(Z_HEADER, u_at_height(Z_HEADER, y_shelf, 2.6, 4.0))[0]
        z = Z_HEADER + 0.004
        k.quads('panelDark', [[(s * 1.92, y_shelf, z), (s * gx_shelf, y_shelf, z),
                               (s * gx_sill, y_sill, z), (s * 1.92, y_sill, z)]],
                toward=(0, 1.5, -8), name='sidewall-fwd-cap')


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
    headliner(k)
    side_bows(k)
    nose_shelves(k)
    stair_closure(k)


def bulkhead_outline(z=-4.88, inset=0.03):
    """Aft pressure bulkhead outline (ccw from +z): the skin's own section above the deck line."""
    right = [skin(z, u, inset) for u in _rows(4.0, 0.0, 0.25)][:-1]
    x4 = right[0][0]
    top = skin(z, 0.0, inset)[1]
    return [(-x4, -0.16), (x4, -0.16)] + right + [(0.0, top)] + [(-x, y) for x, y in right[::-1]]
