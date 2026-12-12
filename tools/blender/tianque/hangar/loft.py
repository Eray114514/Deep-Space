"""Shipyard building tools. Y up, floor 0, entrance z=-1. Positions in metres."""
import bpy
import math
from math import sin, cos, pi, tau
from mathutils import Vector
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
M=(.276,.116,.048)
G=(.033,.135,.17)
ICE=(.58,.84,1.,1)
LED=(.88,.96,1.,1)
FIRE=(1.,.36,.055,1)
RED=(1.,.046,.009,1)
TEAL=(.11,.81,.65,1)
LIGHT=(1.,.76,.46,1)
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

fontcache={}
def glyphs(label):
    if label in fontcache:return fontcache[label]
    font=bpy.data.curves.new('Stencil',type='FONT')
    font.body=label
    font.align_x='CENTER'
    font.align_y='CENTER'
    font.space_character=1.09
    font.resolution_u=3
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
    fontcache[label]=(result,max(x)-min(x),max(y)-min(y))
    return fontcache[label]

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
        tris,fw,fh=glyphs(label)
        sx=min(w/fw,h/fh*1.35)
        sy=min(h/fh,w/fw*1.28)
        for tri in tris:
            self.face([(x+sx*u,y+sy*v) for u,v in tri],z,c)
    def link(self,p,q,d,c,sides=4,depth=None):
        rod(self.p(*p),self.p(*q),d,c,sides,depth)
    def wafer(self,x,y,w,h,z,d,c,k=0,b=0):
        rows=[(0,z-d),(0,z-b),(b,z)] if b else [(0,z-d),(0,z)]
        loft([[self.p(u,v,q) for u,v in rect(x,y,w-2*r,h-2*r,k)] for r,q in rows],c)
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
