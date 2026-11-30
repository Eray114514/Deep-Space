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

def patch(name,quad,u0,u1,v0,v1,mat,lift=0,print_row=None,keel=False):
    a,b,c,d = map(V,quad)
    normal = (b-a).cross(d-a).normalized()
    # Crown the middle of each pressed skin, carrying the same surface through
    # appliques, rebates and seals. The silhouette stays on the station lines.
    width = .5*((b-a).length+(c-d).length)
    length = .5*((d-a).length+(c-b).length)
    crown = min(.095, .030*min(width,length))
    def point(u,v):
        # A keel edge (u=0) lies on the centreline and is shared with the
        # mirrored half; crown it flat across the join so both halves form one
        # smooth surface instead of a ridge.
        arch = math.sin(math.pi*(.5+.5*u) if keel else math.pi*u)*math.sin(math.pi*v)
        p = a.lerp(b,u).lerp(d.lerp(c,u),v)+normal*(lift+crown*arch)
        if keel and u == 0: p.x = 0
        return p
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

def drum(name,pos,r,depth,mat,normal=(0,0,1),bevel=.018,verts=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts,radius=r,depth=depth,location=pos)
    o=bpy.context.object
    o.rotation_euler=V(normal).to_track_quat('Z','Y').to_euler()
    return finish(o,name,mat,bevel)

def gasket(name,pos,r,minor,mat):
    bpy.ops.mesh.primitive_torus_add(major_segments=64,minor_segments=8,location=pos,
                                   major_radius=r,minor_radius=minor)
    return finish(bpy.context.object,name,mat)

# Longitudinal pressure hull. Each station holds half-width, keel and roof.
stations = [
    (-18.4,.36,2.77,3.07),(-17.0,1.63,2.42,3.35),(-13.8,2.23,2.04,3.76),
    (-11.6,2.62,1.88,4.18),(-8.5,3.27,1.55,6.00),(-6.6,3.55,1.48,6.35),
    (-3.8,3.94,1.40,6.45),(-1.8,4.22,1.39,6.31),(2.0,4.38,1.36,6.26),
    (5.0,4.30,1.36,6.20),(9.7,4.01,1.36,6.08),(13.6,3.59,1.43,5.94),
    (15.6,3.24,1.51,5.76)]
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
            # The two windscreen halves meet on the centreline as one continuous
            # pane: no inset gap and no crease there.
            keel = windshield and j == 0
            patch('Window' if m==glass else 'Shell course',q,0 if keel else .005,.995,.005,.995,m,.029,
                  print_row=.5 if i==8 and j==1 else None,keel=keel)
            if windshield or windows:
                for v0,v1 in [(0,.016),(.984,1)]: patch('Glazing seal',q,0,1,v0,v1,black,.035,keel=keel)
                for a,b in ([(.98,1)] if keel else [(0,.022),(.978,1)]): patch('Window frame',q,a,b,0,1,grey,.038,keel=keel)
            if j==1 and i in (1,2,6,9,10):
                patch('Access panel',q,.16,.82,.10,.90,grey,.038)
                patch('Hatch face',q,.177,.803,.12,.88,ivory,.055)
            if j==2 and (i==6 if s>0 else i==5):
                for u in [.18,.32,.46]: patch('Survey stripes',q,u,u+.075,.05,.94,ochre,.055)
    group = 'Port' if s<0 else 'Starboard'
    p=section(stations[-1],s)
    lip=[V((s*x,15.59,z)) for x,z in [(0,4.55),(1.88,4.55),(2.30,4.14),(2.34,3.62),(2.34,2.26),(2.19,1.68),(1.65,1.63),(0,1.63)]]
    # Sloped interior airlock doorstop flange & inflatable rubber gasket sitting immediately forward
    # of the closed ramp plane (y = 15.14 + (z - 1.62) * 0.145). Overlap of 12 cm around all sides
    # seals the closed hold hermetically against outer space while staying clear as the ramp swings aft.
    seal_outer=[V((s*(x + (.03 if x > 0 else 0)), 15.14+(z-1.62)*.145, z + (.03 if z > 4.4 else -.03 if z < 1.7 else 0)))
                for x,z in [(0,4.55),(1.88,4.55),(2.30,4.14),(2.34,3.62),(2.34,2.26),(2.19,1.68),(1.65,1.63),(0,1.63)]]
    seal_inner=[V((s*x, 15.14+(z-1.62)*.145, z))
                for x,z in [(0,4.46),(1.81,4.46),(2.19,4.07),(2.22,3.58),(2.22,2.26),(2.08,1.72),(1.62,1.66),(0,1.66)]]
    for j in range(7):
        # Extrude symmetrically forward (-Y) on both sides so port and starboard frames meet flush at the centreline.
        panel('Aft pressure frame',[p[j],lip[j],lip[j+1],p[j+1]],grey,.21,outward=(0,1,0))
        mid = (lip[j]+lip[j+1])*0.5
        inward = V((0,15.59,3.10)) - mid
        inward.y = 0
        panel('Recessed jamb',[lip[j],lip[j]-V((0,.62,0)),lip[j+1]-V((0,.62,0)),lip[j+1]],dark,.10,outward=inward)
        panel('Airlock pressure seal',[seal_outer[j],seal_inner[j],seal_inner[j+1],seal_outer[j+1]],black,.11,.010,outward=(0,1,0))

    # Sculpted swept aft stern buttresses flanking the cargo ramp (|x| >= 2.48 so ramp opens freely).
    # Replaces the abrupt flat stern bulkhead with a deeply recessed hangar alcove (~0.95 m deep).
    chk_fwd = [V((s*2.48,15.48,5.10)),V((s*2.96,15.48,4.96)),V((s*3.30,15.48,3.88)),
               V((s*3.22,15.48,2.28)),V((s*2.68,15.48,1.64)),V((s*2.48,15.48,1.72))]
    chk_aft = [V((s*2.52,16.58,5.04)),V((s*2.88,16.50,4.88)),V((s*3.08,16.38,3.82)),
               V((s*3.00,16.22,2.30)),V((s*2.64,16.05,1.78)),V((s*2.50,16.02,1.82))]
    chk_mid = sum(chk_fwd + chk_aft, V()) / 12
    for j in range(6):
        k = (j + 1) % 6
        q = [chk_fwd[j], chk_fwd[k], chk_aft[k], chk_aft[j]]
        out = (chk_fwd[j]+chk_fwd[k]+chk_aft[k]+chk_aft[j])*0.25 - chk_mid
        panel('Stern buttress', q, ivory if j in (0,1) else navy if j==2 else dark, .07, .016, outward=out)
    panel('Stern buttress cap', chk_aft, grey, .06, .014, outward=(0,1,0))
    # Recessed aft vernier / maneuvering RCS pods on the beveled stern cheek face.
    for vz in (2.46, 4.24):
        box('Stern RCS housing', (s*2.78, 16.38 if vz>3 else 16.24, vz), (.34, .18, .44), dark, .014)
        box('Stern RCS cavity', (s*2.78, 16.46 if vz>3 else 16.32, vz), (.24, .06, .34), black, .006)
        for dz in (-.085, .085):
            drum('Stern RCS nozzle', (s*2.78, (16.48 if vz>3 else 16.34), vz+dz), .046, .06, bronze, (0,1,0))
            drum('Stern RCS throat', (s*2.78, (16.505 if vz>3 else 16.365), vz+dz), .028, .03, black, (0,1,0))
    # Precision vertical micro-LED docking guide strips tucked inside the recessed stern cheek.
    for iz in range(5):
        gz = 3.16 + iz * .165
        box('Docking strip bezel', (s*2.47, 16.06, gz), (.05, .14, .065), dark, .006)
        box('Docking guide LED', (s*2.445, 16.12, gz), (.024, .04, .028), warm if iz < 3 else cold, .003)

# Cantilevered dorsal stern hood / spoiler arch extending ~1.6 m past the cargo ramp plane.
# Casts deep shadow over the ramp alcove and eliminates the flat-wall rear silhouette.
group = 'Roof'
for s in (-1, 1):
    # Multi-station swept roof visor arching cleanly from station[-2] (y=13.6) past y=17.36.
    hd_a = [V((0,14.20,5.88)), V((s*1.92,14.20,5.84)), V((s*3.06,14.40,5.10))]
    hd_b = [V((0,15.65,5.74)), V((s*1.96,15.65,5.70)), V((s*2.98,15.65,5.02))]
    hd_c = [V((0,17.36,5.50)), V((s*1.84,17.08,5.46)), V((s*2.82,16.54,4.92))]
    for r0, r1 in ((hd_a, hd_b), (hd_b, hd_c)):
        for j in range(2):
            q = [r0[j], r0[j+1], r1[j+1], r1[j]]
            if s < 0: q = q[::-1]
            panel('Stern dorsal hood', q, ivory if j==0 else navy, .11, .020, outward=(0,0,1))
    # Shadowed dark graphite mechanical soffit closing the underside of the overhanging hood.
    sf_a = [V((0,15.58,5.24)), V((s*1.88,15.58,5.22)), V((s*2.62,15.58,4.88))]
    sf_b = [V((0,17.28,5.36)), V((s*1.82,17.00,5.32)), V((s*2.74,16.50,4.86))]
    for j in range(2):
        q = [sf_a[j], sf_a[j+1], sf_b[j+1], sf_b[j]]
        if s < 0: q = q[::-1]
        panel('Stern hood soffit', q, dark, .06, .010, outward=(0,0,-1))
    # Sharp chamfered trailing visor lip + slim micro-formation light strip.
    lip_u = [hd_c[0], hd_c[1], hd_c[2]]
    lip_d = [sf_b[0], sf_b[1], sf_b[2]]
    for j in range(2):
        panel('Stern visor lip', [lip_u[j], lip_u[j+1], lip_d[j+1], lip_d[j]], grey, .055, .010, outward=(0,1,0))
    # Swept dorsal aerodynamic strake fences crowning the stern overhang.
    strake = [V((s*1.82,13.55,5.86)), V((s*1.82,16.98,5.44)), V((s*1.82,16.64,5.96)), V((s*1.82,14.20,6.16))]
    panel('Stern dorsal strake', strake, navy, .09, .016, outward=(s,0,0))
    bar('Strake cap rail', (s*1.82,14.22,6.16), (s*1.82,16.66,5.97), .055, .065, grey)
    # Recessed under-hood cargo floodlight pod & fine louver vents.
    box('Hood floodlight shroud', (s*1.28, 16.38, 5.28), (.36, .22, .08), dark, .010)
    box('Hood floodlight lens', (s*1.28, 16.40, 5.235), (.26, .10, .022), warm, .004)
    # Crisp thin formation marker strip embedded along the overhanging visor trailing edge.
    bar('Stern visor light strip', (s*.34, 17.28, 5.42), (s*1.62, 17.04, 5.40), .024, .032, cold)
    # Fine recessed heat-rejection louver bank across the center stern hood deck.
    for li in range(8):
        ly = 15.82 + li * .135
        lz = 5.72 - li * .022
        box('Stern hood louver', (s*.78, ly, lz), (1.18, .042, .048), grey if li%2 else dark, .005)
# Centerline aft optical approach / docking camera fairing nestled under the dorsal visor.
box('Aft sensor fairing', (0, 16.58, 5.30), (.38, .48, .14), grey, .016)
drum('Aft camera bezel', (0, 16.82, 5.29), .058, .08, dark, (0,1,0))
drum('Aft camera lens', (0, 16.865, 5.29), .038, .024, glass, (0,1,0))
box('Aft transponder beacon', (0, 17.32, 5.44), (.18, .04, .036), ochre, .005)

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
         (7.7,6.65,1.97,3.31,1.35),(11.0,6.76,1.86,3.14,1.34),(14.8,6.66,1.64,3.12,1.28),
         (17.45,6.56,1.44,3.08,1.14)]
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
                patch('Intake well',q,.14,.85,.07,.93,dark,.078)
                for louver in range(16):
                    f=.10+louver*.050
                    patch('Intake vane',q,.17,.82,f,f+.022,grey if louver%4 else bronze,.102)
            if j==0 and i==6:
                patch('Thermal shield',q,.14,.86,.08,.92,bronze,.060)
                for n in range(12): patch('Cooling slot',q,.19,.82,.12+n*.066,.142+n*.066,dark,.078)
    last=rings[-1]
    inner=pod_ring(s,17.40,6.56,1.18,3.08,.90)
    throat=pod_ring(s,16.05,6.56,1.04,3.08,.78)
    for j in range(8):
        k=(j+1)%8
        panel('Nozzle lip',[last[j],inner[j],inner[k],last[k]],bronze,.08,.020,outward=(0,1,0))
        mid=(inner[j]+inner[k]+throat[j]+throat[k])*0.25
        inward=V((s*6.56,mid.y,3.08))-mid
        panel('Exhaust tunnel',[inner[j],throat[j],throat[k],inner[k]],dark,.08,.016,outward=inward)
        # 32 fine regenerative-cooling acoustic liner ribs lining the exhaust tunnel walls.
        for sub in range(4):
            f=(sub+.5)/4
            p_f=throat[j].lerp(throat[k],f)
            p_a=inner[j].lerp(inner[k],f)
            c_f=V((s*6.56,p_f.y,3.08))
            c_a=V((s*6.56,p_a.y,3.08))
            in_dir=((c_f-p_f).normalized()+(c_a-p_a).normalized()).normalized()
            bar('Exhaust liner rib',p_f+in_dir*.014,p_a+in_dir*.014,.024,.032,bronze if sub%2 else grey)
    panel('Exhaust plenum',throat,black,.08,.012,outward=(0,1,0))
    # Precision turbine afterburner assembly: concentric annular V-gutter flameholder rings,
    # 16 fine radial fuel-injector spray bars and central acoustic cone.
    # Seated at y=16.97..17.05 right aft of the throat dish (y=16.81..16.96) with <12% aperture blockage
    # so incandescent engine fire silhouettes crisp aerospace machinery without dimming full-circumference glow.
    cx_e, cz_e = s*6.56, 3.08
    for rx, rz, ring_w, ring_y, rmat in ((.78,.58,.026,16.99,dark),(.45,.34,.024,17.01,bronze)):
        nseg = 24
        for iseg in range(nseg):
            a0 = iseg * math.tau / nseg
            a1 = (iseg + 1) * math.tau / nseg
            p0 = V((cx_e + rx*math.cos(a0), ring_y, cz_e + rz*math.sin(a0)))
            p1 = V((cx_e + rx*math.cos(a1), ring_y, cz_e + rz*math.sin(a1)))
            bar('Flameholder ring', p0, p1, ring_w, .042, rmat)
    for isp in range(16):
        ang = isp * math.tau / 16
        ca, sa = math.cos(ang), math.sin(ang)
        p_in = V((cx_e + .18*ca, 17.02, cz_e + .14*sa))
        p_out = V((cx_e + 1.06*ca, 16.98, cz_e + .78*sa))
        bar('Injector spray bar', p_in, p_out, .020, .038, dark if isp%2 else bronze)
    # Recessed deep thermal turbine stator vanes behind the throat glow (visible when engine is shut down).
    for isp in range(12):
        ang = (isp + .5) * math.tau / 12
        ca, sa = math.cos(ang), math.sin(ang)
        bar('Turbine stator', (cx_e + .24*ca, 16.32, cz_e + .18*sa),
            (cx_e + .98*ca, 16.36, cz_e + .72*sa), .028, .08, grey)
    # Central machined titanium acoustic centerbody cone (slim so full throat fire shines around it).
    from . import prims as _eprims
    cone_prof = [(0,0),(.21,0),(.22,.16),(.17,.36),(.10,.56),(.040,.74),(0,.80)]
    o_cone = _eprims.revolve('Exhaust centerbody', scene.collection, cone_prof,
                             (cx_e, cz_e, -16.18), (0,0,-1), 24, bronze)
    o_cone['section'] = group
    # 32-petal high-precision variable-geometry convergent-divergent nozzle (animated via petals-0/1 iris).
    # Dual interleaved primary (outer) and seal (inner) leaves give true 36m-class turbine density.
    petal_group='petals-0' if s<0 else 'petals-1'
    group=petal_group
    p_root=pod_ring(s,17.08,6.56,1.30,3.08,1.00)
    p_mid=pod_ring(s,17.44,6.56,1.22,3.08,.93)
    p_tip=pod_ring(s,17.70,6.56,1.12,3.08,.84)
    for j in range(8):
        k=(j+1)%8
        # 4 precision interlocking petals per face -> 32 petals total per engine.
        for ip in range(4):
            f0 = ip * 0.25 - 0.015
            f1 = (ip + 1) * 0.25 + 0.015
            f0c, f1c = max(0.0, f0), min(1.0, f1)
            layer = ip % 2
            p0=p_root[j].lerp(p_root[k],f0c)
            p1=p_root[j].lerp(p_root[k],f1c)
            m0=p_mid[j].lerp(p_mid[k],f0c)
            m1=p_mid[j].lerp(p_mid[k],f1c)
            q0=p_tip[j].lerp(p_tip[k],f0c+.02)
            q1=p_tip[j].lerp(p_tip[k],f1c-.02)
            c0=V((s*6.56,p0.y,3.08))
            cm=V((s*6.56,m0.y,3.08))
            c1=V((s*6.56,q0.y,3.08))
            out0=(p0-c0).normalized()
            outm=(m0-cm).normalized()
            out1=(q0-c1).normalized()
            off = .020 if layer else 0.0
            # Two-segment bent feather petal: convergent collar -> tapered divergent tip.
            pts_a=[p0+out0*off, p1+out0*off, m1+outm*off, m0+outm*off]
            pts_b=[m0+outm*off, m1+outm*off, q1+out1*off, q0+out1*off]
            pmat = bronze if layer==0 else dark
            panel('Nozzle petal base', pts_a, pmat, .024, .005, outward=(out0+outm)*.5)
            panel('Nozzle petal tip', pts_b, grey if layer==0 else dark, .020, .004, outward=(outm+out1)*.5)
            if layer == 0:
                mid_a=(pts_a[0]+pts_a[1])*.5+out0*.014
                mid_b=(pts_b[2]+pts_b[3])*.5+out1*.010
                bar('Petal rib', mid_a, mid_b, .020, .016, grey)
    group = 'Port' if s<0 else 'Starboard'
    # A continuous cranked chine grows from the pressure hull into the propulsion bays.
    rib=[(4.0,-5.4,13.8,2.04,.54),(4.7,-4.0,14.0,2.06,.64),
         (7.5,.85,13.92,2.62,.90),(9.8,5.9,14.08,3.04,.58),(12.0,11.6,14.84,3.82,.30),(12.2,12.3,14.88,3.98,.22)]
    ribs=[wing_station(row,s) for row in rib]
    for a,b in zip(ribs,ribs[1:]):
        for j in range(7):
            k=(j+1)%7
            q=[a[j],b[j],b[k],a[k]]
            if s<0:q=q[::-1]
            panel('Chine frame',q,dark)
            patch('Chine plating',q,.008,.992,.012,.988,navy if j in (0,3) else ivory if j<3 else dark,.042)
    for y in (10.2,11.1,12.0):
        box('Wingtip position strip',(s*11.90,12.35+(y-10.2)*.8,3.96),(.08,.32,.07),cold,.02)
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
group='Roof'
spine=[(-3.94, .35,6.46,6.52),(-2.62,1.02,6.28,6.84),
       (1.75,1.17,6.18,6.96),(4.15,1.03,6.12,6.92),(5.80,.73,6.08,6.54)]
rs=[pod_ring(1,y,-.43,w,(lo+hi)/2,(hi-lo)/2) for y,w,lo,hi in spine]
for a,b in zip(rs,rs[1:]):
    for j in range(8):
        k=(j+1)%8
        panel('Sensor saddle',[a[j],a[k],b[k],b[j]], navy if j in (0,1,7) else dark)
panel('Sensor end cap',rs[-1],dark)
for y,r,z in [(-.82,.57,6.88),(1.25,.39,6.94)]:
    drum('Conformal scanner',(-.44,y,z),r,.12,dark)
    gasket('Scanner mount',(-.44,y,z+.07),r-.055,.035,bronze)
    drum('Radome',(-.44,y,z+.081),r*.77,.08,grey)
# High-density 18-fin avionics heat exchanger recessed inside armored side rails (replaces 9 chunky bars).
box('Avionics cooler well',(-.44,4.08,6.87),(1.06,1.88,.08),black,.012)
for j in range(18):
    box('Avionics cooler fin',(-.44,3.20+j*.102,6.96-j*.0065),(.92,.024,.095),grey if j%3 else bronze,.004)
for sx in (-.48,.48):
    bar('Avionics cooler rail',(-.44+sx,3.14,7.00),(-.44+sx,4.96,6.86),.055,.065,dark)
# Short dorsal fin sits off the centreline above the field bay, with a faired root collar & trim details.
for x in (1.33,):
    a=[(x,4.34,6.18),(x,8.84,7.58),(x,10.05,7.50),(x,9.42,6.04)]
    panel('Starboard antenna fairing',a,navy,.14,.028,outward=(1,0,0))
    panel('Antenna dielectric tip',[(x+.012,8.29,7.38),(x+.012,8.85,7.57),(x+.012,10.03,7.49),(x+.012,9.99,7.33)],ivory,.16,.020,outward=(1,0,0))
    bar('Dorsal fin collar',(x-.07,4.42,6.22),(x-.07,9.48,6.08),.24,.20,grey)
    # Trailing-edge static discharge wicks & micro tip strobe on dorsal fin.
    for tz in (6.52, 7.00, 7.38):
        ty = 9.42 + (tz - 6.04) * (10.05 - 9.42) / (7.50 - 6.04)
        bar('Dorsal static wick', (x-.07, ty, tz), (x-.07, ty+.36, tz-.02), .014, .016, pale)
    drum('Dorsal beacon housing',(x-.07,9.46,7.58),.046,.065,dark,(0,0,1))
    drum('Dorsal beacon lens',(x-.07,9.46,7.62),.030,.035,ochre,(0,0,1))
for s in [-1,1]:
    group='Port' if s<0 else 'Starboard'
    # Canted outer stabilizer, built as a heroic upright twin-tail foil with trim tab seams, root intake scoop & static wicks.
    root=[V((s*x,y,z)) for x,y,z in [(7.36,7.80,4.34),(7.78,8.36,4.42),(7.90,13.96,3.96),(7.32,14.28,3.90)]]
    tip=[V((s*x,y,z)) for x,y,z in [(8.92,12.15,7.54),(9.06,12.26,7.58),(9.16,14.16,7.34),(8.92,14.34,7.30)]]
    fin_mid=sum(root+tip,V())/8
    for j in range(4):
        k=(j+1)%4
        q=[root[j],root[k],tip[k],tip[j]]
        face_mid=(root[j]+root[k]+tip[k]+tip[j])*.25
        out=face_mid-fin_mid
        if (q[1]-q[0]).cross(q[3]-q[0]).dot(out) < 0:
            q.reverse()
        panel('Canted stabilizer',q,navy if j in (1,3) else grey,.072,.018,outward=out)
        if j in (1,3):
            patch('Fin flash',q,.04,.94,.72,.83,ochre,.032)
            patch('Fin cap',q,.04,.94,.85,.99,ivory,.036)
            # Recessed rudder/trim tab hinge seam & actuator pocket for realistic aircraft scale.
            patch('Fin trim seam',q,.74,.77,.12,.68,dark,.034)
            patch('Fin actuator blister',q,.68,.78,.36,.44,grey,.042)
    panel('Tip fairing',tip,dark,.055,.014,outward=(s*.4,0,1))
    bar('Stabilizer root fillet',(s*7.56,7.95,4.30),(s*7.60,14.12,3.88),.48,.24,dark)
    # Recessed root cooling intake scoop at the stabilizer heel & 3 trailing-edge static wicks.
    box('Stabilizer heel scoop',(s*7.54,8.12,4.50),(.24,.58,.18),grey,.016)
    box('Stabilizer scoop intake',(s*7.54,7.84,4.50),(.16,.08,.11),black,.006)
    for wf in (.26, .58, .86):
        wp = root[3].lerp(tip[3], wf)
        bar('Stabilizer static wick', wp, wp + V((s*.04, .42, .02)), .014, .016, pale)
    # Crisp micro anti-collision formation light on the stabilizer tip trailing edge.
    tip_lt = (tip[2] + tip[3]) * .5 + V((0, .02, -.02))
    box('Stabilizer tip strobe', tip_lt, (.06, .10, .07), cold if s>0 else ochre, .008)

    # =========================================================================
    # PRECISION 36M-CLASS PROPULSION NACELLE TAIL (replaces 11 slinky wrap rings)
    # 1) Exposed recessed mechanical service bays with 22-fin micro radiators &
    #    flanged propellant manifolds (y = 14.88..16.62)
    # 2) Circumferential unison actuation ring + 16 precision hydraulic pushrods
    #    visibly driving the 32 interlocking nozzle petals (y = 16.50..17.34)
    # 3) Stepped asymmetric thrust-vectoring cowling hoods (upper hood to y=18.06,
    #    outboard armor cheek to y=17.82, lower chin diffuser to y=17.64)
    # =========================================================================
    def pod_pt(y, u_idx, dr=0.0):
        t = (y - 14.8) / 2.65
        cx = 6.66 - .10 * t
        cz = 3.12 - .04 * t
        w = 1.64 - .20 * t
        h = 1.28 - .14 * t
        pt = pod_ring(s, y, cx, w, cz, h)[u_idx]
        if dr:
            out = (pt - V((s*cx, y, cz))).normalized()
            pt = pt + out * dr
        return pt

    # Exposed micro-fin heat-exchanger bays recessed on top (j=0), outboard (j=2) and inboard (j=6) faces.
    # Arch lift compensates for the underlying Nacelle shield crown so every fin sits 100% clean above the skin.
    for fj in (0, 2, 6):
        fk = (fj + 1) % 8
        lift_base = .092 if fj == 0 else .064
        a0, a1 = pod_pt(14.86, fj, lift_base), pod_pt(14.86, fk, lift_base)
        b0, b1 = pod_pt(16.46, fj, lift_base), pod_pt(16.46, fk, lift_base)
        bay_mid = (a0 + a1 + b0 + b1) * .25
        bay_out = (bay_mid - V((s*6.62, bay_mid.y, 3.10))).normalized()
        # Dark recessed radiator bay frame & side rails.
        panel('Engine bay coaming', [a0, a1, b1, b0], black, .048, .006, outward=bay_out)
        for edge_u in (.05, .95):
            bar('Engine bay rail', a0.lerp(a1, edge_u)+bay_out*.032, b0.lerp(b1, edge_u)+bay_out*.032, .055, .055, grey)
        # 22 razor-thin micro radiator fins per bay (true 36m-scale mechanical precision).
        n_fins = 22 if fj == 0 else 18
        for fi in range(n_fins):
            fv = (fi + .5) / n_fins
            arch = (.022 if fj == 0 else .012) * math.sin(math.pi * fv)
            p0 = a0.lerp(b0, fv).lerp(a1.lerp(b1, fv), .09) + bay_out * (.038 + arch)
            p1 = a0.lerp(b0, fv).lerp(a1.lerp(b1, fv), .91) + bay_out * (.038 + arch)
            bar('Engine micro radiator fin', p0, p1, .016, .046, bronze if fi%4==0 else grey)
        # Longitudinal titanium propellant collector tube with bolted flange collars running beside the bay.
        for edge_u in (.18, .82) if fj == 0 else (.50,):
            t_pts = [a0.lerp(a1, edge_u).lerp(b0.lerp(b1, edge_u), tv) + bay_out * (.074 + (.018 if fj==0 else .008)*math.sin(math.pi*tv)) for tv in (0.0, .33, .67, 1.0)]
            o_pipe = _eprims.tube('Engine propellant pipe', scene.collection,
                                  [(p.x, p.z, -p.y) for p in t_pts], .032, grey, 10)
            o_pipe['section'] = group
            for tv in (.16, .50, .84):
                cp = a0.lerp(a1, edge_u).lerp(b0.lerp(b1, edge_u), tv) + bay_out * (.074 + (.018 if fj==0 else .008)*math.sin(math.pi*tv))
                box('Pipe union clamp', cp, (.09, .065, .09), bronze, .008)

    # Circumferential structural unison actuator ring at y=16.62..16.84 + 16 fine hydraulic petal pushrods.
    # Pushrods stay cleanly inside the radial envelope underneath the stepped outer cowlings (zero poke-through).
    u_a = pod_ring(s, 16.62, 6.59, 1.59, 3.09, 1.24)
    u_b = pod_ring(s, 16.84, 6.58, 1.57, 3.09, 1.22)
    for j in range(8):
        k = (j + 1) % 8
        mid = (u_a[j]+u_a[k]+u_b[k]+u_b[j]) * .25
        out = (mid - V((s*6.59, mid.y, 3.09))).normalized()
        panel('Unison actuator ring', [u_a[j], u_a[k], u_b[k], u_b[j]], dark, .075, .014, outward=out)
        # 2 fine hydraulic petal actuators per octagonal side -> 16 precision pushrods around each nozzle!
        for frac in (.28, .72):
            p_fwd = pod_pt(16.26, j, .026).lerp(pod_pt(16.26, k, .026), frac)
            p_mid = pod_pt(16.84, j, .028).lerp(pod_pt(16.84, k, .028), frac)
            p_aft = pod_pt(17.28, j, -.004).lerp(pod_pt(17.28, k, -.004), frac)
            bar('Petal actuator cylinder', p_fwd, p_mid, .042, .044, grey)
            bar('Petal actuator piston', p_mid, p_aft, .022, .022, pale)
            box('Petal clevis block', p_aft, (.054, .054, .054), bronze, .008)

    # Stepped asymmetric thrust-vectoring outer cowling hoods starting cleanly from the aft edge of the unison ring (y=16.84).
    # Upper overhanging aero-hood (faces 7, 0, 1): sweeps from y=16.84 out to beveled chevron lip at y=18.08!
    hood_y_fwd = [16.84, 16.84, 16.84, 16.84]
    hood_y_aft = [17.78, 18.08, 18.08, 17.88]
    hood_idxs = [7, 0, 1, 2]
    hf = [pod_pt(yf, idx, .128) for yf, idx in zip(hood_y_fwd, hood_idxs)]
    ha = [pod_pt(ya, idx, .105) for ya, idx in zip(hood_y_aft, hood_idxs)]
    for hi in range(3):
        q = [hf[hi], hf[hi+1], ha[hi+1], ha[hi]]
        out = ((hf[hi]+hf[hi+1]+ha[hi]+ha[hi+1])*.25 - V((s*6.56, 17.3, 3.08))).normalized()
        panel('Upper vectoring cowl', q, ivory if hi==1 else navy, .064, .014, outward=out)
        # Thermal ceramic heat-liner inset on the underside of the overhanging hood.
        q_in = [hf[hi]-out*.050, hf[hi+1]-out*.050, ha[hi+1]-out*.050, ha[hi]-out*.050]
        panel('Cowl heat liner', q_in, bronze, .020, .004, outward=-out)
    # Sculpted dorsal stiffener ribs along the overhanging upper vectoring cowl.
    for u_r in (.24, .76):
        bar('Cowl aero rib', hf[1].lerp(hf[2], u_r)+V((0,0,.035)), ha[1].lerp(ha[2], u_r)+V((0,0,.02)), .070, .064, dark)
    # Outboard stepped armor cheek (face 2->3) sweeping cleanly from y=16.84 to y=17.86 / 17.68.
    ob_f = [pod_pt(16.84, 2, .122), pod_pt(16.84, 3, .122)]
    ob_a = [pod_pt(17.86, 2, .098), pod_pt(17.68, 3, .098)]
    ob_out = ((ob_f[0]+ob_f[1]+ob_a[0]+ob_a[1])*.25 - V((s*6.56, 17.2, 3.08))).normalized()
    panel('Outboard nozzle cheek', [ob_f[0], ob_f[1], ob_a[1], ob_a[0]], navy, .062, .014, outward=ob_out)
    # Lower stepped chin diffuser paddle (faces 3->4->5->6) ending shorter at y=17.64 for crisp asymmetric stagger!
    ch_idxs = [3, 4, 5, 6]
    ch_yf = [16.84, 16.84, 16.84, 16.84]
    ch_ya = [17.52, 17.64, 17.64, 17.48]
    cf = [pod_pt(yf, idx, .118) for yf, idx in zip(ch_yf, ch_idxs)]
    ca = [pod_pt(ya, idx, .095) for ya, idx in zip(ch_ya, ch_idxs)]
    for ci in range(3):
        q = [cf[ci], cf[ci+1], ca[ci+1], ca[ci]]
        out = ((cf[ci]+cf[ci+1]+ca[ci]+ca[ci+1])*.25 - V((s*6.56, 17.2, 3.08))).normalized()
        panel('Lower diffuser cowl', q, dark, .058, .012, outward=out)
    # Recessed twin approach lamps set in outboard fairing pods flanking the intake duct.
    for dx,dz in ((s*.42,-.06),(s*.42,.10)):
        drum('Lamp surround',(s*3.92+dx,-6.29,2.10+dz),.072,.10,dark,(0,-1,0))
        drum('Approach lamp',(s*3.92+dx,-6.34,2.10+dz),.048,.024,warm,(0,-1,0))
# Field-survey VTOL unit. High-precision 24-blade impeller with radial stator struts & 16 human-scale bolts.
for s in (-1,1):
    group='Port' if s<0 else 'Starboard'
    x,y,z = s*6.45,6.04,4.78
    drum('Lift housing',(x,y,z),1.45,.32,navy)
    gasket('Lift inlet rolled lip',(x,y,z+.19),1.34,.096,ivory)
    drum('Lift inlet inner ring',(x,y,z+.18),1.27,.07,grey)
    drum('Lift inlet shadow',(x,y,z+.16),1.23,.06,black)
    # 3 slim fixed radial inlet debris-guard stator struts spanning the intake ring.
    for n in range(3):
        a = n * math.tau / 3 + .35
        bar('Lift inlet strut', (x+.38*math.cos(a), y+.38*math.sin(a), z+.33),
            (x+1.26*math.cos(a), y+1.26*math.sin(a), z+.27), .036, .048, dark)
    group='rotor-stbd' if s>0 else 'rotor-port'
    for n in range(24):
        a=n*math.tau/24
        def fanpt(radius,angle,lift):
            return (x+radius*math.cos(a+angle),y+radius*math.sin(a+angle),z+lift)
        panel('Swept stator',[fanpt(.36,0,.24),fanpt(1.20,.26,.22),
              fanpt(1.20,.39,.25),fanpt(.40,.30,.28)],grey,.018,.004)
    drum('Hub fairing',(x,y,z+.27),.37,.14,bronze)
    drum('Hub cap',(x,y,z+.35),.22,.038,dark)
    group='Hull'
    for n in range(16):
        a=n*math.tau/16
        drum('Inlet fastener',(x+1.34*math.cos(a),y+1.34*math.sin(a),z+.284),.022,.016,dark,(0,0,1),.004,12)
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
# Segmented aerospace roof access cassettes + dorsal engineering conduit spine & EVA hatch.
for s in (-1,1):
    for i in (9,10,11):
        f=section(stations[i],s)
        t=section(stations[i+1],s)
        q=[f[0],f[1],t[1],t[0]]
        if s<0:q=q[::-1]
        # Split each large roof bay into paired precision service sub-cassettes instead of one giant slab.
        for v0,v1 in ((.06,.47),(.53,.94)):
            patch('Roof cassette gasket',q,.18,.90,v0,v1,grey,.048)
            patch('Roof cassette',q,.195,.885,v0+.015,v1-.015,ivory,.064)
            for u in (.26,.76):
                patch('Flush micro latch',q,u,u+.055,v1-.075,v1-.042,dark,.074)
# Centerline dorsal engineering conduit trough (y=5.8..15.2) with twin cryo/power pipes & clamps.
def roof_z_at(y_q):
    for a_st, b_st in zip(stations, stations[1:]):
        if a_st[0] <= y_q <= b_st[0]:
            u_t = (y_q - a_st[0]) / max(1e-5, b_st[0] - a_st[0])
            return a_st[3] + (b_st[3] - a_st[3]) * u_t
    return 5.76
bar('Dorsal conduit trough', (0, 5.90, roof_z_at(5.90)+.02), (0, 15.10, roof_z_at(15.10)+.02), .54, .09, dark)
for sx in (-.14, .14):
    c_pts = [(sx, roof_z_at(cy)+.085, -cy) for cy in (6.0, 8.2, 10.6, 13.0, 15.0)]
    o_dc = _eprims.tube('Dorsal cryo conduit', scene.collection, c_pts, .036, grey if sx<0 else bronze, 10)
    o_dc['section'] = 'Roof'
for cy in (6.6, 7.8, 9.2, 10.6, 12.0, 13.4, 14.6):
    rz = roof_z_at(cy)
    box('Conduit clamp bridge', (0, cy, rz+.10), (.60, .14, .09), grey, .010)
    for sx in (-.25, .25):
        drum('Clamp bolt', (sx, cy, rz+.148), .016, .012, dark, (0,0,1), .003, 10)
# Recessed dorsal EVA / docking maintenance hatch at y=8.45 (human-scale ~0.95 m diameter).
hz_dock = roof_z_at(8.45) + .05
drum('Dorsal docking coaming', (0, 8.45, hz_dock), .54, .12, dark, (0,0,1), .016, 32)
drum('Dorsal docking ring', (0, 8.45, hz_dock+.055), .48, .05, grey, (0,0,1), .010, 32)
drum('Dorsal hatch lid', (0, 8.45, hz_dock+.078), .40, .04, navy, (0,0,1), .010, 32)
gasket('Dorsal hatch seal', (0, 8.45, hz_dock+.095), .41, .016, bronze)
for ih in range(12):
    ha = ih * math.tau / 12
    drum('Hatch dog bolt', (.44*math.cos(ha), 8.45+.44*math.sin(ha), hz_dock+.085), .014, .014, dark, (0,0,1), .003, 8)
# Slim flush dorsal formation light strips flanking the spine (key Star Citizen large-ship scale cues).
for sx in (-1, 1):
    for ly in (6.8, 11.2, 14.2):
        rz = roof_z_at(ly)
        box('Dorsal strip bezel', (sx*.34, ly, rz+.042), (.045, .42, .028), dark, .004)
        box('Dorsal strip LED', (sx*.34, ly, rz+.056), (.020, .34, .014), warm if ly<12 else cold, .002)
# Door and telescopic lower landing. Model both leaves coplanar in the closed basis (slope 0.145)
# so treads, tongue, slide rails, and traction cleats sit solidly bonded with zero floating gaps.
# Conformal 12-point outline follows the exact aft pressure-frame lip with flush rebate overlap.
group='ramp'
hinge=V((0,15.15,1.62))
ramp_rx=-math.atan(.145)
def leaf_pos(x,h,inset=0):
    return tuple(hinge+V((x,h*.145+inset,h)))
outline=[(-2.16,0.00),(2.16,0.00),(2.22,0.06),(2.34,0.64),(2.34,2.00),(2.30,2.52),(1.88,2.95),
         (-1.88,2.95),(-2.30,2.52),(-2.34,2.00),(-2.34,0.64),(-2.22,0.06)]
panel('Pressure leaf',[leaf_pos(x,h) for x,h in outline],navy,.12,.016)
for s in [-1,1]:
    bar('Ramp sill',leaf_pos(s*2.03,.08,-.01),leaf_pos(s*2.13,2.65,-.01),.14,.18,grey)
    for i in range(9):
        m=box('Threshold marker',leaf_pos(s*1.95,.15+.295*i,-.062),(.070,.036,.145),ochre,.008)
        m.rotation_euler.x=ramp_rx
for i in range(11):
    tread=box('Load-bearing tread',leaf_pos(0,.12+i*.254,-.024),(3.87,.072,.210),dark,.022)
    tread.rotation_euler.x=ramp_rx
group='ramp-extension'
tongue=box('Landing tongue',leaf_pos(0,1.93,-.088),(3.67,.076,1.85),grey,.018)
tongue.rotation_euler.x=ramp_rx
for s in (-1,1):
    rail=box('Tongue slide rail',leaf_pos(s*1.80,1.93,-.054),(.09,.068,1.78),dark,.010)
    rail.rotation_euler.x=ramp_rx
for i in range(8):
    cleat=box('Landing cleat',leaf_pos(0,1.13+.22*i,-.136),(3.52,.042,.082),dark,.010)
    cleat.rotation_euler.x=ramp_rx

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
    # Sculpted inter-hull structural engine pylons, exposed propellant transfer bays & auxiliary vernier thrusters.
    # Bridges the hollow gap between central fuselage (x≈3.4) and nacelles (x≈5.05) with layered aerospace depth.
    # 1) Upper swept pylon fairing bridge (y=11.0..15.75, z=4.08..4.26) + recessed cooling vents.
    py_u = [V((s*3.52,11.2,4.22)), V((s*5.02,11.6,4.26)), V((s*4.98,15.75,4.08)), V((s*3.26,15.65,4.12))]
    if s < 0: py_u.reverse()
    panel('Engine pylon upper deck', py_u, navy, .14, .018, outward=(0,0,1))
    for vi in range(8):
        vy = 12.0 + vi * .42
        box('Pylon deck louver', (s*4.18, vy, 4.20 - vi*.018), (.92, .055, .045), dark, .005)
    # 2) Lower swept structural load web & diagonal titanium X-truss bracing.
    for y in (8.30, 12.10, 14.95):
        bar('Engine root web',(s*3.38,y,2.28),(s*5.32,y+.38,2.52),.36,.26,dark)
        bar('Root web flange',(s*3.44,y-.10,2.33),(s*5.32,y+.28,2.57),.085,.32,grey)
    bar('Pylon X-brace A', (s*3.40,12.2,2.48), (s*5.08,15.0,3.92), .11, .11, grey)
    bar('Pylon X-brace B', (s*3.30,15.1,2.50), (s*5.08,12.3,3.92), .11, .11, grey)
    # 3) Exposed inter-hull propellant & cryo transfer pipes spanning from fuselage to engine core.
    for iz, pz, pmat in ((0, 2.94, grey), (1, 3.20, bronze), (2, 3.46, grey)):
        py_y = 13.4 + iz * .52
        p_bridge = [(s*3.20, pz, -py_y), (s*3.85, pz+.04, -(py_y+.12)),
                    (s*4.50, pz+.02, -(py_y+.24)), (s*5.18, pz-.04, -(py_y+.30))]
        o_bp = _eprims.tube('Inter-hull fuel manifold', scene.collection, p_bridge, .055, pmat, 12)
        o_bp['section'] = group
        for fx in (3.72, 4.62):
            drum('Manifold flange', (s*fx, py_y+.14*(fx-3.2), pz+.02), .088, .065, dark, (1,0,0), .008, 16)
    # 4) Twin sleek cylindrical vernier / retro thruster nacelles cradled on an armored pylon spine!
    # Replaces blocky square housings with precision cylindrical turbine pods + horizontal structural mount struts.
    bar('Aux pylon spine', (s*4.18, 15.32, 2.42), (s*4.18, 15.32, 4.04), .14, .76, dark)
    for vz, vr in ((2.78, .25), (3.54, .22)):
        # Horizontal mount bridge linking fuselage cheek <-> vernier barrel <-> main engine nacelle.
        bar('Aux mount strut', (s*3.26, 15.42, vz), (s*5.06, 15.48, vz), .18, .12, grey)
        # Sleek stepped cylindrical vernier barrel with recessed cooling collars.
        drum('Aux vernier barrel', (s*4.18, 15.32, vz), vr*1.16, 1.12, dark, (0,1,0), .016, 28)
        for cy_r in (15.05, 15.35, 15.65):
            drum('Aux cooling collar', (s*4.18, cy_r, vz), vr*1.23, .055, grey, (0,1,0), .008, 24)
        drum('Aux thruster shroud', (s*4.18, 15.92, vz), vr*1.08, .22, grey, (0,1,0), .010, 24)
        drum('Aux thruster bell', (s*4.18, 16.06, vz), vr*.90, .18, bronze, (0,1,0), .008, 24)
        drum('Aux thruster throat', (s*4.18, 16.12, vz), vr*.68, .10, black, (0,1,0), .004, 20)
        # Fine interior cross vane & concentric pilot ring inside each vernier nozzle.
        box('Aux nozzle vane H', (s*4.18, 16.08, vz), (vr*1.32, .04, .016), grey, .003)
        box('Aux nozzle vane V', (s*4.18, 16.08, vz), (.016, .04, vr*1.32), grey, .003)
        drum('Aux center pin', (s*4.18, 16.08, vz), vr*.18, .08, bronze, (0,1,0), .004, 12)
    # On the aft jamb, a recessed load lug and ramp hydraulic ram each have a mount.
    for z in (2.55,3.57):
        box('Aft latch casting',(s*2.47,15.54,z),(.20,.20,.26),dark,.024)
        box('Recessed keeper',(s*2.47,15.65,z),(.12,.04,.09),bronze,.012)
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

# High-precision 36-blade port service heat exchanger with exposed titanium coolant headers.
group='Roof'
for y in (9.82, 11.62):
    z = roof_z_at(y) + .04
    box('Heat exchanger well',(-1.57,y,z),(1.00,1.69,.12),black,.024)
    for i in range(18):
        blade=box('Exchanger vane',(-1.57,y-.72+i*.084,z+.082),(.86,.024,.095),grey if i%3 else bronze,.005)
        blade.rotation_euler.x=.34
for s in (-1,1):
    bar('Exchanger shoulder',(-1.57+s*.50,8.77,roof_z_at(8.77)+.15),(-1.57+s*.50,12.54,roof_z_at(12.54)+.15),.09,.13,ivory)
    e_pts = [(-1.57+s*.42, roof_z_at(py)+.15, -py) for py in (8.85, 10.65, 12.45)]
    o_ep = _eprims.tube('Exchanger header pipe', scene.collection, e_pts, .026, grey, 10)
    o_ep['section'] = 'Roof'


# Outboard elevons carry the wing's trailing curve across three streamlined actuator canoe fairings.
flap_axes={}
for s,tag in [(-1,'port'),(1,'stbd')]:
    a=V((s*8.88,14.08,2.94))
    b=V((s*11.84,14.84,3.80))
    group='Port' if s<0 else 'Starboard'
    for t in (.15, .50, .83):
        h=a.lerp(b,t)
        bar('Elevon canoe fairing',h+V((0,-.52,.04)),h+V((0,.22,-.03)),.13,.11,dark)
        bar('Elevon hinge bracket',h+V((0,-.24,.04)),h+V((0,.07,.03)),.12,.09,grey)
        drum('Elevon pivot pin',h+.07*V((0,1,0)),.052,.15,bronze,(b-a).normalized(),.006,16)
    a.y+=.073
    b.y+=.073
    group='flap-'+tag
    corners=[a,b,b+V((0,.34,-.065)),a+V((0,.84,-.11))]
    if s<0: corners.reverse()
    panel('Elevon torsion box',corners,navy,.085,.020)
    patch('Elevon upper skin',corners,.02,.98,.04,.94,ivory,.021)
    # Recessed trim-tab break & trailing static wicks on each elevon.
    patch('Elevon trim seam',corners,.30,.72,.68,.72,dark,.025)
    for wf in (.25, .75):
        wp = corners[3].lerp(corners[2], wf) if s>0 else corners[0].lerp(corners[1], wf)
        bar('Elevon static wick', wp, wp+V((0,.28,-.02)), .012, .012, pale)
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
    'petals-0': (-6.56, 3.08 - 1.68, 17.40),
    'petals-1': (6.56, 3.08 - 1.68, 17.40),
}
