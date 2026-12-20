"""Blender 5.3 master and game export. Run from the repository root.
node tools/blender/tianque/profiles.mjs
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/build.py
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/districts.py
node tools/blender/tianque/pack.mjs
node tools/blender/tianque/pad-shadow.mjs
node tools/blender/tianque/cargo.mjs
blender -b --python-exit-code 1 -P tools/blender/tianque/freight.py
See hangar/build.py for the two interior packages.
Use -- --preview for fast framing iterations without baking.
Pass -- --a01 to rebuild just the fixed A01 assembly, retaining other bakes.
Pass -- --bands for the three orbital bands and their shared shell/trim bakes.
"""
import bpy
import sys
import json
import math
import time
from pathlib import Path
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).parent))
from layout import Yard, equator, terminal, residence, works, train
from cladding import jacket

directory=Path(__file__).resolve().parents[3] / 'assets-src' / 'station'
out=directory / 'build'
preview='--preview' in sys.argv
palette=json.loads((out/'palette.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
scene=bpy.context.scene
scene.unit_settings.system='METRIC'
scene.unit_settings.length_unit='METERS'
scene.render.engine='CYCLES'
scene.world=bpy.data.worlds.new('Orbital night')
scene.world.color=(.002,.003,.006)
index={}
started=time.monotonic()
mats={}
for name,values in palette['P'].items():
    mat=bpy.data.materials.new(name)
    mat.diffuse_color=(*values[:3],1.)
    mat.metallic=.46
    mat.roughness=.38
    mats[name]=mat
keys=list(mats)
colours=np.array(list(palette['P'].values()),'f')
groups={}

def read_profiles(name):
    corners=np.fromfile(out/(name+'.raw'),dtype='f').reshape(-1,9)
    sizes=np.fromfile(out/(name+'.sizes'),dtype=np.uint16)
    assert sum(map(int,sizes))==len(corners)
    return corners[:,:3], sizes, corners[:,3:7], corners[:,7:]

def build_profiles(name,draw,turned):
    f=Yard(name,name.endswith('_Trim'))
    draw(f)
    turned.extend(f.turned)
    sizes=np.array([len(row) for c,row in f.faces],'i')
    ids=np.array([keys.index('steel' if c=='legend' else c) for c,row in f.faces],'i')
    xyz=np.array([v for c,row in f.faces for v in row],'f')
    values=np.repeat(colours[ids],sizes,axis=0)
    if name.startswith('District'):
        values[np.repeat([c=='legend' for c,row in f.faces],sizes),3]=10
    return xyz,sizes,values,None

def read_array(prop,key,n=3,dtype='f'):
    data=np.empty(len(prop)*n,dtype=dtype)
    prop.foreach_get(key,data)
    return data.reshape(-1,n) if n>1 else data

def norm(a):
    return a / np.maximum(1.e-10,np.linalg.norm(a,axis=1,keepdims=True))

def up(a):
    return a[:,[0,2,1]] * np.array([1.,1.,-1.],'f')

def assemble(name,draw,collection):
    turned=[]
    xyz,sizes,values,uv=read_profiles(name) if draw is None else build_profiles(name,draw,turned)
    if name.endswith('_Shell') and not name.startswith(('A01','B01','Leaf')):
        groups[name[:-6]]=jacket(name,xyz,sizes,values)
    if name.endswith('_Trim') and name[:-5] in groups:
        skins=groups.pop(name[:-5])
        if skins:
            ids=np.array([keys.index(coat) for coat,row in skins])
            counts=np.array([len(row) for coat,row in skins],'i')
            extra=np.array([v for coat,row in skins for v in row],'f')
            xyz=np.concatenate((xyz,extra))
            sizes=np.concatenate((sizes,counts))
            values=np.concatenate((values,np.repeat(colours[ids],counts,axis=0)))
            if uv is not None: uv=np.concatenate((uv,np.zeros((len(extra),2),'f')))
    verts,remap=np.unique(np.round(xyz[:,[0,2,1]]*np.array([1.,-1.,1.],'f'),4),axis=0,return_inverse=True)
    offsets=np.cumsum(sizes)-sizes
    faces=[remap[i:i+k].tolist() for i,k in zip(offsets,sizes)]
    me=bpy.data.meshes.new(name)
    me.from_pydata(verts.tolist(),[],faces)
    me.update()
    assert len(me.loops)==len(xyz),name
    for m in mats.values(): me.materials.append(m)
    material_idx=np.argmin(((values[offsets,None,:3]-colours[None,:,:3])**2).sum(axis=2),axis=1)
    me.polygons.foreach_set('material_index',material_idx.astype('i'))
    layer=me.attributes.new('Finish','FLOAT_COLOR','CORNER')
    layer.data.foreach_set('color',np.ascontiguousarray(values).ravel())
    if turned:
        smooth=np.zeros(len(me.polygons),bool)
        smooth[turned]=True
        me.polygons.foreach_set('use_smooth',smooth)
    if name=='A01_Trim':
        # Smooth only the side quads of turned parts. Flat end faces remain
        # separate so the rim has a crisp highlight under grazing sunlight.
        me.polygons.foreach_set('use_smooth',(values[offsets,3]==.25)&(sizes==4))
    if uv is not None:
        chart=me.uv_layers.new(name='Metric')
        chart.data.foreach_set('uv',np.ascontiguousarray(uv).ravel())
    me.validate(verbose=False)
    me.update()
    obj=bpy.data.objects.new(name,me)
    collection.objects.link(obj)
    gate=name.startswith(('A01','B01','Leaf'))
    if gate:
        bay=palette['A01' if name.startswith('Leaf') else name[:3]]
        a=bay['yaw']
        obj.rotation_euler.z=a
        obj.location=(bay['z']*math.sin(a),-bay['z']*math.cos(a),bay['y'])
    if name.startswith('District'):
        bevel=obj.modifiers.new('Machined return','BEVEL')
        bevel.width={'B':.84,'M':.29,'F':.06}[name[-1]]
        bevel.segments=1
        bevel.angle_limit=.78
        bevel.harden_normals=True
        bevel.use_clamp_overlap=True
        obj.modifiers.new('Sheet normals','WEIGHTED_NORMAL').keep_sharp=True
    elif name.endswith('_Shell') or gate:
        bevel=obj.modifiers.new('Formed edges','BEVEL')
        if gate and draw is None:
            formed=int((out/(name+'.formed')).read_text())
            if formed<len(xyz):
                # Keep the 45 mm skin radius off the instrument-scale parts.
                # A vertex group alone would also bevel every longitudinal
                # edge on round pipes. Restrict bevels to sharp folds.
                active=np.zeros(len(me.vertices),bool)
                active[remap[:formed]]=True
                me.set_sharp_from_angle(angle=.78)
                sharp=me.attributes.get('sharp_edge')
                ends=read_array(me.edges,'vertices',2,'i')
                mask=active[ends].all(axis=1)
                if sharp:
                    mask &= read_array(sharp.data,'value',1,bool)
                weights=me.attributes.new('bevel_weight_edge','FLOAT','EDGE')
                weights.data.foreach_set('value',mask.astype('f'))
                bevel.limit_method='WEIGHT'
        bevel.width=(.045 if name.endswith('_Trim') else .24) if gate else 4.2
        bevel.segments=2 if gate else 1
        bevel.angle_limit=.78
        bevel.harden_normals=True
        bevel.use_clamp_overlap=True
        bevel.affect='EDGES'
        bevel.loop_slide=False
        weight=obj.modifiers.new('Panel normals','WEIGHTED_NORMAL')
        weight.keep_sharp=True
    return obj

def evaluate(obj):
    dg=bpy.context.evaluated_depsgraph_get()
    mesh=bpy.data.meshes.new_from_object(obj.evaluated_get(dg),depsgraph=dg,preserve_all_data_layers=True)
    mesh.calc_loop_triangles()
    return mesh

def bake(mesh,tree,vid,name):
    # Deterministic hemispherical visibility at welded corners. Sample both
    # shell layers together so rails shade the plating behind them.
    gate=name.startswith(('A01','B01','Leaf','District'))
    if preview: return np.ones(len(vid),'f')
    nv=read_array(mesh.vertices,'normal')
    coords=read_array(mesh.vertices,'co')
    reach=90 if name.startswith('District') else 24 if gate else 740
    eps=.013 if gate else .72
    result=np.ones(len(coords),'f')
    rays=12 if gate else 6
    samples=[(math.cos(i*2.39996323)*math.sqrt((i+.42)/rays),math.sin(i*2.39996323)*math.sqrt((i+.42)/rays),
              math.sqrt(1-(i+.42)/rays)) for i in range(rays)]
    Z=Vector((0,0,1))
    X=Vector((1,0,0))
    for k,(p,no) in enumerate(zip(coords,nv)):
        n=Vector(no)
        u=n.cross(Z if abs(no[2])<.9 else X).normalized()
        v=n.cross(u)
        origin=Vector(p)+eps*n
        acc=0.
        for x,y,z in samples:
            d=tree.ray_cast(origin,u*x+v*y+n*z,reach)[3]
            if d is not None: acc+=1-d/reach
        result[k]=max(.22,1-acc*.86/rays)
    return result[vid]

def output(name,mesh,tree):
    vid=read_array(mesh.loops,'vertex_index',1,'i')
    pos=up(read_array(mesh.vertices,'co'))[vid]
    normal=up(read_array(mesh.corner_normals,'vector'))
    coat=read_array(mesh.attributes['Finish'].data,'color',4)
    indices=read_array(mesh.loop_triangles,'loops',3,'i')
    # Panel tangents follow the world vertical and the long axis of each
    # sheet. One projection per polygon, even across a curved bevel.
    pn=up(read_array(mesh.polygons,'normal'))
    poly=np.repeat(np.arange(len(pn)),read_array(mesh.polygons,'loop_total',1,'i'))
    axis=norm(np.cross(np.where((np.abs(pn[:,1])>.87)[:,None],np.array([[0,0,1]],'f'),
                               np.array([[0,1,0]],'f')),pn))[poly]
    other=np.cross(pn[poly],axis)
    uv=np.stack([(pos*axis).sum(axis=1),(pos*other).sum(axis=1)],axis=1)
    if name.startswith('District'):
        # A separate, four-corner stencil on the switch-house fascia.
        stencil=coat[:,3]>9.9
        if stencil.any():
            chart=uv[stencil]
            uv[stencil]=(chart-chart.min(0))/np.maximum(np.ptp(chart,axis=0),.001)*.984+.008
    if len(mesh.uv_layers):
        original=read_array(mesh.uv_layers[0].data,'uv',2)
        mask=coat[:,3]>=3.8
        uv[mask]=original[mask]
    ao=bake(mesh,tree,vid,name)
    rgb=coat[:,:3]
    lit=((coat[:,3]>=0)&(coat[:,3]<4)) | (coat[:,3]<=-22)
    rgb[lit]*=ao[lit,None]**1.65
    rgb[:]=np.round(np.sqrt(np.clip(rgb,0,1))*255)**2/65025
    # Store real baked visibility on the evaluated mesh too.
    occ=mesh.attributes.new('Sky visibility','FLOAT','POINT')
    data=np.ones(len(mesh.vertices),'f')
    data[vid]=ao
    occ.data.foreach_set('value',data)
    a,b,c=pos[indices[:,0]],pos[indices[:,1]],pos[indices[:,2]]
    keep=np.linalg.norm(np.cross(b-a,c-a),axis=1)>1.e-7
    indices=indices[keep]
    data=np.column_stack([pos,normal,uv,axis,coat]).astype('<f4')
    assert np.isfinite(data).all()
    data.tofile(out/(name+'.vtx'))
    indices.astype('<u4').tofile(out/(name+'.idx'))
    index[name]=[len(pos),len(indices)]
    print(name,len(pos),len(indices),'triangles',round(time.monotonic()-started,1),'s',flush=True)

def station():
 partial={'A01'} if '--a01' in sys.argv else {'Equator','Residence','Works'} if '--bands' in sys.argv else None
 if partial:
    if preview:
        raise ValueError('Do not mix preview output with the production cache')
    index.update(json.loads((out/'manifest.json').read_text()))
 for name,draw in [('Equator',equator),('Residence',residence),('Works',works),
                  ('Passenger',lambda f:terminal(f,0)),('Capital',lambda f:terminal(f,1)),
                  ('Freight',lambda f:terminal(f,2)),('Spindle',None),
                  ('A01',None),('LeafL',None),('LeafR',None),('LeafLockL',None),('LeafLockR',None),('B01',None),('Train',train)]:
    if partial and name not in partial: continue
    group=bpy.data.collections.new(name)
    scene.collection.children.link(group)
    objects=[assemble(name+suffix,draw,group) for suffix in (['_Trim'] if name.startswith(('Leaf','Train')) else ['_Shell','_Trim'])]
    meshes=[evaluate(obj) for obj in objects]
    verts=[]
    tris=[]
    if not preview:
        for me in meshes:
            tris.extend((read_array(me.loop_triangles,'vertices',3,'i')+len(verts)).tolist())
            verts.extend(read_array(me.vertices,'co').tolist())
    tree=BVHTree.FromPolygons(verts,tris,all_triangles=True) if tris else None
    for obj,me in zip(objects,meshes):
        output(obj.name,me,tree)
        bpy.data.meshes.remove(me)
 (out/'manifest.json').write_text(json.dumps(index))
 if not preview and not partial:
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            area.spaces.active.clip_end=500000
            area.spaces.active.region_3d.view_distance=117000
            area.spaces.active.shading.color_type='MATERIAL'
    bpy.ops.wm.save_as_mainfile(filepath=str(directory/'Tianque.blend'),compress=True)

if __name__=='__main__':
    station()
