"""Shipyard building tools. Y up, floor 0, entrance z=-1. Positions in metres."""
import bpy
import math
from math import sin, cos, pi, tau
from mathutils import Vector
import os
import random

rng=random.Random('tianque / flight deck 01')
W=(.66,.68,.67)
D=(.043,.056,.068)
B=(.012,.019,.026)
S=(.11,.145,.16)
A=(.25,.285,.28)
T=(.19,.25,.25)
I=(.43,.455,.45)
Y=(.75,.39,.042)
O=(.56,.127,.032)
M=(.142,.108,.083)
G=(.033,.135,.17)
ICE=(.58,.84,1.,1)
LED=(.88,.96,1.,1)
FIRE=(1.,.36,.055,1)
RED=(1.,.046,.009,1)
TEAL=(.11,.81,.65,1)
LIGHT=(1.,.76,.46,1)
FONT=os.path.join(bpy.utils.resource_path('LOCAL'),'datafiles','fonts','Inter.woff2')
parts={}
key='Shell'
deck=False
def area(name,flat=False):
    global key,deck
    key=name
    deck=flat

def poly(points,col):
    bucket='Emit' if len(col)==4 else ('Deck' if deck else 'Hangar')
    parts.setdefault((key,bucket),[]).append((points,col[:3]))

def loft(rows,c,trim=None,caps=True):
    if caps:
        poly(rows[0][::-1],c)
        poly(rows[-1],c)
    for lower,upper in zip(rows[:-1],rows[1:]):
        for i in range(len(lower)):
            j=(i+1)%len(lower)
            colour=trim[i] if trim else c
            if colour:poly((lower[i],lower[j],upper[j],upper[i]),colour)

def rod(p,q,r,c,sides=6,depth=None):
    a=Vector(p)
    b=Vector(q)
    d=(b-a).normalized()
    u=d.cross(Vector((1,0,0) if abs(d.y)>.9 else (0,1,0))).normalized()
    v=d.cross(u)
    scale=.707106781 if sides==4 else .5
    rim=[(u*r*cos(tau*(i+.5)/sides)+v*(depth or r)*sin(tau*(i+.5)/sides))*scale for i in range(sides)]
    loft([[tuple(p+t) for t in rim] for p in (a,b)],c)

def rect(x,y,w,h,t=0):
    a=x-w/2
    b=x+w/2
    d=y-h/2
    e=y+h/2
    if t<.0002:return [(a,d),(b,d),(b,e),(a,e)]
    k=min(t,w*.485,h*.485)
    return [(a+k,d),(b-k,d),(b,d+k),(b,e-k),(b-k,e),(a+k,e),(a,e-k),(a,d+k)]

def inset(points,d):
    """Mitred offset towards the inside of a counter-clockwise outline."""
    out=[]
    for i,(x,y) in enumerate(points):
        (a,b),(c,e)=points[i-1],points[(i+1)%len(points)]
        ux,uy=x-a,y-b
        vx,vy=c-x,e-y
        m,n=math.hypot(ux,uy),math.hypot(vx,vy)
        ux,uy,vx,vy=ux/m,uy/m,vx/n,vy/n
        k=d/max(.3,1+ux*vx+uy*vy)
        out.append((x-(uy+vy)*k,y+(ux+vx)*k))
    return out

def halfplane(points,axis,value,sign):
    """Sutherland-Hodgman against one grid line."""
    out=[]
    for i,q in enumerate(points):
        p=points[i-1]
        a,b=(p[axis]-value)*sign,(q[axis]-value)*sign
        if a*b<0:
            t=a/(a-b)
            r=[p[j]+(q[j]-p[j])*t for j in (0,1)]
            r[axis]=value
            out.append(tuple(r))
        if b>=0:out.append(q)
    return out

fontcache={}
def glyphs(label,steps=3):
    if (label,steps) in fontcache:return fontcache[label,steps]
    font=bpy.data.curves.new('Stencil',type='FONT')
    font.font=bpy.data.fonts.load(FONT,check_existing=True)
    font.body=label
    font.align_x='CENTER'
    font.align_y='CENTER'
    font.space_character=1.09
    font.resolution_u=steps
    ob=bpy.data.objects.new('Letter',font)
    bpy.context.scene.collection.objects.link(ob)
    dg=bpy.context.evaluated_depsgraph_get()
    me=bpy.data.meshes.new_from_object(ob.evaluated_get(dg),depsgraph=dg)
    me.calc_loop_triangles()
    faces=[[(me.vertices[i].co.x,me.vertices[i].co.y) for i in t.vertices] for t in me.loop_triangles]
    bpy.data.objects.remove(ob,do_unlink=True)
    bpy.data.meshes.remove(me)
    bpy.data.curves.remove(font)
    points=[p for f in faces for p in f]
    x,y=zip(*points)
    cx=(min(x)+max(x))/2
    cy=(min(y)+max(y))/2
    result=[[(u-cx,v-cy) for u,v in f] for f in faces]
    fontcache[label,steps]=(result,max(x)-min(x),max(y)-min(y))
    return fontcache[label,steps]

class Plane:
    def __init__(self,pos=(0,0,0),u=(1,0,0),v=(0,1,0)):
        self.pos=Vector(pos)
        self.u=Vector(u)
        self.v=Vector(v)
        self.n=self.u.cross(self.v)
    def p(self,a,b,h):
        return tuple(self.pos+self.u*a+self.v*b+self.n*h)
    def face(self,points,h,c):
        poly([self.p(x,y,h) for x,y in points],c)
    def fill(self,x,y,w,h,z,c,k=0):
        self.face(rect(x,y,w,h,k),z,c)
    def print(self,x,y,z,label,w,h,c=W):
        # Letters painted across the deck are read from a few metres away.
        tris,fw,fh=glyphs(label,3 if h<.7 else 6 if h<1.6 else 14)
        sx=min(w/fw,h/fh*1.35)
        sy=min(h/fh,w/fw*1.28)
        for tri in tris:
            self.face([(x+sx*u,y+sy*v) for u,v in tri],z,c)
    def link(self,p,q,d,c,sides=4,depth=None):
        rod(self.p(*p),self.p(*q),d,c,sides,depth)
    def wafer(self,x,y,w,h,z,d,c,k=0,b=0):
        rows=[(0,z-d),(0,z-b),(b,z)] if b else [(0,z-d),(0,z)]
        loft([[self.p(u,v,q) for u,v in rect(x,y,w-2*r,h-2*r,k)] for r,q in rows],c)
    def slab(self,points,z,d,c,b=.16,edge=None,mesh=3.4):
        """One cut sheet of armour with a rolled lip. The face is divided on
        a grid, so that it takes the falloff of nearby lamps."""
        rim=inset(points,b)
        lo=[min(p[i] for p in rim) for i in (0,1)]
        hi=[max(p[i] for p in rim) for i in (0,1)]
        lines=[]
        for i in (0,1):
            n=max(1,math.ceil((hi[i]-lo[i])/mesh))
            lines.append([lo[i]+(hi[i]-lo[i])*k/n for k in range(n+1)])
        low,top=[],[]
        for i,p in enumerate(rim):
            j=(i+1)%len(rim)
            q=rim[j]
            cuts={0.}
            for axis in (0,1):
                span=q[axis]-p[axis]
                if abs(span)>1e-6:
                    cuts.update(t for t in ((v-p[axis])/span for v in lines[axis]) if 1e-4<t<.9999)
            for t in sorted(cuts):
                top.append(tuple(p[a]+(q[a]-p[a])*t for a in (0,1)))
                low.append(tuple(points[i][a]+(points[j][a]-points[i][a])*t for a in (0,1)))
        loft([[self.p(x,y,h) for x,y in row] for row,h in ((low,z-d),(low,z-b),(top,z))],edge or c,caps=False)
        for x0,x1 in zip(lines[0],lines[0][1:]):
            column=halfplane(halfplane(rim,0,x0,1),0,x1,-1)
            for y0,y1 in zip(lines[1],lines[1][1:]):
                cell=halfplane(halfplane(column,1,y0,1),1,y1,-1) if len(column)>2 else []
                if len(cell)>2:self.face(cell,z,c)
    def ring(self,x,y,z,w,h,d,c,k=0):
        p=rect(x,y,w,h,k)
        q=rect(x,y,w-2*d,h-2*d,max(k-d*.5,.0003) if k else 0)
        for i in range(len(p)):
            self.face([p[i-1],p[i],q[i],q[i-1]],z,c)
    def plaque(self,x,y,z,w,h,msg,c=I,bg=B):
        self.wafer(x,y,w,h,z,.15,bg,min(w,h)*.08)
        self.print(x,y,z+.013,msg,w*.87,h*.66,c)
    def tape(self,x,y,z,w,h,n,c=Y,skew=.62):
        space=w/n
        for i in range(n):
            x0=x-w/2+i*space
            self.face([(x0,y-h/2),(x0+space*.51,y-h/2),
                       (x0+space*(.51+skew),y+h/2),(x0+space*skew,y+h/2)],z,c)

front=Plane((0,0,0),(-1,0,0))
back=Plane((0,0,-184))
floor=Plane((0,0,0),(-1,0,0),(0,0,1))
ceiling=Plane((0,58,0),(1,0,0),(0,0,1))
