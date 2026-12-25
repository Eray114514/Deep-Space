"""blender -b --factory-startup --threads 4 --python tools/blender/birds/pollinators.py"""
from math import cos, sin, sqrt, pi, tau
from pathlib import Path
import sys
import bpy

here = Path(__file__).parent.resolve()
sys.path.insert(0,str(here))
from plumage import Skin, V, X, Y, Z

out = here.parents[2] / 'assets' / 'life'
out.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)

# Work in millimetres. Export 100 mm as one mesh unit for sub-10 micron
# positioning of the wing ribs, individual scales and setae.
BROWN = V((65,43,32))
EBONY = V((33,27,25))
BLUE = V((74,137,158))


def filament(s, points, radii, col, kind=5, steps=5):
    for i, (a,b) in enumerate(zip(points,points[1:])):
        p,q = V(a),V(b)
        guide = X if abs((p-q).normalized().x)<.8 else Y
        s.tube(lambda t:p.lerp(q,t),lambda t:radii[i]+(radii[i+1]-radii[i])*t,col,kind,1,steps,guide)


def insect(s, dragon):
    rng = s.rng
    detail = s.lod==1
    slices = 22 if detail else 9
    rings = 15 if detail else 5
    def shell(center,radii,color,kind):
        s.sphere(center,radii,color,kind,slices,rings)
    if dragon:
        shell((0,.24,.0),(2.62,2.88,4.14),(55,68,58),0)
        shell((0,.69,4.25),(2.65,2.32,2.09),(57,94,83),1)
        # Frons, pale clypeus, labrum, paired mandibles and dorsal ocelli.
        shell((0,.65,6.17),(1.39,.76,.58),(104,144,121),1)
        shell((0,.04,6.35),(1.16,.41,.58),(211,214,177),1)
        shell((0,-.35,6.09),(1.05,.45,.61),(115,114,86),1)
        shell((0,2.77,5.48),(.47,.36,.55),(42,58,50),1)
        for k in (-1,0,1):
            shell((.29*k,3.018+.12*abs(k),5.87-.34*abs(k)),(.13,.135,.124),(21,33,26),1)
    else:
        shell((0,0,0),(1.98,2.02,3.8),(67,49,32),0)
        shell((0,.47,3.61),(1.43,1.58,1.46),EBONY,1)
    for i in range(10):
        length=2.92 if dragon else 1.10
        r = (1.5-.066*i if dragon else 1.57-.086*i)
        def segment(u,t):
            radius = r*(.966+.038*sin(pi*t)-.089*t**9)
            x,y = cos(tau*u),sin(tau*u)
            at = i+t
            h = (.36+.316*at+.017*at*at if dragon else -.27*at)
            p = V((radius*x,h+radius*y,-2.36-at*length))
            color = BLUE if dragon and i<8 else EBONY if dragon else BROWN
            s.vertex(p,V((x,y,.04)).normalized(),color,3,u,t,i)
        s.patch(slices,rings//2,segment)
    for side in (-1,1):
        if dragon:
            shell((1.77*side,1.52,4.67),(1.74,2.12,1.75),(43,91,89),2)
            shell((1.13*side,-.13,5.72),(.61,.44,.74),(83,92,62),1)
            filament(s,[(1.36*side,-.24,5.98),(.82*side,-.71,6.21),(.31*side,-.69,6.31)],
                     [.31,.23,.09],EBONY)
            if detail:
                for k in range(12):
                    t = k/11
                    a = (side*(1.21+t*1.12),-.09-1.11*t,5.82-t*.83)
                    filament(s,[a,(a[0]+side*.19,a[1]-.23,a[2]+.16)],[.034,.004],BROWN,4,3)
            if detail:
                for i in range(3):
                    a = .49+i*.44
                    filament(s,[(side*2.7*sin(a),2.71*cos(a),1.85),
                                (side*2.61*sin(a+.19),2.82*cos(a+.19),-.47),
                                (side*1.72*sin(a+.01),2.41*cos(a),-2.57)],
                             [.18,.225,.082],V((143,155,105)),5)
            filament(s,[(side*.64,3.08,5.26),(side*.73,3.46,6.42),(side*.94,3.59,7.2)],[.104,.061,.018],EBONY)
        else:
            shell((.96*side,.81,4.08),(.81,.98,.89),(52,40,31),2)
            filament(s,[(side*.45,1.49,4.09),(side*.89,3.04,6.36),(side*2.35,4.91,11.06),
                        (side*3.88,5.78,14.18),(side*4.43,5.87,15.31)],
                     [.084,.061,.075,.144,.084],EBONY)
            shell((side*4.39,5.88,15.21),(.22,.19,.38),(179,130,79),5)
        for j in range(-1,2):
            reach = 1.28 if dragon else .98
            end = (side*(1.86+.44*abs(j))*reach,-6.84,j*4.22*reach)
            filament(s,[(side*.7,-1.03,1.99*j),(side*2.06,-2.61,j*2.11),
                        (side*(3.24-.24*j)*reach,-2.88,j*(3.14+.26*side)),(side*2.64*reach,-5.54,j*4.07*reach),end,
                        (side*(1.77+.44*abs(j))*reach,-6.97,j*4.21*reach+.36)],
                     [.255,.193,.144,.084,.069,.031],EBONY)
            if detail:
                for k in range(4):
                    t = k*.21
                    p = V((side*(3.24-.24*j)*reach,-2.88,j*(3.14+.26*side))).lerp(V((side*2.64*reach,-5.54,j*4.07*reach)),t)
                    filament(s,[p,p+V((side*-.37,-.31,.21))],[.043,.005],EBONY,5,3)
        if dragon:
            filament(s,[(0,5.1,-31.36),(.44*side,5.2,-32.4),(.38*side,5.12,-33.16)],[.44,.32,.025],EBONY)
    if detail:
        for i in range(276 if dragon else 1470):
            a = rng.random()*tau
            ct = rng.uniform(-.91,.92)
            n = V((cos(a)*sqrt(1-ct*ct),sin(a)*sqrt(1-ct*ct),ct))
            p = V((n.x*(2.61 if dragon else 1.93),n.y*(2.89 if dragon else 1.96),n.z*3.82))
            if i>=1020:
                t = rng.uniform(.0,1.0)
                p = V((cos(a)*(1.55-t*.79),sin(a)*(1.55-t*.79)-2.55*t,-3.3-t*9.9))
            length = rng.uniform(.14,.41) if dragon else rng.uniform(.31,1.22)
            v = p+(n-.74*Z)*length
            filament(s,[p,v],[.047,.005],V((106,84,54))*rng.uniform(.5,1.61),4,3)


def interpolate(path,t):
    v = t*(len(path)-1)
    j = min(len(path)-2,int(v))
    k = v-j
    a,b,c,d = [V(path[max(0,min(i,len(path)-1))]) for i in range(j-1,j+3)]
    return .5*(2*b+(c-a)*k+(2*a-5*b+4*c-d)*k*k+(3*b-a-3*c+d)*k*k*k)


def wings(s, dragon):
    for sign in (-1,1):
        for fore in (False,True):
            def point(u,v):
                if dragon:
                    x = 1.16+u*(32.4 if fore else 31.7)
                    mid = (1.76+3.92*u if fore else -2.13-6.49*u)
                    width = (7.51 if fore else 11.02)*max(.0001,4*u*(1-u))**.425*(1-.19*u if fore else 1.21-.49*u)
                    z = mid+width*(.50-v)
                    h = 2.19+sin(pi*u)*.61+.28*sin(pi*v)+(.58 if fore else 0)-5.73*u**1.64
                else:
                    # Radiating veins run all the way to each scallop.
                    path = [(2.4,6.1),(8,9.2),(17.2,10.73),(22,10.42),(25,9.25),(24.5,7.6),(23.43,5.3),(21.7,2.27),(18.9,-.7),(15.5,-2.93),(9.6,-4.95),(2.8,-5.61)] if fore else [
                            (4,1),(11,2),(17,.2),(19.2,-4.9),(17.9,-9.6),(15.1,-13),(10.2,-14.8),(5.4,-14.6),(2.5,-11.8),(1.9,-6.8)]
                    tip = interpolate(path,v)
                    u *= 1+.015*sin(72*v)*u**8+.008*sin(138*v)*u**13
                    x = .87+u*(tip.x-.87)
                    z = (1.1 if fore else -1.6)*(1-u)+tip.y*u
                    h = (.89 if fore else .39)+sin(pi*v)*.98*u+.39*sin(pi*u)+.094*cos(v*66)*u
                return V((x*sign,h,z))
            def mark(u,v):
                p=point(u,v)
                s.vertex(p,Y,V((179,191,169)) if dragon else V((188,88,16)),8 if fore else 9,u,v)
            s.patch(48 if s.lod else 14, (16 if dragon else 92) if s.lod else 16,mark)
            if s.lod and dragon:
                for k in (0,.12,.27,.54,.79,1):
                    s.tube(lambda u:point(max(.0001,min(.9999,u)),k+.043*sin(pi*u)*sin(9*u+k*4)),
                           lambda u:(.046 if k==0 else .024)*(1-.54*u),EBONY,10 if fore else 11,34,4)
                def stigma(u,v):
                    p=point(.79+.099*u,v*.108)
                    s.vertex(p+Y*.018,Y,EBONY,10 if fore else 11,u,v)
                s.patch(6,2,stigma)


for name, dragon in [('dragonfly',True),('butterfly',False)]:
    for lod in (0,1):
        for part,fun in [('',insect),('-wings',wings)]:
            obj=Skin(lod)
            fun(obj,dragon)
            obj.vertices=[(v[0]*.01,v[1]*.01,v[2]*.01,*v[3:]) for v in obj.vertices]
            obj.save(out/f'{name}{part}-{lod}.bin')
