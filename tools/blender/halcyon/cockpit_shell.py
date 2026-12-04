"""Flight-deck shell fitted to the Isobath skin.

The cockpit fit-out was drawn against the earlier expedition hull; the Isobath
canopy is taller and wider, so its roof, the nose either side of the coaming
and the aft bulkhead shoulders were left open to the skin (unlit from inside,
or straight through the glazing to the sky). Everything here is derived from
the Isobath loft itself (isobath.P), so the liner follows the skin wherever
the exterior goes.

Game metres: +Y up, -Z forward. Flight deck floor at y = 1.04, its aft
pressure bulkhead at z = -4.88. Isobath glazing: the windscreen covers the
whole arch (u 0..4) forward of z = -9.95, the side glass u 2..4 aft of it.
"""
from mathutils import Vector


from .surfacing import metric_uv

Z_HEADER = -9.95          # windscreen / roof joint
Z_AFT = -4.90             # tucks into the pressure bulkhead (fwd face -4.96)
AXIS_Y = 2.3              # liner offsets pull toward this cockpit axis
FLOOR = 1.04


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


def headliner(k):
    """Roof lining over the paint strip between the two side glazings."""
    # Bays between the structural bows; seams show the dark backing between panels.
    bays = [Z_HEADER, -8.70, -7.42, -6.12, Z_AFT]
    _strip(k, 'panelDark', Z_HEADER, Z_AFT, 0.0, 2.06, 0.06, 'headliner-backing', zstep=0.32, ustep=0.25)
    for za, zb in zip(bays, bays[1:]):
        za, zb = za + 0.012, zb - 0.012
        # Dark padded panels, as in any flight deck: a light headliner mirrors in the
        # raked windscreen. The light channels sit in the joints.
        _strip(k, 'wallSoft', za, zb, 0.0, 0.46, 0.11, 'headliner-panel', uv=True)
        _strip(k, 'wallSoft', za, zb, 0.66, 1.86, 0.12, 'headliner-panel', uv=True)
        _strip(k, 'metalDark', za, zb, 0.46, 0.66, 0.075, 'headliner-channel')
        _strip(k, 'lampNeutral', za + 0.05, zb - 0.05, 0.53, 0.59, 0.082, 'headliner-light', ustep=0.06)
    # Canopy rails where the roof meets the side glass, and the bows across the roof.
    for s in (-1, 1):
        rail = [(s * skin(z, 1.93, 0.09)[0], skin(z, 1.93, 0.09)[1], z) for z in _rows(Z_HEADER, Z_AFT, 0.25)]
        k.tube('metalDark', rail, 0.05, 12, name='canopy-rail')
    for z in bays[1:-1]:
        _bow(k, 'trim', z, 1.93, 0.14, 0.034, name='roof-bow')
    # The overhead switch bridge (glare_shield) hangs from the liner, not in mid-air.
    for x in (-1.25, 0.0, 1.25):
        k.box('metalDark', (0.12, 0.20, 0.14), (x, 3.81, -8.48), bevel=0.012, name='overhead-hanger')
    # Windscreen header: the heavy arch at the forward edge of the roof.
    _bow(k, 'metalDark', Z_HEADER, 1.93, 0.08, 0.06, name='windscreen-header')


def side_bows(k):
    """Bows down the side glazing from the canopy rail to the sill."""
    for z in (Z_HEADER, -8.70, -7.42, -6.12):
        u1 = u_at_height(z, sill_height(z) + 0.02)
        for s in (-1, 1):
            pts = [(s * skin(z, u, 0.055)[0], skin(z, u, 0.055)[1], z) for u in _rows(1.93, u1, 0.1)]
            k.tube('metalDark', pts, 0.042 if z == Z_HEADER else 0.032, 12, name='canopy-side-bow')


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
