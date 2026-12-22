"""Blender 5.3 export of the port's exterior. Run from the repository root.
node tools/blender/tianque/profiles.mjs
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/build.py
node tools/blender/tianque/pack.mjs
Pass -- --only=A01,Passenger to rebuild some assemblies and keep the other
bakes. Such runs can go side by side. The ring lengths are called Spans,
the small works that dress every hull Kit.
The hall and its cargo are built apart, see README.md.
"""
import bpy
import sys
import json
import math
import time
from pathlib import Path
import numpy as np

sys.path.insert(0,str(Path(__file__).parent))
import gatehouse
import kit
import rings
import spindle
from rays import Rays
from terminal import terminal

out=Path(__file__).resolve().parents[3] / 'assets-src/station/build'
palette=json.loads((out/'palette.json').read_text())
paint={k:tuple(v) for k,v in palette['P'].items()}
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
index={}
started=time.monotonic()
FITTED={'A01':gatehouse.a01,'B01':gatehouse.b01,'Passenger':lambda p:terminal(p,0),'Capital':lambda p:terminal(p,1),'Freight':lambda p:terminal(p,2),
        'Spindle':spindle.spindle,'Equator':spindle.equator,'Residence':spindle.residence,'Works':spindle.works,'Train':spindle.train}
shops={}

def fitted(name):
    base=name.partition('_')[0]
    if base in FITTED and base not in shops: shops[base]=FITTED[base](paint)
    return shops.get(base)

def read_profiles(name):
    """Machined parts of the locks, drawn by profiles.mjs."""
    if not (out/(name+'.raw')).exists():
        return np.zeros((0,3),'f'),np.zeros(0,np.uint16),np.zeros((0,4),'f'),np.zeros((0,2),'f')
    corners=np.fromfile(out/(name+'.raw'),dtype='f').reshape(-1,9)
    sizes=np.fromfile(out/(name+'.sizes'),dtype=np.uint16)
    assert sum(map(int,sizes))==len(corners)
    return corners[:,:3], sizes, corners[:,3:7], corners[:,7:]

def read_array(prop,key,n=3,dtype='f'):
    data=np.empty(len(prop)*n,dtype=dtype)
    prop.foreach_get(key,data)
    return data.reshape(-1,n) if n>1 else data

def norm(a):
    return a / np.maximum(1.e-10,np.linalg.norm(a,axis=1,keepdims=True))

def up(a):
    return a[:,[0,2,1]] * np.array([1.,1.,-1.],'f')

def assemble(name,layers):
    # Fitted armour carries its own chamfers. It joins the rolled profiles
    # after they are read, so the bevel stage only sees the machined parts.
    xyz,sizes,values,uv=read_profiles(name)
    formed=len(xyz)
    shop=fitted(name)
    curved=np.zeros(0,'i')
    if shop:
        rows,round_,charts=[],[],{}
        for k in layers:
            round_+=[i+len(rows) for i in shop.round[k]]
            charts.update({i+len(rows):c for i,c in shop.charts[k].items()})
            rows+=shop.layers[k]
        counts=np.array([len(p) for c,p in rows],'i')
        extra=np.array([v[:] for c,p in rows for v in p],'f').reshape(-1,3)
        chart=np.zeros((len(extra),2),'f')
        begin=np.cumsum(counts)-counts
        for i,corners in charts.items(): chart[begin[i]:begin[i]+4]=corners
        curved=np.array(round_,'i')+len(sizes)
        xyz=np.concatenate((xyz,extra))
        sizes=np.concatenate((sizes,counts))
        values=np.concatenate((values,np.repeat(np.array([c for c,p in rows],'f').reshape(-1,4),counts,axis=0)))
        uv=np.concatenate((uv,chart))
    verts,remap=np.unique(np.round(xyz[:,[0,2,1]]*np.array([1.,-1.,1.],'f'),4),axis=0,return_inverse=True)
    offsets=np.cumsum(sizes)-sizes
    me=bpy.data.meshes.new(name)
    me.from_pydata(verts.tolist(),[],[remap[i:i+k].tolist() for i,k in zip(offsets,sizes)])
    me.update()
    assert len(me.loops)==len(xyz),name
    layer=me.attributes.new('Finish','FLOAT_COLOR','CORNER')
    layer.data.foreach_set('color',np.ascontiguousarray(values).ravel())
    # Smooth only the side quads of turned parts. Flat end faces remain
    # separate so the rim has a crisp highlight under grazing sunlight.
    smooth=(values[offsets,3]==.25)&(sizes==4) if name=='A01_Trim' else np.zeros(len(sizes),bool)
    smooth[curved]=True
    me.polygons.foreach_set('use_smooth',smooth)
    chart=me.uv_layers.new(name='Metric')
    chart.data.foreach_set('uv',np.ascontiguousarray(uv).ravel())
    me.validate(verbose=False)
    me.update()
    obj=bpy.data.objects.new(name,me)
    scene.collection.objects.link(obj)
    if name.startswith(('A01','B01','Leaf')):
        bay=palette['A01' if name.startswith('Leaf') else name[:3]]
        a=bay['yaw']
        obj.rotation_euler.z=a
        obj.location=(bay['z']*math.sin(a),-bay['z']*math.cos(a),bay['y'])
    if formed:
        # Keep the 45 mm skin radius off the instrument-scale parts. A vertex
        # group alone would also bevel every longitudinal edge on round
        # pipes. Restrict bevels to sharp folds.
        active=np.zeros(len(me.vertices),bool)
        active[remap[:min(formed,int((out/(name+'.formed')).read_text()))]]=True
        me.set_sharp_from_angle(angle=.78)
        sharp=me.attributes.get('sharp_edge')
        mask=active[read_array(me.edges,'vertices',2,'i')].all(axis=1)
        if sharp: mask &= read_array(sharp.data,'value',1,bool)
        weights=me.attributes.new('bevel_weight_edge','FLOAT','EDGE')
        weights.data.foreach_set('value',mask.astype('f'))
        bevel=obj.modifiers.new('Formed edges','BEVEL')
        bevel.limit_method='WEIGHT'
        bevel.width=.045 if name.endswith('_Trim') else .24
        bevel.segments=2
        bevel.harden_normals=True
        bevel.use_clamp_overlap=True
        bevel.affect='EDGES'
        bevel.loop_slide=False
        obj.modifiers.new('Panel normals','WEIGHTED_NORMAL').keep_sharp=True
    return obj

def evaluate(obj):
    dg=bpy.context.evaluated_depsgraph_get()
    mesh=bpy.data.meshes.new_from_object(obj.evaluated_get(dg),depsgraph=dg,preserve_all_data_layers=True)
    mesh.calc_loop_triangles()
    return mesh

def bake(mesh,rays,vid,name):
    # Deterministic hemispherical visibility at welded corners. Sample all
    # layers together so rails shade the plating behind them.
    gate=name.startswith(('A01','B01','Leaf','Kit'))
    normal=read_array(mesh.vertices,'normal')
    coords=read_array(mesh.vertices,'co')
    shade=lambda at,n: np.maximum(.22,.14+.86*rays.visibility(at,n,24 if gate else 740,24))
    light=shade(coords+normal*(.013 if gate else .72),normal)[vid]
    if name.partition('_')[0] in shops:
        # A joint next to a corner must not darken a whole sheet. Sample
        # broad faces a little way in from each corner, clear of the relief.
        # The flats of the shell lie among the joints of the trim.
        inset,rise,floor=(2.6,.7,7) if gate else (26,7,900)
        if name.endswith('_Shell'): rise=5 if gate else 40
        poly=np.repeat(np.arange(len(mesh.polygons)),read_array(mesh.polygons,'loop_total',1,'i'))
        broad=read_array(mesh.polygons,'area',1)[poly]>=floor
        poly=poly[broad]
        n=read_array(mesh.polygons,'normal')[poly]
        corner=coords[vid[broad]]
        inward=read_array(mesh.polygons,'center')[poly]-corner
        step=np.minimum(.4,inset/np.maximum(.01,np.linalg.norm(inward,axis=1,keepdims=True)))
        light[broad]=shade(corner+inward*step+n*rise,n)
    return light

def occluder(meshes,turns=(0,),pivot=0):
    """Everything that shades a part, repeated along the ring it belongs to."""
    counts=np.cumsum([0]+[len(me.vertices) for me in meshes])
    points=np.concatenate([read_array(me.vertices,'co') for me in meshes])
    faces=np.concatenate([read_array(me.loop_triangles,'vertices',3,'i')+n for me,n in zip(meshes,counts)])
    copies=[]
    for a in turns:
        c,s=math.cos(a),math.sin(a)
        p=points-np.array([0,pivot,0],'f')
        copies.append(np.stack([c*p[:,0]-s*p[:,1],s*p[:,0]+c*p[:,1]+pivot,p[:,2]],axis=1))
    return Rays(np.concatenate(copies),np.concatenate([faces+i*len(points) for i in range(len(copies))]))

def spill(name,pos,normal,rays):
    """Irradiance of the work lights at every corner, with cast shadows."""
    shop=shops.get(name.partition('_')[0])
    if not shop or not shop.lamps: return np.zeros(len(pos),'f')
    order=np.argsort(pos[:,0],kind='stable')
    line=pos[order,0]
    pairs=[]
    for at,aim,power,reach,cone in shop.lamps:
        a,b=np.searchsorted(line,(at.x-reach,at.x+reach))
        ids=order[a:b]
        ray=np.array(at,'f')-pos[ids]
        d=np.linalg.norm(ray,axis=1)
        near=(d<reach)&(d>.01)
        ids,ray,d=ids[near],ray[near],d[near]
        ray/=d[:,None]
        soft=(reach*.12)**2
        gain=power*np.maximum(0,(ray*normal[ids]).sum(1))*np.minimum(2.4,((reach/3)**2+soft)/(d*d+soft))*(1-(d/reach)**4)**2
        beam=np.clip((-(ray@np.array(aim,'f'))-cone)/.35,0,1)
        gain*=beam*beam*(3-2*beam)
        keep=gain>.004
        pairs.append((ids[keep],gain[keep],ray[keep],d[keep]))
    ids,gain,ray,d=map(np.concatenate,zip(*pairs))
    down=lambda v: np.stack([v[:,0],-v[:,2],v[:,1]],axis=1)
    lit=rays.cast(down(pos[ids]+normal[ids]*.05),down(ray),d-.5)>1e8
    return np.bincount(ids[lit],gain[lit],len(pos)).astype('f')

def output(name,mesh,rays):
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
    original=read_array(mesh.uv_layers[0].data,'uv',2)
    mask=coat[:,3]>=3.8
    uv[mask]=original[mask]
    ao=bake(mesh,rays,vid,name)
    rgb=coat[:,:3]
    lit=((coat[:,3]>=0)&(coat[:,3]<4)&~((coat[:,3]>1)&(coat[:,3]<1.3))) | (coat[:,3]<=-22)
    rgb[lit]*=ao[lit,None]**1.65
    painted=coat[:,3]<=-22
    if painted.any() and not name.endswith('_Shell'): coat[painted,3]-=np.minimum(6,spill(name,pos[painted],normal[painted],rays))
    rgb[:]=np.round(np.sqrt(np.clip(rgb,0,1))*255)**2/65025
    a,b,c=pos[indices[:,0]],pos[indices[:,1]],pos[indices[:,2]]
    indices=indices[np.linalg.norm(np.cross(b-a,c-a),axis=1)>1.e-7]
    data=np.column_stack([pos,normal,uv,axis,coat]).astype('<f4')
    assert np.isfinite(data).all()
    data.tofile(out/(name+'.vtx'))
    indices.astype('<u4').tofile(out/(name+'.idx'))
    index[name]=[len(pos),len(indices)]
    print(name,len(pos),len(indices),'triangles',round(time.monotonic()-started,1),'s',flush=True)

def fit(name,rays):
    """Write where the small works of an assembly stand and how much light
    reaches them. What sees no sky at all is inside something."""
    shop=shops.get(name)
    if not shop or not shop.kits: return
    shop.prune()
    rows=np.array([(kit.INDEX[n],*at,*x,*y,gain,0) for n,at,x,y,gain,_ in shop.kits],'f')
    at,x,y=rows[:,1:4],rows[:,4:7],rows[:,7:10]
    walled=np.array([kit.PARTS[kit.INDEX[k[0]]][5]=='w' for k in shop.kits])
    n=np.where(walled[:,None],np.cross(x,y),y)
    down=lambda v: np.stack([v[:,0],-v[:,2],v[:,1]],axis=1)
    gate=name in ('A01','B01')
    sky=rays.visibility(down(at+n*(6 if gate else 14)),down(n),60 if gate else 740,48)
    rows[:,10]*=np.maximum(.22,.14+.86*sky)**1.65
    rows[:,11]=spill(name,at+n*4,n,rays)
    rows=rows[sky>.1]
    if gate:
        bay=palette[name]
        c,s=math.cos(bay['yaw']),math.sin(bay['yaw'])
        turn=np.array([[c,0,s],[0,1,0],[-s,0,c]],'f')
        rows[:,1:4]=(rows[:,1:4]+np.array([0,bay['y'],bay['z']],'f'))@turn.T
        rows[:,4:7]=rows[:,4:7]@turn.T
        rows[:,7:10]=rows[:,7:10]@turn.T
    assert np.isfinite(rows).all()
    rows.astype('<f4').tofile(out/(name+'.kit'))
    print(name,len(rows),'of',len(shop.kits),'fittings')

def export(parts,turns=(0,),pivot=0,hidden=(),ground=None):
    """Bake and write objects that shade one another."""
    objects={name:assemble(name,layers) for name,layers in parts.items()}
    meshes={name:evaluate(obj) for name,obj in objects.items()}
    rays=occluder([*meshes.values(),*([ground] if ground else [])],turns,pivot)
    for name,me in meshes.items():
        if name not in hidden: output(name,me,rays)
        bpy.data.meshes.remove(me)
    if not ground: fit(next(iter(parts)).partition('_')[0],rays)
    rays.close()

def works(share,shares):
    """The small works, each baked on the hull it stands on."""
    s=900
    for k,row in enumerate(kit.PARTS):
        if k%shares!=share: continue
        name='Kit'+str(k)
        shops[name]=kit.part(paint,k)
        plane=bpy.data.meshes.new('Ground')
        plane.from_pydata([(-s,.02,s),(s,.02,s),(s,.02,-s),(-s,.02,-s)] if row[5]=='w' else [(-s,-s,-.02),(s,-s,-.02),(s,s,-.02),(-s,s,-.02)],[],[(0,1,2,3)])
        plane.calc_loop_triangles()
        layers={name+suffix:(layer,) for suffix,layer in (('_Body','shell'),('_Trim','trim'),('_Fine','fine')) if shops[name].layers[layer]}
        export(layers,ground=plane)

def station():
    only=next((a[7:].split(',') for a in sys.argv if a.startswith('--only=')),None)
    for name in ['Spindle','Equator','Residence','Works','Passenger','Capital','Freight','Train','A01','LeafL','LeafR','LeafLockL','LeafLockR','B01']:
        if only and name not in only: continue
        parts={name+'_Trim':('trim','fine')}
        if not name.startswith(('Leaf','Train')): parts[name+'_Shell']=('shell',)
        export(parts)
    if not only or 'Spans' in only:
        # Each ring length is shaded by itself and by both neighbours.
        for k in range(len(rings.SPANS)):
            name='District'+str(k)
            shops[name],radius,count=rings.span(paint,k)
            export({name+'_Shell':('shell',),name+'_Trim':('trim','fine')},
                   [i*math.tau/count for i in (0,-1,1)],radius,(name+'_Shell',))
        rows=[[k,name=='Residence',*x,*y,*z,*o] for name in rings.RINGS for k,x,y,z,o in rings.places(name)]
        np.array(rows,'<f4').tofile('assets/station/districts.bin')
        print(len(rows),'ring lengths')
    # Kit builds in one go, Kit0/3 is the first third of it.
    for key in only or ['Kit']:
        if key.startswith('Kit'):
            a,_,b=key[3:].partition('/')
            works(int(a or 0),int(b or 1))
    # Partial runs finish in any order and share one manifest.
    lock=out/'manifest.lock'
    while True:
        try: lock.touch(exist_ok=False)
        except FileExistsError: time.sleep(.05)
        else: break
    try:
        if only: index.update({k:v for k,v in json.loads((out/'manifest.json').read_text()).items() if k not in index})
        (out/'manifest.json').write_text(json.dumps(index))
    finally: lock.unlink()

station()
