"""HALCYON lower hull. Beam, distance aft and height, in design metres."""
from functools import lru_cache
from math import ceil, cos, sin, radians
from mathutils import Vector

from .landing_train import clipped, cylinder, spindle
from .isobath import (P, blend, mesh, box, rod, line, skin, stencil, cover,
                      ablator, carbon, graph, gunmetal, ti, bronze, main, tile,
                      seal, optic, lamp, ochre, ink, warm)


@lru_cache(maxsize=16384)
def height(x, y):
    """Project onto the two ruled panels from keel to lower chine. Aft of
    station 8.5 the two ends of each rib have different longitudinal sweep."""
    station = y
    for _ in range(5 if y > 8.5 else 1):
        a, b = P(1, station, 11), P(1, station, 10)
        if x > b.x:
            a, b = b, P(1, station, 9)
        v = a.lerp(b, (x-a.x)/(b.x-a.x))
        station += y-v.y
    return v.z


def band(name, s, rows, material, depth=.065, bevel=.036, tone=.5):
    """Stations (aft, inner, outer). Keep the returns embedded in the
    changing camber, with a folded edge and a broad face between them."""
    vs = []
    for (a,l0,r0),(b,l1,r1) in zip(rows, rows[1:]):
        n = max(1, ceil((b-a)/.45))
        for k in range(1 if vs else 0, n+1):
            t = k/n
            y, l, r = blend(a,b,t), blend(l0,l1,t), blend(r0,r1,t)
            lip = min(bevel, (r-l)*.2)
            for x, h in [(l,-.012), (l,depth-lip), (l+lip,depth),
                         (blend(l,r,.5),depth), (r-lip,depth), (r,depth-lip), (r,-.012)]:
                vs.append((x*s, y, height(abs(x),y)-h))
    fs = [(i,i+7,i+8,i+1)[::s] for i in range(len(vs)-7) if i%7<6]
    fs.extend([tuple(range(7))[::s], tuple(range(len(vs)-1,len(vs)-8,-1))[::s]])
    ob = mesh(name, vs, fs, material)
    if tone != .5:
        attr = ob.data.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
        for c in attr.data:
            c.color = (tone,0,0,1)


def plate(name, x, y, width, length, z, material, cut=.15, thick=.065):
    """Clipped flat cover, with the working surface facing down."""
    a, b = width*.5, length*.5
    k = min(cut,a*.85,b*.85)
    pts = [(-a+k,-b),(a-k,-b),(a,-b+k),(a,b-k),(a-k,b),(-a+k,b),(-a,b-k),(-a,-b+k)]
    skin(name, [(x+i,y+j,z) for i,j in pts], material, (0,0,-1), thick, min(.024,thick*.32))


def socket(x, y, z, r=.041):
    """Countersunk keeper and a dark hex socket, facing the deck."""
    spindle('Quarter turn', (x,y,z), (x,y,z-1),
            [(-.006,r,seal), (.004,r,seal), (.005,.76*r,ti), (.009,.62*r,ti)], 12)
    cylinder('Socket', (x,y,z-.008), (x,y,z-.011), .29*r, carbon, 6)


def marking(text, x, y, depth, size, along=False, pigment=ink):
    """Paint text on the camber, `depth` below the hull. It reads across to
    +x, or aft along the ship and centred on x. Design space is mirrored, so
    the lettering is laid out facing the hull and turned over."""
    ob = stencil(text,(0,0,0),(1,0,0),(0,1,0),(0,0,-1),size,pigment,.024)
    for vertex in ob.data.vertices:
        a, b, _ = vertex.co
        u, v = (x+size*.35-b, y+a) if along else (x+a, y+b)
        vertex.co = (u,v,height(abs(u),v)-depth-.004)


def skirt(x, y, w, length, cut, z, flare, m):
    """Blend a flat mounting flange into the two sloping hull sheets.
    Three sections give it a change of rake, then a short bevel at the lip.
    Subdivide the long edges for the contact shadow under the joint.
    """
    rings = []
    for t, rise in ((1, 1), (.84, .63), (.10, .09), (0, 0)):
        a = t * flare
        points = clipped(w+2*a, length+2*a, cut+.56*a)
        ring = []
        for p,q in zip(points, points[1:]+points[:1]):
            for i in range(6):
                u, v = x + blend(p[0], q[0], i/6), y + blend(p[1], q[1], i/6)
                ring.append((u, v, blend(z, max(height(abs(u),v)+.068, z+.12), rise)))
        rings.append(ring)
    n = len(rings[0])
    faces = [(a+j, a+n+j, a+n+(j+1)%n, a+(j+1)%n)
             for a in range(0, 3*n, n) for j in range(n)]
    mesh('Socket fairing', sum(rings, []), faces, m)


def survey_head():
    # The mapper sits in a bolted bearing below a conformal, octagonal
    # pressure flange. Lens hoods, not glass, are the lowest point.
    cy = -1.42
    skirt(0,cy,3.55,4.46,.79,-1.439,.40,main)
    plate('Survey pallet',0,cy,3.63,4.53,-1.455,gunmetal,.81,.079)
    plate('Seal bed',0,cy,3.51,4.41,-1.471,seal,.76)
    plate('Instrument mounting',0,cy,3.36,4.27,-1.498,graph,.73)
    def ring(x, dy, profile, m, n=72, start=0, span=360):
        # Open annuli leave the optical paths clear, including the bore
        # inside each sunshade. Profile runs from outside to inside.
        vs = [(x+r*cos(a), cy+dy+r*sin(a), z)
              for i in range(n+1) for a in [radians(start+span*i/n)] for r,z in profile]
        w = len(profile)
        mesh('Gimbal', vs, [(i,i+1,i+w+1,i+w) for i in range(n*w) if i%w != w-1], m)
    ring(0,0, [(1.57,-1.48),(1.54,-1.54),(1.49,-1.588),(1.25,-1.588),(1.22,-1.498)], carbon)
    for i in range(8):
        a = 45*i
        ring(0,0, [(1.556,-1.524),(1.488,-1.602),(1.35,-1.609),(1.331,-1.577)],
             gunmetal if i%2 else graph, 12, a+1, 43)
        ring(0,0, [(1.345,-1.603),(1.31,-1.61),(1.295,-1.578)], ti, 12, a+2, 41)
        for t in (a+6,a+39):
            socket(1.42*cos(radians(t)), cy+1.42*sin(radians(t)), -1.605)
    ring(0,0, [(1.254,-1.495),(1.24,-1.565),(1.195,-1.602),(1.153,-1.60),(1.104,-1.50)], bronze)
    ring(0,0, [(1.18,-1.605),(1.147,-1.618),(1.02,-1.550),(1.01,-1.49)], gunmetal)
    cylinder('Lens carrier',(0,cy,-1.486),(0,cy,-1.537),1.08,seal,72)
    for x,dy,r in [(-.307,.06,.616),(.492,-.324,.335),(.54,.363,.238)]:
        def barrel(path, mat):
            ring(x,dy,[(r*u,-1.535-r*v) for u,v in path],mat,48)
        barrel([(1,0),(.977,.086),(.87,.147),(.81,.148)],ti)
        barrel([(.89,.128),(.856,.21),(.79,.247),(.713,.247),(.64,.082),(.63,.0)],carbon)
        barrel([(.846,.221),(.827,.239),(.801,.239)],bronze)
        barrel([(.713,.24),(.696,.23),(.696,.185)],gunmetal)
        # Convex objective, recessed behind the retaining ring.
        barrel([(.68,.038),(.59,.072),(.43,.099),(.21,.114),(.0001,.12)],optic)
    for s in (-1,1):
        for end in (-1,1):
            y = cy + end*1.831
            plate('Clamp',s*.655,y,.65,.267,-1.543,gunmetal,.073,.064)
            plate('Shielded lamp',s*.655,y,.416,.171,-1.56,carbon,.041,.039)
            box('Sensor marker',(s*.655,y,-1.564),(.246,.031,.013),lamp,.005)
            socket(s*.916,y,-1.544,.029)
            for i in range(3):
                box('Clamp witness',(s*(.164+i*.05),y,-1.501),(.021,.12,.012),ochre,.004)
        for j in range(3):
            y = cy + (j-1)*.86
            plate('Latch seat',s*1.596,y,.113,.36,-1.522,carbon,.026,.037)
            socket(s*1.596,y,-1.522,.036)
    stencil('07    /    NADIR',(-.34,cy+2.003,-1.503),(1,0,0),(0,1,0),(0,0,-1),.093,ink)


def lift_bay(x, y, z):
    # Covers run laterally .74 m. The outer bolsters are hollow rails:
    # allow the .2475 m-deep stiffeners to travel behind their faces.
    skirt(x,y,3.35,2.50,.39,z-.089,.43,graph)
    plate('Lift saddle',x,y,3.38,2.52,z-.094,carbon,.38,.35)
    plate('Throat seat',x,y,1.69,2.03,z-.104,seal,.12)
    for sign in (-1,1):
        bx = x+sign*1.17
        plate('Shutter track',bx,y,.79,2.14,z-.289,seal,.12,.038)
        # Bevelled return along the outboard edge, behind the track bed.
        skin('Rolled slide edge',[(x+sign*u,y+v,z-h) for u,v,h in [
            (1.51,-.89,.284),(1.51,.89,.284),(1.68,.78,.08),(1.68,-.78,.08)]],
             gunmetal,(sign,0,-1),.024,.008)
        plate('Slide shield',bx,y,.64,1.94,z-.315,gunmetal,.14,.037)
        plate('Slide race',bx,y,.428,1.67,z-.326,carbon,.103,.025)
        plate('Wear block',bx,y+.045,.33,1.38,z-.34,graph,.097,.022)
        for side in (-1,1):
            box('Guide rail',(bx+sign*side*.241,y,z-.331),(.036,1.302,.041),ti,.008)
        for i in range(5):
            u = y+.145+i*.088
            plate('Pressure relief',bx,u,.222,.046,z-.349,seal,.019,.016)
            box('Bleed vane',(bx,u+.014,z-.352),(.203,.018,.012),gunmetal,.004)
        for end in (-1,1):
            socket(bx,y+end*.882,z-.317)
            ex,ey = x+sign*.44,y+end*1.087
            box('Slide end stop',(ex,ey,z-.161),(.83,.19,.25),graph,.038)
            plate('End bearing',ex,ey,.59,.131,z-.298,gunmetal,.043,.039)
            for dx in (-.211,.211):
                socket(ex+dx,ey,z-.298,.03)
        for j in range(3):
            box('Release index',(bx+.067*(j-1),y-.513,z-.343),(.041,.122,.009),ochre,.004)
    box('Well light',(x,y+1.09,z-.30),(.239,.033,.016),warm,.007)


def landing_bay(x, y, z):
    # Hinges sit outside the pad. The narrow fixed rails leave the entire
    # span between the leaves free as the drag braces come down.
    skirt(x,y,2.25,3.48,.29,z+.053,.26,graph)
    plate('Gear recess',x,y,2.26,3.49,z+.048,seal,.27,.39)
    for s in (-1,1):
        bx = x+s*1.015
        plate('Trunnion fairing',bx,y,.295,3.17,z-.053,gunmetal,.11,.21)
        for dy in (-1.04,.98):
            rod('Door hinge',(bx,y+dy-.19,z-.043),(bx,y+dy+.19,z-.043),.069,ti,12)
        for dy in (-1.564,1.564):
            box('Bay stop',(x+.426*s,y+dy,z+.015),(.81,.17,.15),graph,.025)
            box('Bay index',(x+.19*s,y+dy,z-.071),(.29,.089,.027),ochre,.009)


def build():
    survey_head()
    landing_bay(0,-7.72,-1.285)
    for s in (-1,1):
        landing_bay(s*6.15,9.58,-1.135)
        lift_bay(s*4.05,-4.75,-1.13)
        lift_bay(s*5.95,5.83,-1.01)
        forebody(s)
        aftbody(s)
        marking('HX-2291',s*3.18,-9.86,.052,.46,True)
        marking('LIFT DUCT',3.84 if s>0 else -4.96,2.17,.071,.190)
        marking('KEEP CLEAR',3.84 if s>0 else -4.96,1.99,.071,.120)
        marking('JACK 12 T',s*1.88,7.72,.168,.150,True,seal)
        marking('HOT VENT',s*7.42,10.2,.127,.13,True,seal)

def forebody(s):
    # The broken line of the skid continues past the nose wheel, opens around
    # the mapping pallet, and narrows again at the pressure-bay bulkhead.
    band('Prow guard',s,[(-18.12,.025,.40),(-16.48,.026,1.34),(-14.53,.026,1.49),
                         (-13.72,.026,.81)],ablator,.042,.022,.67)
    band('Prow fillet',s,[(-17.48,.683,.82),(-15.89,1.44,1.70),(-12.98,1.74,2.14),
                          (-10.21,1.82,2.24),(-9.57,1.84,2.03)],gunmetal,.082)
    band('Fore service panel',s,[(-13.55,.026,.74),(-12.58,.026,1.38),(-10.16,.026,1.43),
                                (-9.58,.026,.92)],graph,.071,.032,.33)
    band('Nose key',s,[(-12.18,.12,.87),(-11.82,.12,1.05),(-10.42,.12,1.05),
                       (-10.17,.12,.85)],carbon,.103)
    for y in (-11.81,-11.54,-11.27,-11.0):
        line('Nose louvre',[(s*x,y+.23*x,height(x,y+.23*x)-.112) for x in (.28,.94)],.043,gunmetal)
    # Long diagonal leading-edge joints leave broad, unbroken heat shields.
    band('Fore chine tile',s,[(-13.6,2.30,2.57),(-10.72,2.45,3.98),
                              (-7.16,2.65,4.97),(-6.34,3.69,5.02)],ablator,.052,.026,.78)
    band('Inboard runner',s,[(-9.42,1.31,1.96),(-7.74,1.34,2.23),
                             (-5.85,1.65,2.29),(-3.78,1.92,2.30)],gunmetal,.103)
    band('Runner sole',s,[(-9.24,1.43,1.66),(-7.67,1.47,1.87),
                          (-5.85,1.76,2.01),(-4.64,1.94,2.08)],carbon,.146)
    band('Forward landing shield',s,[(-5.84,.025,1.46),(-4.61,.025,1.60),(-3.85,.025,1.11)],
         ablator,.097,.045,.67)
    band('Lift trunk',s,[(-3.45,2.53,5.28),(-2.01,2.78,5.59),(.72,3.03,5.93),
                         (3.25,4.31,6.26),(4.34,4.81,6.68)],main,.071,.032,.41)
    # Break the long pressure fairing at the trunk service openings,
    # keeping a broad, quiet face between the spar and the optic rail.
    for y,x,w,d in [(-2.93,2.90,1.56,1.22),(-1.64,3.07,1.49,2.18),(.61,3.34,1.44,.80)]:
        band('Splitter',s,[(y,x,x+w-.21),(y+.21,x+.032,x+w),
             (y+d-.19,x+.15*d,x+w+.14*d),(y+d,x+.19+.15*d,x+w+.14*d)],tile,.105,.018)
        for u in (x+.13,x+w-.34):
            socket(s*u,y+.165,height(u,y+.165)-.109,.035)
    for j in range(7):
        y = -2.74+j*.116
        x = 3.28+j*.019
        band('Purge slot',s,[(y,x,x+.77),(y+.085,x+.03,x+.8)],seal,.12,.01)
        band('Purge lip',s,[(y+.061,x+.018,x+.78),(y+.091,x+.03,x+.80)],gunmetal,.139,.009)
    band('Spar flange',s,[(-3.29,4.70,5.02),(.58,5.21,5.73),(4.23,5.81,6.35)],gunmetal,.122)
    band('Erosion guard',s,[(-3.01,4.79,4.92),(.49,5.29,5.52),(4.03,5.91,6.13)],ablator,.154,.019,.79)
    band('Spar index',s,[(2.92,5.69,6.14),(3.36,5.76,6.21)],ochre,.162,.014)
    # Bottom of the wing glove. Flush segmented guards over the bearing.
    band('Sweep shield',s,[(-5.94,5.54,5.78),(-2.53,5.79,7.23),(1.72,6.44,8.26),
                           (4.38,6.96,8.49),(6.72,7.81,8.12)],ablator,.058,.031,.69)
    def race(a,r,d):
        x,y = 8.15+r*cos(radians(a)),3.1+r*sin(radians(a))
        return (s*x,y,height(x,y)-d)
    for i in range(5):
        a = 119+i*25
        path = [race(a+j*4,1.53,.129) for j in range(7)]
        path += [race(a+j*4,1.11,.129) for j in reversed(range(7))]
        # Individual quads follow the slope of the glove without bridging it.
        for j in range(6):
            skin('Race guard',[path[j],path[j+1],path[-2-j],path[-1-j]],
                 graph if i%2 else gunmetal,(0,0,-1),.098,.009)
        line('Arc seal',[race(a+j*4,1.18,.136) for j in range(7)],.022,carbon)
        for angle in (a+3,a+21):
            socket(*race(angle,1.39,.133),.046)
    band('Optical longeron',s,[(-3.55,1.95,2.36),(-.32,1.96,2.77),(1.26,1.73,2.88),
                               (3.86,1.94,3.05),(4.47,2.58,3.09)],carbon,.116)
    band('Longeron cap',s,[(-3.23,2.02,2.19),(-.55,2.07,2.37),(2.05,1.9,2.28),
                           (4.0,2.27,2.53)],ti,.136,.019)


def aftbody(s):
    # Two differently sized belly access leaves, service spine, and a
    # protected channel carrying the coolant lines into each drive.
    for a,b,lo,hi,tone in [(.99,4.19,1.11,1.63,.69),(4.33,9.78,1.62,1.34,.34),
                           (9.94,13.96,1.34,.57,.60)]:
        band('Keel leaf',s,[(a,.034,lo-.27),(a+.32,.034,lo),(b-.38,.034,hi),
                            (b,.034,hi-.24)],ablator,.099,.042,tone)
    band('Keel spline',s,[(1.31,.068,.186),(4.3,.068,.35),(10,.068,.35),
                          (13.26,.068,.17)],carbon,.147)
    for a,b in [(1.82,3.78),(4.84,9.48),(10.23,12.37)]:
        band('Closure strip',s,[(a,.112,.171),(b,.112,.171)],gunmetal,.168,.012)
    for y,size in [(1.94,.94),(6.65,.80),(10.82,.64)]:
        z = height(.89,y)-.121
        cover(Vector((s*.89,y,z)),(0,1,0),(1,0,0),(0,0,-1),size)
    # Keel access leaves. Offset the mating line from the cooler clamps.
    for y,x,w in [(3.67,1.31,.57),(5.10,1.43,.82),(8.64,1.27,1.31),(9.46,1.23,.23)]:
        band('Keel rebate',s,[(y-w*.5,.436,x-.12),(y-w*.5+.09,.356,x),
             (y+w*.5-.09,.356,x),(y+w*.5,.436,x-.12)],carbon,.12,.016)
        band('Keel insert',s,[(y-w*.5+.035,.466,x-.134),(y-w*.5+.11,.39,x-.036),
             (y+w*.5-.11,.39,x-.036),(y+w*.5-.035,.466,x-.134)],main,.143,.019)
        for u in (.488,x-.171):
            socket(s*u,y,height(u,y)-.145)
    band('Coolant trough',s,[(3.26,3.27,3.94),(4.84,2.02,4.13),(9.46,1.75,4.98),
                             (12.36,1.42,4.68),(14.38,1.18,3.38)],seal,.072)
    band('Load runner',s,[(4.72,1.83,2.76),(7.13,1.69,2.79),(10.88,1.55,2.51),
                          (14.17,.92,1.64)],graph,.168,.068,.77)
    band('Runner strip',s,[(4.94,2.37,2.59),(7.08,2.24,2.60),(10.79,2.07,2.32),
                           (13.62,1.47,1.64)],gunmetal,.205)
    for dx,r,m in [(0,.068,ti),(.24,.09,gunmetal),(.46,.052,bronze)]:
        pts = [(s*(x+dx),y,height(x+dx,y)-.17) for x,y in
               [(3.40,4.06),(3.03,4.98),(3.05,7.54),(3.43,8.24),
                (3.43,10.64),(3.12,11.44),(2.33,13.78)]]
        line('Thermal return',pts,r,m)
        for i,j in [(1,2),(3,4),(5,6)]:
            p,q = Vector(pts[i]),Vector(pts[j])
            # Seat each expansion joint on the actual run, including the
            # out-of-plane bend past the trailing leg.
            a = p.lerp(q,.36 if i != 5 else .50)
            spindle('Line union',a,q,[(0,r,carbon),(.015,r+.023,carbon),
                    (.043,r+.023,ti),(.051,r+.014,gunmetal),(.168,r+.014,graph),
                    (.176,r+.023,ti),(.202,r+.023,ti),(.218,r,carbon)],16)
    # Terminate all three lines inside a bolted manifold at each bulkhead.
    for y,x in [(4.08,3.63),(13.77,2.56)]:
        band('Return manifold',s,[(y-.34,x-.38,x+.38),(y-.19,x-.53,x+.53),
             (y+.19,x-.53,x+.53),(y+.34,x-.38,x+.38)],gunmetal,.322,.054)
        band('Coupler cap',s,[(y-.19,x-.32,x+.32),(y+.19,x-.32,x+.32)],graph,.358,.022)
        for u in (x-.404,x+.404):
            z = height(u,y)
            rod('Manifold stud',(s*u,y,z-.30),(s*u,y,z-.356),.059,ti,6)
    for y,x,w in [(4.97,3.25,.51),(7.15,3.25,.24),(8.32,3.65,.72),
                  (9.13,3.65,.65),(11.45,3.33,.36),(13.28,2.72,.55)]:
        a,b = y-w*.5,y+w*.5
        band('Line bridge',s,[(a,x-.428,x+.435),(a+.09,x-.584,x+.592),
             (b-.09,x-.584,x+.592),(b,x-.428,x+.435)],graph,.297,.056,.66)
        band('Keeper',s,[(a+.058,x-.371,x+.362),(b-.058,x-.37,x+.362)],gunmetal,.317,.018)
        for u in (x-.475,x+.475):
            socket(s*u,y,height(u,y)-.30,.052)
        if w>.5:
            for h in (-.072,.072):
                band('Forged stiffener',s,[(y+h-.029,x-.29,x+.29),(y+h+.029,x-.29,x+.29)],ti,.333,.012)
    band('Gear rib',s,[(7.49,4.46,5.25),(8.72,4.34,4.95),(11.27,4.02,4.87),
                       (14.54,2.93,4.19)],graph,.136,.054)
    band('Drive skid',s,[(7.43,7.38,7.77),(10.29,7.47,7.81),(12.48,6.86,7.59),
                          (15.94,5.63,7.18)],ablator,.127,.05,.79)
    band('Exchanger cassette',s,[(11.47,5.07,6.65),(12.33,4.82,6.61),
                                 (15.95,3.82,5.38),(16.24,4.15,5.21)],carbon,.121)
    for i in range(10):
        y = 11.84+.37*i
        x = 5.26-.109*i
        pts = [(s*a,b,height(a,b)-d) for a,b,d in [(x,y,.156),(x+1.14,y+.23,.156),
               (x+1.08,y+.44,.236),(x-.04,y+.21,.236)]]
        skin('Angled exchanger vane',pts,graph,(0,0,-1),.064,.017)
        line('Exchanger lip',[pts[2],pts[3]],.018,gunmetal)
    for x,y in [(1.83,-7.42),(6.91,12.8),(2.01,12.39)]:
        z = height(x,y)-.191
        plate('Position light hood',s*x,y,.29,.94,z,carbon,.095,.21)
        box('Ventral marker',(s*x,y,z-.014),(.083,.43,.031),lamp,.012)
