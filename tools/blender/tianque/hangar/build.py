"""Build the A01 static set in Blender, including baked vertex irradiance.

blender -b -t 8 --python-exit-code 1 -P tools/blender/tianque/hangar/build.py
Append -- --store to build the connecting warehouse. Run once per set.
Optional -- --review renders local previews using the exact baked RGB.
Append -- --verify to check a clean rebuild against the installed package.
Requires Blender 5.3, Node on PATH and the repository's npm dependencies.
"""
import bpy
import sys
import time
import json
import struct
import subprocess
from pathlib import Path
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from loft import parts
from deck import deck
from bulkheads import frontwall, aftwall
from gallery import galleries
from roof import roof, hoist
from light import irradiance, occlusion, store_light, finish, fixtures

ROOT=HERE.parents[3]
DIR=ROOT/'assets-src'/'station'/'hangar'
OUT=ROOT/'test-results'/'tianque'/'hangar'
STORE='--store' in sys.argv
VERIFY='--verify' in sys.argv
PACKAGE='hangar-store' if STORE else 'hangar'
DIR.mkdir(parents=True,exist_ok=True)
OUT.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
scene=bpy.context.scene
scene.unit_settings.system='METRIC'
scene.render.engine='CYCLES'
scene.world=bpy.data.worlds.new('Vacuum')
scene.world.color=(0,0,0)
t0=time.monotonic()
def note(*args):
    print('A01',round(time.monotonic()-t0,2),'s',*args,flush=True)

# The playback asset is one mesh per material. The Blender scene keeps
# the shop layers separate, with linear float corner colours for editing.
buffers={k:[] for k in ('Hangar','Deck','Emit')}
materials={}
for tag in buffers:
    mat=bpy.data.materials.new(tag)
    graph=mat.node_tree
    graph.nodes.clear()
    ink=graph.nodes.new('ShaderNodeVertexColor')
    ink.layer_name='COLOR_0'
    light=graph.nodes.new('ShaderNodeEmission')
    light.inputs['Strength'].default_value=2.4 if tag=='Emit' else 1
    output=graph.nodes.new('ShaderNodeOutputMaterial')
    ink.location=(-250,0)
    output.location=(240,0)
    graph.links.new(ink.outputs['Color'],light.inputs['Color'])
    graph.links.new(light.outputs['Emission'],output.inputs['Surface'])
    materials[tag]=mat

def blender(xyz):
    return xyz[:,[0,2,1]]*np.array([[1.,-1.,1.]],'f')
def game(xyz):
    return xyz[:,[0,2,1]]*np.array([[1.,1.,-1.]],'f')
def data(rows,field,n=1,kind='i'):
    arr=np.empty(len(rows)*n,kind)
    rows.foreach_get(field,arr)
    return arr.reshape(-1,n) if n>1 else arr

def assemble(area,tag,faces):
    lengths=np.array([len(row) for row,c in faces],np.int32)
    pts=np.array([p for row,c in faces for p in row],np.float32)
    # Trim hidden mount returns into the 134 m envelope.
    if STORE: np.clip(pts,(-18,-1,-221),(18,11,-184),out=pts)
    else: np.clip(pts,(-67,-4,-185),(67,58,-1),out=pts)
    pts[:,1]-=22
    ink=np.repeat(np.array([c for row,c in faces],np.float32),lengths,axis=0)
    vertices,lookup=np.unique(pts,axis=0,return_inverse=True)
    offsets=np.cumsum(lengths)-lengths
    loops=[lookup[i:i+n].tolist() for i,n in zip(offsets,lengths)]
    objname=area+' • '+tag
    me=bpy.data.meshes.new(objname)
    me.from_pydata(blender(vertices).tolist(),[],loops)
    me.update()
    assert len(me.loops)==len(ink)
    layer=me.color_attributes.new(name='Base',type='FLOAT_COLOR',domain='CORNER')
    rgba=np.column_stack((ink,np.ones(len(ink),'f')))
    layer.data.foreach_set('color',rgba.ravel())
    me.validate(verbose=False)
    me.update()
    # Keep machined shoulders and flat plates hard. Adjacent small profile
    # steps and the bends of hoses share split normals on their smooth sides.
    if tag=='Hangar':
        me.polygons.foreach_set('use_smooth',np.ones(len(me.polygons),bool))
        me.set_sharp_from_angle(angle=.5585)
        me.update()
    me.calc_loop_triangles()
    ob=bpy.data.objects.new(objname,me)
    coll=bpy.data.collections.get(area)
    if not coll:
        coll=bpy.data.collections.new(area)
        scene.collection.children.link(coll)
    coll.objects.link(ob)
    me.materials.append(materials[tag])
    return me

def bake(me,tag,tree):
    ids=data(me.loops,'vertex_index')
    lengths=data(me.polygons,'loop_total')
    pos=game(data(me.vertices,'co',3,'f'))[ids]
    normals=game(data(me.corner_normals,'vector',3,'f'))
    f=data(me.loop_triangles,'loops',3)
    col=data(me.color_attributes['Base'].data,'color',4,'f')
    # Share all identical position/normal/finish tuples before ray casting.
    # A rolled edge then has one irradiation sample on either side of each
    # tangent, while the two faces at a sharp edge retain separate normals.
    keys=np.column_stack((ids.astype('f'),normals,col)).view('V32').ravel()
    _,first,reverse=np.unique(keys,return_index=True,return_inverse=True)
    order=first.argsort()
    first=first[order]
    reverse=order.argsort()[reverse]
    pos=pos[first]
    normals=normals[first]
    col=col[first]
    f=reverse[f]
    if tag!='Emit':
        p=pos.copy()
        p[:,1]+=22
        col[:,:3]*=(store_light if STORE else irradiance)(p,normals)
        centres=np.repeat(game(data(me.polygons,'center',3,'f')),lengths,axis=0)[first]
        col[:,:3]*=occlusion(tree,pos,normals,centres)[:,None]
        col[:,:3]*=fixtures(tree,pos,normals,centres,STORE)
        col[:,:3]*=finish(p,normals,STORE)
        # Keep warning paint visible where it crosses a dark patch.
        np.clip(col[:,:3],.0004,.996,out=col[:,:3])
    else:
        pos_scale=np.where(pos[:,1]>7,.42,1) if not STORE else np.where(pos[:,1]>-17,.49,1.)
        col[:,:3]*=(pos_scale*np.where(col[:,0]>.75,1,.71))[:,None]
        col[:,:3]*=np.array([.97,.91,.816],np.float32)
    layer=me.color_attributes.new(name='COLOR_0',type='FLOAT_COLOR',domain='CORNER')
    layer.data.foreach_set('color',col[reverse].ravel())
    me.color_attributes.active_color=layer
    a,b,c=pos[f[:,0]],pos[f[:,1]],pos[f[:,2]]
    keep=np.linalg.norm(np.cross(b-a,c-a),axis=1)>1.e-7
    f=f[keep]
    assert np.isfinite(pos).all() and np.isfinite(col).all()
    buffers[tag].append((pos,normals,col,f))

def glb():
    binary=bytearray()
    doc={'asset':{'version':'2.0','generator':'Tianque / A01 / Blender'},
         'scene':0,'scenes':[{'nodes':[]}],'nodes':[],'meshes':[],'materials':[],
         'bufferViews':[],'accessors':[]}
    def attribute(a,kind,normalized=False,position=False):
        a=np.ascontiguousarray(a)
        view=len(doc['bufferViews'])
        doc['bufferViews'].append({'buffer':0,'byteLength':a.nbytes,'byteOffset':len(binary)})
        binary.extend(a.tobytes())
        while len(binary)%4: binary.append(0)
        components={np.dtype('float32'):5126,np.dtype('uint16'):5123,np.dtype('uint32'):5125}
        acc={'bufferView':view,'componentType':components[a.dtype],'count':len(a),'type':kind}
        if normalized:acc['normalized']=True
        if position:
            acc['min']=a.min(axis=0).tolist()
            acc['max']=a.max(axis=0).tolist()
        doc['accessors'].append(acc)
        return len(doc['accessors'])-1
    for i,(tag,arrays) in enumerate(buffers.items()):
        pos,normals,ink,faces=zip(*arrays)
        base=np.cumsum([0]+[len(p) for p in pos[:-1]])
        index=np.concatenate([f+x for x,f in zip(base,faces)]).ravel()
        referenced,index=np.unique(index,return_inverse=True)
        xyz=np.concatenate(pos)[referenced]
        n=np.concatenate(normals)[referenced]
        col=np.concatenate(ink)[referenced]
        assert np.min(np.linalg.norm(n,axis=1))>.96,tag
        note(tag,len(xyz),'verts /',len(index)//3,'triangles /',xyz.min(axis=0),xyz.max(axis=0))
        attrs={'POSITION':attribute(xyz,'VEC3',position=True),'NORMAL':attribute(n,'VEC3'),
               'COLOR_0':attribute(np.rint(col*65535).astype('<u2'),'VEC4',True)}
        primitive={'attributes':attrs,'material':i,
                   'indices':attribute(index.astype('<u2' if len(xyz)<65535 else '<u4'),'SCALAR')}
        doc['materials'].append({'name':tag,'pbrMetallicRoughness':{'metallicFactor':0}})
        doc['meshes'].append({'name':tag,'primitives':[primitive]})
        doc['nodes'].append({'name':tag,'mesh':i})
        doc['scenes'][0]['nodes'].append(i)
    doc['buffers']=[{'byteLength':len(binary)}]
    head=bytearray(json.dumps(doc,separators=(',',':')).encode())
    while len(head)%4:head.extend(b' ')
    payload=struct.pack('<4sIIII',b'glTF',2,28+len(head)+len(binary),len(head),0x4e4f534a)+head
    payload+=struct.pack('<II',len(binary),0x004e4942)+binary
    note('GLB bytes',len(payload))
    target=ROOT/'assets'/'station'/(PACKAGE+'.glb')
    raw=OUT/(PACKAGE+'-raw.glb') if VERIFY else DIR/target.name
    raw.write_bytes(payload)
    output=OUT/target.name if VERIFY else target
    output.parent.mkdir(parents=True,exist_ok=True)
    subprocess.run(['node',str(HERE/'pack.mjs'),str(raw),str(output)],check=True)
    if VERIFY:
        raw.unlink()
        if output.read_bytes()!=target.read_bytes():
            raise RuntimeError(f'{PACKAGE} compressed output differs from installed package')
        output.unlink()
        note(PACKAGE,'reproduced exactly')

def review():
    cam=bpy.data.cameras.new('Flight deck')
    camera=bpy.data.objects.new('A01 review',cam)
    scene.collection.objects.link(camera)
    scene.camera=camera
    scene.cycles.samples=2
    scene.cycles.use_denoising=False
    scene.render.resolution_x=1440
    scene.render.resolution_y=810
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG'
    def pose(p):return Vector((p[0],-p[2],p[1]-22))
    shots=[
         ('pad',(0,12,-139),(0,9,-3),19),('walk',(-3,1.7,-169),(-1,5,-25),18),
         ('high',(23,26,-28),(-10,5,-119),18),('side',(-29,4,-83),(-63,10,-101),22),
         ('lift',(12,5,-46),(61,6,-23),24),
         ('hose',(35.3,1.68,-121.4),(40,1.28,-123),23),
         ('turnaround',(16.6,2.4,-156),(3.39,5.61,-178.2),20),
         ('track',(1.13,1.71,-179.63),(5,1.62,-183),23)]
    if STORE:
        shots=[('spawn',(0,1.73,-205),(0,1.73,-184),20),
               ('corner',(3.24,2.1,-192.92),(5.864,6.14,-186.5),39),
               ('keys',(-8.57,1.483,-188.385),(-9.17,1.71,-186.735),31),
               ('piston',(4.42,5.63,-189.94),(5.873,6.482,-186.53),31),
               ('badge',(5.022,1.723,-187.651),(5.787,1.641,-186.7),39),
               ('divider',(-5.41,1.63,-202.74),(-7.21,.673,-201.32),30),
               ('desk',(4,1.64,-194),(9,2.4,-184),22),
               ('reader',(2.98,1.59,-189),(5.85,1.58,-186),27),
               ('station',(-5.41,1.61,-191),(-10.23,1.57,-186.5),26),
               ('transfer',(-3.66,1.62,-194),(5.11,2.56,-179),22),
               ('warehouse',(0,3,-189),(0,2.78,-217),20),
               ('racks',(-5,1.73,-203),(-13,2.4,-196),20)]
    for label,eye,aim,focal in shots:
        camera.location=pose(eye)
        camera.rotation_euler=(pose(aim)-camera.location).to_track_quat('-Z','Y').to_euler()
        cam.lens=focal
        scene.render.filepath=str(OUT/(label+'.png'))
        bpy.ops.render.render(write_still=True)

if STORE:
    from store import warehouse
    jobs=[warehouse]
else:
    from grating import pad_floor
    from services import servicing
    from umbilical import umbilical
    jobs=[deck,pad_floor,frontwall,aftwall,galleries,roof,hoist,servicing,umbilical]
for job in jobs:
    job()
objects=[]
vertices=[]
faces=[]
for (name,tag),mesh in parts.items():
    me=assemble(name,tag,mesh)
    objects.append((me,tag))
    if tag=='Hangar':
        faces.extend((data(me.loop_triangles,'vertices',3)+len(vertices)).tolist())
        vertices.extend(game(data(me.vertices,'co',3,'f')).tolist())
note('Cast hull',len(vertices),len(faces))
tree=BVHTree.FromPolygons(vertices,faces,all_triangles=True)
for me,tag in objects:
    bake(me,tag,tree)
glb()
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_distance=45 if STORE else 180
        area.spaces.active.region_3d.view_location=(0,202,-16) if STORE else (0,90,0)
        area.spaces.active.shading.color_type='VERTEX'
        area.spaces.active.shading.light='FLAT'
if '--review' in sys.argv:review()
if not VERIFY:
    bpy.ops.wm.save_as_mainfile(filepath=str(DIR/('A01-store.blend' if STORE else 'A01.blend')),compress=True)
