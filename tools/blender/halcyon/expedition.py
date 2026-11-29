"""Expedition pressure hull and fitted deck. Metres, nose toward -Y in design space."""
import math
from pathlib import Path

import bpy
from mathutils import Vector

scene = bpy.context.scene
V = Vector
group = 'Hull'

def material(name, rgb, metal=0, rough=.42, emission=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    if emission:
        p.inputs['Emission Color'].default_value = (*rgb, 1)
        p.inputs['Emission Strength'].default_value = emission
    return m

ivory = material('Ceramic | limestone', (.62,.65,.61), .14, .37)
pale = material('Ceramic | pearl', (.78,.79,.72), .32,.32)
grey = material('Titanium | bead blasted', (.19,.235,.245),.72,.34)
navy = material('Enamel | deep petrol', (.034,.096,.105),.61,.27)
dark = material('Graphite | heat shield', (.047,.058,.067),.72,.37)
black = material('Gaskets', (.013,.019,.024),.24)
bronze = material('Titanium | hot section', (.26,.20,.15),.78,.32)
ochre = material('Enamel | signal orange', (.77,.205,.041),.43)
glass = material('glass', (.052,.12,.145),.13,.115)
glass.node_tree.nodes.get('Principled BSDF').inputs['Transmission Weight'].default_value=.69
warm = material('Cabin lamps', (1,.65,.32),.1,.3,4)
cold = material('Position lights', (.28,.8,1),.12,.3,4)
cloth = material('Upholstery', (.145,.22,.23),.04,.73)
sand = material('Linen', (.62,.53,.4),.02,.76)
wood = material('Bamboo composite', (.31,.17,.09),.08,.47)

marked = material('ceramic-print',(1,1,1),.14,.38)
graph = marked.node_tree
ink = graph.nodes.new('ShaderNodeTexImage')
ink.image = bpy.data.images.load(str(Path(__file__).with_name('hull-markings.png')))
ink.image.pack()
uv_node = graph.nodes.new('ShaderNodeUVMap')
uv_node.uv_map = 'Metric'
graph.links.new(uv_node.outputs['UV'],ink.inputs['Vector'])
graph.links.new(ink.outputs['Color'],graph.nodes['Principled BSDF'].inputs['Base Color'])

def finish(o, name, mat, bevel=0):
    o.name = name
    o['section'] = group
    o.data.materials.append(mat)
    if bevel:
        b = o.modifiers.new('Machined edges','BEVEL')
        b.width = bevel
        b.segments = 3
        o.modifiers.new('Face normals','WEIGHTED_NORMAL')
    return o

def mesh(name, vs, fs, mat, bevel=0):
    me = bpy.data.meshes.new(name)
    me.from_pydata(vs, [], fs)
    me.update()
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return finish(o,name,mat,bevel)

def box(name, pos, dims, mat, bevel=.04):
    x,y,z = [v/2 for v in dims]
    vs = [(a*x,b*y,c*z) for c in (-1,1) for b in (-1,1) for a in (-1,1)]
    o = mesh(name,vs,[(0,2,3,1),(4,5,7,6),(0,1,5,4),(1,3,7,5),(3,2,6,7),(2,0,4,6)],mat,bevel)
    o.location = pos
    return o

def bar(name,a,b,w,h,mat):
    axis = V(b)-V(a)
    o = box(name,(V(a)+V(b))/2,(w,h,axis.length),mat,min(w,h)*.17)
    o.rotation_euler = axis.to_track_quat('Z','Y').to_euler()
    return o

def panel(name,points,mat,thick=.09,bevel=.035,outward=None):
    # Keep parallel facets thick enough to catch a rim of light at grazing angles.
    pts = [V(v) for v in points]
    normal = (pts[1]-pts[0]).cross(pts[-1]-pts[0]).normalized()
    if outward is not None and normal.dot(V(outward)) < 0:
        pts.reverse()
        normal = -normal
    n = len(pts)
    return mesh(name,pts+[v-normal*thick for v in pts],
                [tuple(range(n)),tuple(reversed(range(n,2*n)))]+
                [((i+1)%n,i,i+n,(i+1)%n+n) for i in range(n)],mat,bevel)

def patch(name,quad,u0,u1,v0,v1,mat,lift=0,print_row=None):
    a,b,c,d = map(V,quad)
    normal = (b-a).cross(d-a).normalized()
    # Crown the middle of each pressed skin, carrying the same surface through
    # appliques, rebates and seals. The silhouette stays on the station lines.
    width = .5*((b-a).length+(c-d).length)
    length = .5*((d-a).length+(c-b).length)
    crown = min(.095, .030*min(width,length))
    def point(u,v):
        arch = math.sin(math.pi*u)*math.sin(math.pi*v)
        return a.lerp(b,u).lerp(d.lerp(c,u),v)+normal*(lift+crown*arch)
    cols = max(1,min(10,math.ceil(width*(u1-u0)/.34)))
    rows = max(1,min(12,math.ceil(length*(v1-v0)/.48)))
    verts = [point(u0+(u1-u0)*i/cols,v0+(v1-v0)*j/rows)
             for j in range(rows+1) for i in range(cols+1)]
    stride = cols+1
    faces = [(i+j*stride,i+1+j*stride,i+1+(j+1)*stride,i+(j+1)*stride)
             for j in range(rows) for i in range(cols)]
    top = len(faces)
    if mat!=glass:
        # The rolled return follows the perimeter only. The graphite backing
        # and gasket under it are already watertight.
        border = (list(range(cols+1))+
                  [j*stride+cols for j in range(1,rows+1)]+
                  [rows*stride+i for i in range(cols-1,-1,-1)]+
                  [j*stride for j in range(rows-1,0,-1)])
        start = len(verts)
        verts.extend([verts[n]-normal*.032 for n in border])
        for n,idx in enumerate(border):
            nxt=(n+1)%len(border)
            faces.append((border[nxt],idx,start+n,start+nxt))
    obj=mesh(name,verts,faces,marked if print_row is not None else mat)
    if print_row is not None:
        layer=obj.data.uv_layers.new(name='Metric')
        for face in obj.data.polygons[:top]:
            for li in face.loop_indices:
                v,u=divmod(obj.data.loops[li].vertex_index,stride)
                layer.data[li].uv=(.002+.996*(1-v/rows),print_row+.002+.496*(1-u/cols))
    for poly in obj.data.polygons[:top]:
        poly.use_smooth=True
    return obj

def ellipse(name,pos,dims,mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20,ring_count=12,location=pos)
    o=bpy.context.object
    o.scale=dims
    for p in o.data.polygons: p.use_smooth=True
    return finish(o,name,mat)

# Longitudinal pressure hull. Each station holds half-width, keel and roof.
stations = [
    (-18.4,.36,2.77,3.07),(-17.0,1.63,2.42,3.35),(-13.8,2.23,2.04,3.76),
    (-11.6,2.62,1.88,4.18),(-8.5,3.27,1.55,6.00),(-6.6,3.55,1.48,6.35),
    (-3.8,3.94,1.40,6.45),(-1.8,4.22,1.39,6.31),(2.0,4.38,1.36,6.00),
    (5.0,4.30,1.36,5.81),(9.7,4.01,1.36,5.54),(13.6,3.59,1.43,5.34),
    (15.6,3.24,1.51,5.12)]
def section(st,s):
    y,w,k,r=st
    return [V((s*w*x,y,k+(r-k)*z)) for x,z in
            [(0,1),(.62,.99),(.9,.79),(1,.56),(.98,.30),(.79,.055),(.57,0),(0,0)]]

for s in [-1,1]:
    for i,(st,en) in enumerate(zip(stations,stations[1:])):
        f,t=section(st,s),section(en,s)
        for j in range(7):
            group = ('Roof' if j<2 else 'Port' if s<0 else 'Starboard') if j<5 else 'Keel'
            q=[f[j],f[j+1],t[j+1],t[j]]
            if s<0: q=q[::-1]
            windshield = i in (3,4) and j in (0,1,2)
            windows = i in (7,8) and j in (2,3)
            m = (glass if windshield or windows else
                 navy if j==3 or (j==2 and i<3) else dark if j>=4 else ivory)
            if m != glass:
                normal=(q[1]-q[0]).cross(q[3]-q[0]).normalized()
                panel('Hull skin',[p-normal*.065 for p in q],black,.075,.022)
            patch('Window' if m==glass else 'Shell course',q,.005,.995,.005,.995,m,.029,
                  print_row=.5 if i==8 and j==1 else None)
            if windshield or windows:
                for v0,v1 in [(0,.016),(.984,1)]: patch('Glazing seal',q,0,1,v0,v1,black,.035)
                for a,b in ([(.98,1)] if j==0 and windshield else [(0,.022),(.978,1)]): patch('Window frame',q,a,b,0,1,grey,.038)
            if j==1 and i in (1,2,6,9,10):
                patch('Access panel',q,.16,.82,.10,.90,grey,.038)
                patch('Hatch face',q,.177,.803,.12,.88,ivory,.055)
            if j==2 and (i==6 if s>0 else i==5):
                for u in [.18,.32,.46]: patch('Survey stripes',q,u,u+.075,.05,.94,ochre,.055)
    group = 'Port' if s<0 else 'Starboard'
    p=section(stations[-1],s)
    lip=[V((s*x,15.59,z)) for x,z in [(0,4.55),(1.88,4.55),(2.30,4.14),(2.34,3.62),(2.34,2.26),(2.19,1.68),(1.65,1.63),(0,1.63)]]
    for j in range(7):
        # Extrude symmetrically forward (-Y) on both sides so port and starboard frames meet flush at the centreline.
        panel('Aft pressure frame',[p[j],lip[j],lip[j+1],p[j+1]],grey,.21,outward=(0,1,0))
        mid = (lip[j]+lip[j+1])*0.5
        inward = V((0,15.59,3.10)) - mid
        inward.y = 0
        panel('Recessed jamb',[lip[j],lip[j]-V((0,.62,0)),lip[j+1]-V((0,.62,0)),lip[j+1]],dark,.10,outward=inward)

# Swept engine shoulders. Both top skins and exhaust tunnels use the same stations.
def pod_ring(s,y,x,w,z,h):
    return [V((s*(x+w*u),y,z+h*v)) for u,v in
            [(-.7,1),(.54,1),(.95,.66),(1,-.42),(.68,-.92),(-.63,-1),(-1,-.54),(-1,.52)]]

def wing_station(row,side):
    x,a,b,z,height=row
    return [V((side*x,a+(b-a)*u,z+height*v)) for u,v in
            [(0,.10),(.14,.77),(.54,1),(.83,.61),(1,.1),(.75,-.32),(.23,-.41)]]

for s in [-1,1]:
    group = 'Port' if s<0 else 'Starboard'
    pod=[(-6.3,3.92,.42,2.12,.28),(-4.4,4.36,.75,2.22,.40),(-2.2,5.22,.99,2.33,.62),
         (.4,5.67,1.23,2.55,.77),(3.25,6.14,1.82,3.17,1.19),
         (7.7,6.65,1.97,3.31,1.35),(11.0,6.80,1.98,3.05,1.28),(14.8,6.70,1.73,2.97,1.06),
         (17.45,6.56,1.53,2.91,.86)]
    rings=[pod_ring(s,*v) for v in pod]
    for i,(a,b) in enumerate(zip(rings,rings[1:])):
        for j in range(8):
            l=(j+1)%8
            q=[a[j],a[l],b[l],b[j]]
            if s<0:q=q[::-1]
            m=ivory if j in (0,1,7) and i in (0,1,2,3,4,6) else navy if i<7 and j in (0,1,2,7) else dark
            panel('Nacelle casting',q,black)
            patch('Nacelle shield',q,.01,.99,.008,.992,m,.043,
                  print_row=0 if i==3 and j==0 else None)
            if j==0 and i==4:
                patch('Intake well',q,.16,.83,.09,.93,dark,.082)
                for louver in range(8):
                    f=.13+louver*.094
                    patch('Intake vane',q,.19,.80,f,f+.038,grey,.11)
            if j==0 and i==6:
                patch('Thermal shield',q,.15,.86,.1,.91,bronze,.065)
                for n in range(5): patch('Cooling slot',q,.21,.8,.18+n*.14,.21+n*.14,dark,.084)
    last=rings[-1]
    inner=pod_ring(s,17.4,6.56,1.28,2.91,.62)
    throat=pod_ring(s,16.05,6.56,1.12,2.91,.52)
    pod_center=V((s*6.56,16.8,2.91))
    for j in range(8):
        k=(j+1)%8
        panel('Nozzle lip',[last[j],inner[j],inner[k],last[k]],bronze,.09,.028,outward=(0,1,0))
        mid=(inner[j]+inner[k]+throat[j]+throat[k])*0.25
        inward=V((s*6.56,mid.y,2.91))-mid
        panel('Exhaust tunnel',[inner[j],throat[j],throat[k],inner[k]],dark,.09,.022,outward=inward)
    panel('Exhaust plenum',throat,black,.09,.02,outward=(0,1,0))
    for dx in [-.82,-.55,-.27,0,.27,.55,.82]:
        bar('Exhaust guide',(s*(6.56+dx),16.5,2.47),(s*(6.56+dx+.08),16.93,3.32),.065,.28,bronze)
    for z in [2.68,2.91,3.14]:
        box('Thermal element',(s*6.56,16.16,z),(1.82,.06,.042),ochre,.012)
    # Articulated convergent-divergent nozzle petals (animated via petals-0/1 iris scale).
    # Root sits deep inside the nozzle lip and slightly proud of the throat so iris=0.93 never leaves a gap.
    petal_group='petals-0' if s<0 else 'petals-1'
    group=petal_group
    p_root=pod_ring(s,17.20,6.56,1.38,2.91,.69)
    p_tip=pod_ring(s,17.56,6.56,1.24,2.91,.59)
    for j in range(8):
        k=(j+1)%8
        for frac0,frac1,layer in ((.02,.52,0),(.48,.98,1)):
            p0=p_root[j].lerp(p_root[k],frac0)
            p1=p_root[j].lerp(p_root[k],frac1)
            q0=p_tip[j].lerp(p_tip[k],frac0)
            q1=p_tip[j].lerp(p_tip[k],frac1)
            c0=V((s*6.56,p0.y,2.91))
            c1=V((s*6.56,q0.y,2.91))
            out0=(p0-c0).normalized()
            out1=(q0-c1).normalized()
            off = .018 if layer else 0.0
            pts=[p0+out0*off,p1+out0*off,q1+out1*off,q0+out1*off]
            panel('Nozzle petal',pts,bronze if layer==0 else dark,.038,.008,outward=(out0+out1)*.5)
            mid_a=(pts[0]+pts[1])*.5+out0*.018
            mid_b=(pts[2]+pts[3])*.5+out1*.014
            bar('Petal stiffener',mid_a,mid_b,.042,.028,grey)
    group = 'Port' if s<0 else 'Starboard'
    # A continuous cranked chine grows from the pressure hull into the propulsion bays.
    rib=[(4.0,-5.4,13.8,2.01,.47),(4.7,-4.0,14.0,2.01,.56),
         (7.6,.85,13.92,2.54,.79),(10.1,5.9,14.08,2.94,.50),(12.8,11.8,14.87,3.79,.24),(13.0,12.5,14.91,3.97,.16)]
    ribs=[wing_station(row,s) for row in rib]
    for a,b in zip(ribs,ribs[1:]):
        for j in range(7):
            k=(j+1)%7
            q=[a[j],b[j],b[k],a[k]]
            if s<0:q=q[::-1]
            panel('Chine frame',q,dark)
            patch('Chine plating',q,.008,.992,.012,.988,navy if j in (0,3) else ivory if j<3 else dark,.042)
    for y in (10.2,11.1,12.0):
        box('Wingtip position strip',(s*12.70,12.45+(y-10.2)*.8,3.94),(.08,.32,.07),cold,.02)
    panel('Wing end plate',ribs[-1],navy,.08,.025,outward=(s,0,0))
    # Recessed nacelle auxiliary intake with splitter vanes, outer cowl bezel and recessed approach lamps.
    inlet_rim=rings[0]
    inlet_in=pod_ring(s,-6.30,3.92,.33,2.12,.21)
    inlet_back=pod_ring(s,-5.78,3.92,.30,2.12,.19)
    for j in range(8):
        k=(j+1)%8
        panel('Intake bezel',[inlet_rim[j],inlet_in[j],inlet_in[k],inlet_rim[k]],grey,.065,.018,outward=(0,-1,0))
        mid=(inlet_in[j]+inlet_in[k])*.5
        panel('Intake duct',[inlet_in[j],inlet_back[j],inlet_back[k],inlet_in[k]],dark,.05,.012,outward=V((s*3.92,mid.y,2.12))-mid)
    panel('Intake plenum',inlet_back,black,.06,.01,outward=(0,-1,0))
    for k_v in range(4):
        vz=1.98+k_v*.093
        box('Intake splitter vane',(s*3.92,-6.08,vz),(.58,.34,.022),grey,.006)
    box('Intake center strut',(s*3.92,-6.08,2.12),(.036,.36,.36),dark,.008)
    # Recessed wheel wells and articulated gear bay doors (animated via gear-*-door-port/stbd).
    if s>0:
        # Nose wheel well (centred on hull keel at y=-8.0)
        group='Keel'
        box('Nose well surround',(0,-7.95,1.59),(2.06,2.46,.14),dark,.028)
        box('Nose well interior',(0,-7.95,1.76),(1.82,2.24,.34),black,.012)
        for wy in (-8.75,-7.95,-7.15):
            box('Nose well rib',(0,wy,1.89),(1.80,.07,.08),grey,.010)
        for ds,tag in [(-1,'port'),(1,'stbd')]:
            group='gear-nose-door-'+tag
            hx=ds*.95
            # Compact bay doors expose the oleo barrel, hydraulic hose and torque links cleanly when landed.
            box('Nose bay door skin',(hx-ds*.02,-7.95,1.29),(.048,2.24,.54),dark,.012)
            box('Nose bay door inner',(hx-ds*.050,-7.95,1.29),(.020,2.08,.44),grey,.007)
            for ry in (-8.65,-7.95,-7.25):
                box('Nose door stiffener',(hx-ds*.064,ry,1.29),(.022,.058,.40),dark,.005)
            for hy in (-8.75,-7.15):
                box('Nose door hinge',(hx,hy,1.55),(.09,.12,.09),bronze,.012)
    # Main wheel well under each engine nacelle at y=9.3
    group='Port' if s<0 else 'Starboard'
    box('Main well surround',(s*5.75,9.30,1.93),(1.60,2.44,.14),dark,.028)
    box('Main well interior',(s*5.75,9.30,2.14),(1.38,2.22,.36),black,.012)
    for wy in (8.55,9.30,10.05):
        box('Main well rib',(s*5.75,wy,2.28),(1.36,.07,.08),grey,.010)
    mtag='gear-main-stbd' if s>0 else 'gear-main-port'
    for ds,tag in [(-1,'port'),(1,'stbd')]:
        group=mtag+'-door-'+tag
        hx=s*5.75+ds*.72
        box('Main bay door skin',(hx-ds*.02,9.30,1.67),(.048,2.22,.48),dark,.012)
        box('Main bay door inner',(hx-ds*.048,9.30,1.67),(.020,2.06,.38),grey,.007)
        for ry in (8.65,9.30,9.95):
            box('Main door stiffener',(hx-ds*.062,ry,1.67),(.022,.058,.34),dark,.005)
        for hy in (8.50,10.10):
            box('Main door hinge',(hx,hy,1.91),(.09,.12,.09),bronze,.012)
    # Main undercarriage with paired load paths, oleo, hydraulic hoses and multi-pad foot.
    for y,x,top in [(9.3,5.75,2.55),(-8.0,2.36,2.02)]:
        group='gear-nose' if y<0 else ('gear-main-stbd' if s>0 else 'gear-main-port')
        if y<0:
            x=.78
        foot=(0 if y<0 else s*(x+.40),y+.40,.30)
        if y>0 or s>0:
            # Articulated multi-tier footpad keeping exact bottom contact at z=0.14 (game y=-1.54).
            box('Landing shoe sole',(foot[0],foot[1],.205),(1.14,1.66,.13),black,.032)
            box('Landing shoe plate',(foot[0],foot[1],.315),(1.04,1.54,.12),dark,.040)
            box('Landing shoe crown',(foot[0],foot[1],.395),(.68,.92,.09),grey,.025)
            for ty in (-.58,-.29,0,.29,.58):
                box('Shoe tread rib',(foot[0],foot[1]+ty,.155),(1.02,.075,.030),dark,.006)
            for dx in (-.44,.44):
                bar('Shoe gusset',(foot[0]+dx*.42,foot[1],.42),(foot[0]+dx,foot[1],.33),.055,.065,grey)
        from . import prims
        top_pin=V((s*x,y-.5,top))
        ankle=V((foot[0],foot[1],foot[2]+.12))
        leg=(ankle-top_pin).normalized()
        length=(ankle-top_pin).length
        # The exposed piston continues into the gland; both ends finish in pins.
        def cylinder(name,ratio,span,radius,mat):
            loc=top_pin+leg*(length*ratio)
            basis=lambda v:(v.x,v.z,-v.y)
            shape=[(0,0),(radius*.89,0),(radius,.024),(radius,span-.020),(radius*.90,span),(0,span)]
            o=prims.revolve(name,scene.collection,shape,basis(loc),basis(leg),36,mat)
            o['section']=group
        cylinder('Oleo barrel',0,length*.64,.173,grey)
        cylinder('Oleo collar',.18,length*.07,.204,dark)
        cylinder('Oleo gland',.55,length*.12,.200,dark)
        cylinder('Oleo wiper',.65,length*.035,.152,black)
        cylinder('Sliding rod',.63,length*.36,.100,pale)
        # Hydraulic brake & pressure line clamped down the strut barrel.
        side_off=V((s*.19,0,0))
        hose_pts=[top_pin+leg*(length*t)+side_off*(1.05 if t<.6 else .82) for t in (.08,.24,.44,.60,.74,.90)]
        hose_game=[(p.x,p.z,-p.y) for p in hose_pts]
        o=prims.tube('Gear hydraulic line',scene.collection,hose_game,.022,black,12)
        o['section']=group
        for t in (.22,.46,.62):
            p=top_pin+leg*(length*t)+side_off*.95
            box('Hose clamp',p,(.07,.07,.055),bronze,.010)
        for pin,r in ((top_pin,.16),(ankle,.126)):
            for dx in (-.095,.095):
                box('Clevis lug',pin+V((dx,0,0)),(.087,r*2.2,r*2.7),dark,.040)
            o=prims.revolve('Clevis cross pin',scene.collection,[(0,0),(r*.62,0),(r*.62,.32),(0,.32)],
                            (pin.x-.16,pin.z,-pin.y),(1,0,0),32,bronze)
            o['section']=group
        bar('Trailing link',(s*x,y+1.25,top),ankle,.135,.175,bronze)
        bar('Side drag brace',(s*(x-.45 if y>0 else x*.3),y-.2,top),top_pin+leg*length*.44,.075,.085,dark)
        knee=top_pin+leg*length*.57+V((s*.20,-.22,0))
        bar('Upper torque link',top_pin+leg*length*.35,knee,.097,.102,dark)
        bar('Lower torque link',knee,top_pin+leg*length*.86,.079,.084,grey)
        box('Torque knee bolt',knee,(.13,.10,.10),bronze,.018)
    # Hull identifiers are carried on the flat dorsal and engine panels.

# Roof equipment sits on a stepped saddle rather than raising the entire roof.
def drum(name,pos,r,depth,mat,normal=(0,0,1)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=48,radius=r,depth=depth,location=pos)
    o=bpy.context.object
    o.rotation_euler=V(normal).to_track_quat('Z','Y').to_euler()
    return finish(o,name,mat,.025)

def gasket(name,pos,r,minor,mat):
    bpy.ops.mesh.primitive_torus_add(major_segments=64,minor_segments=8,location=pos,
                                   major_radius=r,minor_radius=minor)
    return finish(bpy.context.object,name,mat)

group='Roof'
spine=[(-3.94, .35,6.46,6.52),(-2.62,1.02,6.28,6.81),
       (1.75,1.17,6.02,6.78),(4.15,1.03,5.80,6.69),(5.80,.73,5.69,6.21)]
rs=[pod_ring(1,y,-.43,w,(lo+hi)/2,(hi-lo)/2) for y,w,lo,hi in spine]
for a,b in zip(rs,rs[1:]):
    for j in range(8):
        k=(j+1)%8
        panel('Sensor saddle',[a[j],a[k],b[k],b[j]], navy if j in (0,1,7) else dark)
panel('Sensor end cap',rs[-1],dark)
for y,r,z in [(-.82,.57,6.81),(1.25,.39,6.79)]:
    drum('Conformal scanner',(-.44,y,z),r,.12,dark)
    gasket('Scanner mount',(-.44,y,z+.07),r-.055,.035,bronze)
    drum('Radome',(-.44,y,z+.081),r*.77,.08,grey)
for j in range(9):
    box('Avionics cooler',(-.44,3.17+j*.20,6.74-j*.018),(.95,.085,.10),grey,.018)
# Short dorsal fin sits off the centreline above the field bay, with a faired root collar.
for x in (1.33,):
    a=[(x,4.34,5.84),(x,8.84,7.42),(x,10.05,7.34),(x,9.42,5.48)]
    panel('Starboard antenna fairing',a,navy,.16,.042,outward=(1,0,0))
    panel('Antenna dielectric tip',[(x+.012,8.29,7.21),(x+.012,8.85,7.41),(x+.012,10.03,7.33),(x+.012,9.99,7.17)],ivory,.18,.025,outward=(1,0,0))
    bar('Dorsal fin collar',(x-.08,4.42,5.88),(x-.08,9.48,5.54),.26,.22,grey)
    drum('Dorsal beacon housing',(x-.08,9.46,7.42),.052,.07,dark,(0,0,1))
    drum('Dorsal beacon lens',(x-.08,9.46,7.46),.036,.04,ochre,(0,0,1))
for s in [-1,1]:
    group='Port' if s<0 else 'Starboard'
    # Canted outer stabilizer, built as a symmetric foil with a heel collar and swept cap.
    root=[V((s*x,y,z)) for x,y,z in [(7.45,7.80,4.18),(7.87,8.36,4.28),(8.02,13.96,3.55),(7.4,14.28,3.51)]]
    tip=[V((s*x,y,z)) for x,y,z in [(9.64,12.3,6.72),(9.76,12.39,6.75),(9.85,14.24,6.52),(9.64,14.40,6.48)]]
    fin_mid=sum(root+tip,V())/8
    for j in range(4):
        k=(j+1)%4
        q=[root[j],root[k],tip[k],tip[j]]
        face_mid=(root[j]+root[k]+tip[k]+tip[j])*.25
        out=face_mid-fin_mid
        if (q[1]-q[0]).cross(q[3]-q[0]).dot(out) < 0:
            q.reverse()
        panel('Canted stabilizer',q,navy if j in (1,3) else grey,.075,.020,outward=out)
        if j in (1,3):
            patch('Fin flash',q,.04,.94,.72,.85,ochre,.034)
            patch('Fin cap',q,.04,.94,.87,.99,ivory,.038)
    panel('Tip fairing',tip,dark,.06,.016,outward=(s*.4,0,1))
    bar('Stabilizer root fillet',(s*7.65,7.95,4.14),(s*7.72,14.12,3.49),.52,.26,dark)
    # Tightly spaced thermal shroud ribs clear of the crowned nacelle skin, with longitudinal tie bars.
    for n in range(11):
        y=14.82+n*.245
        t=(y-14.8)/2.65
        w,h=1.73-.20*t,1.06-.20*t
        a=pod_ring(s,y,6.70-.14*t,w+.096,2.97-.06*t,h+.096)
        b=pod_ring(s,y+.070,6.70-.14*t,w+.090,2.97-.06*t,h+.090)
        for j in range(8):
            k=(j+1)%8
            mid=(a[j]+a[k]+b[k]+b[j])*.25
            out=mid-V((s*(6.70-.14*t),mid.y,2.97-.06*t))
            panel('Engine cooling jacket',[a[j],a[k],b[k],b[j]],grey if n in (0,5,10) else bronze,.068,.014,outward=out)
    for ang_j in (0,2,4,6):
        a0=pod_ring(s,14.84,6.70,1.825,2.97,1.155)[ang_j]
        a1=pod_ring(s,17.34,6.56,1.625,2.91,.955)[ang_j]
        bar('Engine shroud stringer',a0,a1,.11,.085,dark)
    # Visible paired hydraulic vectoring actuators with silver piston rods and clevis mounts.
    for side in (-1,1):
        p_fwd=V((s*(6.67+side*1.65),14.82,2.94))
        p_mid=V((s*(6.58+side*1.53),16.45,2.94))
        p_aft=V((s*(6.54+side*1.46),17.38,2.95))
        bar('Nozzle actuator barrel',p_fwd,p_mid,.17,.22,grey)
        bar('Nozzle actuator rod',p_mid,p_aft,.085,.085,pale)
        box('Actuator fwd mount',p_fwd,(.22,.22,.28),dark,.025)
        box('Actuator aft clevis',p_aft,(.18,.18,.22),bronze,.022)
    # Recessed twin approach lamps set in outboard fairing pods flanking the intake duct.
    for dx,dz in ((s*.42,-.06),(s*.42,.10)):
        drum('Lamp surround',(s*3.92+dx,-6.29,2.10+dz),.072,.10,dark,(0,-1,0))
        drum('Approach lamp',(s*3.92+dx,-6.34,2.10+dz),.048,.024,warm,(0,-1,0))
# Field-survey VTOL unit. An exposed impeller in a raised, faired annulus
# gives the working shoulder a mechanical focus at approach distance.
for s in (-1,1):
    group='Port' if s<0 else 'Starboard'
    x,y,z = s*6.45,6.04,4.78
    drum('Lift housing',(x,y,z),1.45,.32,navy)
    gasket('Lift inlet rolled lip',(x,y,z+.19),1.34,.104,ivory)
    drum('Lift inlet shadow',(x,y,z+.17),1.24,.06,black)
    group='rotor-stbd' if s>0 else 'rotor-port'
    for n in range(15):
        a=n*math.tau/15
        def fanpt(radius,angle,lift):
            return (x+radius*math.cos(a+angle),y+radius*math.sin(a+angle),z+lift)
        panel('Swept stator',[fanpt(.38,0,.25),fanpt(1.20,.38,.24),
              fanpt(1.20,.57,.27),fanpt(.43,.46,.30)],grey,.028,.012)
    drum('Hub fairing',(x,y,z+.28),.39,.14,bronze)
    drum('Hub cap',(x,y,z+.36),.25,.035,dark)
    group='Hull'
    for n in range(6):
        a=n*math.tau/6
        drum('Inlet fastener',(x+1.33*math.cos(a),y+1.33*math.sin(a),z+.288),.044,.022,dark)
    # Door opening sits inside a weather hood, with hydraulic rods down each reveal.
    group='Port liner' if s<0 else 'Cabin'
    box('Portal rub rail',(s*2.64,13.63,2.27),(.08,2.96,.09),dark,.016)
    for ry in (12.35,13.63,14.90):
        box('Rub rail bracket',(s*2.71,ry,2.27),(.10,.10,.14),grey,.012)
    box('Portal lamp',(s*2.14,15.52,3.94),(.11,.11,.39),warm)
    box('Cargo ceiling strip',(s*1.69,12.6,4.51),(.11,4.18,.08),warm)
    bpy.ops.object.light_add(type='AREA',location=(s*1.69,13.3,4.42))
    bpy.context.object.data.energy=115
    bpy.context.object.data.color=(1,.70,.40)
    bpy.context.object.data.size=2.1
group='Roof'
# Recessed shell courses and a maintenance hatch break up the cargo roof.
for s in (-1,1):
    for i in (9,10,11):
        f=section(stations[i],s)
        t=section(stations[i+1],s)
        q=[f[0],f[1],t[1],t[0]]
        if s<0:q=q[::-1]
        patch('Roof cassette gasket',q,.12,.92,.07,.92,grey,.055)
        patch('Roof cassette',q,.13,.91,.08,.91,ivory,.074)
        for u in (.23,.66):
            patch('Flush quarter-turn latch',q,u,u+.095,.76,.79,dark,.088)
# Door and telescopic lower landing. Model both leaves in the closed basis.
group='ramp'
hinge=V((0,15.15,1.62))
def leaf_pos(x,h,inset=0):
    return tuple(hinge+V((x,h*.145+inset,h)))
outline=[(-2.10,0),(2.10,0),(2.29,2.36),(1.88,2.97),(-1.88,2.97),(-2.29,2.36)]
panel('Pressure leaf',[leaf_pos(x,h) for x,h in outline],navy,.12)
for s in [-1,1]:
    bar('Ramp sill',leaf_pos(s*2.03,.08),leaf_pos(s*2.13,2.65),.14,.18,grey)
    for i in range(9):
        box('Threshold marker',leaf_pos(s*1.95,.15+.295*i,-.145),(.065,.025,.14),ochre,.008)
for i in range(11):
    box('Load-bearing tread',leaf_pos(0,.12+i*.254,-.12),(3.87,.065,.205),dark,.027)
group='ramp-extension'
box('Landing tongue',leaf_pos(0,1.93,-.17),(3.67,.087,1.85),grey,.035)
for i in range(8):
    box('Landing cleat',leaf_pos(0,1.13+.22*i,-.24),(3.52,.075,.08),dark,.015)

# Split-level interior. Access path runs forward from cargo landing to flight deck.
group='Cabin'
def deck(name,y0,y1,width,z,mat):
    box(name,(0,(y0+y1)/2,z-.12),(width,y1-y0,.24),mat)
deck('Field bay',5.4,15.4,5.65,1.68,dark)
deck('Habitation deck',-3.35,5.4,6.72,1.68,grey)
deck('Flight deck',-10.4,-4.85,4.08,2.72,dark)
for i in range(6):
    z=1.68+(i+1)*1.04/6
    box('Stair tread',(0,-3.36-(i+.5)*.27,z-.075),(1.54,.29,.15),grey)
    box('Stair nosing',(0,-3.34-i*.27,z),(1.46,.045,.036),dark,.01)
    for s in (-1,1):
        box('Step lamp',(s*.60,-3.32-i*.27,z-.016),(.22,.025,.027),warm,.007)
    for d in (.064,.105,.146):
        box('Tread groove',(0,-3.34-i*.27-d,z+.004),(1.40,.008,.008),black,.002)
for x in [-.84,.84]:
    bar('Stair handrail',(x,-3.33,2.58),(x,-4.98,3.63),.062,.062,grey)
    bar('Stair midrail',(x,-3.36,2.18),(x,-4.96,3.18),.032,.032,dark)
    bar('Stair stringer',(x,-3.31,1.61),(x,-5.05,2.66),.14,.20,dark)
    for y,z in [(-3.38,1.76),(-4.16,2.25),(-4.93,2.72)]:
        bar('Stanchion',(x,y,z),(x,y,z+.87),.052,.052,grey)
        box('Stanchion foot',(x,y,z+.02),(.12,.12,.04),dark,.008)
    box('Handrail wall flange',(x,-4.98,3.63),(.12,.06,.12),dark,.010)
for y in [-2.98,5.75,9.4,13.23]:
    for s in [-1,1]:
        group='Port liner' if s<0 else 'Cabin'
        x=2.80 if y>6 else 3.32
        bar('Pressure frame',(s*x,y,1.68),(s*x,y,3.83),.17,.22,grey)
        bar('Frame shoulder',(s*x,y,3.83),(s*(x-.57),y,4.82),.17,.22,grey)
    group='Roof'
    bar('Frame crown',(-x+.57,y,4.82),(x-.57,y,4.82),.17,.22,grey)
group='Cabin'
# Separate port-side sleeping room; partial partitions also reveal its human scale.
box('Cabin end wall',(-2.04,-1.92,2.77),(2.48,.15,2.18),ivory)
box('Cabin return wall',(-2.5,1.64,2.77),(1.62,.15,2.18),ivory)
box('Bed plinth',(-2.45,-.30,1.87),(1.20,2.20,.38),wood)
box('Full-size mattress',(-2.45,-.30,2.15),(1.16,2.12,.27),sand,.09)

for x in [-2.03,2.08]:
    box('Workbench',(x,7.3,2.62),(1.02,2.46,.14),wood)
    for y in [6.5,9.8,13.25]:
        box('Service light',(x,y,4.42),(.53,.18,.07),warm)
        bpy.ops.object.light_add(type='POINT',location=(x,y,4.25))
        bpy.context.object.data.energy=31
        bpy.context.object.data.color=(1,.68,.41)

# A full-width partition at the working end seals the field bay cleanly to both outer hull walls.
group='Cabin'
for x in [-2.35,2.35]:
    box('Bay bulkhead',(x,5.40,3.18),(2.86,.21,3.06),grey)
    box('Recessed service door',(x,5.54,3.03),(1.93,.12,2.13),navy,.06)
    box('Bay light',(x,5.63,4.17),(.69,.08,.065),warm)
box('Pressure lintel',(0,5.40,4.22),(2.1,.24,.37),dark)
for s in (-1,1):
    for y in [10.8,12.1,13.4,14.7]:
        box('Inset deck tie',(s*1.56,y,1.686),(.17,.23,.017),bronze,.015)

# Outer skin service fittings share the mould line of each host section.
for s in (-1,1):
    group='Port' if s<0 else 'Starboard'
    for i in (2,5,6,9,10,11):
        f,t=section(stations[i],s),section(stations[i+1],s)
        j=3
        q=[f[j],f[j+1],t[j+1],t[j]]
        if s<0: q.reverse()
        patch('Service hatch rebate',q,.12,.83,.13,.89,black,.061)
        patch('Service hatch skin',q,.15,.80,.145,.875,navy if i<9 else grey,.081)
        for u in (.22,.68):
            patch('Latch pocket',q,u,u+.079,.20,.25,dark,.102)
        if i==9:
            for n in range(9):
                v=.35+n*.05
                patch('Environmental outlet',q,.25,.68,v,v+.021,black,.108)
    # A thin white registration band follows the swept top shoulder of each engine.
    rings=[pod_ring(s,*v) for v in pod]
    for i in (3,4,5,6):
        a,b=rings[i:i+2]
        q=[a[1],a[2],b[2],b[1]]
        if s<0: q.reverse()
        patch('Shoulder ribbon',q,.55,.73,.01,.99,navy if i in (3,4,6) else pale,.081)
        patch('Ribbon pinstripe',q,.75,.78,.01,.99,ochre,.083)
    # From below the wing, the two rear engine mounts carry their loads into the belly.
    for y in (8.30,12.30):
        bar('Engine root web',(s*3.42,y,2.33),(s*5.48,y+.48,2.62),.48,.34,dark)
        bar('Root web flange',(s*3.49,y-.12,2.38),(s*5.48,y+.36,2.67),.105,.42,grey)
    # On the aft jamb, a recessed load lug, running lights and ramp ram each have a mount.
    for z in (2.55,3.57):
        box('Aft latch casting',(s*2.60,15.59,z),(.37,.23,.31),dark,.044)
        box('Recessed keeper',(s*2.60,15.724,z),(.21,.048,.105),bronze,.018)
    bar('Ramp jack',(s*2.46,14.43,3.63),(s*2.31,15.10,2.29),.18,.19,grey)
    bar('Ram rod',(s*2.31,15.10,2.29),(s*2.19,15.22,1.77),.091,.088,pale)

# Chin-mounted terrain survey instrument. A titanium yoke holds the optical head
# clear of the belly, and the lens sits behind two nested retaining rings.
group='Keel'
box('Sensor keel mounting pad',(0,-13.92,2.02),(1.18,1.50,.23),navy,.12)
group='sensor'
ellipse('Optical turret',(0,-14.00,1.82),(.49,.54,.34),grey)
group='Keel'
for s in (-1,1):
    bar('Turret fork',(s*.47,-13.47,1.98),(s*.47,-14.11,1.81),.095,.16,dark)
    drum('Elevation bearing',(s*.49,-14.08,1.83),.143,.105,bronze,(s,0,0))
group='sensor'
for x,r in [(-.17,.173),(.18,.11)]:
    drum('Forward sensor bezel',(x,-14.43,1.80),r,.16,black,(0,-1,0))
    drum('Sensor lens retaining ring',(x,-14.52,1.80),r*.82,.034,grey,(0,-1,0))
    drum('Survey objective',(x,-14.55,1.80),r*.68,.021,glass,(0,-1,0))

# A service spine for the port half of the field bay. Two shoulder fairings
# protect the slatted exchanger without hiding the recessed pipework.
group='Roof'
for y,z in [(9.82,5.65),(11.62,5.55)]:
    box('Heat exchanger well',(-1.57,y,z),(1.00,1.69,.14),black,.072)
    for i in range(9):
        blade=box('Exchanger vane',(-1.57,y-.66+i*.165,z+.096),(.81,.090,.12),grey,.026)
        blade.rotation_euler.x=.31
for s in (-1,1):
    bar('Exchanger shoulder',(-1.57+s*.50,8.77,5.78),(-1.57+s*.50,12.54,5.55),.10,.15,ivory)
    group='Port' if s<0 else 'Starboard'
    for z in (3.92,4.18):
        bar('Aft light casting',(s*2.48,15.60,z),(s*2.74,15.60,z),.10,.17,dark)
        bar('Aft guide light',(s*2.49,15.699,z),(s*2.70,15.699,z),.034,.045,warm)
    group='Roof'


# Outboard elevons carry the wing's trailing curve across two exposed bearings.
flap_axes={}
for s,tag in [(-1,'port'),(1,'stbd')]:
    a=V((s*9.08,14.10,2.85))
    b=V((s*12.62,14.87,3.76))
    group='Port' if s<0 else 'Starboard'
    for t in (.16,.79):
        h=a.lerp(b,t)
        bar('Elevon hinge bracket',h+V((0,-.29,.04)),h+V((0,.07,.03)),.20,.11,grey)
        drum('Elevon pivot pin',h+.07*V((0,1,0)),.084,.20,bronze,(b-a).normalized())
    a.y+=.073
    b.y+=.073
    group='flap-'+tag
    corners=[a,b,b+V((0,.34,-.065)),a+V((0,.84,-.11))]
    if s<0: corners.reverse()
    panel('Elevon torsion box',corners,navy,.091,.024)
    patch('Elevon upper skin',corners,.02,.98,.04,.94,ivory,.023)
    pivot,end=(a,b) if s>0 else (b,a)
    flap_axes[tag]=[(v.x,v.z-1.68,v.y) for v in (pivot,end)]

# Export pivots (in game coords) for gear bay doors and animated nozzle petals.
gear_door_pivots = {
    'gear-nose-door-port': (-.95, 1.56 - 1.68, -7.95),
    'gear-nose-door-stbd': (.95, 1.56 - 1.68, -7.95),
    'gear-main-port-door-port': (-5.75 - .72, 1.91 - 1.68, 9.30),
    'gear-main-port-door-stbd': (-5.75 + .72, 1.91 - 1.68, 9.30),
    'gear-main-stbd-door-port': (5.75 - .72, 1.91 - 1.68, 9.30),
    'gear-main-stbd-door-stbd': (5.75 + .72, 1.91 - 1.68, 9.30),
}
petal_pivots = {
    'petals-0': (-6.56, 2.91 - 1.68, 17.40),
    'petals-1': (6.56, 2.91 - 1.68, 17.40),
}
