"""What goes under the boots on snow: PTARMIGAN, a board with two small engines
in its tail, a pair of skis with one each, and their poles.

  blender -b --factory-startup --python-exit-code 1 -P tools/blender/rover/slope.py -- [views] [--samples n] [--width n]

Metres, nose at -Y, up Z, the base of whatever lies flat at z = 0. The board
points its engines through the split of its own tail, so they can push down as
well as back. Baked and written by export.py like the rover.
"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from form import *

lerp = lambda a, b, t: a+(b-a)*t
sat = lambda t: max(0., min(1., t))
def ease(a, b, x):
    t = sat((x-a)/(b-a))
    return t*t*(3-2*t)


def grid(name, rows, ma, out, wrap=False):
    """A sheet through rows of points, its front to the side that `out` lies on."""
    n, m = len(rows), len(rows[0])
    vs = [V(p) for r in rows for p in r]
    turn = sum(((vs[(j+1)*m+i]-vs[j*m+i]).cross(vs[j*m+i+1]-vs[j*m+i]).dot(V(out(vs[j*m+i]) if callable(out) else out)) for j in range(n-1) for i in range(m-1)), 0.)
    f = []
    for j in range(n-1):
        for i in range(m-(0 if wrap else 1)):
            a, b, c, d = j*m+i, (j+1)*m+i, (j+1)*m+(i+1) % m, j*m+(i+1) % m
            f.append((a, b, c, d) if turn > 0 else (d, c, b, a))
    return mesh(name, vs, f, ma, sm=True, fix=False)


class Plank:
    """The body of a board or of a ski: what it is wide, thick and bent at every y."""
    def __init__(s, nose, front, rear, tail, wide, lift, camber, core, tip, waist_at=.02, split=None, round_=(2.4, 2.1, 3.6, 2.6)):
        s.nose, s.front, s.rear, s.tail = nose, front, rear, tail
        s.wf, s.wm, s.wr = (w*.5 for w in wide)
        s.lift, s.camber, s.core, s.tip, s.y0, s.split, s.round = lift, camber, core, tip, waist_at, split, round_

    def half(s, y):
        k = (s.wf-s.wm)/(s.front-s.y0)**2 if y < s.y0 else (s.wr-s.wm)/(s.rear-s.y0)**2
        w = s.wm+k*(y-s.y0)**2
        a, b, c, d = s.round
        if y < s.front: w *= max(0, 1-sat((s.front-y)/(s.front-s.nose))**a)**(1/b)
        if y > s.rear: w *= max(0, 1-sat((y-s.rear)/(s.tail-s.rear))**c)**(1/d)
        return w

    def gap(s, y):
        return s.split[1]*sat((y-s.split[0])/(s.tail-s.split[0]))**.45 if s.split and y > s.split[0] else 0.

    def base(s, y):
        if y < s.front: return s.lift[0]*((s.front-y)/(s.front-s.nose))**2.1
        if y > s.rear: return s.lift[1]*((y-s.rear)/(s.tail-s.rear))**2.0
        return s.camber*(1-((y-(s.front+s.rear)/2)/((s.rear-s.front)/2))**2)**2

    def thick(s, y):
        return lerp(s.tip, s.core, ease(s.nose+.06, s.y0-.18, y)*(1-ease(s.y0+.20, s.tail-.05, y)))

    def top(s, x, y):
        w = max(s.half(y), .004)
        u, t = abs(x)/w, s.thick(y)
        ribs = .0034*math.exp(-((u-.40)/.13)**2)*ease(s.nose+.10, s.front+.10, y)*(1-ease(s.rear-.20, s.rear, y))
        return s.base(y)+t*(1-.50*ease(.66, 1.0, u))+ribs*(s.wm/.126)

    def ys(s):
        n = 26
        first = [s.front-(s.front-s.nose)*sin(k/n*pi/2*.985) for k in range(n, 0, -1)]
        mid = [lerp(s.front, s.rear, k/64) for k in range(65)]
        last = []
        for k in range(1, 41):
            y = s.rear+(s.tail-s.rear)*sin(k/40*pi/2*.985)
            if s.half(y)-s.gap(y) < .007: break
            last.append(y)
        return first+mid+last

    def build(s, top='fibre', wall='salt', edge='steel', base='onyx', name='Plank'):
        ys, nx = s.ys(), 18
        for side_ in SIDES:
            T, W, E, B, G = [], [], [], [], []
            for y in ys:
                w, g, z = s.half(y), s.gap(y), s.base(y)
                wt = max(g+.001, w-.0014)
                T.append([(side_*(x := lerp(g, wt, (i/nx)**.85)), y, s.top(x, y)) for i in range(nx+1)])
                zt = s.top(wt, y)
                W.append([(side_*wt, y, zt), (side_*(wt+.0006), y, zt-.0004), (side_*(w-.0003), y, z+.0022)])
                E.append([(side_*(w-.0003), y, z+.0022), (side_*w, y, z+.0019), (side_*w, y, z+.0002), (side_*(w-.0002), y, z), (side_*max(g, w-.0024), y, z)])
                B.append([(side_*lerp(max(g, w-.0024), g, i/6), y, z) for i in range(7)])
                G.append([(side_*g, y, s.top(g, y)), (side_*g, y, z)])
            grid(name+' | top', T, top, Z)
            grid(name+' | wall', W, wall, (side_, 0, .1))
            grid(name+' | edge', E, edge, (side_, 0, -.6))
            grid(name+' | base', B, base, -Z)
            if s.split:
                k = next(i for i, y in enumerate(ys) if y > s.split[0])-1
                grid(name+' | split', G[k:], wall, (-side_, 0, 0))
            y, w, g = ys[-1], s.half(ys[-1]), s.gap(ys[-1])
            grid(name+' | heel', [[(side_*x, y, s.top(x, y)) for x in (g, w-.0014)], [(side_*x, y, s.base(y)) for x in (g, w)]], edge, Y)
        y = ys[0]; w = s.half(y)
        grid(name+' | toe', [[(x, y, s.top(x, y)) for x in (-w, 0, w)], [(x, y, s.base(y)) for x in (-w, 0, w)]], edge, -Y)

    def skin(s, name, y0, y1, a, b, ma, lift=.0009, cant=(0, 0), n=40, m=12):
        """A panel laid on the top sheet: from a(y) to b(y) across, standing `lift` proud with rolled rims."""
        f = lambda q: q if callable(q) else (lambda y: q)
        a, b = f(a), f(b)
        def cuts(k, long):
            d = min(.0011/max(long, .001), .2)
            return [(0, -.0004), (0, lift*.6), (d*.35, lift*.92), (d, lift)]+[(lerp(d, 1-d, i/k), lift) for i in range(1, k)]+[(1-d, lift), (1-d*.35, lift*.92), (1, lift*.6), (1, -.0004)]
        mid = (y0+y1)/2
        rows = []
        for v, lv in cuts(n, abs(y1-y0)):
            row = []
            for u, lu in cuts(m, abs(b(mid)-a(mid))):
                y = lerp(y0+cant[0]*u, y1+cant[1]*u, v)
                x = lerp(a(y), b(y), u)
                row.append((x, y, s.top(x, y)+min(lv, lu)))
            rows.append(row)
        return grid(name, rows, ma, Z)


def eased(rows, n):
    """More stations between those given, on a curve that never swings past them."""
    t = [r[0] for r in rows]
    h = [b-a for a, b in zip(t, t[1:])]
    out, m = [], []
    for c in range(1, len(rows[0])):
        d = [(b[c]-a[c])/k for a, b, k in zip(rows, rows[1:], h)]
        q = [d[0]]+[0 if u*v <= 0 else (k0+k1)*3/((2*k1+k0)/u+(k1+2*k0)/v) for u, v, k0, k1 in zip(d, d[1:], h, h[1:])]+[d[-1]]
        m.append(q)
    for i, k in enumerate(h):
        for j in range(n):
            u = j/n
            a, b, c, d = 2*u**3-3*u*u+1, u**3-2*u*u+u, 3*u*u-2*u**3, u**3-u*u
            out.append((t[i]+u*k,)+tuple(a*rows[i][e+1]+b*k*q[i]+c*rows[i+1][e+1]+d*k*q[i+1] for e, q in enumerate(m)))
    return out+[tuple(rows[-1])]


def hull(name, stations, ma, b=.0, caps=True, soft=0):
    """Rounded boxes along y: (y, width, z low, z high, corner). `soft`: so many stations for each, one smooth skin."""
    if soft:
        rings = [[(x, y, z) for x, z in rect(w, h1-h0, min(r, w*.49, (h1-h0)*.49), 0, (h0+h1)/2, 11)] for y, w, h0, h1, r in eased(stations, soft)]
        return loft(name, rings, ma, b, cap=caps)
    rings = [[(x, y, z) for x, z in rect(w, h1-h0, min(r, w*.49, (h1-h0)*.49), 0, (h0+h1)/2, 5)] for y, w, h0, h1, r in stations]
    return loft(name, rings, ma, b, sm=not b, cap=caps)


def arch(name, y, half, foot, top, wide, thick, ma, lean=0, b=.0016, sweep=(0, 1), n=26, bulge=1.35):
    """A band over the boot, from one rail to the other."""
    rings = []
    for k in range(n+1):
        t = lerp(sweep[0], sweep[1], k/n)*pi
        c, q = cos(t), sin(t)
        x, z = -half*math.copysign(abs(c)**(1/bulge), c), foot+(top-foot)*abs(q)**(1/bulge)
        nx_, nz = -c/half, q/(top-foot)
        l = math.hypot(nx_, nz); nx_, nz = nx_/l, nz/l
        w = wide*(1-.22*q)
        yy = y+lean*(z-foot)
        rings.append([(x+nx_*o, yy+e*w*.5, z+nz*o) for e, o in ((-1, 0), (1, 0), (1, thick*.7), (.72, thick), (-.72, thick), (-1, thick*.7))])
    return loft(name, rings, ma, b, nseg=2)


def lettering(plank, text, x, y, size, ma, tracking=1.2, lift=.0012):
    """Words along a plank, read from its right, lying on the bend of it."""
    ob = text3(text, (0, 0, 0), (1, 0, 0), (0, 1, 0), size, ma, tracking)
    bpy.context.view_layer.update()
    flat = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    vs = [(x-v.co.y, y+v.co.x, plank.top(x-v.co.y, y+v.co.x)+lift) for v in flat.vertices]
    f = [tuple(p.vertices) for p in flat.polygons if p.normal.z > .5]
    bpy.data.objects.remove(ob); bpy.data.meshes.remove(flat)
    return mesh('Stencil | '+text, vs, f, ma, sm=True, fix=False)


SOLE, HIGH = .150, .021       # half the length of a boot, and the top of the pads under it


def binding():
    """One seat for a boot, toes to -Y, about the middle of the sole; z = 0 on the top sheet."""
    disc('Seat | ring', (0, 0, .0022), Z, .0735, .0044, 'dark steel', .0008, 72)
    disc('Seat | turntable', (0, 0, .0062), Z, .0640, .0050, 'machined', .0008, 72)
    for k in range(48):
        a = tau*k/48
        if k % 4 == 0 or 4 < k % 24 < 20:
            box('Seat | mark', (.0688*cos(a), .0688*sin(a), .0046), (.0052 if k % 4 == 0 else .003, .0007, .0005), 'print', 0, Euler((0, 0, a)))
    for k in range(4):
        a = tau*(k+.5)/4
        screw((.034*cos(a), .034*sin(a), .0087), Z, .0068, 'steel')
    # the plate, cut away where nothing bears on it
    out = []
    for x, y in rect(.118, .292, .040, 0, 0, 9):
        out.append((x*(1-.13*ease(.02, .13, y))*(1-.05*math.exp(-(y/.05)**2)), y))
    holes = [rect(.030, .050, .012, s*.026, -.094, 5) for s in SIDES]+[rect(.046, .030, .012, 0, .104, 5)]+[[(.047*cos(tau*k/40), .047*sin(tau*k/40)) for k in range(40)]]
    perforated('Seat | plate', out, holes, lambda x, y: (x, y, .0088), (0, 0, .0064), 'graphite', .0012)
    for y0, y1, w in ((-.143, -.058, .100), (.056, .141, .078)):
        n = 7 if y0 < 0 else 6
        for k in range(n):
            y = lerp(y0, y1, (k+.5)/n)
            hole = abs(y+.094) < .026 or abs(y-.104) < .016
            for s in SIDES if hole else (0,):
                wide = w*(1-.12*ease(.02, .13, y))
                end = abs(y)+(y1-y0)/n*.31-.106
                if end > 0: wide = min(wide, 2*((.019+math.sqrt(max(0, .040**2-end**2)))*(1-.13*ease(.02, .13, y))-.0035))
                x, l = (s*(wide*.5-.0055), .011) if hole else (0, wide)
                box('Seat | pad', (x, y, .0180), (l, (y1-y0)/n*.62, .0058), 'tread', .0014)
    for s in SIDES:
        # rails that carry the clasps and the back
        poly('Seat | rail', [(s*.0555, y, z) for y, z in ((-.074, .0135), (-.058, .034), (-.030, .041), (.040, .041), (.070, .050), (.104, .050), (.122, .034), (.128, .0135))], 'graphite', .0018, (s*.0058, 0, 0))
        poly('Seat | rail inlay', [(s*.0614, y, z) for y, z in ((-.050, .020), (-.043, .032), (-.026, .036), (.036, .036), (.052, .020))], 'ochre', .0005, (s*.0009, 0, 0))
        for y, z in ((-.034, .028), (.026, .028)):
            screw((s*.0624, y, z), (s, 0, 0), .0044, 'steel')
        disc('Seat | hinge', (s*.0626, .086, .034), (s, 0, 0), .0125, .0075, 'machined', .001, 40)
        screw((s*.0668, .086, .034), (s, 0, 0), .0056, 'dark steel')
        disc('Seat | hinge', (s*.0622, -.046, .0275), (s, 0, 0), .0085, .005, 'dark steel', .0008, 32)
        # the hooks that take the lugs in the sole
        for y in (-.034, .050):
            nose('Seat | hook', y-.008, [(s*.050, .0150), (s*.050, .0290), (s*.040, .0310), (s*.036, .0275), (s*.0445, .0245), (s*.0445, .0150)], .016, 'steel', .0008)
    # the cup behind the heel
    rows = []
    for k in range(29):
        a = lerp(-.02, 1.02, k/28)*pi
        r, z = .0575, .052+.012*sin(max(0, min(pi, a)))
        x, y = -r*cos(a), .092+.062*max(0, sin(a))
        d = V((-cos(a), sin(a), 0))
        rows.append([V((x, y, z))+d*o+Z*h for o, h in ((0, -.011), (.0048, -.009), (.0060, 0), (.0048, .009), (0, .011), (-.0012, 0))])
    loft('Seat | heel cup', rows, 'graphite', .0009)
    box('Seat | lock', (0, .1595, .064), (.026, .0075, .019), 'dark steel', .0016)
    box('Seat | lock tell-tale', (0, .1638, .068), (.012, .0012, .0032), 'lamp green', .0004)
    box('Seat | release', (0, .1642, .0590), (.016, .005, .0045), 'ochre', .001)

    with moving('back', (0, .086, .034)):
        # a thin shell behind the calf, drawn in at the ankle; it folds down over the seat for carrying
        skin_ = .0032
        def shell(u, v, o):
            z = lerp(.010, .212, v)
            r = lerp(.0590, .0670, v)
            y = .073-.126*(z-.012)
            t = u*lerp(1.02, 1.12, v)
            return ((r+o)*sin(t), y-.058+(r+o)*cos(t), z)
        def round_loop(ps, r, n=7):
            """The corners of a loop taken off by curves."""
            out = []
            for a_, p_, b_ in zip(ps[-1:]+ps[:-1], ps, ps[1:]+ps[:1]):
                a_, p_, b_ = V((*a_, 0)), V((*p_, 0)), V((*b_, 0))
                u0, u1 = p_+(a_-p_)*min(.48, r/(a_-p_).length), p_+(b_-p_)*min(.48, r/(b_-p_).length)
                for k in range(n+1):
                    q = k/n
                    out.append(tuple((u0*(1-q)**2+p_*2*q*(1-q)+u1*q*q)[:2]))
            return out
        # in (u, 2.4 v), where a step is about as long either way
        S_ = 2.4
        rim_ = round_loop([(-1.0, .0), (1.0, .0), (.70, .95), (1.0, 1.75), (.62, S_), (-.62, S_), (-1.0, 1.75), (-.70, .95)], .42, 12)
        gaps = [round_loop(q, .13) for q in (
            [(-.32, .42), (.32, .42), (.22, .92), (-.22, .92)],
            [(-.24, 1.26), (.24, 1.26), (.40, 1.72), (-.40, 1.72)],
            [(.50, 1.30), (.72, 1.62), (.60, 1.96), (.545, 1.72)], [(-.50, 1.30), (-.545, 1.72), (-.60, 1.96), (-.72, 1.62)])]
        def within(q, loop):
            hit = False
            for (x0, y0), (x1, y1) in zip(loop, loop[1:]+loop[:1]):
                if (y0 > q[1]) != (y1 > q[1]) and q[0] < x0+(q[1]-y0)*(x1-x0)/(y1-y0): hit = not hit
            return hit
        solid = lambda q: within(q, rim_) and not any(within(q, g_) for g_ in gaps)
        from mathutils.geometry import delaunay_2d_cdt
        def dense(loop, d=.05):
            out = []
            for a_, b_ in zip(loop, loop[1:]+loop[:1]):
                n = max(1, round(math.hypot(b_[0]-a_[0], b_[1]-a_[1])/d))
                out += [(lerp(a_[0], b_[0], k/n), lerp(a_[1], b_[1], k/n)) for k in range(n)]
            return out
        flat, ends = [], []
        for loop in [rim_]+gaps:
            loop, i0 = dense(loop), len(flat)
            flat += loop; ends += [(i0+k, i0+(k+1) % len(loop)) for k in range(len(loop))]
        edge_ = list(flat)
        for j in range(31):
            for i in range(27):
                q = (-1+2*(i+.5*(j % 2))/26, S_*j/30)
                if solid(q) and min((q[0]-e[0])**2+(q[1]-e[1])**2 for e in edge_) > .034**2: flat.append(q)
        got = delaunay_2d_cdt([V((x, y)) for x, y in flat], ends, [], 0, 1e-6)
        ps, tris = got[0], [t for t in got[2] if solid(tuple(sum((got[0][k] for k in t), V((0, 0)))/len(t)))]
        n = len(ps)
        vs = [shell(q.x, q.y/S_, skin_) for q in ps]+[shell(q.x, q.y/S_, 0) for q in ps]
        f = [tuple(t[::-1]) for t in tris]+[tuple(n+k for k in t) for t in tris]
        rim = {}
        for t in tris:
            for a, b in zip(t, t[1:]+t[:1]): rim[(a, b)] = 1
        f += [(a, b, b+n, a+n) for a, b in rim if (b, a) not in rim]
        mesh('Back | shell', vs, f, 'fibre', .0009, nseg=2)
        for s in SIDES:
            side('Back | arm', s, .0565, [(-.006, -.010), (.010, -.010), (.030, .026), (.022, .042), (.006, .030)], .0046, 'dark steel', .0012)
        # a pad down the middle of it, and a buckle for the lean
        p = [[V(shell(lerp(-.50, .50, i/10), lerp(.765, .955, j/6), -.0002)) for i in range(11)] for j in range(7)]
        grid('Back | pad', [[q+V((0, -.0045*min(1, 3*min(i, 10-i)/10, 3*min(j, 6-j)/6), 0)) for i, q in enumerate(r)] for j, r in enumerate(p)], 'trim', -Y)
        q = V(shell(0, .455, skin_))
        box('Back | lean block', q+V((0, .003, 0)), (.030, .008, .016), 'machined', .0016, Euler((-.13, 0, 0)))
        box('Back | lean lever', q+V((0, .0085, .004)), (.018, .0040, .026), 'ochre', .0012, Euler((-.13, 0, 0)))

    with moving('clasp', (-.0600, -.046, .0275)):
        # a band over the instep that swings up on one side and latches on the other
        o = V((.0600, .046, -.0275))
        for piece, w, t, lift, ma, sw in (('band', .040, .0050, 0, 'fibre', (0, 1)), ('pad', .046, .0052, -.0053, 'trim', (.10, .90)), ('spine', .014, .0030, .0050, 'ochre', (.16, .62))):
            ob = arch('Clasp | '+piece, 0, .0600+lift, 0, .083+lift, w, t, ma, lean=-.28, sweep=sw)
            ob.location = V((.0600, 0, 0))
        disc('Clasp | eye', (-.0006, 0, 0), X, .0100, .0062, 'dark steel', .001, 32)
        disc('Clasp | eye', (.1206, 0, 0), X, .0088, .0056, 'dark steel', .001, 32)
        box('Clasp | latch', (.1245, -.002, .020), (.0062, .021, .034), 'machined', .0018)
        box('Clasp | catch', (.1284, -.002, .026), (.0030, .012, .014), 'ochre', .0008)
        for k in range(4): box('Clasp | tooth', (.1181+.0002*k, -.007+.0002*k, .042+.0052*k), (.003, .016, .0018), 'steel', .0004)


STANCE = ((-.268, 17), (.262, -7))       # where the two seats are, and how far their toes turn out
BOARD_ = Plank(-.81, -.60, .56, .765, (.298, .252, .290), (.112, .052), .0055, .0118, .0052, split=(.585, .066))
JET, JET_AT = .0165, (.031, .672, .0395)     # the throat of an engine, and where one turns


def nozzle(r, back=.0225):
    """A bell that swings about its own throat, mouth to +Y; the rams that swing it start `back` ahead of that."""
    for k in range(4):
        a = tau*(k+.5)/4
        c, q = cos(a), sin(a)
        cyl('Nozzle | ram', (r*1.24*c, -back, r*1.24*q), (r*1.13*c, .006, r*1.13*q), r*.115, 'dark steel', 0, 12)
        cyl('Nozzle | rod', (r*1.13*c, .005, r*1.13*q), (r*1.07*c, .0165, r*1.07*q), r*.066, 'rod', 0, 10)
        disc('Nozzle | lug', (r*1.045*c, .0170, r*1.045*q), (c, 0, q), r*.13, r*.16, 'steel', 0, 14)
    turn('Nozzle | bell', (0, 0, 0), Y, [(-.006, r*.86), (.004, r*.80), (.012, r*.90), (.026, r*1.12), (.041, r*1.24), (.0425, r*1.21), (.041, r*1.16), (.026, r*1.03), (.012, r*.80), (.004, r*.70), (-.006, r*.72)], 'hot steel', 56)
    turn('Nozzle | throat', (0, 0, 0), Y, [(-.0062, 0), (-.0062, r*.74), (-.0050, r*.74), (-.0050, 0)], 'plume', 40)
    for k in range(3): ring('Nozzle | hoop', (0, .014+.010*k, 0), Y, r*(.965+.085*k), .0009, 'dark steel', 48, 6)
    for k in range(10):
        a = tau*k/10
        cyl('Nozzle | pin', (r*.93*cos(a), .0045, r*.93*sin(a)), (r*1.02*cos(a), .0045, r*1.02*sin(a)), .0014, 'steel', 0, 8)


def board():
    p = BOARD_
    p.build()
    w = p.half
    # what is laid on the carbon: two long wings, a blade across the nose, the tail's guards
    for s in SIDES:
        inner = lambda y: s*lerp(.112, .070, ease(-.36, -.60, y))
        outer = lambda y: s*(w(y)-.0085)
        p.skin('Board | wing', -.655, -.105, lambda y: s*(w(y)*lerp(.74, .42, ease(-.38, -.62, y))), outer, 'shell', cant=(-.035, .030), n=60)
        p.skin('Board | wing', .105, .535, lambda y: s*(w(y)*.74), outer, 'shell', cant=(-.030, -.012), n=50)
        p.skin('Board | flash', -.088, .088, lambda y: s*(w(y)*.76), outer, 'ochre', cant=(.026, -.026), n=20, m=8)
        p.skin('Board | tail guard', .562, .690, lambda y: s*max(p.gap(y)+.010, .066), lambda y: s*(w(y)-.009), 'dark steel', .0014, cant=(-.012, -.020), n=20, m=8)
        for y in (.585, .660):
            x = s*.092
            screw((x, y, p.top(x, y)+.0013), Z, .0042, 'steel')
    p.skin('Board | blade', -.752, -.690, lambda y: -w(y)*.80, lambda y: w(y)*.80, 'ochre', .0011, n=16, m=26)
    p.skin('Board | bridge', -.672, -.480, lambda y: -.020-.05*ease(-.56, -.67, y), lambda y: .020+.05*ease(-.56, -.67, y), 'graphite', .0012, n=30, m=14)
    q = p.top(0, -.795+.018)
    disc('Board | tow eye', (0, -.777, q+.0004), Z, .0078, .0022, 'steel', .0005, 32)
    disc('Board | tow eye', (0, -.777, q+.0016), Z, .0045, .0006, 'void', 0, 24)
    lettering(p, 'PTARMIGAN', 0, -.560, .0165, 'print', 1.2, .00135)
    for s in SIDES:
        lettering(p, 'PT-07', s*.106, .455, .0095, 'stencil', 1.15, .00105)

    # the cell between the feet
    z = p.top(0, 0)
    hull('Cell | tray', [(-.108, .098, z-.002, z+.006, .003), (.108, .098, z-.002, z+.006, .003)], 'dark steel', .0010)
    hull('Cell | case', [(-.100, .058, z+.004, z+.013, .004), (-.093, .076, z+.004, z+.020, .006), (-.074, .086, z+.004, z+.0285, .008), (.074, .086, z+.004, z+.0285, .008), (.093, .076, z+.004, z+.020, .006), (.100, .058, z+.004, z+.013, .004)], 'graphite', .0012, soft=4)
    hull('Cell | lid', [(-.058, .064, z+.0275, z+.0312, .0017), (.030, .064, z+.0275, z+.0312, .0017)], 'shell', .0008)
    for k in range(9): box('Cell | slat', (0, .0395+.0042*k, z+.0292), (.056, .0018, .0034), 'dark steel', .0004, Euler((.5, 0, 0)))
    box('Cell | slat bed', (0, .0563, z+.0277), (.060, .040, .0010), 'void', 0)
    box('Cell | gauge', (-.0215, -.014, z+.0314), (.0050, .062, .0009), 'onyx', .0003)
    for k in range(6): box('Cell | gauge step', (-.0215, -.0390+.0100*k, z+.0320), (.0030, .0078, .0005), 'lamp warm', 0)
    roundline('Cell | grip', [(.021, -.044, z+.030), (.021, -.044, z+.0385), (.021, .016, z+.0385), (.021, .016, z+.030)], .0026, 'dark steel', .008)
    text3('CRYO 2.4', (.002, -.014, z+.0313), (0, 1, 0), (-1, 0, 0), .0072, 'stencil', 1.1)
    for s in SIDES:
        for y in (-.082, .084): screw((s*.0425, y, z+.0058), Z, .0040, 'steel')
        box('Cell | clip', (s*.0455, 0, z+.018), (.0044, .030, .018), 'machined', .0012)
        # lines aft to the engines, past the seat, under saddles
        pts = [(s*.026, .094, z+.010), (s*.034, .125, p.top(.034, .125)+.0060), (s*.080, .165, p.top(.080, .165)+.0052), (s*.0885, .262, p.top(.0885, .262)+.0052), (s*.084, .360, p.top(.084, .360)+.0052), (s*.050, .420, p.top(.05, .42)+.0070), (s*.040, .455, p.top(.04, .455)+.014)]
        roundline('Line | fuel', pts, .0036, 'cable', .040)
        for y in (.200, .325):
            x = s*lerp(.0815, .0880, ease(.165, .262, y)) if y < .262 else s*.0862
            box('Line | saddle', (x, y, p.top(x, y)+.0056), (.017, .011, .0062), 'dark steel', .0014)
            for e in SIDES: screw((x+e*.0061, y, p.top(x, y)+.0086), Z, .0017, 'steel')

    # the engines in their fairing, ahead of the split
    g = lambda y: p.top(0, y)-.002
    hull('Engine | cowl', [(.430, .050, g(.43), g(.43)+.010, .004), (.446, .082, g(.446), g(.446)+.019, .008), (.480, .116, g(.48), g(.48)+.034, .013), (.530, .132, g(.53), g(.53)+.0475, .018), (.590, .132, g(.59), g(.59)+.0520, .020), (.632, .126, g(.632)+.003, g(.632)+.0520, .020), (.642, .118, g(.642)+.007, g(.642)+.0480, .018)], 'shell', .0010, soft=6)
    z1 = g(.56)+.0502
    hull('Engine | hatch', [(.520, .070, z1-.0085, z1-.0015, .003), (.560, .072, z1-.005, z1+.0016, .003), (.606, .072, z1-.004, z1+.0032, .003)], 'graphite', .0009)
    for e in SIDES:
        for y in (.530, .597): screw((e*.0285, y, z1+(-.0008 if y < .55 else .0029)), Z, .0027, 'steel')
        # breathing slots down its flanks, with the vanes in them
        for k in range(6):
            y = .507+.0165*k; w_ = lerp(.124, .132, ease(.50, .54, y))*.5
            box('Engine | slot', (e*(w_-.0006), y, g(y)+.0262), (.0032, .0086, .0165), 'void', .0004, Euler((0, 0, 0)))
            box('Engine | vane', (e*(w_+.0009), y+.0030, g(y)+.0262), (.0044, .0014, .0172), 'dark steel', .0004, Euler((0, 0, e*.42)))
        box('Engine | tail light', (e*.0525, .6385, g(.638)+.041), (.0085, .0050, .0052), 'lamp red', .0010)
    hull('Engine | bulkhead', [(.6405, .112, g(.64)+.009, g(.64)+.0465, .017), (.6470, .112, g(.64)+.009, g(.64)+.0465, .017)], 'dark steel', .0009)
    text3('HOT', (0, .5475, z1+.0009), (-1, 0, 0), (0, -1, 0), .0085, 'ochre', 1.3)
    for s in SIDES:
        x, y, z = s*JET_AT[0], JET_AT[1], JET_AT[2]
        turn('Engine | gimbal', (x, .647, z), Y, [(0, JET*1.34), (.0085, JET*1.30), (.0125, JET*1.16), (.0125, JET*1.00), (0, JET*1.00)], 'dark steel', 48)
    with moving('nozzle', (JET_AT[0], JET_AT[1], JET_AT[2]), Euler((-.20, 0, 0))):
        nozzle(JET)


SKI = Plank(-1.02, -.80, .66, .77, (.136, .100, .124), (.125, .024), .0060, .0135, .0055, waist_at=.02, round_=(2.2, 2.0, 5.0, 3.0))


def ski():
    p = SKI
    p.build(name='Ski')
    w = p.half
    p.skin('Ski | shovel', -.985, -.800, lambda y: -w(y)*.78, lambda y: w(y)*.78, 'ochre', .0010, n=26, m=16)
    p.skin('Ski | deck', -.770, -.235, lambda y: -w(y)*.80, lambda y: w(y)*.80, 'shell', .0010, cant=(.03, .05), n=60, m=18)
    p.skin('Ski | deck', .345, .640, lambda y: -w(y)*.80, lambda y: w(y)*.80, 'shell', .0010, cant=(.05, .03), n=40, m=18)
    p.skin('Ski | tail', .660, .735, lambda y: -w(y)*.74, lambda y: w(y)*.74, 'ochre', .0010, cant=(.03, 0), n=14, m=14)
    lettering(p, 'PTARMIGAN', 0, -.520, .020, 'stencil', 1.25, .00115)
    z = p.top(0, 0)
    hull('Ski | riser', [(-.215, .056, z-.001, z+.005, .002), (-.200, .070, z-.001, z+.0125, .004), (.290, .070, z-.001, z+.0125, .004), (.318, .056, z-.001, z+.005, .002)], 'dark steel', .0010)
    z += .0125
    for y in (-.183, -.128, .150, .215, .270):
        for s in SIDES: screw((s*.0255, y, z), Z, .0042, 'steel')
    # toe: two jaws on a sprung block
    hull('Toe | block', [(-.205, .036, z, z+.012, .004), (-.192, .058, z, z+.026, .008), (-.150, .062, z, z+.032, .009), (-.138, .050, z, z+.026, .008)], 'graphite', .0011)
    hull('Toe | cap', [(-.196, .030, z+.024, z+.0285, .002), (-.152, .040, z+.030, z+.0350, .002)], 'ochre', .0008)
    disc('Toe | dial', (0, -.2045, z+.0075), -Y, .0048, .004, 'machined', .0006, 24)
    for s in SIDES:
        deck('Toe | jaw', z+.0135, [(s*.018, -.150), (s*.034, -.146), (s*.048, -.118), (s*.0535, -.092), (s*.0465, -.090), (s*.040, -.108), (s*.026, -.128), (s*.018, -.130)], .0135, 'machined', .0016)
        cyl('Toe | roller', (s*.0470, -.0935, z+.0125), (s*.0470, -.0935, z+.0285), .0058, 'steel', .0008, 28)
    for k in range(6): box('Toe | pad', (0, -.116+.0125*k, z+.0022), (.058, .0074, .0044), 'tread', .0011)
    # heel: a cup that drops over the boot, its lever, and one engine behind
    hull('Heel | track', [(.128, .046, z, z+.007, .002), (.300, .046, z, z+.007, .002)], 'steel', .0008)
    for k in range(6): box('Heel | pad', (0, .072+.0125*k, z+.0022), (.052, .0074, .0044), 'tread', .0011)
    hull('Heel | body', [(.158, .046, z+.006, z+.030, .006), (.176, .062, z+.006, z+.050, .012), (.214, .066, z+.006, z+.056, .015), (.262, .060, z+.007, z+.049, .015), (.279, .052, z+.009, z+.042, .013)], 'graphite', .0012, soft=6)
    nose('Heel | cup', .148, [(-.034, z+.024), (-.034, z+.040), (-.022, z+.051), (.022, z+.051), (.034, z+.040), (.034, z+.024), (.024, z+.021), (-.024, z+.021)], .016, 'machined', .0022)
    q = [(.166, z+.054), (.198, z+.066), (.236, z+.068), (.262, z+.060), (.262, z+.0565), (.236, z+.0635), (.200, z+.0615), (.170, z+.049)]
    poly('Heel | lever', [(-.013, y, h) for y, h in q], 'ochre', .0013, (.026, 0, 0))
    for s in SIDES:
        disc('Heel | pivot', (s*.0335, .206, z+.036), (s, 0, 0), .0085, .004, 'machined', .0009, 32)
        for k in range(4): box('Heel | slot', (s*.0315, .230+.010*k, z+.028), (.0040, .0050, .0135), 'void', .0004)
    box('Heel | tell-tale', (0, .1640, z+.0530), (.010, .003, .0024), 'lamp green', .0004)
    turn('Heel | gimbal', (0, .2785, z+.0258), Y, [(0, .0166), (.0062, .0160), (.0085, .0145), (.0085, .0125), (0, .0125)], 'dark steel', 44)
    p.half
    global SKI_JET
    SKI_JET = (0, .2925, z+.0258)
    with group('ski nozzle', SKI_JET, Euler((.10, 0, 0))):
        nozzle(.0125, .0115)


def pole():
    """Point at the origin, up +Z."""
    turn('Pole | point', (0, 0, 0), Z, [(0, .0004), (.010, .0030), (.016, .0036), (.030, .0040), (.034, .0062), (.060, .0070), (.060, 0)], 'steel', 28)
    turn('Pole | shaft', (0, 0, 0), Z, [(.058, .0062), (.300, .0070), (.700, .0082), (.930, .0088), (.930, 0), (.058, 0)], 'fibre', 32)
    for z, h, r, m in ((.150, .040, .0072, 'ochre'), (.196, .004, .0073, 'print'), (.690, .030, .0098, 'dark steel'), (.722, .012, .0104, 'ochre')):
        turn('Pole | collar', (0, 0, z), Z, [(0, r-.0012), (.0008, r), (h-.0008, r), (h, r-.0012)], m, 36)
    text3('PT-07 / 118', (0, -.0083, .585), (0, 0, 1), (1, 0, 0), .0078, 'print', 1.15)
    # the basket: a dished ring on five webs
    turn('Pole | hub', (0, 0, .052), Z, [(0, .0068), (0, .0105), (.013, .0100), (.018, .0074)], 'graphite', 32)
    turn('Pole | basket', (0, 0, .060), Z, [(-.0035, .0445), (0, .0480), (.0040, .0490), (.0062, .0472), (.0030, .0440), (-.0012, .0420)], 'graphite', 72)
    for k in range(5):
        a = tau*k/5
        u, t = V((cos(a), sin(a), 0)), V((-sin(a), cos(a), 0))
        loft('Pole | web', [[u*r+t*(e*w_)+Z*(h+o) for e, o in ((-1, 0), (1, 0), (.7, .0032), (-.7, .0032))] for r, w_, h in ((.0085, .0062, .0570), (.022, .0036, .0565), (.034, .0036, .0572), (.0440, .0070, .0586))], 'graphite', .0006)
    # the grip: fingers in front, a palm rest on top
    rings = []
    for k in range(61):
        v = k/60; z = .925+.150*v
        fingers = .0011*cos(v*tau*4.1)*ease(.06, .18, v)*(1-ease(.80, .92, v))
        a, b = lerp(.0128, .0150, ease(.1, .9, v)), lerp(.0140, .0182, ease(.0, .8, v))
        if v < .06: a, b = a*lerp(.86, 1, v/.06), b*lerp(.86, 1, v/.06)
        cy = lerp(-.004, .003, v)
        rings.append([(a*math.copysign(abs(cos(t))**.88, cos(t)), cy+(b+(fingers if sin(t) < 0 else 0))*math.copysign(abs(sin(t))**.88, sin(t)), z+.012*v*sin(t)*.6) for t in (tau*j/32 for j in range(32))])
    loft('Grip | body', rings, 'rubber', sm=True)
    rings = []
    for k in range(17):
        v = k/16*pi/2; q = cos(v)**.7
        rings.append([(.0185*q*cos(t), .004+.0245*q*sin(t), 1.0745+.0165*sin(v)+.0043*q*sin(t)) for t in (tau*j/36 for j in range(36))])
    rings.insert(0, [(x*.86, .004+(y-.004)*.86, z-.0032) for x, y, z in rings[0]])
    loft('Grip | rest', rings, 'graphite', sm=True)
    box('Grip | release', (0, .0235, 1.0660), (.0130, .0085, .0110), 'ochre', .0016)
    # a strap from under the rest, round the wrist
    rows = []
    for k in range(49):
        a = tau*k/48
        c = V((.004*sin(2*a), .0225+.0410*(1-cos(a)), 1.048-.052*sin(a)-.034*(1-cos(a))))
        d = V((0, .041*sin(a), -.052*cos(a)-.034*sin(a))).normalized()
        n_ = X.cross(d)
        w_ = .0115
        rows.append([c+X*(e*w_)+n_*o for e, o in ((-1, -.0009), (1, -.0009), (1, .0009), (-1, .0009))])
    loft('Grip | strap', rows[:-1], 'webbing', .0004, loop=True)
    box('Grip | buckle', (0, .1035, .985), (.028, .0038, .017), 'dark steel', .0010, Euler((.15, 0, 0)))


def seat(k):
    y, turn_ = STANCE[k]
    return Matrix.Translation((0, y, BOARD_.top(0, y)-.0004)) @ Matrix.Rotation(rad(turn_)+pi/2, 4, 'Z')


APART = dict(ski=(1.6, 0, 0), pole=(2.6, 0, 0))


def build():
    with moving('board'): board()
    m = seat(0)
    with moving('binding', m.translation, m.to_euler()): binding()
    with moving('ski', APART['ski']): ski()
    with moving('pole', APART['pole']): pole()
    bpy.context.view_layer.update()


def extra(pivots):
    """The second of what the board has two of: (part, frame)."""
    a, b = seat(0), seat(1)
    out = [(k, b @ a.inverted() @ pivots[k].matrix_world) for k in ('binding', 'back', 'clasp')]
    m = pivots['nozzle'].matrix_world.copy()
    m.translation.x *= -1
    return out+[('nozzle', m)]


def points():
    """Where the flames start, each about the piece it is on: place and way out."""
    return dict(boardJet=[[JET_AT[0], JET_AT[1], JET_AT[2]], [0, 1, 0]], skiJet=[list(SKI_JET), [0, cos(.10), sin(.10)]], sole=HIGH)


def paints():
    """Finishes the car's palette does not have."""
    for k, h, m, r in (('hot steel', '62564c', .95, .36), ('burnt', '221e1c', .5, .6), ('plume', '3c474f', 0, .7), ('cable', '4a4b4d', .7, .46), ('fibre', '1c2022', .1, .42), ('machined', 'b4b8b9', .9, .28), ('trim', '303132', 0, .7), ('webbing', 'a4642a', 0, .84), ('lamp green', '3cff7a', 0, .3)):
        mat(k, h, m, r, glow=4 if k.startswith('lamp') else 0)


if __name__ == '__main__' and '--' in sys.argv and Path(sys.argv[sys.argv.index('-P')+1]).name == 'slope.py':
    import palette
    palette.install()
    paints()
    build()
    pivots = {o['pivot']: o for o in SC.objects if 'pivot' in o}
    parts = {k: [o for o in SC.objects if o.get('part') == k] for k in pivots}
    for k, m in extra(pivots):
        inv = m @ pivots[k].matrix_world.inverted()
        for o in parts[k]:
            c = o.copy(); SC.collection.objects.link(c); c.parent = None; c.matrix_world = inv @ o.matrix_world
    print('objects', len(bpy.data.objects), {k: sum(len(o.data.polygons) for o in v if o.type == 'MESH') for k, v in parts.items()}, flush=True)
    args = sys.argv[sys.argv.index('--')+1:]
    opt = lambda k, d: args[args.index(k)+1] if k in args else d
    import stage
    stage.SHOTS.update({
        'board': ((-1.35, -1.25, .85), (0, -.02, .03), 58, 1.7), 'above': ((-.02, -.02, 2.6), (0, -.02, 0), 58, 2.1),
        'engine': ((-.42, 1.18, .34), (0, .62, .03), 62, 1.6), 'seat': ((-.52, -.68, .36), (0, -.25, .07), 58, 1.6), 'cell': ((-.30, .34, .33), (0, .03, .02), 58, 1.6),
        'skis': ((.75, -1.35, .75), (1.62, -.10, .03), 50, 1.7), 'heel': ((1.32, .62, .26), (1.6, .15, .05), 62, 1.6), 'pole': ((2.0, -1.5, .9), (2.6, 0, .55), 42, .8), 'grip': ((2.34, -.18, 1.18), (2.6, .03, 1.02), 60, 1.2)})
    out = Path(opt('--out', str(ROOT/'test-results/rover/slope'))); out.mkdir(parents=True, exist_ok=True)
    stage.shoot([a for a in args if a in stage.SHOTS], out, int(opt('--samples', 48)), int(opt('--width', 1500)))
