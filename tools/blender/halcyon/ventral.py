"""HALCYON lower hull. Beam, distance aft and height, in design metres."""
from functools import lru_cache
from math import ceil, cos, sin, radians
from mathutils import Vector

from .isobath import (P, blend, mesh, box, rod, line, skin, stencil, cover,
                      ablator, carbon, graph, gunmetal, ti, bronze,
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


def survey_head():
    # The downward mapper is sunk between the two load rails. Keep its guard
    # above the tip of the radome, with the windows behind the metal lip.
    cy = -1.42
    plate('Survey pallet',0,cy,3.54,4.52,-1.43,graph,.65,.25)
    plate('Recess blacking',0,cy,3.26,4.23,-1.45,carbon,.69)
    def disk(x, dy, z, r, m, taper=0):
        rod('Nadir optics',(x,cy+dy,z+.048),(x,cy+dy,z),r,m,64,r-taper)
    def arc(radius, width, z, a, b, m):
        count = ceil((b-a)/5)
        vs = [(r*cos(theta), cy+r*sin(theta), z)
              for i in range(count+1) for theta in [radians(blend(a,b,i/count))]
              for r in (radius-width,radius)]
        mesh('Gimbal ring',vs,[(i,i+2,i+3,i+1) for i in range(0,len(vs)-2,2)],m)
    disk(0,0,-1.49,1.52,gunmetal,.055)
    disk(0,0,-1.51,1.28,seal)
    disk(0,0,-1.535,1.10,bronze,.05)
    disk(0,0,-1.553,.985,graph)
    for start, span in [(8,48),(61,75),(142,74),(222,76),(304,49)]:
        arc(1.43,.107,-1.498,start,start+span,ti)
        arc(1.237,.048,-1.526,start+3,start+span-4,gunmetal)
    for a in (0,90,180,270):
        arc(1.49,.18,-1.51,a-4,a+4,ochre)
    for x,dy,r in [(-.29,.04,.57),(.49,-.29,.28),(.49,.34,.21)]:
        disk(x,dy,-1.573,r,ti,.03)
        disk(x,dy,-1.59,r*.82,seal)
        disk(x,dy,-1.6,r*.67,optic)
        disk(x,dy,-1.606,r*.39,carbon)
    for s in (-1,1):
        for y in (cy-1.80,cy+1.80):
            box('Optical latch',(s*.68,y,-1.481),(.61,.20,.071),gunmetal,.028)
            box('Sensor marker',(s*.68,y,-1.525),(.24,.062,.025),lamp,.011)
    stencil('07    /    NADIR',(-.34,cy+1.91,-1.464),(1,0,0),(0,-1,0),(0,0,-1),.093,ink)


def lift_bay(x, y, z):
    # The doors translate sideways under these fixed outboard cheeks.
    # A continuous dark seat keeps the lower skin behind the cassette hidden.
    plate('Lift saddle',x,y,3.38,2.52,z-.044,carbon,.38,.35)
    plate('Throat seat',x,y,1.69,2.03,z-.081,seal,.12)
    for sign in (-1,1):
        bx = x+sign*1.17
        plate('Shutter track',bx,y,.79,2.14,z-.289,gunmetal,.12,.038)
        plate('Slide shield',bx,y,.63,1.94,z-.312,graph,.10,.03)
        box('Track bevel',(bx+sign*.16,y,z-.338),(.059,1.46,.034),ti,.012)
        for end in (-1,1):
            box('Slide end stop',(x+sign*.44,y+end*1.087,z-.161),(.83,.19,.25),gunmetal,.038)
        box('Release index',(bx,y-.74,z-.341),(.35,.152,.025),ochre,.01)
    box('Well light',(x,y+1.09,z-.30),(.34,.056,.034),warm,.014)


def landing_bay(x, y, z):
    # Hinges sit outside the pad. The narrow fixed rails leave the entire
    # span between the leaves free as the drag braces come down.
    plate('Gear recess',x,y,2.19,3.49,z+.074,seal,.27,.39)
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
                         (3.25,4.31,6.26),(4.34,4.81,6.68)],graph,.071,.032,.41)
    band('Spar flange',s,[(-3.29,4.70,5.02),(.58,5.21,5.73),(4.23,5.81,6.35)],gunmetal,.122)
    band('Erosion guard',s,[(-3.01,4.79,4.92),(.49,5.29,5.52),(4.03,5.91,6.13)],ablator,.154,.019,.79)
    band('Spar index',s,[(2.92,5.69,6.14),(3.36,5.76,6.21)],ochre,.162,.014)
    # Bottom of the wing glove. The interrupted race is tangent to the pivot.
    band('Sweep shield',s,[(-5.94,5.54,5.78),(-2.53,5.79,7.23),(1.72,6.44,8.26),
                           (4.38,6.96,8.49),(6.72,7.81,8.12)],ablator,.058,.031,.69)
    for r, m, radius in [(1.43,seal,.091),(1.41,ti,.029),(1.12,carbon,.053)]:
        pts = [(s*x,y,height(x,y)-.094) for a in range(120,246,4)
               for x,y in [(8.15+r*cos(radians(a)),3.1+r*sin(radians(a)))]]
        line('Bearing arc',pts,radius,m)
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
    for y,z,size in [(1.94,-1.43,.94),(6.65,-1.419,.80)]:
        cover(Vector((s*.92,y,z)),(0,1,0),(1,0,0),(0,0,-1),size)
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
    # Terminate all three lines inside a bolted manifold at each bulkhead.
    for y,x in [(4.08,3.63),(13.77,2.56)]:
        band('Return manifold',s,[(y-.34,x-.38,x+.38),(y-.19,x-.53,x+.53),
             (y+.19,x-.53,x+.53),(y+.34,x-.38,x+.38)],gunmetal,.322,.054)
        band('Coupler cap',s,[(y-.19,x-.32,x+.32),(y+.19,x-.32,x+.32)],graph,.358,.022)
        for u in (x-.404,x+.404):
            z = height(u,y)
            rod('Manifold stud',(s*u,y,z-.30),(s*u,y,z-.356),.059,ti,6)
    for y,x,w in [(4.97,3.25,.51),(7.15,3.25,.29),(8.64,3.65,1.63),(11.45,3.33,.36),
                  (11.98,3.15,.22),(13.28,2.72,.73)]:
        band('Line fairing',s,[(y-w*.5,x-.55,x+.58),(y+w*.5,x-.57,x+.54)],
             ablator if w>.50 else gunmetal,.282,.043,.66)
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
        skin('Angled exchanger vane',pts,gunmetal,(0,0,-1),.064,.017)
    for x,y in [(1.83,-7.42),(6.91,12.8),(2.01,12.39)]:
        z = height(x,y)-.191
        plate('Position light hood',s*x,y,.29,.94,z,carbon,.095,.21)
        box('Ventral marker',(s*x,y,z-.014),(.083,.43,.031),lamp,.012)
