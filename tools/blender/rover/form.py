"""ARGALI. Design coordinates in metres, nose at -Y, starboard at +X."""
import bpy, bmesh, sys, os, math
from math import sin, cos, tan, atan2, acos, pi, tau, sqrt, radians as rad
from mathutils import Vector as V, Matrix, Euler, Quaternion
from pathlib import Path
from contextlib import contextmanager
from functools import lru_cache

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'test-results' / 'rover' / 'series-3'
MEDIA = OUT.parent / 'lighting'
(OUT/'draft').mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
SC = bpy.context.scene
SC.unit_settings.system = 'METRIC'
M = {}
C = {}
CACHE = {}
PARENT = None
PART = None            # label of the moving piece being drawn
LEAN = False           # fewer sides on small round things, single bevels, flat letters

def sides(n, r):
    """Sides a circle of radius r needs to look round at arm's length."""
    return min(n, max(6, round(pi/sqrt(.00036/max(r, 1e-4))))) if LEAN else n
COL = SC.collection
X, Y, Z = V((1,0,0)), V((0,1,0)), V((0,0,1))
I = Matrix.Identity(4)
SIDES = (-1,1)
AXLES = (-2.36,.54,2.34)
R = .755
TRACK = 1.604
ARM = .82
BOARD = '--board' in sys.argv
FIELD = '--field' in sys.argv
LOW = .31 if BOARD else 0
LIFT = {(-1,0):.336, (1,0):.041, (-1,1):-.217, (1,1):.16, (-1,2):.079, (1,2):-.087} if FIELD else {}
def pose(s,i):
    dz=LIFT.get((s,i),LOW)
    return (s*(TRACK-ARM+sqrt(ARM**2-dz**2)), AXLES[i], R+dz)

def color(h):
    if not isinstance(h,str): return tuple(h)+(1,)*(4-len(h))
    return tuple(((int(h[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4))+(1,)

def mat(k,h,metal=0,rough=.4,coat=0,glow=0,wear=0,bump=0):
    m=bpy.data.materials.new(k)
    M[k]=m
    m.diffuse_color=color(h)
    m.use_nodes=True
    nd=m.node_tree.nodes
    link=m.node_tree.links.new
    p=nd.get('Principled BSDF')
    p.inputs['Base Color'].default_value=color(h)
    p.inputs['Metallic'].default_value=metal
    p.inputs['Roughness'].default_value=rough
    p.inputs['Coat Weight'].default_value=coat
    p.inputs['Coat Roughness'].default_value=.21
    if glow:
        p.inputs['Emission Color'].default_value=color(h)
        p.inputs['Emission Strength'].default_value=glow
    if wear or bump:
        g=nd.new('ShaderNodeNewGeometry');g.location=(-1150,30)
        def noise(scale,x,y,details):
            n=nd.new('ShaderNodeTexNoise'); n.location=(x,y)
            n.inputs['Scale'].default_value=scale
            n.inputs['Detail'].default_value=details
            n.inputs['Roughness'].default_value=.68
            link(g.outputs['Position'],n.inputs['Vector'])
            return n.outputs[0]
        if wear:
            f=noise(6.8,-920,400,7)
            r=nd.new('ShaderNodeValToRGB'); r.location=(-630,460)
            a,b=r.color_ramp.elements
            a.position=.29; b.position=.69
            c=color(h)
            a.color=tuple(t*(1-.46*wear) for t in c[:3])+(1,)
            b.color=tuple(t+(t*.18+.019)*wear for t in c[:3])+(1,)
            link(f,r.inputs[0]);link(r.outputs[0],p.inputs['Base Color'])
            d=nd.new('ShaderNodeMapRange');d.location=(-320,60)
            for n,v in [('From Min',.3),('From Max',.73),('To Min',rough-.11*wear),('To Max',rough+.17*wear)]:
                d.inputs[n].default_value=v
            link(f,d.inputs[0]);link(d.outputs[0],p.inputs['Roughness'])
        if bump:
            f=noise(650 if bump<.25 else 215,-900,-170,3)
            u=nd.new('ShaderNodeBump');u.location=(-330,-260)
            u.inputs['Strength'].default_value=bump
            u.inputs['Distance'].default_value=.0007 if bump<.25 else .0028
            link(f,u.inputs['Height']);link(u.outputs[0],p.inputs['Normal'])
    return p

def materials():
    mat('print','202729',.12,.42)
    mat('salt','cdcabb',.19,.321,.23,wear=.28,bump=.14)
    mat('chalk','f6f3df',.14,.28,.22,wear=.19,bump=.11)
    mat('dove','9fa6a3',.48,.33,.23,wear=.42,bump=.18)
    mat('iron','48525a',.74,.34,.19,wear=.49,bump=.2)
    mat('ink','242c32',.49,.34,.16,wear=.59,bump=.18)
    mat('onyx','13191c',.37,.38,.09,wear=.42,bump=.14)
    mat('void','070a0d',.25,.5)
    mat('rubber','18191a',.04,.59,wear=.69,bump=.32)
    mat('lug','262728',0,.52,wear=.93,bump=.38)
    mat('mold','303030',0,.52,wear=.75,bump=.26)
    mat('alloy','a0a5a3',.88,.27,wear=.51,bump=.18)
    mat('edge','cdd2d0',.95,.20,wear=.27,bump=.09)
    mat('piston','e1e4e6',1,.125)
    mat('nickel','636667',.86,.28,wear=.62,bump=.16)
    mat('brass','ca8743',.79,.27,.15,wear=.54,bump=.09)
    mat('sun','d8531c',.23,.33,.23,wear=.38,bump=.13)
    mat('clay','b93b0e',.38,.35,.15,wear=.42,bump=.14)
    mat('warn','ffb732',.22,.3,.2)
    mat('red','941510',.41,.2,.3)
    mat('lens','142733',.65,.115,.48)
    mat('oled','081d23',.2,.18,.42)
    mat('belt','ab411d',.1,.69,wear=.79,bump=.38)
    mat('suede','3b4344',.03,.69,wear=.55,bump=.38)
    mat('leather','202426',.02,.52,wear=.35,bump=.29)
    mat('white','dcf5ff',.05,.17,.22,6.8)
    mat('day','d2edff',.1,.19,.38,2.3)
    mat('amber','ff620b',.18,.19,.25,2.6)
    mat('stop','ff1f0a',.24,.2,.35,3.8)
    mat('ice','83edff',.19,.25,.3,1.3)
    p=mat('canopy','b5c5ce',.085,.06,.24)
    p.inputs['Transmission Weight'].default_value=.977
    p.inputs['IOR'].default_value=1.41
    p.inputs['Coat Roughness'].default_value=.08
    p=mat('quartz','a8c6ce',.04,.075,.29)
    p.inputs['Transmission Weight'].default_value=.91
    p.inputs['IOR'].default_value=1.44
materials()

def link_obj(name,data,loc=(0,0,0),rot=None):
    o=bpy.data.objects.new(name,data)
    COL.objects.link(o)
    o.parent=PARENT
    if PART:o['part']=PART
    o.location=loc
    if rot is not None:
        if isinstance(rot,Quaternion):
            o.rotation_mode='QUATERNION'
            o.rotation_quaternion=rot
        else: o.rotation_euler=rot
    return o

@contextmanager
def section(label):
    global COL
    old=COL
    if label not in C:
        C[label]=bpy.data.collections.new(label)
        SC.collection.children.link(C[label])
    COL=C[label]
    yield COL
    COL=old

@contextmanager
def group(label,loc=(0,0,0),rot=None):
    global PARENT
    old=PARENT
    PARENT=link_obj(label,None,loc,rot)
    PARENT.empty_display_type='PLAIN_AXES'
    PARENT.empty_display_size=.09
    yield PARENT
    PARENT=old

@contextmanager
def moving(label,loc=(0,0,0),rot=None):
    """A group that turns or slides on its own in the game, about this frame."""
    global PART
    with group(label,loc,rot) as g:
        g['pivot']=label
        old,PART=PART,label
        yield g
        PART=old

def mesh(name,verts,faces,ma,b=0,sm=False,loc=(0,0,0),rot=None,key=None,nseg=3,fix=True):
    if key is not None and key in CACHE:
        return link_obj(name,CACHE[key],loc,rot)
    if LEAN:
        nseg=1
        if b<.0009:b=0
    d=bpy.data.meshes.new(name)
    d.from_pydata(verts,[],faces)
    d.materials.append(M[ma] if isinstance(ma,str) else ma)
    if fix or b:
        bm=bmesh.new()
        bm.from_mesh(d)
        if fix: bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        if b:
            edges=[e for e in bm.edges if e.is_manifold and e.calc_face_angle(0)>.19]
            if edges:
                bmesh.ops.bevel(bm,geom=edges,affect='EDGES',offset=b,segments=nseg,
                    profile=.5,clamp_overlap=False,harden_normals=False)
        if sm or b:
            for f in bm.faces: f.smooth=True
            for e in bm.edges:
                if e.is_manifold: e.smooth=e.calc_face_angle(0)<(.79 if b else .7)
        bm.to_mesh(d);bm.free()
    elif sm:
        for p in d.polygons:p.use_smooth=True
    d.update()
    if b and not sm:
        # Keep the large milled faces optically flat alongside small bevel radii.
        normals=[]
        d.calc_loop_triangles()
        sums=[V((0,0,0)) for v in d.vertices]
        for p in d.polygons:
            a=p.normal*(p.area**.68)
            for j in p.vertices:sums[j]+=a
        norms=[q.normalized() for q in sums]
        for p in d.polygons:
            for j in p.vertices:normals.append(norms[j] if norms[j].dot(p.normal)>.55 else p.normal)
        d.normals_split_custom_set(normals)
    if key is not None:CACHE[key]=d
    return link_obj(name,d,loc,rot)

def ringfaces(n,m,cap=True,loop=False):
    f=[]
    for j in range(m if loop else m-1):
        a,b=j*n,(j+1)%m*n
        for i in range(n):
            k=(i+1)%n;f.append((a+i,a+k,b+k,b+i))
    if cap and not loop:f+=[tuple(reversed(range(n))),tuple(range((m-1)*n,m*n))]
    return f

def loft(name,rings,ma,b=0,sm=False,cap=True,loop=False,**kw):
    return mesh(name,[v for r in rings for v in r],ringfaces(len(rings[0]),len(rings),cap,loop),ma,b,sm,**kw)

def box(name,loc,dim,ma,b=.006,rot=None):
    key=('box',tuple(dim),ma,b)
    if key in CACHE:return link_obj(name,CACHE[key],loc,rot)
    x,y,z=[t*.5 for t in dim]
    return loft(name,[[(i,j,k) for i,j in ((-x,-y),(x,-y),(x,y),(-x,y))] for k in (-z,z)],ma,b,loc=loc,rot=rot,key=key)

def poly(name,coords,ma,b=0,vec=(0,0,.01),**kw):
    return loft(name,[coords,[V(v)+V(vec) for v in coords]],ma,b,**kw)

def side(name,s,x,coords,th,ma,b=.006,**kw):
    return poly(name,[(s*x,y,z) for y,z in coords],ma,b,(s*th,0,0),**kw)
def nose(name,y,coords,th,ma,b=.006,**kw):
    return poly(name,[(x,y,z) for x,z in coords],ma,b,(0,th,0),**kw)
def deck(name,z,coords,th,ma,b=.006,**kw):
    return poly(name,[(x,y,z) for x,y in coords],ma,b,(0,0,th),**kw)

def frame(name,outer,inner,vec,ma,b=0):
    dt=V(vec)
    return loft(name,[outer,inner,[V(p)+dt for p in inner],[V(p)+dt for p in outer]],ma,b,loop=True)
def shrink(ps,k):
    c=sum([V(v) for v in ps],V(ps[0])*0)/len(ps)
    return [c+(V(v)-c)*k for v in ps]

def rect(w,h,r,cx=0,cy=0,seg=4):
    return [(cx+a*(w*.5-r)+r*cos((i+j/seg)*pi/2),cy+b*(h*.5-r)+r*sin((i+j/seg)*pi/2))
        for i,(a,b) in enumerate(((1,1),(-1,1),(-1,-1),(1,-1))) for j in range(seg+1)]
def aim(d):return Z.rotation_difference(V(d).normalized())
def cyl(name,a,b,r,ma,bev=0,n=24,r2=None):
    n=sides(n,max(r,r2 or 0))
    v=V(b)-V(a);mid=V(a)+v*.5
    k=('shaft',round(v.length,6),r,r2,n,ma,bev)
    q=aim(v)
    if k in CACHE:return link_obj(name,CACHE[k],mid,q)
    return loft(name,[[(rr*cos(tau*j/n),rr*sin(tau*j/n),z) for j in range(n)]
        for rr,z in [(r,-v.length*.5),(r if r2 is None else r2,v.length*.5)]],ma,bev,
        loc=mid,rot=q,key=k,nseg=2)
def disc(name,c,d,r,t,ma,b=0,n=48):
    u=V(d).normalized()*t*.5
    return cyl(name,V(c)-u,V(c)+u,r,ma,b,n)
def turn(name,c,d,profile,ma,n=80,sm=True):
    n=sides(n,max(r for _,r in profile))
    key=('lathe',tuple(profile),ma,n,sm)
    if key in CACHE:return link_obj(name,CACHE[key],c,aim(d))
    return loft(name,[[(r*cos(tau*j/n),r*sin(tau*j/n),z) for j in range(n)] for z,r in profile],
        ma,sm=sm,loop=True,key=key,loc=c,rot=aim(d))
def ring(name,c,d,r,th,ma,n=64,ns=8):
    if LEAN:ns=4 if th<.001 else 6
    return turn(name,c,d,[(th*sin(tau*i/ns),r+th*cos(tau*i/ns)) for i in range(ns)],ma,n)
def beam(name,a,b,w,h,ma,bev=.006):
    v=V(b)-V(a)
    return box(name,(V(b)+V(a))*.5,(w,h,v.length),ma,bev,aim(v))
def wire(name,pts,r,ma,cyclic=False,res=2):
    d=bpy.data.curves.new(name,'CURVE')
    d.dimensions='3D';d.resolution_u=1
    d.bevel_depth=r;d.bevel_resolution=(0 if r<.0016 else 1 if r<.012 else 2) if LEAN else res
    d.use_fill_caps=True
    p=d.splines.new('POLY')
    p.points.add(len(pts)-1)
    p.points.foreach_set('co',[u for pt in pts for u in (*pt,1)])
    p.use_cyclic_u=cyclic
    d.materials.append(M[ma])
    return link_obj(name,d)
def roundline(name,pts,r,ma,radius=.05,cyclic=False):
    points=[]
    for j,t in enumerate(pts):
        o=V(t)
        if not cyclic and j in (0,len(pts)-1): points.append(o);continue
        u,w=V(pts[j-1])-o,V(pts[(j+1)%len(pts)])-o
        a=o+u.normalized()*min(u.length*.47,radius)
        b=o+w.normalized()*min(w.length*.47,radius)
        points.extend(a*(1-i/6)**2+o*(2*i/6*(1-i/6))+b*(i/6)**2 for i in range(7))
    return wire(name,points,r,ma,cyclic)
def screw(p,d,r=.012,ma='alloy',deep=True):
    d=V(d).normalized()
    if LEAN:
        disc('Torx | flange',V(p)+d*(r*.14),d,r,r*.44,ma,0,8)
        disc('Hex socket',V(p)+d*(r*.378),d,r*.484,r*.055,'onyx',0,6)
        return
    if deep:disc('Fastener | stem',V(p)-d*(r*.54),d,r*.62,r*1.14,'nickel',0,10)
    if deep:disc('Counterbore',p,d,r*1.39,r*.27,'void',0,16)
    disc('Torx | flange',V(p)+d*(r*.14),d,r,r*.44,ma,r*.12,12)
    disc('Hex socket',V(p)+d*(r*.378),d,r*.484,r*.055,'onyx',0,6)

font=bpy.data.fonts.load(str(MEDIA/'Barlow.ttf')) if (MEDIA/'Barlow.ttf').exists() else bpy.data.fonts[0]
def text3(text,p,x,z,size,ma,tracking=1.02,extr=.00025):
    if ma in ('iron','ink','onyx'):ma='print'
    q=Matrix((V(x).normalized(),V(z).normalized(),V(x).cross(V(z)).normalized())).transposed().to_quaternion()
    if LEAN:p=V(p)+V(x).cross(V(z)).normalized()*max(extr,.0002)
    k=('letters',text,size,ma,tracking,extr)
    if k not in CACHE:
        d=bpy.data.curves.new(text,'FONT');d.font=font
        d.body=text;d.size=size*1.4;d.align_x='CENTER';d.align_y='CENTER'
        d.space_character=tracking;d.resolution_u=1 if LEAN else 5;d.extrude=0 if LEAN else extr
        d.materials.append(M[ma]);CACHE[k]=d
    return link_obj('Stencil  |  '+text,CACHE[k],p,q)
def flank(s,text,x,y,z,size,ma,tracking=1.02):
    return text3(text,(s*x,y,z),s*Y,Z,size,ma,tracking)

def perforated(name,outline,holes,point,offset,ma,b=.001):
    """Tessellate the front and back faces around contour loops, then bridge every edge."""
    from mathutils.geometry import tessellate_polygon
    loops=[]
    for j,path in enumerate([outline]+holes):
        ps=[V((x,y,0.)) for x,y in path]
        if (sum(p.cross(ps[(i+1)%len(ps)]).z for i,p in enumerate(ps))<0) != bool(j):
            ps.reverse()
        loops.append(ps)
    vv=[V(point(p.x,p.y)) for loop in loops for p in loop];n=len(vv)
    ff=list(tessellate_polygon(loops))
    ff+=[tuple(n+i for i in reversed(tri)) for tri in ff]
    k=0
    for loop in loops:
        for i in range(len(loop)):
            a=k+i;c=k+(i+1)%len(loop)
            ff.append((a,c,c+n,a+n))
        k+=len(loop)
    return mesh(name,vv+[p+V(offset) for p in vv],ff,ma,b,nseg=2)

