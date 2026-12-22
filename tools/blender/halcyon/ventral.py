"""HALCYON lower hull. Beam, distance aft and height, in design metres.

One outer skin covers the whole underside. It is shaped first: a keel pod runs
from the chin to the ramp, and a trunk each side carries the lift fans, the
main gear and the drive. Bay doors lie flush in those flat bottoms. The skin is
then cut into large panels whose joints follow the sweep of the wing.
"""
from functools import lru_cache
from math import cos, pi, sin, radians
from mathutils import Vector

from . import isobath as h
from .landing_train import cylinder, spindle
from .panelling import Skin, inside
from .isobath import (P, blend, mesh, box, line, skin, slab, stencil,
                      ablator, carbon, graph, gunmetal, ti, bronze, main, tile,
                      seal, optic, lamp, ochre, ink)

STANDOFF = .045
SWEEP = .42             # joints: metres aft per metre outboard


@lru_cache(maxsize=65536)
def rib(station, u):
    return P(1, station, u)


@lru_cache(maxsize=65536)
def height(x, y):
    """Project onto the two ruled panels from keel to lower chine. Aft of
    station 8.5 the two ends of each rib have different longitudinal sweep."""
    station = y
    for _ in range(5 if y > 8.5 else 1):
        a, b = rib(station, 11), rib(station, 10)
        if x > b.x:
            a, b = b, rib(station, 9)
        v = a.lerp(b, (x-a.x)/(b.x-a.x))
        station += y-v.y
    return v.z


@lru_cache(maxsize=4096)
def chine(y):
    """Half breadth at the lower chine, where the skin ends."""
    station = y
    for _ in range(6):
        v = rib(station, 9)
        station = min(16.5, station+y-v.y)
    return v.x


def knots(points, r=.28):
    """Straight runs with a short fillet at every station."""
    def at(y):
        if y <= points[0][0]:
            return points[0][1]
        for (a, u), (b, v) in zip(points, points[1:]):
            if y <= b:
                return blend(u, v, (y-a)/(b-a))
        return points[-1][1]

    @lru_cache(maxsize=16384)
    def fair(y):
        return (at(y-r)+2*at(y-r*.5)+2*at(y)+2*at(y+r*.5)+at(y+r))/8
    return fair


# Bottoms are level under each bay. In plan the edges are long straight runs.
pod_z = knots([(-13.6,-1.47),(-10.4,-1.355),(-5.0,-1.355),(-3.4,-1.455),(5.0,-1.475),(14.2,-1.40)], .55)
pod_x = knots([(-17.6,.30),(-3.1,1.80),(.5,1.80),(14.2,.62)])
trunk_z = knots([(-2.4,-1.395),(4.1,-1.275),(7.1,-1.275),(7.95,-1.205)], .45)
trunk_in = knots([(-13,3.0),(-6.7,2.42),(-2.9,2.42),(8.2,4.66),(17.3,4.36)])
trunk_out = knots([(-13,3.55),(-5.7,5.58),(-3.4,5.80),(3.7,7.64),(8.4,7.54),(17.3,6.82)])


def _ramp(t):
    """Leaves the hull at an angle, on a joint, and lands level."""
    t = max(0, min(1, t))
    return t*(2-t)


@lru_cache(maxsize=262144)
def mould(x, y):
    """Outer mould line. Whichever of hull, pod and trunk hangs lowest wins."""
    x = abs(x)
    z = hull = height(x, y)-STANDOFF
    edge = pod_x(y)
    u = min(x, edge)
    rise = _ramp((y+17.1-.3*u)/4.6)*_ramp((14.18-.42*u-y)/3.4)
    if rise > 0:
        z = min(z, blend(height(u, y)-STANDOFF, pod_z(y), rise)+(x-u)*.80)
    a, b = trunk_in(y), trunk_out(y)
    u = max(a, min(b, x))
    rise = _ramp((y+13.05-SWEEP*u)/5.2)*_ramp((17.0-y)/4.2)
    if rise > 0:
        low = blend(height(u, y)-STANDOFF, trunk_z(y), rise)
        if x <= b:
            z = min(z, low+(u-x)*.74)
        else:
            edge = max(b+.12, chine(y)-.07)
            z = min(z, blend(low, height(edge, y)-STANDOFF, min(1, (x-b)/(edge-b))))
    return min(z, hull)


def on_skin(x, y, sink=0):
    """Point on the mould line, `sink` metres inside it."""
    return Vector((x, y, mould(x, y)+sink))


@lru_cache(maxsize=4096)
def _foot(y, start, outward):
    """Where the side of the pod or trunk runs out into the hull."""
    clear = lambda x: height(x, y)-STANDOFF-mould(x, y) > 1e-5
    a = start+.01*outward
    if not clear(a):
        return None
    b = a+.05*outward
    while clear(b) and abs(b-start) < 1.4:     # the far side of a valley rises again
        a, b = b, b+.05*outward
    for _ in range(14):
        m = (a+b)*.5
        if clear(m):
            a = m
        else:
            b = m
    return b


def run(f, a, b, step=.36):
    n = max(1, round((b-a)/step))
    return [(f(blend(a, b, i/n)), blend(a, b, i/n)) for i in range(n+1)]


def pod_foot(y):
    return _foot(y, pod_x(y), 1) or pod_x(y)+.3


def trunk_foot(y):
    return _foot(y, trunk_in(y), -1) or trunk_in(y)-.3


def swept(y, a, b, k=SWEEP, at=0):
    """Joint across the beam from a to b. `at` is the beam where it passes y."""
    return [(a, y+(a-at)*k), (b, y+(b-at)*k)]


def bay(x, y, half, apex, k):
    """Six-sided opening. The ends are pointed so that no edge lies square to
    the flow; both leaves of a door meet on the points."""
    e = apex-half*k
    return [(x,y-apex),(x+half,y-e),(x+half,y+e),(x,y+apex),(x-half,y+e),(x-half,y-e)]


def hatch(x, y, w, l, cut=.16, k=SWEEP):
    """Access cover with its long edges fore and aft and swept ends."""
    s = 1 if x >= 0 else -1
    a, b = w*.5, l*.5
    pts = [(-a,-b+cut),(-a+cut,-b),(a,-b),(a,b-cut),(a-cut,b),(-a,b)]
    return [(x+s*u, y+v+k*u) for u,v in pts]


GEAR = [(0,-7.72,-1.285),(-6.15,9.58,-1.135),(6.15,9.58,-1.135)]
LIFT = [(s*x,y,z) for x,y,z in ((4.05,-4.75,-1.13),(5.95,5.83,-1.01)) for s in (-1,1)]
EYE = (0,-1.36,1.26)
GILLS = [(s*(2.86+.05*i), 8.35+.98*i) for i in range(3) for s in (-1,1)]


def openings():
    out = [('gear', bay(x,y,.93,1.80,.355)) for x,y,_ in GEAR]
    out += [('lift', bay(x,y,.755,1.07,.27)) for x,y,_ in LIFT]
    out.append(('eye', [(EYE[0]+EYE[2]*cos(radians(7.5*i)), EYE[1]+EYE[2]*sin(radians(7.5*i)))
                        for i in range(48)]))
    for x,y in GILLS:
        s = 1 if x > 0 else -1
        out.append(('gill', [(x+s*u, y+v+u*SWEEP) for u,v in
                             [(-.72,-.17),(.72,-.29),(.72,.17),(-.72,.29)]]))
    return out


# Covers, by (beam, aft, width, length). Not everything is paired.
HATCHES = [(1.66,-14.35,.52,1.0),(-1.66,-14.35,.52,1.0),(0,3.25,1.25,1.05),(0,7.35,1.12,1.65),
           (5.35,2.45,1.02,.72),(-5.35,2.45,1.02,.72),(2.72,2.95,.86,1.30),(-2.72,2.25,.86,.72),
           (3.70,-8.85,.80,.62),(5.45,15.5,.92,.72),(-5.45,15.5,.92,.72),(-2.55,11.75,.72,.86)]


BAND = tuple(y-.24 for y in h.FLANK)                  # edge panel joints


def layout():
    """Cuts and folds in plan, port and starboard."""
    seams, creases = [], []

    def both(path, into, closed=False):
        for s in (-1, 1):
            pts = [(s*x, y) for x,y in path]
            into.append((pts, closed) if into is seams else pts)

    # Folds: a narrow flat either side of each line rolls the highlight.
    for w in (-.05, .05):
        both(run(lambda y: pod_x(y)+w, -16.6, 13.7), creases)
        both(run(lambda y: trunk_in(y)+w, -11.5, 16.6), creases)
        both(run(lambda y: trunk_out(y)+w, -11.2, 16.7), creases)
        both(run(lambda y: P(1,y,10).x+w, -18.4, -13.2), creases)
        both(run(lambda y: P(1,y,10).x+w, 3.4, 15.0), creases)
    # Longitudinal joints lie in the valleys, where the volumes meet.
    both([(.0,-17.1)] + run(pod_foot, -16.2, 13.5) + [(.0,14.18)], seams)
    keelson = [(2.96,-13.05+2.96*SWEEP)] + run(trunk_foot, -11.2, 16.0) + [(4.30,16.8)]
    both(keelson, seams)
    # Edge band: replaceable leading panels along the whole chine.
    band = run(lambda y: chine(y)-.62, -15.8, 16.95, .8)
    both([(chine(-16.6)-.02,-16.6)] + band, seams)

    def across(y, k=SWEEP):
        """Pod joint, a chevron over the centreline."""
        n = pod_foot(y+.6*k)
        seams.append(([(-n, y+n*k), (0, y), (n, y+n*k)], False))
    for y,k in [(-13.05,SWEEP),(-10.05,.355),(-5.38,-.355),(-3.45,.30),(.75,-.30),
                (5.35,SWEEP),(9.75,SWEEP)]:
        across(y, k)

    def cut(y, inner, outer, k=SWEEP):
        """Joint between two longitudinal ones, meeting each where it lies."""
        a, b = 0, 0
        for _ in range(8):
            a = inner(y+a*k) if callable(inner) else inner
        for _ in range(8):
            b = outer(y+b*k) if callable(outer) else outer
        both(swept(y, a, b, k), seams)
    edge = lambda y: chine(y)-.62
    inner = lambda y: _along(keelson, y)
    # Production joints run on from the pod to the chine.
    cut(-13.05, pod_foot, edge)
    cut(-8.35, pod_foot, inner, .30)
    cut(-1.62, pod_foot, inner)
    cut(5.35, pod_foot, inner)
    cut(12.55, .0, inner, .30)
    # Trunk: each bay sits in one frame panel, parallel to its doors.
    for x,y,half in [(4.05,-4.75,1.62),(5.95,5.83,1.52)]:
        for end in (-1,1):
            tip = y+end*half
            for side,limit in ((-1,inner),(1,edge)):
                b = x
                for _ in range(8):
                    b = limit(tip-end*.27*abs(b-x))
                both([(x,tip),(b,tip-end*.27*abs(b-x))], seams)
    tip = 9.58+2.26
    for limit in (inner, edge):
        b = 6.15
        for _ in range(8):
            b = limit(tip-.355*abs(b-6.15))
        both([(6.15,tip),(b,tip-.355*abs(b-6.15))], seams)
    cut(-1.35, inner, edge)
    cut(12.95, inner, edge, .25)
    for y in BAND:
        both(swept(y, chine(y)-.62, chine(y+.24)-.05, .38, chine(y)-.62), seams)
    for x,y,w,l in HATCHES:
        seams.append((hatch(x,y,w,l), True))
    return seams, creases


def _along(path, y):
    for (a,p),(b,q) in zip(path, path[1:]):
        if p <= y <= q:
            return blend(a,b,(y-p)/(q-p))
    return path[0][0] if y < path[0][1] else path[-1][0]


def outline():
    side = [(chine(y)-.05, y) for y in [-18.15+.5*i for i in range(70)] if y < 16.6]
    aft = [(chine(16.75)-.05,16.75),(6.4,17.12),(4.9,16.92),(3.42,16.62),(3.30,15.25),(0,14.52)]
    half = side+aft
    return [(0,-18.75)] + half + [(-x,y) for x,y in reversed(half[:-1])]


def is_hatch(x, y, area):
    return area < 3.2 and any(inside(hatch(a,b,w,l), x, y) for a,b,w,l in HATCHES)


def finish(x, y, area):
    """Material by function; neighbouring panels are never quite the same."""
    n = sin(x*12.9898+y*78.233)*43758.5453
    n = .16*(n-(int(n) if n > 0 else int(n)-1)-.5)
    if is_hatch(x, y, area):
        return ablator, .84+n, -.0015
    x = abs(x)
    if x > chine(y)-.62 or y < -17.0:
        return ablator, .05+n*.5, 0          # edge band and chin
    if x < pod_foot(y)+.01:
        return ablator, .66+n, 0
    if y > -11.6 and x > trunk_foot(y):
        for a,b,half in [(4.05,-4.75,1.62),(5.95,5.83,1.52)]:
            if abs(y-b) < half-.27*abs(x-a):
                return ablator, .26+n*.5, 0  # frames that take the lift exhaust
        return ablator, .58+n, 0
    return ablator, .30+n, 0                 # valley floors sit back


def cut_hull(polygons):
    """Open the pressure hull behind the bays. Only the lower skins are cut."""
    import bmesh
    boxes = [(min(p[0] for p in q)-.1,max(p[0] for p in q)+.1,
              min(p[1] for p in q)-.1,max(p[1] for p in q)+.1) for q in polygons]
    grown = []
    for q in polygons:
        cx, cy = sum(p[0] for p in q)/len(q), sum(p[1] for p in q)/len(q)
        grown.append([(p[0]+.10*(1 if p[0]>cx else -1), p[1]+.10*(1 if p[1]>cy else -1)) for p in q])
    for ob in list(h.sc.objects):
        if not ob.name.startswith(('Tensioned skin plate','Rolled chine edge')):
            continue
        dead = []
        for f in ob.data.polygons:
            c = f.center
            if c.z < -.2 and any(a<c.x<b and u<c.y<v and inside(g,c.x,c.y)
                                 for (a,b,u,v),g in zip(boxes,grown)):
                dead.append(f.index)
        if dead:
            bm = bmesh.new()
            bm.from_mesh(ob.data)
            bm.faces.ensure_lookup_table()
            bmesh.ops.delete(bm, geom=[bm.faces[i] for i in dead], context='FACES')
            bm.to_mesh(ob.data)
            bm.free()


def well(name, polygon, top, wall, roof, start=.17):
    """Lined pocket behind an opening, facing inwards."""
    n = len(polygon)
    low = [Vector((x, y, mould(x,y)+start)) for x,y in polygon]
    high = [Vector((x, y, top)) for x,y in polygon]
    area = sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(polygon, polygon[1:]+polygon[:1]))
    faces = [(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
    if area > 0:
        faces = [f[::-1] for f in faces]
    mesh(name, low+high, faces, wall)
    lid = tuple(range(n))
    mesh(name+' roof', high, [lid[::-1] if area > 0 else lid], roof)


def keeper(x, y, r=.024, sink=.0):
    """Flush quarter-turn fastener."""
    z = mould(x, y)+sink
    spindle('Flush fastener', (x,y,z+.004), (x,y,z-1),
            [(0,r,seal),(.0045,r,seal),(.0045,.82*r,ti),(.0055,.74*r,ti)], 10)


def flush_pins(points, r=.0115):
    """Countersunk pins in the closing panels, as one mesh each for the seat
    and the head. They sit level with the skin and only catch light close up."""
    for name, m, r0, r1, sink in [('Pin seat',seal,1.0,.70,.0008),('Pin head',graph,.74,0,.0011)]:
        vs, fs = [], []
        for x,y in points:
            z, first = mould(x,y)-sink, len(vs)
            for i in range(8):
                a = radians(45*i+22.5)
                vs.append((x+r*r0*cos(a), y+r*r0*sin(a), z))
            if r1:
                for i in range(8):
                    a = radians(45*i+22.5)
                    vs.append((x+r*r1*cos(a), y+r*r1*sin(a), z))
                fs.extend((first+i,first+i+8,first+(i+1)%8+8,first+(i+1)%8) for i in range(8))
            else:
                fs.append(tuple(first+i for i in reversed(range(8))))
        mesh(name, vs, fs, m)


def lamp_slot(x, y, length=.42):
    """Position light set into the skin behind a thin bezel."""
    z = mould(x, y)
    pts = [(-.075,-length*.5+.06),(0,-length*.5-.02),(.075,-length*.5+.06),
           (.075,length*.5-.06),(0,length*.5+.02),(-.075,length*.5-.06)]
    skin('Light bezel', [(x+a,y+b,z-.004) for a,b in pts], carbon, (0,0,-1), .03, .006)
    skin('Ventral marker', [(x+a*.46,y+b*.78,z-.0055) for a,b in pts], lamp, (0,0,-1), .01, .002)


def marking(text, x, y, size, along=False, pigment=ink):
    """Paint text on the skin. It reads across to +x, or aft along the ship and
    centred on x. Design space is mirrored, so the lettering is laid out facing
    the hull and turned over."""
    ob = stencil(text,(0,0,0),(1,0,0),(0,1,0),(0,0,-1),size,pigment,.024)
    for vertex in ob.data.vertices:
        a, b, _ = vertex.co
        u, v = (x+size*.35-b, y+a) if along else (x+a, y+b)
        vertex.co = (u,v,mould(u,v)-.008)


def blade(x, y, chord=.40, drop=.17):
    """Swept blade aerial on a flush foot."""
    z = mould(x,y)
    foot = [(x+a*.055,y+b,z-.004) for a,b in [(0,-.09),(1,.02),(1,chord+.02),(0,chord+.12),(-1,chord+.02),(-1,.02)]]
    skin('Aerial foot', foot, ablator, (0,0,-1), .02, .003)
    vs = []
    for level,a,b,w in [(z+.01,0,chord,.017),(z-drop,.21,chord*1.02,.008)]:
        vs += [(x,y+a,level),(x+w,y+blend(a,b,.35),level),(x,y+b,level),(x-w,y+blend(a,b,.35),level)]
    mesh('Blade aerial', vs, [(i,(i+1)%4,(i+1)%4+4,i+4)[::-1] for i in range(4)]+[(4,5,6,7)[::-1]], ablator, .0025)


def survey_eye():
    """Mapping optics on a turntable, sunk into the pod behind one ring."""
    x0, cy, r0 = EYE
    face = mould(0, cy)

    def ring(x, dy, profile, m, n=72, start=0, span=360):
        vs = [(x+r*cos(a), cy+dy+r*sin(a), face+z)
              for i in range(n+1) for a in [radians(start+span*i/n)] for r,z in profile]
        w = len(profile)
        mesh('Gimbal', vs, [(i,i+1,i+w+1,i+w) for i in range(n*w) if i%w != w-1], m, smooth=True)
    # Clamping ring, flush with the panel; the dish falls away inside it.
    ring(0,0, [(r0-.012,.05),(r0-.012,.012),(r0-.024,.002),(1.115,.002),(1.10,.014),(1.10,.034)], gunmetal)
    ring(0,0, [(1.094,.034),(1.094,.022),(1.082,.014),(1.04,.034),(1.0,.075),(.985,.17)], graph)
    ring(0,0, [(1.0,.16),(.93,.165),(.90,.19)], bronze)
    cylinder('Turntable',(0,cy,face+.24),(0,cy,face+.175),.965,carbon,72)
    for i in range(24):
        a = radians(15*i+7.5)
        keeper(1.178*cos(a), cy+1.178*sin(a), .027, .001)
    for x,dy,r in [(-.27,.05,.53),(.50,-.33,.29),(.53,.32,.215)]:
        def barrel(path, mat):
            ring(x,dy,[(r*u,.18-r*v) for u,v in path],mat,48)
        barrel([(1.08,0),(1.08,.05),(1.0,.12),(.90,.15),(.86,.13)],graph)
        barrel([(.88,.10),(.875,.20),(.80,.235),(.713,.235),(.64,.082),(.63,.0)],carbon)
        barrel([(.86,.215),(.83,.232),(.80,.234)],ti)
        # Convex objective, recessed behind the retaining ring.
        barrel([(.68,.038),(.59,.072),(.43,.099),(.21,.114),(.0001,.12)],optic)


def gear_well(x, y, z):
    opening = bay(x,y,.945,1.815,.355)
    top = -.46 if x == 0 else -.34
    well('Gear well', opening, top, graph, seal)
    # The doors close on a seal that runs right round the frame.
    n = len(opening)
    inner = [(x+(a-x)*.945, y+(b-y)*.970) for a,b in opening]
    rim = [Vector((a,b,mould(a,b)+.062)) for a,b in opening+inner]
    faces = [(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
    if sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(opening, opening[1:]+opening[:1])) > 0:
        faces = [f[::-1] for f in faces]
    mesh('Door seal', rim, faces, seal)
    # Frames and the service lines that feed the leg.
    for dy in (-1.22,-.34,.42,1.16):
        for s in (-1,1):
            skin('Well frame', [(x+s*.945,y+dy-.03,z+.03),(x+s*.945,y+dy-.03,top),
                                (x+s*.80,y+dy-.03,top),(x+s*.89,y+dy-.03,z+.16)],
                 gunmetal, (0,-1,0), .055, .008)
    for s in (-1,1):
        line('Well line', [(x+s*.905,y-1.35,top+.11),(x+s*.905,y+1.3,top+.11)], .021, ti)
        line('Well line', [(x+s*.88,y-1.3,top+.19),(x+s*.88,y+1.2,top+.19)], .013, bronze)


def gills():
    for x,y in GILLS:
        s = 1 if x > 0 else -1
        opening = [(x+s*u, y+v+u*SWEEP) for u,v in [(-.73,-.18),(.73,-.30),(.73,.18),(-.73,.30)]]
        well('Exchanger throat', opening, mould(x,y)+.34, carbon, seal, .10)
        for j in range(3):
            t = (j+.62)/3.1
            front = [Vector((*blend2(opening[0],opening[3],t),0)), Vector((*blend2(opening[1],opening[2],t),0))]
            a, b = front
            pts = [Vector((a.x,a.y,mould(a.x,a.y)+.024)), Vector((b.x,b.y,mould(b.x,b.y)+.024)),
                   Vector((b.x,b.y-.13,mould(b.x,b.y)+.15)), Vector((a.x,a.y-.13,mould(a.x,a.y)+.15))]
            skin('Exchanger vane', pts, ablator, (0,-.6,-1), .016, 0)


def wing_skin(s):
    """Fitted lower skin of the moving panel, in its spread position."""
    h.section = 'wing-stbd' if s > 0 else 'wing-port'
    def lower(x, y):
        return h.foil_plan(abs(x))[2]-.014
    le = lambda x: h.foil_plan(x)[0]
    te = lambda x: h.foil_plan(x)[1]
    def edge(f, a, b):
        return [(x,f(x)) for x in [a]+[h.WING_PIN.x+r[0] for r in h.WING if a < h.WING_PIN.x+r[0] < b]+[b]]
    root, tip = 7.18, 18.10
    rim = edge(lambda x: le(x)+.03, root, tip)+edge(lambda x: te(x)-.03, root, tip)[::-1]
    front = lambda x: le(x)+.62-.026*(x-root)
    hinge = lambda x: te(x)-(1.72-.105*(x-root))
    seams = [edge(front, root, 17.2)+[(17.62,te(17.62)-.02)], edge(hinge, root, 16.9)]
    for x in (9.35,11.62,13.95,15.9):               # erosion band, square to the leading edge
        seams.append([(x,le(x)+.02),(x-.36,front(x-.36))])
    for x,k in ((10.72,.16),(13.30,.16)):           # spar box, along the ribs
        a = front(x)
        seams.append([(x,a),(x+k*(hinge(x+.8)-a),hinge(x+k*(hinge(x+.8)-a)))])
    for x in (12.1,14.9):
        seams.append([(x,hinge(x)),(x+.10,te(x+.10)-.02)])
    covers = [(9.2,2.9,.82,1.15),(12.05,4.75,.62,.84)]
    flip = lambda path: [(s*x,y) for x,y in path]
    seams = [(flip(p),False) for p in seams]+[(hatch(s*x,y,w,l),True) for x,y,w,l in covers]
    def tint(x, y, area):
        x = abs(x)
        n = abs(sin(x*31.7+y*12.3))
        if y < front(x) or x > 17.2:
            return ablator, .06+.10*n, 0
        if area < 1.1 and any(inside(hatch(a,b,w,l),x,y) for a,b,w,l in covers):
            return ablator, .84, 0
        return ablator, (.30 if y > hinge(x) else .58)+.12*n, 0
    Skin(lower, flip(rim), seams, [], [], tint, gap=.007, lip=.006, depth=.0135,
         spacing=.6, bed=.04, shade=lambda x,y: .42*max(0,1-(abs(x)-root)/2.4)**2).build(mesh, seal)
    h.section = 'exterior'


def blend2(a, b, t):
    return blend(a[0],b[0],t), blend(a[1],b[1],t)


@lru_cache(maxsize=1)
def _shelter():
    """How much of the view below each spot the hull itself takes up. Worked
    out from the mould line, so it is as smooth as the skin."""
    import numpy as np
    step, reach = .25, 2.2
    xs, ys = np.arange(0, 9.2, step), np.arange(-19.4, 17.8, step)
    z = np.array([[mould(x,y) if x < chine(y) else 6.0 for y in ys] for x in xs])
    z = np.concatenate([z[:0:-1], z])                    # port half mirrors starboard
    pad = int(reach/step)+1
    big = np.pad(z, pad, constant_values=6.0)
    total = np.zeros_like(z)
    turns = 24
    for i in range(turns):
        dx, dy = cos(2*pi*i/turns), sin(2*pi*i/turns)
        rise, first = np.zeros_like(z), None
        for r in np.arange(step*1.5, reach, step):
            a, b = pad+int(round(dx*r/step)), pad+int(round(dy*r/step))
            slope = (z-big[a:a+z.shape[0], b:b+z.shape[1]])/r
            if first is None:
                first = np.clip(slope, -1, 1)            # its own tangent plane
            rel = np.clip(slope-first, 0, None)
            rise = np.maximum(rise, rel*rel/(1+rel*rel)*(1-(r/reach)**2))
        total += rise/turns
    for _ in range(2):
        p = np.pad(total, 1, mode='edge')
        total = (p[:-2,1:-1]+p[2:,1:-1]+p[1:-1,:-2]+p[1:-1,2:]+2*p[1:-1,1:-1])/6
    return total, -xs[-1], ys[0], step


def shelter(x, y):
    field, x0, y0, step = _shelter()
    u, v = (x-x0)/step, (y-y0)/step
    i, j = min(max(int(u),0),field.shape[0]-2), min(max(int(v),0),field.shape[1]-2)
    u, v = u-i, v-j
    return float((field[i,j]*(1-u)+field[i+1,j]*u)*(1-v)+(field[i,j+1]*(1-u)+field[i+1,j+1]*u)*v)*1.5


def flank_joints():
    """The edge panels' joints carry on up the lower flank, as gasketed gaps."""
    for y in BAND:
        for s in (-1,1):
            pts = []
            for i in range(9):
                u = 9-2*i/8
                pts.append(P(s,y+.24,u))
            h.line('Flank joint', pts, .0075, seal)


def exhaust_stains():
    """Hot gas leaves the exchanger throats and the lift wells and lies along
    the skin behind them. (game position, radius, length)"""
    out = [((x,mould(x,y),y+.1), .62, 3.2) for x,y in GILLS]
    return out+[((x,mould(x,y),y+.95), .60, 1.9) for x,y,_ in LIFT]


def build():
    bays = openings()
    seams, creases = layout()
    cut_hull([p for _,p in bays])
    shell = Skin(mould, outline(), seams, creases, [p for _,p in bays], finish, shade=shelter)
    shell.build(mesh, seal)
    # Closing panels are pinned: the frames round the bays and the covers.
    frames = [(x,y) for x,y,_ in GEAR+LIFT]+[EYE[:2]]
    def pinned(x, y, area):
        near = min(max(abs(x-a)/2.4, abs(y-b)/2.6) for a,b in frames)
        return is_hatch(x, y, area) or (near < 1 and .9 < area < 16)
    flush_pins(shell.fasteners(pinned))
    survey_eye()
    well('Survey bay', [(1.27*cos(radians(10*i)),EYE[1]+1.27*sin(radians(10*i))) for i in range(36)],
         mould(0,EYE[1])+.27, carbon, seal, .05)
    for x,y,z in GEAR:
        gear_well(x,y,z)
    for x,y,z in LIFT:
        well('Lift well', bay(x,y,.77,1.085,.27), z+.135, carbon, seal, .10)
    gills()
    flank_joints()
    blade(0,1.55)
    blade(-.62,11.05,.30,.12)
    for s in (-1,1):
        wing_skin(s)
        lamp_slot(s*1.12,-10.9)
        lamp_slot(s*6.15,12.35)
        marking('HX-2291',s*3.72,-1.02,.46,True)
        marking('KEEP CLEAR',3.42 if s>0 else -4.68,-2.62,.105)
        marking('JACK 12 T',s*4.98,7.75,.105,True)
    marking('07 / NADIR',-.40,.98,.115)
