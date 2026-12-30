"""Blender 5.3 export of the port's exterior. Run from the repository root.
node tools/blender/tianque/profiles.mjs
blender -b -t 10 --python-exit-code 1 -P tools/blender/tianque/build.py
node tools/blender/tianque/pack.mjs
Pass -- --only=A01,Passenger to rebuild some assemblies and keep the other
bakes. Such runs can go side by side. The repeated bays are called Bays, the
small works Kit. After any change to a hull seat the bays on it again with
SeatSpindle and so on, then gather and cull them with Mounts. SmallPassenger
and so on set down the works on a terminal.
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
import districts
import gatefront
import gatehouse
import kit
import mounts
from cladding import jacket
from layout import Yard, equator, terminal, residence, works, train
from rays import Rays

out=Path(__file__).resolve().parents[3] / 'assets-src/station/build'
palette=json.loads((out/'palette.json').read_text())
paint={k:tuple(v) for k,v in palette['P'].items()}
keys=list(paint)
colours=np.array(list(paint.values()),'f')
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
index={}
started=time.monotonic()
# The great frames are drafted in long members and rounded by a bevel.
DRAFTED={'Equator':equator,'Residence':residence,'Works':works,'Passenger':lambda f:terminal(f,0),'Capital':lambda f:terminal(f,1),
         'Freight':lambda f:terminal(f,2),'Train':train}
# Fitted armour and decks carry their own chamfers.
FITTED={'A01':gatehouse.a01,'B01':gatehouse.b01,'LeafL':lambda p:gatefront.leaf(p,'LeafL'),'LeafR':lambda p:gatefront.leaf(p,'LeafR')}
GATES=('A01','B01','Leaf')
shops={}
skins={}

def fitted(name):
    base=name.partition('_')[0]
    if base in FITTED and base not in shops: shops[base]=FITTED[base](paint)
    return shops.get(base)

def drafted(name):
    """Machined parts drawn by profiles.mjs, or a frame of layout.py."""
    turned=[]
    base,_,layer=name.partition('_')
    if base in DRAFTED or base.startswith('District'):
        f=Yard(name,layer=='Trim')
        if base in DRAFTED: DRAFTED[base](f)
        else: districts.bay(f,int(base[8:-1]),base[-1])
        turned=f.turned
        sizes=np.array([len(row) for c,row in f.faces],'i')
        ids=np.array([keys.index('steel' if c=='legend' else c) for c,row in f.faces],'i')
        xyz=np.array([v for c,row in f.faces for v in row],'f')
        values=np.repeat(colours[ids],sizes,axis=0)
        values[np.repeat([c=='legend' for c,row in f.faces],sizes),3]=10
        uv=np.zeros((len(xyz),2),'f')
        formed=len(xyz)
    elif base not in FITTED and (out/(name+'.raw')).exists():
        corners=np.fromfile(out/(name+'.raw'),dtype='f').reshape(-1,9)
        sizes=np.fromfile(out/(name+'.sizes'),dtype=np.uint16).astype('i')
        assert sum(map(int,sizes))==len(corners)
        xyz,values,uv=corners[:,:3],corners[:,3:7],corners[:,7:]
        formed=int((out/(name+'.formed')).read_text())
    else: return np.zeros((0,3),'f'),np.zeros(0,'i'),np.zeros((0,4),'f'),np.zeros((0,2),'f'),turned,0
    if layer=='Shell' and not base.startswith(GATES): skins[base]=jacket(name,xyz,sizes,values)
    if layer=='Trim' and skins.get(base):
        rows=skins.pop(base)
        counts=np.array([len(row) for coat,row in rows],'i')
        extra=np.array([v for coat,row in rows for v in row],'f')
        xyz=np.concatenate((xyz,extra))
        sizes=np.concatenate((sizes,counts))
        values=np.concatenate((values,np.repeat(colours[[keys.index(coat) for coat,row in rows]],counts,axis=0)))
        uv=np.concatenate((uv,np.zeros((len(extra),2),'f')))
    return xyz,sizes,values,uv,turned,formed

def read_array(prop,key,n=3,dtype='f'):
    data=np.empty(len(prop)*n,dtype=dtype)
    prop.foreach_get(key,data)
    return data.reshape(-1,n) if n>1 else data

def norm(a):
    return a / np.maximum(1.e-10,np.linalg.norm(a,axis=1,keepdims=True))

def up(a):
    return a[:,[0,2,1]] * np.array([1.,1.,-1.],'f')

def assemble(name,layers):
    # Fitted armour joins the rolled profiles after they are read, so the
    # bevel stage only sees the machined parts.
    xyz,sizes,values,uv,turned,formed=drafted(name)
    machined=len(sizes)
    shop=fitted(name)
    curved=np.array(turned,'i')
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
        curved=np.concatenate((curved,np.array(round_,'i')+machined)).astype('i')
        xyz=np.concatenate((xyz,extra))
        sizes=np.concatenate((sizes,counts))
        values=np.concatenate((values,np.repeat(np.array([c for c,p in rows],'f').reshape(-1,4),counts,axis=0)))
        uv=np.concatenate((uv,chart))
    offsets=np.cumsum(sizes)-sizes
    gate=name.startswith(GATES)
    if not name.startswith(('Kit','District')): mounts.keep(out,name,xyz,sizes,values[offsets],palette)
    verts,remap=np.unique(np.round(xyz[:,[0,2,1]]*np.array([1.,-1.,1.],'f'),4),axis=0,return_inverse=True)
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
    if gate:
        bay=palette['A01' if name.startswith('Leaf') else name[:3]]
        a=bay['yaw']
        obj.rotation_euler.z=a
        obj.location=(bay['z']*math.sin(a),-bay['z']*math.cos(a),bay['y'])
    width=.045 if gate and name.endswith('_Trim') else .24 if gate else 4.2 if name.endswith('_Shell') else {'B':.84,'M':.29,'F':.06}[name[-1]] if name.startswith('District') and int(name[8:-1])<districts.SKIN else 0
    if formed and width:
        # Keep the skin radius off the instrument-scale parts. A vertex group
        # alone would also bevel every longitudinal edge on round pipes.
        # Restrict bevels to sharp folds.
        active=np.zeros(len(me.vertices),bool)
        active[remap[:formed]]=True
        me.set_sharp_from_angle(angle=.78)
        sharp=me.attributes.get('sharp_edge')
        mask=active[read_array(me.edges,'vertices',2,'i')].all(axis=1)
        if sharp:
            mask &= read_array(sharp.data,'value',1,bool)
            if not gate: me.attributes.remove(sharp)
        weights=me.attributes.new('bevel_weight_edge','FLOAT','EDGE')
        weights.data.foreach_set('value',mask.astype('f'))
        bevel=obj.modifiers.new('Formed edges','BEVEL')
        bevel.limit_method='WEIGHT'
        bevel.width=width
        bevel.segments=2 if gate else 1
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

def bake(mesh,rays,vid,name,coat):
    # Deterministic hemispherical visibility at welded corners. Sample all
    # layers together so rails shade the plating behind them.
    gate=name.startswith((*GATES,'Kit','District'))
    normal=read_array(mesh.vertices,'normal')
    coords=read_array(mesh.vertices,'co')
    normal,coords=up(normal),up(coords)
    shade=lambda at,n: np.maximum(.22,.14+.86*rays.visibility(at,n,90 if name.startswith('District') else 24 if gate else 740,24))
    light=shade(coords+normal*(.013 if gate else .72),normal)[vid]
    if name.partition('_')[0] in shops:
        # A joint next to a corner must not darken a whole sheet. Sample
        # broad faces a little way in from each corner, clear of the relief.
        # The flats of the shell lie among the joints of the trim.
        inset,rise,floor=(2.6,.7,7) if gate else (26,7,900)
        if name.endswith('_Shell'): rise=5 if gate else 40
        poly=np.repeat(np.arange(len(mesh.polygons)),read_array(mesh.polygons,'loop_total',1,'i'))
        broad=(read_array(mesh.polygons,'area',1)[poly]>=floor)&(gate|(coat[:,3]<=-22)|((coat[:,3]>1)&(coat[:,3]<1.3)))
        poly=poly[broad]
        n=up(read_array(mesh.polygons,'normal'))[poly]
        corner=coords[vid[broad]]
        inward=up(read_array(mesh.polygons,'center'))[poly]-corner
        step=np.minimum(.4,inset/np.maximum(.01,np.linalg.norm(inward,axis=1,keepdims=True)))
        if len(poly): light[broad]=shade(corner+inward*step+n*rise,n)
    return light

def occluder(meshes):
    counts=np.cumsum([0]+[len(me.vertices) for me in meshes])
    points=np.concatenate([read_array(me.vertices,'co') for me in meshes])
    return Rays(up(points),np.concatenate([read_array(me.loop_triangles,'vertices',3,'i')+n for me,n in zip(meshes,counts)]),True)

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
    lit=rays.cast(pos[ids]+normal[ids]*.05,ray,d-.5)>1e8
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
    if name.startswith('District'):
        # A separate, four-corner stencil on the switch-house fascia.
        stencil=coat[:,3]>9.9
        if stencil.any():
            chart=uv[stencil]
            uv[stencil]=(chart-chart.min(0))/np.maximum(np.ptp(chart,axis=0),.001)*.984+.008
    else:
        original=read_array(mesh.uv_layers[0].data,'uv',2)
        mask=coat[:,3]>=3.8
        uv[mask]=original[mask]
    ao=bake(mesh,rays,vid,name,coat)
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

def fit(name,shop,rays,gate=True):
    """Write where the small works of an assembly stand and how much light
    reaches them. What sees no sky at all is inside something."""
    if not shop or not shop.kits: return
    shop.prune()
    rows=np.array([(kit.INDEX[n],*at,*x,*y,gain,0) for n,at,x,y,gain,_ in shop.kits],'f')
    at,x,y=rows[:,1:4],rows[:,4:7],rows[:,7:10]
    walled=np.array([kit.PARTS[kit.INDEX[k[0]]][5]=='w' for k in shop.kits])
    n=np.where(walled[:,None],np.cross(x,y),y)
    sky=rays.visibility(at+n*(6 if gate else 14),n,60 if gate else 740,48 if gate else 24)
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
    print(name,len(rows),'of',len(shop.kits),'fittings',flush=True)

def export(parts,ground=None):
    """Bake and write objects that shade one another."""
    objects={name:assemble(name,layers) for name,layers in parts.items()}
    meshes={name:evaluate(obj) for name,obj in objects.items()}
    rays=occluder([*meshes.values(),*([ground] if ground else [])])
    for name,me in meshes.items():
        output(name,me,rays)
        bpy.data.meshes.remove(me)
    base=next(iter(parts)).partition('_')[0]
    if base in ('A01','B01'): fit(base,shops[base],rays)
    rays.close()

def small(share,shares):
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
    for name in ['Spindle','Equator','Residence','Works','Passenger','Capital','Freight','Train','A01','LeafL','LeafR','B01']:
        if only and name not in only: continue
        # The shell goes first: its broad bays decide where the jackets lie.
        parts={} if name.startswith(('Leaf','Train')) else {name+'_Shell':('shell',)}
        parts[name+'_Trim']=('trim','fine')
        export(parts)
    for k in range(districts.BAYS):
        name='District'+str(k)
        if not only or 'Bays' in only or name in only: export({name+level:() for level in 'BMF'})
    # Kit builds in one go, Kit0/3 is the first third of it.
    for key in only or ['Kit']:
        if key.startswith('Kit'):
            a,_,b=key[3:].partition('/')
            small(int(a or 0),int(b or 1))
    for name in mounts.FRAMES:
        if not only or 'Seat'+name in only: mounts.seats(out,name)
    if not only or 'Mounts' in only: mounts.bays(out)
    for name in mounts.BERTHS:
        if only and 'Small'+name not in only: continue
        shop,rays=mounts.small(out,paint,name)
        fit(name,shop,rays,False)
        rays.close()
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
