"""HALCYON aft door from outside, and the beam it hangs on. Beam, distance aft
and height, in design metres.

The door is the ramp. It turns on one shaft that runs the width of the
opening: the shaft carries it on five forged lugs, and because both actuators
drive the same shaft, one side cannot run ahead of the other. Two load beams
lead from the lugs up the door to the shoes that stand on the ground when it
is down. Below the shaft a rail takes the knocks of loading.
"""
from functools import lru_cache
from math import cos, hypot, pi, sin

from mathutils import Vector
from mathutils.geometry import convex_hull_2d

from . import isobath as h
from .isobath import (blend, line, mesh, ramp_point, stencil, ablator, bronze, carbon, graph, gunmetal, ink, main,
                      ochre, seal, ti, tile)
from .landing_train import cylinder, spindle
from .panelling import Skin
from .stern import AWAY, SLOPE, Folded, Side, cheek_corners, face, letter, outward, pins, plan, shelter, soften, tint

AXIS = Vector((0, 15.15, -.06))
LUGS = (0, 1.11, 2.03)                       # beam of the hinge lugs, both sides
LATCHES = (1.55, 2.65)                       # up the slope; ramp_bay.py has the hooks
LENGTH = 4.268
HEEL = .17                                   # the outer panels start here, clear of the shaft
ROLL = .012                                  # half width of a pressed fold


def half(y):
    return 2.18+.20*min(1, y/LENGTH/.902)


def beam(y):
    """Centre line of a load beam."""
    return 1.08+.028*y


# ---------------------------------------------------------------------------
class Pressed:
    """A surface with pans and ridges pressed into it. Each form is a convex
    outline, how far it stands out, and how wide its sloping side is."""

    def __init__(self, base, normal, forms):
        self.base, self.normal, self.forms = base, Vector(normal), []
        for outline, height, run in forms:
            pts = [Vector(p) for p in outline]
            if sum(a.cross(b) for a, b in zip(pts, pts[1:]+pts[:1])) < 0:
                pts.reverse()
            edges = []
            for a, b in zip(pts, pts[1:]+pts[:1]):
                d = (b-a).normalized()
                edges.append((Vector((-d.y, d.x)), a))
            box = [f(p[i] for p in pts) for f in (min, max) for i in (0, 1)]
            self.forms.append((edges, height, run, box))

    def lift(self, x, y):
        total = 0
        for edges, height, run, (x0, y0, x1, y1) in self.forms:
            if x0 < x < x1 and y0 < y < y1:
                d = min(n.x*(x-a.x)+n.y*(y-a.y) for n, a in edges)
                if d > 0:
                    total += height*min(1, d/run)
        return total

    def __call__(self, x, y):
        return self.base(x, y)+self.normal*self.lift(x, y)

    @staticmethod
    def _ring(edges, inset):
        out = []
        for (n, a), (m, b) in zip(edges[-1:]+edges[:-1], edges):
            u, v = n.dot(a)+inset, m.dot(b)+inset
            det = n.x*m.y-n.y*m.x
            out.append(((u*m.y-v*n.y)/det, (n.x*v-m.x*u)/det))
        return out

    def creases(self):
        """Lines either side of each fold keep its highlight on the fold."""
        for edges, _, run, _ in self.forms:
            for inset in (-ROLL, ROLL, run-ROLL, run+ROLL):
                ring = self._ring(edges, inset)
                yield ring+ring[:1]


def quad_form(cx, w0, y0, w1, y1, height, run):
    return [(cx(y0)-w0, y0), (cx(y0)+w0, y0), (cx(y1)+w1, y1), (cx(y1)-w1, y1)], height, run


def both(forms):
    return forms+[([(-x, y) for x, y in o], *rest) for o, *rest in forms]


def solid(name, outline, x0, x1, place, m, bevel=.006):
    """`outline` in a fore-and-aft plane, from beam x0 to x1."""
    n = len(outline)
    vs = [place(x, *p) for x in (x0, x1) for p in outline]
    fs = [tuple(range(n)), tuple(reversed(range(n, 2*n)))]
    fs += [(i, i+n, (i+1) % n+n, (i+1) % n) for i in range(n)]
    ob = outward(mesh(name, vs, fs, m))
    if bevel:
        mod = ob.modifiers.new('Machined edge', 'BEVEL')
        mod.width, mod.segments, mod.angle_limit = bevel, 2, .6
        mod.limit_method = 'ANGLE'
        mod = ob.modifiers.new('Corner normals', 'WEIGHTED_NORMAL')
        mod.keep_sharp = True
        for f in ob.data.polygons:
            f.use_smooth = True
    return ob


def hull(points):
    return [points[i] for i in convex_hull_2d([Vector(p) for p in points])]


def arc(r, a0, a1, n):
    return [(r*cos(blend(a0, a1, i/n)*pi/180), r*sin(blend(a0, a1, i/n)*pi/180)) for i in range(n+1)]


def on_axis(x, y, z):
    return Vector((x, AXIS.y+y, AXIS.z+z))


def on_ramp(x, s, up):
    """`s` up the slope from the shaft, `up` off the tread."""
    return Vector((x, AXIS.y, AXIS.z))+SLOPE*s-AWAY*up


# ---------------------------------------------------------------------------
# The beam under the door.
AFT = Vector((0, .9526, -.3042))                            # out of the panel below the rail
SILL = Vector((0, -.3042, -.9526))                          # down that panel


def _sill_surface():
    heel, fold = cheek_corners()[3:5]
    top = lambda x: Vector((x, 15.135, -.112)) if x <= 2.195 else Vector((x, 15.135, -.112)).lerp(heel, (x-2.195)/.535)
    bottom = lambda x: Vector((x, 14.89, -.88-.036*x))
    xs = [0, 2.195, 2.73]
    side = [[(plan(p), p) for p in (top(a), top(b), bottom(b), bottom(a))] for a, b in zip(xs, xs[1:])]
    mirror = lambda p: Vector((-p.x, p.y, p.z))
    cells = side+[[((-q[0], q[1]), mirror(p)) for q, p in cell] for cell in side]
    return Folded(cells), top, fold


TOW = 1.56                                   # beam of the tow fittings
SERVICE = 2.46                               # and of the outlets beside the door


def octo(cx, cy, w, t, cut):
    return [(cx-w+cut, cy-t), (cx+w-cut, cy-t), (cx+w, cy-t+cut), (cx+w, cy+t-cut),
            (cx+w-cut, cy+t), (cx-w+cut, cy+t), (cx-w, cy+t-cut), (cx-w, cy-t+cut)]


def sill():
    base, top, fold = _sill_surface()
    forms = []
    for x in LUGS[:2]:                       # each lug stands on a rib that runs down to the keel
        forms.append(([(x-.105, -.24), (x+.105, -.24), (x+.075, -.835), (x-.075, -.835)], .042, .036))
    for a, b in ((.17, .945), (1.275, 1.935)):
        forms.append(([(a, -.405), (b, -.405), (b-.03, -.80), (a+.03, -.80)], -.030, .036))
    forms = [f for f in forms if min(p[0] for p in f[0]) < 0]+both([f for f in forms if min(p[0] for p in f[0]) > 0])
    surface = Pressed(base, AFT, forms)
    outline = [(2.73, plan(top(2.73))[1]), (2.195, plan(top(2.195))[1]), (2.19, -.262), (-2.19, -.262),
               (-2.195, plan(top(2.195))[1]), (-2.73, plan(top(2.73))[1]), (-2.73, fold.z), (0, -.88), (2.73, fold.z)]
    seams = []
    for s in (-1, 1):
        for x0, x1 in ((.60, .56), (2.075, 2.05)):
            seams.append(([(s*x0, -.2), (s*x1, -1.05)], False))
    tow = [octo(s*TOW, -.600, .155, .098, .040) for s in (-1, 1)]
    boxes = [octo(s*SERVICE, -.565, .115, .150, .030) for s in (-1, 1)]
    on = Side(1, surface)
    # Darkest where the rail overhangs.
    shade = lambda x, y: .62*max(0, 1-(-.30-y)/.20)**2 if abs(x) < 2.19 else .5*max(0, 1-(-.1-y)/.22)**2
    body = Skin(on, outline, seams, list(surface.creases()), tow+boxes,
                lambda x, y, area: (tile, .40+tint(x*1.1), 0), gap=.0085, lip=.011, depth=.044, well=.11,
                spacing=.30, bed=.05, chart=True, flip=True, shade=shade)
    body.build(mesh, seal)
    pins(on, [p for p in body.fasteners(lambda x, y, area: True, .042, .22) if p.y < -.36 or abs(p.x) > 2.2])
    for s in (-1, 1):
        tow_fitting(on, s)
    controls(on, boxes[1])
    outlet(on, boxes[0])
    trough()
    rail()
    shaft()


def trough():
    """Lining behind the shaft. What runs down the ramp leaves over the rail."""
    ring = arc(.094, 112, 258, 12)
    xs = [blend(-2.204, 2.204, i/8) for i in range(9)]
    vs = [on_axis(x, *p) for x in xs for p in ring]
    n = len(ring)
    ob = mesh('Hinge trough', vs, [(i*n+j, i*n+j+1, i*n+n+j+1, i*n+n+j) for i in range(8) for j in range(n-1)], gunmetal)
    mid = ob.data.polygons[len(ob.data.polygons)//2]
    if mid.normal.dot(AXIS-Vector((AXIS.x, *mid.center.yz))) < 0:
        ob.data.flip_normals()
    shelter(soften(ob, 50), .78)
    for s in (-1, 1):
        face([on_axis(s*2.204, *p) for p in ring+[(.02, -.10), (.02, .0)]], graph, (-s, 0, 0), 'Hinge trough end')


def rail():
    """Loading rail: a channel across the beam with rubber let into its face."""
    profile = [(-.022, -.092), (-.010, -.095), (.002, -.107), (.002, -.140), (-.010, -.146), (-.010, -.214), (.002, -.220),
               (.002, -.244), (-.012, -.258), (-.105, -.285), (-.105, -.120)]
    for a, b in ((-2.185, -.604), (-.596, .596), (.604, 2.185)):
        shelter(solid('Loading rail', profile, a, b, on_axis, graph, .004), .22)
    pad = [(-.012, -.149), (-.004, -.149), (.007, -.158), (.007, -.202), (-.004, -.211), (-.012, -.211)]
    marks = [-2.17, -1.77, -1.36, -.95, -.612, -.20, .20, .612, .95, 1.36, 1.77, 2.17]
    for a, b in zip(marks, marks[1:]):
        shelter(solid('Rail rubber', pad, a+.006, b-.006, on_axis, seal, 0), .30)
    for i in range(-10, 11):
        x = i*.204+.05
        for z in (-.124, -.232):
            c = on_axis(x, .0022, z)
            shelter(cylinder('Rail screw', c, c+Vector((0, .0022, 0)), .0085, ti, 8), .22)


def shaft():
    """The shaft, its bearings in the hull, and the caps at either end."""
    marks = sorted(s*x for x in LUGS for s in ((1,) if not x else (-1, 1)))
    # The trough behind it is dark, the side towards the ground is not.
    recess = lambda p: min(.80, max(.30, .52-3.2*(p.y-AXIS.y)+1.2*(p.z-AXIS.z)))
    shelter(cylinder('Hinge shaft', on_axis(-2.185, 0, 0), on_axis(2.185, 0, 0), .044, ti, 28), recess)
    ends = [-2.185]+[m+d for m in marks for d in (-.115, .115)]+[2.185]
    for a, b in zip(ends[::2], ends[1::2]):
        if b-a > .4:                                       # a splined sleeve joins the lengths
            m = (a+b)/2
            shelter(spindle('Shaft sleeve', on_axis(m-.12, 0, 0), on_axis(m+.12, 0, 0),
                    [(0, .046, graph), (.008, .054, graph), (.060, .054, graph), (.062, .050, gunmetal), (.074, .050, gunmetal),
                     (.076, .054, graph), (.164, .054, graph), (.166, .050, gunmetal), (.178, .050, gunmetal),
                     (.180, .054, graph), (.232, .054, graph), (.240, .046, graph)], 28), recess)
    ear = hull(arc(.064, -30, 200, 16)+[(.000, -.112), (-.030, -.150), (-.105, -.150), (-.088, .010)])
    for x in marks:
        for d in (-1, 1):
            a = x+d*.076
            shelter(solid('Bearing ear', ear, a, a+d*.040, on_axis, gunmetal, .005), recess)
            shelter(cylinder('Bearing bush', on_axis(a+d*.040, 0, 0), on_axis(a+d*.049, 0, 0), .055, bronze, 28), recess)
    for s in (-1, 1):
        shelter(cylinder('Shaft cap', on_axis(s*2.150, 0, 0), on_axis(s*2.186, 0, 0), .062, graph, 28), recess)


def tow_fitting(on, s):
    """Tow and tie-down eye, let in between the ribs."""
    c = Vector((s*TOW, -.600))
    back = [on.on(*p, -.088) for p in octo(c.x, c.y, .162, .105, .040)]
    face(back, seal, (0, 1, 0), 'Tow recess')
    right = Vector((1, 0, 0))
    at = lambda u, v, d: on.on(c.x, c.y, 0)+right*u-SILL*v+AFT*d
    for u in (-.060, .060):                               # clevis cheeks
        ring = [(v, d) for v, d in ((-.045, -.09), (-.045, -.030), (-.022, -.004), (.022, -.004), (.045, -.030), (.045, -.09))]
        solid('Tow clevis', ring, u-.011, u+.011, lambda x, v, d: at(x, v, d), gunmetal, .004)
    cylinder('Tow pin', at(-.082, 0, -.034), at(.082, 0, -.034), .014, ti, 16)
    bend = [(-.034, -.034), (-.040, -.006), (-.030, .026), (0, .040), (.030, .026), (.040, -.006), (.034, -.034)]
    line('Tow bow', [at(u, -.012-abs(d)*.2, d) for u, d in bend], .0105, ochre)
    letter(on, 'TOW  /  TIE-DOWN  12 T', c.x-.150, -.748, .026)


def controls(on, hole):
    """Ramp control for whoever stands beside the ship."""
    cx, cy = SERVICE, -.565
    face([on.on(*p, -.060) for p in octo(cx, cy, .122, .157, .030)], graph, (0, 1, 0), 'Control plate')
    n, right = on.normal(cx, cy), Vector((1, 0, 0))
    right = (right-n*right.dot(n)).normalized()
    up = -(right.cross(n) if right.cross(n).z < 0 else -right.cross(n))
    at = lambda u, v, d: on.on(cx, cy, 0)+right*u+up*v+n*d
    box = [(-.036, -.062), (.036, -.062), (.036, .020), (-.036, .020)]
    for (u0, v0), (u1, v1) in ((box[0], box[2]),):         # guard round the lever
        for u in (u0, u1):
            solid('Lever guard', [(v0, -.06), (v0, -.030), (v0+.018, -.012), (v1-.018, -.012), (v1, -.030), (v1, -.06)],
                  u-.004, u+.004, lambda x, v, d: at(x, v, d), gunmetal, .0015)
    cylinder('Lever shaft', at(-.034, -.020, -.036), at(.034, -.020, -.036), .009, ti, 14)
    solid('Ramp lever', [(-.030, -.040), (.030, -.026), (.036, -.016), (.026, -.010), (-.030, -.030)], -.016, .016,
          lambda x, v, d: at(x, v, d), ochre, .004)
    for u, m in ((-.050, ochre), (0, ti), (.050, ti)):
        cylinder('Switch seat', at(u, .072, -.060), at(u, .072, -.052), .017, seal, 20)
        cylinder('Switch', at(u, .072, -.054), at(u, .072, -.044), .012, m, 20)
    stencil('EXT RAMP', at(-.058, .108, -.058), right, up, n, .024, ink, .01)
    letter(on, 'RAMP CONTROL', cx-.090, -.758, .026)


def outlet(on, hole):
    """Ground power and air."""
    cx, cy = -SERVICE, -.565
    face([on.on(*p, -.060) for p in octo(cx, cy, .122, .157, .030)], graph, (0, 1, 0), 'Outlet plate')
    n = on.normal(cx, cy)
    for v, r in ((.052, .056), (-.070, .040)):
        c = on.on(cx, cy+v, -.060)
        spindle('Outlet collar', c, c+n*.034, [(0, r, gunmetal), (.010, r, gunmetal), (.012, r*.86, ti), (.030, r*.86, ti),
                                               (.034, r*.78, ti), (.034, r*.66, seal), (.016, r*.62, seal)], 28)
        for i in range(5 if r > .05 else 3):
            a = 2*pi*i/(5 if r > .05 else 3)+.3
            u = n.cross(Vector((0, 0, 1))).normalized()
            p = c+(u*cos(a)+n.cross(u)*sin(a))*r*.36
            cylinder('Contact', p, p+n*.026, r*.115, bronze, 10)
    letter(on, 'GND POWER', cx-.072, -.758, .026)


# ---------------------------------------------------------------------------
# The door.
def door_base(x, y):
    t = y/LENGTH
    p = Vector(ramp_point(max(0, min(1, t)), 1, True))
    if not 0 <= t <= 1:
        p += SLOPE*(y-max(0, min(LENGTH, y)))
    return Vector((x, p.y, p.z))


def _forms():
    inner = lambda y: beam(y)+.215
    outer = lambda y: half(y)-.30
    middle = lambda y: beam(y)-.215
    pan = lambda y0, y1: ([(inner(y0), y0), (outer(y0), y0), (outer(y1), y1), (inner(y1), y1)], -.036, .046)
    forms = both([quad_form(beam, .150, .40, .150, 3.66, .034, .044), pan(.64, 1.95), pan(2.17, 3.62)])
    lo, hi = .70, 2.40
    forms.append(([(-middle(lo), lo), (middle(lo), lo), (middle(hi), hi), (-middle(hi), hi)], -.040, .046))
    for i in range(5):                       # swages stiffen the wide pan
        y = .93+i*.31
        w = middle(y)-.13
        forms.append(([(-w, y-.060), (w, y-.060), (w, y+.060), (-w, y+.060)], .026, .034))
    # Shoes: what the ramp stands on.
    forms += both([quad_form(beam, .165, 3.90, .165, 4.17, .034, .034),
                   ([(1.93, 3.90), (2.20, 3.90), (2.20, 4.17), (1.93, 4.17)], .034, .034)])
    return forms


@lru_cache(maxsize=1)
def door_surface():
    return Pressed(door_base, AWAY, _forms())


def door():
    surface = door_surface()
    toe, heel, waist, cross = 3.79, .33, 2.525, 2.06
    ys = [HEEL, .4, 1.2, 2.0, 2.8, 3.6, 3.85, LENGTH]
    outline = [(half(y)-.001, min(LENGTH-.004, y)) for y in ys]
    outline += [(-x, y) for x, y in reversed(outline)]
    frame = lambda y: half(y)-.235
    seams = []
    two = lambda pts: seams.extend([(pts, False), ([(-x, y) for x, y in pts], False)])
    seams.append(([(-2.6, toe), (2.6, toe)], False))
    seams.append(([(-2.6, heel), (2.6, heel)], False))
    two([(frame(y), y) for y in (heel-.02, 1.2, 2.2, 3.0, toe+.02)])
    for d in (-.172, .172):                  # each load beam is one piece from lug to toe
        two([(beam(heel)+d, heel-.02), (beam(toe)+d, toe+.02)])
    seams.append(([(-beam(waist)+.15, waist), (beam(waist)-.15, waist)], False))
    two([(beam(cross)+.15, cross), (frame(cross)+.02, cross)])
    shoes = [[(beam(3.90)-.18, 3.885), (beam(3.90)+.18, 3.885), (beam(4.17)+.18, 4.185), (beam(4.17)-.18, 4.185)],
             [(1.915, 3.885), (2.215, 3.885), (2.215, 4.185), (1.915, 4.185)]]
    for shoe in shoes:
        seams += [(shoe, True), ([(-x, y) for x, y in shoe[::-1]], True)]

    def finish(x, y, area):
        if y > toe:
            shoe = 3.885 < y < 4.185 and area < .2
            return (ti, .5+tint(x), 0) if shoe else (tile, .34+tint(x+y), 0)
        if y < heel:
            return tile, .36, 0
        if abs(x) > frame(y):
            return ablator, .20+tint(x+y), 0
        if abs(abs(x)-beam(y)) < .172:
            return ablator, .34+tint(x), 0
        return main, .42+tint(x+y), 0

    def shade(x, y):
        """The floor of a pan sees less of the sky than its rim."""
        return min(.45, 6*max(0, -surface.lift(x, y)))

    on = Side(1, surface)
    body = Skin(on, outline, seams, list(surface.creases()), [], finish, gap=.0080, lip=.010, depth=.028,
                spacing=.32, bed=.05, chart=True, flip=True, shade=shade)
    body.build(mesh, seal)
    pins(on, body.fasteners(lambda x, y, area: heel < y < toe and abs(abs(x)-beam(y)) > .172, .034, .20))
    pins(on, body.fasteners(lambda x, y, area: heel < y < toe and abs(abs(x)-beam(y)) < .172, .015, .30), .008)
    for s in (-1, 1):                        # shoe bolts
        for cx, y in ((beam(4.03), 4.035), (2.065, 4.035)):
            for dx in (-.085, .085):
                for dy in (-.055, .055):
                    c = on.on(s*cx+dx, y+dy, .0005)
                    cylinder('Shoe bolt', c, c+AWAY*.004, .013, seal, 6)
    stencil('HX-2291', on.on(-.90, 3.08, .002), (1, 0, 0), SLOPE, AWAY, .27, ink, .018)
    stencil('HALCYON VII    /    AFT ACCESS', on.on(-.895, 2.86, .002), (1, 0, 0), SLOPE, AWAY, .070, ink, .012)
    stencil('CAUTION   /   STAND CLEAR OF RAMP TRAVEL', on.on(-.765, .47, .002), (1, 0, 0), SLOPE, AWAY, .062, ochre, .008)
    for s in (-1, 1):
        for i, y in enumerate(LATCHES):      # where the hull's hooks take hold
            x = half(y)-.118
            stencil('LATCH %d%s' % (i+1, 'S' if s > 0 else 'P'), on.on(s*x-.075, y+.075, .0016), (1, 0, 0), SLOPE, AWAY,
                    .030, ink, .01)
            face([on.on(s*(x+u), y+v, .0014) for u, v in ((.085, -.05), (.085, .05), (.030, .0))], ochre, AWAY, 'Latch mark')


# ---------------------------------------------------------------------------
def door_shell():
    """Tread, sides and heel of the door, and the lugs that carry it."""
    ts = [.075/LENGTH, .5/12]+[i/12 for i in range(1, 13)]
    n = len(ts)
    points = [ramp_point(t, j/4, False) for t in ts for j in range(-4, 5)]
    mesh('Flat tread deck', points, [(i*9+j, i*9+j+1, i*9+j+10, i*9+j+9) for i in range(n-1) for j in range(8)], graph)
    inner = [Vector(ramp_point(max(t, HEEL/LENGTH), j/4, True))-AWAY*.070 for t in ts[1:] for j in range(-4, 5)]
    mesh('Door inner layer', inner, [(i*9+j, i*9+j+9, i*9+j+10, i*9+j+1) for i in range(n-2) for j in range(8)], seal)
    # Heel: slopes back from the tread to the first outer panel, so it clears the bearings all the way down.
    depth = lambda s: (Vector(ramp_point(s/LENGTH, 1, True))-Vector(ramp_point(s/LENGTH, 1))).dot(AWAY)
    rows = [(.075, .0), (.082, -.020), (HEEL-.004, -depth(HEEL)), (HEEL+.02, -depth(HEEL+.02)+.004)]
    vs = [on_ramp(x, *r) for x in (-2.18, 2.18) for r in rows]
    for i in range(3):
        face([vs[i], vs[i+1], vs[i+5], vs[i+4]], graph, -SLOPE+AWAY*.4, 'Door heel')
    line('Heel seal', [on_ramp(x, .082, -.006) for x in (-2.17, 2.17)], .012, seal)
    # The toe closes with one plate.
    face([ramp_point(1, -1), ramp_point(1, 1), ramp_point(1, 1, True), ramp_point(1, -1, True)], ti, SLOPE, 'Door edge')
    door_sides(depth)
    lugs()


def door_sides(depth):
    """The door's edge is a channel. The pins the hull's hooks take hold of
    stand in it."""
    steps = [.075, HEEL, .40, 1.0, 1.8, 2.6, 3.4, 3.85, 4.05, LENGTH]
    for s in (-1, 1):
        rows = []
        for y in steps:
            d, w = max(.030, depth(y)) if y >= HEEL else .030, half(y)
            lip = min(.020, d*.22)
            rows.append([Vector((s*(w-inset), *on_ramp(0, y, -at).yz)) for inset, at in
                         ((0, 0), (0, lip), (.034, lip+.006), (.034, d-lip-.006), (0, d-lip), (0, d))])
        vs = [p for r in rows for p in r]
        fs = [(i*6+j, i*6+j+1, i*6+j+7, i*6+j+6) for i in range(len(rows)-1) for j in range(5)]
        ob = mesh('Door edge', vs, fs, graph)
        flat = [f for f in ob.data.polygons if f.index % 5 in (0, 2, 4)]
        if sum(f.normal.x*s*f.area for f in flat) < 0:
            ob.data.flip_normals()
        for y in LATCHES:
            x, d = half(y), depth(y)
            for u in (-.075, .075):
                solid('Latch block', [(y+u-.022, -.012), (y+u+.022, -.012), (y+u+.022, .012-d), (y+u-.022, .012-d)],
                      s*(x-.036), s*(x-.004), on_ramp, gunmetal, .003)
            cylinder('Latch pin', on_ramp(s*(x-.018), y-.075, -d/2), on_ramp(s*(x-.018), y+.075, -d/2), .013, ti, 16)


def lugs():
    """Forged lugs, bolted through the door's skin onto the load beams."""
    marks = sorted(s*x for x in LUGS for s in ((1,) if not x else (-1, 1)))
    for x in marks:
        reach = .66 if abs(x) == LUGS[1] else .50
        top = .147 if abs(x) == LUGS[1] else .115
        # The neck stays above 44 degrees, where the rail is when the ramp is right down.
        side = arc(.075, 25, 314, 20)+[(.120, -.098), (.20, -.150), (.32, -top-.022), (reach-.05, -top-.012), (reach, -top+.02),
                                       (reach, -.06), (.30, -.02), (.12, -.002)]
        w = .062
        shelter(solid('Hinge lug', side, x-w, x+w, on_ramp, gunmetal, .008),
                lambda p: .12+.42*max(0, min(1, 1-(p-AXIS).dot(SLOPE)/.26)))
        for y in (.36, reach-.10):
            for d in (-.034, .034):
                c = on_ramp(x+d, y, -top-(.0165 if y > .4 else .021))
                shelter(cylinder('Lug bolt', c, c+AWAY*.007, .0125, ti, 6), .12)


def latch_openings():
    """Windows in the hull beside the door, in the layout of stern.on_door."""
    return [octo(half(y)+.115, y, .052, .125, .018) for y in LATCHES]


def latches(on):
    """The hooks, seen through their windows."""
    for i, y in enumerate(LATCHES):
        cx = half(y)+.115
        face([on.on(*p, -.070) for p in octo(cx, y, .060, .133, .018)], seal, AWAY, 'Latch recess')
        s = 1 if on(cx, y).x > 0 else -1
        c = on.on(cx, y, -.030)
        beam_ = Vector((s, 0, 0))
        at = lambda u, v, d: c+beam_*u+SLOPE*v+AWAY*d
        hook = hull([(-.070, -.016), (.018, -.030), (.044, -.010), (.044, .026), (.010, .034), (-.070, .020)])
        n = len(hook)
        vs = [at(u, v, d) for d in (-.026, .016) for u, v in hook]
        outward(mesh('Latch hook', vs, [tuple(range(n)), tuple(reversed(range(n, 2*n)))]
                     + [(k, (k+1) % n, (k+1) % n+n, k+n) for k in range(n)], ti))
        cylinder('Latch pivot', at(.018, .002, -.03), at(.018, .002, .022), .013, bronze, 16)
        for v in (-.085, .085):
            cylinder('Latch stop', at(-.055, v, -.012), at(.050, v, -.012), .011, gunmetal, 12)


def keepers(s):
    """Plates in the jamb, slotted for the hooks."""
    depth = lambda y: (Vector(ramp_point(y/LENGTH, 1, True))-Vector(ramp_point(y/LENGTH, 1))).dot(AWAY)
    for y in LATCHES:
        at = lambda v, e, out: on_ramp(s*(half(y+v)+out), y+v, -depth(y)/2+e*depth(y))
        ring = [(-.115, -.40), (.115, -.40), (.115, .24), (-.115, .24)]
        vs = [at(v, e, out) for out in (.0046, .0022) for v, e in ring]
        shelter(outward(mesh('Latch keeper', vs, [(0, 1, 2, 3), (7, 6, 5, 4)]+[(i, i+4, (i+1) % 4+4, (i+1) % 4) for i in range(4)],
                             gunmetal)), .28)
        face([at(v*.62, (e+.08)*.5-.08, .0020) for v, e in ring], seal, (-s, 0, 0), 'Keeper slot')
        for v in (-.096, .096):
            c = at(v, -.08, .0022)
            shelter(cylinder('Keeper screw', c, c-Vector((s*.0008, 0, 0)), .008, ti, 8), .28)


def build_beam():
    h.section = 'exterior'
    sill()


def build_door():
    h.section = 'ramp'
    door_shell()
    door()
    h.section = 'exterior'
