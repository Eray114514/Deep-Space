"""Folded shells in the construction plane of a loft. u runs around the
section, v follows the member. All profiles are in metres, including the
return lips; a wider span does not stretch a weld into a structural joint.
"""
import numpy as np
from kit import shade
from surfaces import P


def fold(s, p, profile, paints, start=0., end=None, close=False):
    """Sweep a stepped section along the loft, with optional tapered ends."""
    end = p.h if end is None else end
    a, z = np.asarray(profile, 'd').T
    lo, hi = p.at(a, start, z), p.at(a, end, z)
    s.add(np.stack((lo[:-1], lo[1:], hi[1:], hi[:-1]), axis=1), paints)
    if close:
        # Quad strips, including vertical webs. Never fan a concave cap.
        for r, sign in ((lo, 1), (hi, -1)):
            floor = r - z[:, None]*p.n
            q = np.stack((floor[:-1], floor[1:], r[1:], r[:-1]), axis=1)
            for quad in q[:, ::sign]:
                edge = np.linalg.norm(quad-np.roll(quad, 1, axis=0), axis=1)
                if sum(edge > 1e-5) >= 3:
                    s.add(quad[edge > 1e-5], P['dark'])


def spar(s, p, left, right, height, coat, start=0., end=None, sweep=0.):
    """Closed haunch with a sloping shoulder and a slim exposed alloy lip."""
    w = right - left
    shoulder = min(.23*w, .82*height)
    lip = min(3.2, shoulder*.24)
    z = height
    curve = [(left, 0), (left+shoulder, z-lip), (left+shoulder+lip, z),
             (right-shoulder-lip, z), (right-shoulder, z-lip), (right, 0)]
    lead = np.array([sweep, sweep*.8, sweep*.8, 0., 0., 0.])
    fold(s, p, curve, [shade(coat, .62), P['steel'], coat, P['rail'], shade(coat, .72)],
         start+lead, (p.h if end is None else end)-lead[::-1], True)


def casing(s, p, base, depth=10.):
    """A continuous rolled skin. Only wide members have an edge rebate.
    No cross-cuts at the loft sampling interval.
    """
    w = p.w
    if w < 260 or p.h < 105 or depth <= 0:
        s.rect(p, 0, 0, w, p.h, 0, base)
        return
    z = min(depth, w*.024)
    fold(s, p, [(0, 0), (.038*w, 0), (.038*w+z, z), (.86*w, z),
                (.86*w+z, z*.36), (.92*w, z*.36), (.92*w+z, z), (w, 0)],
         [shade(base, .70), P['rail'], base, shade(base, .62), shade(base, .75), P['steel'], base], close=True)


def way(s, p, i, coat, broad):
    """Arm intrados. Two continuous load paths flank a recessed spine.
    The saddle flares at the segment boundaries; the rails continue through."""
    w, h = p.w, p.h
    if w < 430:
        casing(s, p, coat)
        return
    z = min(102. if broad else 48., w*.048)
    if broad:
        section = [(0, 0), (.034, .48), (.08, .48), (.11, .16), (.20, .16),
                   (.23, 1), (.31, 1), (.325, .72), (.385, .72), (.41, 0)]
        paints = [P['rail'], P['hull2'], P['steel'], coat, P['dark'], P['hull'],
                  P['steel'], P['hull2'], P['rail']]
    else:
        section = [(0, 0), (.07, .35), (.105, .35), (.135, 1), (.31, 1), (.35, .37)]
        paints = [P['graphite'], P['steel'], P['dark'], P['hull2'], P['rail']]
    fold(s, p, [(x*w, y*z) for x, y in section]+[((1-x)*w, y*z) for x, y in reversed(section)],
         paints + [P['gap'] if broad else coat] + paints[::-1], close=True)
    if broad:
        for x in (.438, .46, .54, .562):
            s.slab(p, (x-.006)*w, 0, (x+.006)*w, h, -1, z*.45, P['rail'], inset=3)
        if i % 7 in (0, 1, 4):
            start = .12 if i % 7 else .56
            spar(s, p, .372*w, .628*w, z*1.36, P['hull2'], start*h, .96*h, .10*h)
    elif i % 11 in (2, 3, 8):
        x = .19 if i % 11 == 2 else .67
        s.slab(p, x*w, 0, (x+.125)*w, h, z*.91, z+3, P['hull'], inset=2)


def coupling(s, p, light):
    """Flexible arm joint. The lights sit inside a bearing race."""
    g = p.turned()
    w = g.w
    profile = [(0, 0), (.11, .0), (.13, 30), (.22, 30), (.24, 0), (.45, 0),
               (.46, 9), (.54, 9), (.55, 0), (.76, 0), (.78, 30), (.87, 30), (.89, 0), (1, 0)]
    fold(s, g, [(x*w, z) for x, z in profile],
         [P['dark'], P['rail'], P['steel'], P['rail'], P['gap'], P['rail'], light,
          P['rail'], P['gap'], P['rail'], P['steel'], P['rail'], P['dark']], close=True)
    # Keep one recessed strip visible between the deep sliding shoes.
    n = max(1, round(g.h / 430))
    y = (np.arange(n)+.5)*g.h/n
    for a, b in ((.015, .40), (.60, .985)):
        s.slab(g, a*w, y-52, b*w, y+52, -1, 63, P['rail'], inset=12, cap=P['hull2'])


def shield(s, p, a, b, top, coat, start, end, reverse=False):
    """A load-bearing saddle with a scarf joint and folded edge returns.
    Shoulder, recessed liner and cut edge are part of the same cross section."""
    w = b-a
    r = min(.068*w, top*.92)
    profile = [(0, 0), (.66*r, .72*top), (.98*r, .72*top), (1.13*r, .96*top),
               (1.24*r, top), (.35*w, top), (.35*w+.12*r, .91*top),
               (.35*w+.24*r, .91*top), (.35*w+.36*r, .99*top),
               (w-2.17*r, .99*top), (w-1.77*r, .79*top), (w-1.68*r, .49*top),
               (w-1.36*r, .49*top), (w-1.27*r, .89*top), (w-1.13*r, .97*top),
               (w-.42*r, .97*top), (w, 0)]
    paints = [P['rail'], P['dark'], P['steel'], P['pale'], coat, P['rail'], P['dark'],
              P['steel'], shade(coat, .93), P['hull2'], P['rail'], P['gap'], P['steel'],
              P['pale'], P['hull2'], P['dark']]
    sweep = min(.18*w, (end-start)*.16)
    lead = np.array([1., .95, .95, .94, .94, .25, .25, .25, .25, .25, .24, .24, .24, .24, .24, .22, .2])
    if reverse:
        profile = [(w-x, z) for x, z in reversed(profile)]
        paints.reverse()
        lead = lead[::-1]
    fold(s, p, [(a+x, z) for x, z in profile], paints,
         start+lead*sweep, end-(1.-lead)*sweep*.57, True)


def soffit(s, p, wide):
    """One tapering sector from the outer crown to the launch bearing.
    Chamfered shields land on the two radial spars. The harbour interrupts
    the centre of each wide sector, leaving the shoulders in full view."""
    w, h = p.w, p.h
    s.rect(p, 0, 0, w, h, 0, P['graphite'])
    if wide:
        spans = [(.008, .119), (.158, .32), (.332, .668), (.68, .842), (.881, .992)]
    else:
        spans = [(.016, .30), (.36, .64), (.70, .984)]
    for k, (a, b) in enumerate(spans):
        c = min(k, len(spans)-k-1)
        top = (144., 73., 38.)[c] if wide else (92., 32.)[c]
        tone = (P['hull'], P['hull2'], P['hull'])[c]
        shield(s, p, a*w, b*w, top, tone, h*.014, h*.991, a > .5)
        # Offset overlap and wear strip follow the swept leading edge.
        if c != 2:
            x = b*w-.28*(b-a)*w if a < .5 else a*w+.28*(b-a)*w
            width = min(26., (b-a)*w*.042)
            s.slab(p, x-width, .135*h, x+width, .815*h, top-6, top+10, P['rail'], inset=4)
            s.rect(p, x-width*.52, .158*h, x+width*.52, .52*h, top+11, P['oxide'])
    for x in ((.138, .862) if wide else (.33, .67)):
        u = w*x
        d = min(198., w*.018)
        # A sunken expansion bed with two wear rails and transverse keys.
        for side in (-1, 1):
            mid = u + side*d*.6
            s.slab(p, mid-16, 0, mid+16, h, 0, 42, P['rail'], inset=6)
            s.rect(p, mid-8, 0, mid+8, h, 43, P['steel'])
        keys = ((.08, .11), (.32, .048), (.39, .048), (.68, .16)) if wide else ((.17, .18), (.66, .14))
        for f, length in keys:
            spar(s, p, u-d*1.40, u+d*1.40, 181, P['hull2'], f*h, (f+length)*h, .015*h)
            s.rect(p, u-d*.31, (f+.012)*h, u+d*.31, (f+length-.01)*h, 183, P['pale'])
