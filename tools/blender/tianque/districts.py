"""Reusable construction bays. Run after build.py, before pack.mjs.
blender -b -t 9 --python-exit-code 1 -P tools/blender/tianque/districts.py
X runs along the beam. The contact plane is y=0. Each higher-detail
collection adds engineering to the same load path, never swaps the hull.
"""
from pathlib import Path
import sys
import math
import random
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0,str(Path(__file__).parent))
import build as b
from layout import sides
from causeway import causeway, arteries, dorsal
from transfer import transfer, loop

# Long cross-section extrusions with recessed continuous joints.
def bay(f,k,level):
    if k>=20: return dorsal(f,k-20,level)
    if k>=16: return transfer(f,k-16,level)
    if k>=12: return causeway(f,k-12,level)
    if k>=8: return promenade(f,k-8,level)
    def beam(x0,x1,z,y,w,h,coat='steel',cut=0):
        c=min(w*.38,h*.38,cut)
        f.fair([(x0,-z,y,w,h,c),(x1,-z,y,w,h,c)],coat,0)
    def fascia(x0,x1,z,y,w,h,c,end,side):
        # Front and rear splays land on the underlying deck beam.
        f.fair([(x0,-z,y-h*.26,w*.77,h*.48,h*.13),
            (x0+end,-z,y,w,h,h*.18),(x1-end,-z,y,w,h,h*.18),
            (x1,-z,y-h*.26,w*.77,h*.48,h*.13)],c,0,
            [side,side,c,c,c,c,side,side])
    def mast(x,z,y,h,t):
        f.vessel(x,z,[(y,t),(y+h*.19,.87*t),(y+h*.27,.44*t),(y+h*.78,.29*t),
                    (y+h*.81,.18*t),(y+h,.14*t)],'steel',8)
        f.vessel(x,z,[(y+h,t*.21),(y+h+2.9,t*.21)],'strobe',6)
        for side in sides:
            f.rod((x+side*t*1.76,y,z),(x,y+h*.38,z),1.64,'pearl')
    # One side of the district houses the train, the other is a utility
    # trench. Collector, hotel and repair variants share the same sockets.
    light=['glass','atrium','office','hotel','glass','glass','office','atrium'][k]
    c=['slate','ivory','pearl','porcelain','slate','steel','blue','pearl'][k]
    p=['alloy','slate','blue','slate','steel','alloy','slate','blue'][k]
    offset=[-245,61,-147,242,22,146,-315,15][k]
    reach=[205,284,163,137,112,249,125,344][k]
    height=[48,64,96,39,118,69,34,41][k]
    a,d=offset-reach,offset+reach
    industrial=k in (0,4,5,6)
    if k==1:
        # A sunken glazed gallery. The ribs turn down onto the shoulder
        # beyond the window band. Leave a strip of uninterrupted skylight.
        l,r=offset-118,offset+178
        if level=='B':
            fascia(l-18,r+18,24,height+9,113,31,'slate',34,'blue')
            f.rod((l+17,height+16,24),(r-19,height+16,24),78,'atrium',62,n=14)
            beam(l+22,r-23,24,height+47,32,8,'ivory',2)
        if level=='M':
            for s in sides:
                beam(l+9,r-10,24+s*37,height+28,7,9,'alloy',2)
                beam(l+7,r-11,24+s*27,height+39,5,6,'steel')
            for x in (l+14,l+61,r-64,r-16):
                f.rod((x-6,height+16,24),(x+6,height+16,24),89,'pearl',79,n=16)
                for s in sides:
                    f.rod((x,height-13,24+s*65),(x,height+34,24+s*37),9,'alloy')
        if level=='F':
            for x in range(l+22,r-24,12):
                f.rod((x,height+16,24),(x+1.4,height+16,24),81,'slate',65,n=16)
            for s in sides:
                beam(l+24,r-24,24+s*18,height+46,3,2,'copper')
                beam(l+57,r-64,24+s*41,height+31,1,1,'ice')
    if k==7:
        # Two insulated trunks emerge from a single return hood. The
        # shorter one feeds the inboard exchanger under the transverse yoke.
        l,r=offset-199,offset+221
        if level=='B':
            fascia(l-47,l+66,24,height+20,126,69,'alloy',26,'steel')
            for s in sides:
                end=r if s>0 else r-113
                f.rod((l,height+32,24+s*28),(end,height+32,24+s*28),49,'ivory',n=12)
                fascia(end-35,end+59,24+s*28,height+17,62,54,'slate',18,'steel')
        if level=='M':
            for s in sides:
                end=r if s>0 else r-113
                for x in (l+61,l+82,end-27):
                    f.rod((x-5,height+32,24+s*28),(x+5,height+32,24+s*28),54,'alloy',n=12)
                f.rod((l+58,height+32,24+s*53),(end,height+32,24+s*53),7,'copper',n=8)
                f.rod((l+69,height+32,24+s*28),(l+77,height+32,24+s*28),51,'red',n=12)
            for x in (l+103,l+212):
                beam(x,x+15,24,height+60,144,12,'pearl',2)
                for s in sides:
                    f.rod((x+8,height-2,24+s*66),(x+8,height+60,24+s*57),12,'steel')
        if level=='F':
            for s in sides:
                end=r if s>0 else r-113
                for x in range(l+91,end-35,40):
                    f.rod((x-1,height+32,24+s*28),(x+1,height+32,24+s*28),50.4,'steel',n=16)
                beam(l+62,end-20,24+s*13,height+52,3,4,'slate')
                beam(l+62,end-20,24+s*59,height+11,6,3,'alloy')
                for x in range(l+69,end-23,15):
                    beam(x,x+6,24+s*59,height+13,1.3,1.2,'ice')
    if level=='B':
        # The plinth is narrower than its upper flanges, leaving a continuous
        # service reveal. One end carries an exchange, not a row of cubes.
        beam(-499,499,-68,4,99,23,'basalt')
        beam(-498,498,-101,16,30,17,c,5)
        beam(-499,499,-30,12,16,17,'steel')
        fascia(a,d,24,height*.36,136,height*1.15,c,reach*.24,p)
        beam(a+reach*.22,d-reach*.22,24,height*.832,107,height*.26,light)
        fascia(a+reach*.15,d-reach*.14,24,height,118,14,c,reach*.1,p)
        beam(-494,494,111,.8,23,12,p,3)
        if industrial:
            fascia(-457,-156,114,11,56,35,'blue',32,'slate')
        else:
            fascia(-413,430,121,11,32,31,'slate',49,'steel')
        if k in (2,4):
            x=offset+27
            f.fair([(height-.2,x,-16,115,91,19),(height+95,x+14,-16,78,67,13),
                    (height+158,x+35,-16,41,57,9)],p,1)
        return
    if level=='M':
        # Two elevated guideways, flanged expansion joints and a line of
        # inspection apertures live in the shadow of the collector.
        for j,z in enumerate([-83,-59]):
            beam(-499,499,z,17,17,15,'slate',4)
            beam(-499,499,z,24.5,20,2,'alloy')
            for side in sides:
                beam(-499,499,z+side*7.9,26.8,1.52,3.8,'copper')
            if k%3==j:
                for i in range(5):
                    x=-460+99*i if j else 115+69*i
                    e=x+(92 if j else 63)
                    fascia(x,e,z,31.8,12,12,'pearl',7,'blue')
                    beam(x+6,e-6,z,34,12.5,3.4,'atrium' if i%2 else 'glass')
                    beam(x+6,e-6,z,37.7,9,1.6,'ivory')
        for s in sides:
            beam(-499,499,110+s*6.4,8,7.4,7,'copper' if s==1 else 'alloy',2)
        for i in range(9+k%4):
            x=-466+i*931/(8+k%4)
            beam(x-3,x+3,-106,20,41,17,'alloy',2)
            beam(x-3,x+3,111,8,26,13,'slate')
            if i%3==0:
                beam(x-2,x+2,-118,29,6,2,'ice' if i%2 else 'gold')
        # Return stairs and projecting boarding platforms below the
        # illuminated clerestory. Different building heights per branch.
        for s in sides:
            for n in range(2 if height<70 else 4):
                y=height*.19+n*14
                z=24+s*67
                beam(a+reach*.24,d-reach*.24,z,y,5,10,light)
                beam(a+reach*.22,d-reach*.22,z,y+6,10,2.4,p)
            for i in range(1,8):
                x=a+reach*(.15+.21*i)
                f.rod((x-8,3,24+s*81),(x,height*.68,24+s*64),4.4,'alloy',6)
                f.rod((x,height*.68,24+s*64),(x+3,height*1.074,24+s*60),4,'steel')
        beam(a+reach*.23,d-reach*.21,24,height+7.8,46,2,'basalt')
        for i in range(5):
            beam(a+reach*.25,d-reach*.24,6+9*i,height+9,6.1,3,'alloy' if industrial else 'cells')
        # Flexible connections bridge the trench at unequal intervals.
        for x in (a+reach*.29,d-reach*.35):
            f.fair([(-139,x,21,31,34,4),(-99,x,39,23,17,4),
                    (-60,x,41,20,15,2),(39,x+12,38,33,24,5)],p)
            f.rod((x,48,-108),(x,49,-57),2,'ivory')
        if k in (2,4):
            for i in range(3):
                x=offset+60
                h=height+122+11*i
                beam(x-30,x+30,16,h,66,8,'glass' if i!=1 else 'atrium')
                beam(x-33,x+33,16,h+5,73,3,'alloy')
            mast(offset+60,16,height+151,92,7)
        elif k in (0,1,7):
            mast(offset+reach*.55,58,height+4,55,5)
        if industrial:
            for i in range(4):
                x=-396+59*i
                beam(x-21,x+21,114,29,38,4,'basalt')
                for j in range(4):
                    beam(x-16+j*9,x-10+j*9,114,34,34,9,'alloy')
        else:
            beam(-356,372,136,18,6,10,light)
            beam(-356,372,137,25,11,3,'ivory')
        # Hook-up pads. A pressure trunk extends well beyond the building.
        x0,x1=(d+13,484) if offset<0 else (-484,a-13)
        if x1-x0>135:
            fascia(x0,x1,21,4,78,29,p,16,'steel')
            beam(x0+21,x1-21,24,19,64,2,'seam')
            beam(x0+22,x1-25,24,20.5,49,1.7,'slate')
            for s in sides:
                beam(x0+27,x1-27,24+s*22,21.6,1.4,.75,'amber')
        return
    # Hoses, cabin mullions, tie-downs and handrails. Measured in metres.
    for j in range(2):
        z=-127-7*j
        f.rod((-497,9,z),(497,9,z),5.4,'copper' if j else 'alloy',n=10)
        for x in [-419,-192,57,345]:
            f.rod((x,9,z),(x+4,9,z),7.6,'blue',n=10)
    for i in range(28):
        x=-485+i*36
        beam(x-1,x+1,-126,6,26,13,'slate',1)
        if i%2==0:
            beam(x-2,x+2,-29,21,10,3,'steel')
            beam(x-1.42,x+1.42,-29,23,1,.84,'ice')
    for s in sides:
        z=24+s*73
        start=a+reach*.24
        stop=d-reach*.24
        beam(start,stop,z,7,9,2,'slate')
        beam(start,stop,z+s*4,9.3,.19,.19,'amber')
        for i in range(math.ceil((stop-start)/5.5)):
            x=start+5.5*i
            beam(x,x+.22,z+s*4,8.5,.19,1.5,'alloy')
        for i in range(16):
            x=start+(stop-start)*(i+.5)/16
            beam(x-.56,x+.56,24+s*54,height*.89,3,height*.19,'steel')
        beam(start,stop,24+s*55,height*.96,4.7,1.4,'alloy')
        for j in range(10):
            x=start+(stop-start)*(j+.5)/10
            beam(x-3.5,x+3.5,24+s*56,height*.97,1.1,.71,'gold' if j%3 else 'ice')
    for i in range(8):
        x=offset+(i-3.5)*reach*.17
        z=59 if industrial else -11
        beam(x-7,x+7,z,height+8,15,4,'slate',1)
        for j in range(3):
            beam(x-5,x+5,z+4*j-4,height+10.4,2.7,1,'steel')
    for x in (a+reach*.29,d-reach*.35):
        for s in sides:
            for j in range(8):
                z=-95+6*j
                beam(x+s*9.5-1,x+s*9.5+1,z,41,1.6,16,'alloy')
            beam(x+s*9.5-1,x+s*9.5+1,-74,49,48,1,'copper')
        mast(x,-107,46,10,1.25)

def promenade(f,k,level):
    # Continuously pressurised orbital high street. Two offset decks overlap
    # a shared window ribbon, outside which runs an exposed maintenance tram.
    def beam(x0,x1,z,y,w,h,coat='steel',cut=0):
        c=min(w*.38,h*.38,cut)
        f.fair([(x0,-z,y,w,h,c),(x1,-z,y,w,h,c)],coat,0)
    paint=['pearl','ivory','slate','pearl'][k]
    light=['office','atrium','glass','glass'][k]
    hub=[-215,40,205,158][k]
    if level=='B':
        beam(-503,503,0,-94,272,237,'blue',32)
        # Deep Y piers bridge the gaps between the pressure jackets.
        # Land in the unbroken lower chord even in an open truss sector.
        for x in (-325,325):
            f.fair([(-997,x,-40,112,162,20),(-836,x,-32,94,161,19),
                    (-412,x,0,66,119,14),(-165,x,0,224,233,27)],'slate',1)
            for s in sides:
                f.rod((x,-765,-22),(x+s*166,-184,22),36,'alloy',51)
            beam(x-61,x+61,24,-856,179,25,'copper')
        beam(-503,503,-27,34,214,78,'steel',13)
        beam(-504,504,-29,67,252,31,paint,11)
        beam(-504,504,101,12,51,41,light)
        beam(-504,504,158,5,45,36,'slate',10)
        beam(-504,504,-144,35,48,29,'glass')
        beam(-504,504,-154,12,60,8,'alloy')
        beam(-504,504,188,-25,59,38,'slate')
        beam(-504,504,181,-45,72,16,'copper')
        if k!=3:
            h=[122,224,184,0][k]
            f.fair([(42,hub,20,288,238,45),(h*.71,hub-14,13,258,198,33),
                    (h,hub-62,13,169,168,16)],'slate',1)
            beam(hub-164,hub+31,-10,h+9,186,37,light,9)
            beam(hub-179,hub+51,-10,h+33,207,18,paint,6)
        if k==1:
            f.fair([(208,hub,-16,62,69,9),(462,hub+72,-16,49,39,7),
                    (535,hub+89,-16,24,34,6)],'ivory',1)
            f.rod((hub+89,524,16),(hub+89,640,16),7,'steel')
            f.rod((hub+89,640,16),(hub+89,647,16),8,'strobe')
        return
    if level=='M':
        for s in sides:
            for i in range(3):
                beam(-502,502,(-168 if s<0 else 126),19+i*9,8,1.7,'alloy')
            for j in range(10):
                x=-470+99*j
                beam(x,x+6,(-163 if s<0 else 127),25,21,52,'steel')
                f.rod((x,51,s*126),(x+18,-53,s*204),10,'slate',14)
        for z in [135,166,203]:
            beam(-501,501,z,23 if z!=203 else 0,13,13,'copper' if z==166 else 'alloy',5)
        for i in range(5):
            x=-485+i*201
            beam(x,x+176,39,83,56,4,'seam')
            beam(x+6,x+170,43,86,40,4,'cells' if k!=3 else 'steel')
            beam(x+3,x+173,-109,84,38,5,'blue')
            if i%2==0:
                beam(x+6,x+33,-109,87,17,2,'amber')
                beam(x+3,x+9,206,7,5,4,'ice')
        if k!=3:
            h=[122,224,184][k]
            for i in range(3):
                beam(hub-168,hub+39,-10,h-4+11*i,190,2,'alloy')
            for i in range(5):
                x=hub-148+34*i
                f.rod((x,h+42,71),(x,h+56+14*i,71),3.7,'slate')
                beam(x-10,x+12,-1,h+47,92,12,'steel',4)
            for s in sides:
                f.rod((hub+92,52,94*s),(hub+16,h-6,94*s),18,'ivory',29)
        else:
            for z in (-64,-29,6):
                beam(-460,366,z,92,25,25,'copper',9)
                for x in (-385,-268,52,137,311):
                    beam(x,x+14,z,94,34,28,'slate',7)
        return
    for i in range(32):
        x=-490+31*i
        for z in (-169,130):
            beam(x,x+1,z,19,3,33,'alloy')
            beam(x+3,x+15,z,39,2,1,'gold' if k==1 else 'ice')
        beam(x,x+2,170,28,21,8,'slate')
        beam(x,x+1,174,36,1,6,'steel')
    beam(-498,498,174,39,.33,.41,'amber')
    for j in range(8):
        x=-419+98*j
        beam(x,x+67,189,4,19,17,'pearl',3)
        beam(x+2,x+64,189,6,20,5,light)
        beam(x+2,x+64,189,13,13,2,'steel')
        for s in sides: beam(x+8,x+59,189+s*10,8,1,.5,'ice')

def prototypes():
    b.scene.unit_settings.system='METRIC'
    for k in range(23):
        name='District'+str(k)
        group=bpy.data.collections.new(name)
        b.scene.collection.children.link(group)
        objects=[b.assemble(name+level,lambda f:bay(f,k,level),group) for level in 'BMF']
        group.objects[0].location.y=k*440
        meshes=[]
        verts=[]
        tris=[]
        for ob in objects:
            ob.location.y=k*440
            me=b.evaluate(ob)
            meshes.append(me)
            tris.extend((b.read_array(me.loop_triangles,'vertices',3,'i')+len(verts)).tolist())
            verts.extend(b.read_array(me.vertices,'co').tolist())
        tree=BVHTree.FromPolygons(verts,tris,all_triangles=True)
        for obj,me in zip(objects,meshes):
            b.output(obj.name,me,tree)
            bpy.data.meshes.remove(me)
    (b.out/'districts.json').write_text(b.json.dumps(b.index))
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            area.spaces.active.clip_end=35000
            area.spaces.active.region_3d.view_distance=2300
            area.spaces.active.region_3d.view_location=(0,1580,0)
            area.spaces.active.shading.color_type='MATERIAL'
    bpy.ops.wm.save_as_mainfile(filepath=str(b.directory/'Districts.blend'),compress=True)

def mountings():
    # Project onto the real cladding of this build, not a second approximate
    # ring surface. Internal webs and faces buried under another plate are
    # rejected before the catalogue is streamed.
    bpy.ops.wm.open_mainfile(filepath=str(b.directory/'Tianque.blend'))
    mounts=[]
    arteries(mounts)
    loop(mounts)
    # Control points match layout.orbital_band. The shoulders of the
    # express line follow the outside of each span by exact chord length.
    for r,y,w,h,rot in [(34800,0,3610,2230,0),(23800,17800,2670,1460,1),
                         (28600,-16600,1840,1720,0),(13100,-29700,1150,770,0)]:
        edge=r+w*.338
        scale=w/3200
        count=round(math.tau*edge/(1024*scale))
        # Each radial interchange serves a run of low service decks,
        # interrupted by a transfer hall or an observation tower. Keep
        # the tall terminals separated; do not loop a fixed kit sequence.
        def frontage(n,level):
            route=random.Random(f'tianque/{r}/{level}/frontage')
            span=[0]
            while len(span)<n:
                span.extend([3]*route.randint(1,4))
                span.append(route.choice((0,0,2) if level=='rim' else (0,2,2)))
                if route.random()<.54: span.append(3)
                span.append(route.choice((0,1,2)))
            if span[n-1]!=3: span[n-1]=3
            return span
        order=frontage(count,'roof')
        for i in range(count):
            t=math.tau*i/count
            si,co=math.sin(t),math.cos(t)
            sx=2*edge*math.sin(math.pi/count)/1000
            mounts.append([8+order[i],rot,sx*co,0,-sx*si,0,h/2020,0,scale*si,0,scale*co,
                           si*edge,y+h*.378,co*edge])
        # Outboard passenger concourse runs on the rim's lower flange.
        # This flange continues across service gaps in the upper shell.
        radius=37636 if r==34800 else r+w*.573
        height=-170 if r==34800 else y-h*.16
        size=.69 if r==34800 else h/1850
        n=round(math.tau*radius/(1020*size))
        along=2*radius*math.sin(math.pi/n)/1000
        order=frontage(n,'rim')
        for i in range(n):
            t=math.tau*i/n
            si,co=math.sin(t),math.cos(t)
            mounts.append([12+order[i],rot,-along*co,0,along*si,
                           size*si,0,size*co,0,size,0,radius*si,height,radius*co])
    for group in ('Equator','Residence','Works','Passenger','Capital','Freight','Spindle'):
        rnd=random.Random(group+'/districts/05')
        rotor=group=='Residence'
        objects=[bpy.data.objects[group+'_'+layer].data for layer in ('Shell','Trim')]
        excluded={'glass','atrium','cells','ice','gold','strobe','hot','white','office','hotel'}
        protected=[]
        verts=[]
        tris=[]
        for mesh in objects:
            mesh.calc_loop_triangles()
            protected.extend(mesh.materials[t.material_index].name in excluded for t in mesh.loop_triangles)
            tris.extend((b.read_array(mesh.loop_triangles,'vertices',3,'i')+len(verts)).tolist())
            verts.extend(b.up(b.read_array(mesh.vertices,'co')).tolist())
        tree=BVHTree.FromPolygons(verts,tris,all_triangles=True)
        start=len(mounts)
        for mesh in objects:
            coords=[Vector(v) for v in b.up(b.read_array(mesh.vertices,'co'))]
            for p in mesh.polygons:
                if p.area<26600 or len(p.vertices)<4: continue
                if mesh.materials[p.material_index].name in excluded: continue
                ring=[coords[i] for i in p.vertices]
                n=Vector((p.normal.x,p.normal.z,-p.normal.y))
                o=sum(ring,Vector())/len(ring)
                # Tangent and co-tangent define an orthonormal, right-handed
                # basis even on the taper of the three transfer arms.
                u=max((r-ring[i-1] for i,r in enumerate(ring)),key=lambda v:v.length_squared)
                if u.length<123: continue
                z=u.cross(n).normalized()
                u=n.cross(z).normalized()
                if not u.length: continue
                us=[(v-o).dot(u) for v in ring]
                zs=[(v-o).dot(z) for v in ring]
                ux,uz=min(us),min(zs)
                w,h=max(us)-ux,max(zs)-uz
                if w<177 or h<49 or p.area<.47*w*h: continue
                if max(abs((v-o).dot(n)) for v in ring)>45: continue
                long=w>2700 and w>h*3
                # Put the continuous rail on a narrow ribbon of its own.
                # Broad panels retain areas of intact thermal blanket.
                nx=max(1,round(w/rnd.uniform(760,1270)))
                nz=max(1,round(h/rnd.uniform(310,590)))
                for j in range(nz):
                    t=(j+.5)/nz
                    v=uz+h*t
                    across=[]
                    for i,y in enumerate(zs):
                        if (zs[i-1]<=v<y) or (y<=v<zs[i-1]):
                            across.append(us[i-1]+(us[i]-us[i-1])*(v-zs[i-1])/(y-zs[i-1]))
                    if len(across)<2: continue
                    left,right=min(across),max(across)
                    length=(right-left)/nx
                    if length<145: continue
                    deep=min(1.34,h/nz/321)
                    if deep<.16: continue
                    if nz>2 and j%2==1 and not long and rnd.random()<.54: continue
                    direction=1 if rnd.random()>.5 else -1
                    route=rnd.choice([1,3,7,0,6])
                    previous=None
                    for i in range(nx):
                        mid=left+(i+.5)*length
                        spot=o+u*mid+z*v
                        # Footing and the two ends of the guideway must land
                        # on hull. Cast back to support curved shoulder panels.
                        foot,normal,face,_=tree.ray_cast(spot+n*38,-n,80)
                        if foot is None or normal.dot(n)<.94 or abs((foot-spot).dot(n))>16: continue
                        if tree.ray_cast(foot+n*.58,n,360)[0] is not None: continue
                        sx=length/1000
                        sz=deep
                        sy=min(1.19,math.sqrt(sx*sz)*rnd.uniform(.73,1.3))
                        if not long:
                            sx*=rnd.uniform(.72,.982)
                            sz*=rnd.uniform(.54,.91)
                        if min(sz,sx)<.13: continue
                        if any(tree.ray_cast(foot+u*(s*476*sx)+n*24,-n,54)[0] is None for s in sides): continue
                        if not long and rnd.random()<.22: continue
                        # Keep a continuous avenue clear of perpendicular rails.
                        rad=math.hypot(foot.x,foot.z)
                        if group in ('Equator','Residence','Works'):
                            # Leave the viaduct on each outer web clear.
                            if long and abs(n.y)<.22 and abs(n.x*foot.x+n.z*foot.z)<rad*.32: continue
                            if any(abs(rad-edge)<width and abs(foot.y-yy)<height for edge,yy,width,height in [
                                (37636,-170,95,170),(25330,17566,76,151),
                                (29654,-16875,88,182),(13759,-29823,48,85)]): continue
                            if any(abs(rad-edge)<width and abs(foot.y-yy)<height for edge,yy,width,height in [
                                (36020,809,446,347),(24700,18351,327,236),
                                (29221,-15950,269,270),(13490,-29409,131,125)]): continue
                            if not long and n.y>.78 and rad>12000 and rnd.random()<.45: continue
                        if group=='Spindle' and rnd.random()<.46: continue
                        if max(abs(foot.x),abs(foot.z))<6000 and abs(foot.y)>43200: continue
                        if group in ('Capital','Passenger'):
                            a=2*math.pi/3 if group=='Capital' else 0
                            x=foot.x*math.cos(a)-foot.z*math.sin(a)
                            r=foot.x*math.sin(a)+foot.z*math.cos(a)
                            if r>41800 and abs(x)<1230: continue
                        style=route if long and rnd.random()<.5 else rnd.randint(0,7)
                        if n.y<-.67: style=rnd.choice([0,5,6,7])
                        if w<470 and h<230: style=rnd.choice([0,3,6])
                        # The rail stays continuous across kilometre bays,
                        # but long uninterrupted lines of identical roofs
                        # give away the pitch of the instances.
                        if long and style==previous:
                            style=(6,7,5,1,6,0,3,1)[style]
                        previous=style
                        # The source polygon may lie *behind* a collector.
                        # Check the final seat and both ends of the guideway
                        # against the actual triangle hit, not the source.
                        if protected[face]: continue
                        if n.y>.55 and rad>11500:
                            def clear(point):
                                _,_,hit,_=tree.ray_cast(point+n*36,-n,68)
                                return hit is not None and not protected[hit]
                            if not all(clear(foot+u*(s*453*sx)+z*(t*103*sz)) for s in sides for t in sides): continue
                        mounts.append([style,int(rotor),*(u*(sx*direction)),*(n*sy),*(z*(sz*direction)),*foot])
        print(group,len(mounts)-start,'foundations',flush=True)
    target=Path('assets/station/districts.bin')
    np.asarray(mounts,dtype='<f4').tofile(target)
    print(len(mounts),'total',flush=True)

prototypes()
if '--kit-only' not in sys.argv: mountings()
