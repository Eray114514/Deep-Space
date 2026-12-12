"""After node tools/blender/tianque/cargo.mjs, run in background Blender.
Bake short-range visibility on actual loads with their installed neighbours.
One byte per vertex in game batch order, then four patches of floor contact.
"""
from pathlib import Path
from math import cos, sin, sqrt
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

repo = Path(__file__).resolve().parents[3]
src = repo / 'assets-src/station/build'
def read(extension, kind='f'):
    return np.fromfile(src/('freight.'+extension),dtype=kind).reshape(-1,3)
points=read('xyz')
normals=read('norm')
tree=BVHTree.FromPolygons(points.tolist(),read('faces','<u4').tolist(),all_triangles=True)
samples=20
rays=[]
for j in range(samples):
    r=sqrt((j+.5)/samples)
    rays.append((cos(j*2.39996323)*r,sin(j*2.39996323)*r,sqrt(1-r*r)))
Y=Vector((0,1,0))
X=Vector((1,0,0))
def visibility(p,n):
    p+=n*.0012
    u=n.cross(Y if abs(n.y)<.9 else X).normalized()
    v=n.cross(u)
    blocked=0
    for a,b,c in rays:
        ray=u*a+v*b+n*c
        d=tree.ray_cast(p,ray,1.05)[3]
        if d is not None: blocked+=(1-d/1.05)**2
    return round(255*(.14+.86*(1-blocked/samples)**1.72))

# The deck is a single uninterrupted mesh so it cannot use vertex AO for
# pallet feet. Store two 24 texel/m freight lanes and two 6 texel/m apron
# lanes. The last 128 rows of each half run along the apron instead of X.
floor=np.zeros((1024,512),dtype=np.uint8)
dirs=[]
for i in range(40):
    a=i*2.39996323
    r=sqrt((i+.5)/40)
    dirs.append(Vector((r*cos(a),sqrt(1-r*r),r*sin(a))))

def contact(x,z,store):
    p=Vector((x,-21.999,z))
    obscured=0.
    for direction in dirs:
        d=tree.ray_cast(p,direction,2.4)[3]
        if d is not None: obscured+=1./(1.+d*d*1.35)
    # Additional penumbra from the two long banks of ceiling diffusers.
    key=0.
    if store:
        along=-193.-6*max(0,min(3,round((-193-z)/6)))
        for u in (3.74,10.87):
            for v in (-1.84,-1.11,-.37,.37,1.11,1.84):
                ray=Vector((u if x>0 else -u,-13.225,along+v))-p
                if tree.ray_cast(p,ray.normalized(),3.4)[3] is not None: key+=1./12
    else: key=obscured/40
    return round(255*min(.973,1-(1-.87*obscured/40)**1.85*(1-.44*key)))

for i,s in enumerate((-1,1)):
    for row in range(768):
        z=-217+(row+.5)/24
        if not -215<z<-187: continue
        for col in range(256):
            x=5+(col+.5)/24
            if 5.65<x<14.5: floor[row,i*256+col]=contact(s*x,z,True)
    for row in range(128):
        x=33+(row+.5)/6
        if not 38<x<51: continue
        for col in range(512):
            z=-157+(col+.5)/6
            if not any(abs(z-h)<4 for h in (-147,-137,-125,-110,-95,-80)): continue
            floor[768+i*128+row,col]=contact(s*x,z,False)
    print('Contact',s,flush=True)

values=bytearray(visibility(Vector(p),Vector(n)) for p,n in zip(points,normals))
# Dispatch screen glass shares the batch, but has its own illumination.
values[-8:]=bytes([255])*8
(repo/'assets/station/freight.bin').write_bytes(values+floor.tobytes())
print(len(values),'freight vertices', flush=True)
