"""Build HALCYON VII in Blender 5.3. See README.md for packing and preview."""
import argparse
import sys
import zlib
from pathlib import Path
from collections import defaultdict

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from halcyon import bake, cockpit, export, mats, probe
from halcyon.expedition_trim import cockpit_liner, fitted_cabin, galley_and_stowage, seat_back, stair_landing
from halcyon.expedition_assemblies import (
    berth_fittings, field_equipment, gauge_mount, glare_shield,
    pedestal_controls, ramp_outer_face, work_desk_and_chair,
)
from halcyon.common import G
from halcyon.interior import Kit
from halcyon.expedition_fitout import cabin, flight_deck

parser = argparse.ArgumentParser()
parser.add_argument('--export', type=Path)
parser.add_argument('--preview', type=Path)
parser.add_argument('--views', default='front34,rear34,mid,hold,pilot')
parser.add_argument('--nobake', action='store_true')
parser.add_argument('--sun', action='store_true')
parser.add_argument('--exposure', type=float, default=0.0)
parser.add_argument('--nodebug', action='store_true', help='omit the backface overlay in previews')
parser.add_argument('--samples', type=int, default=64)
args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
if not (args.export or args.preview):
    parser.error('supply --export or --preview')
out = (args.export or args.preview).resolve()
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
from halcyon import expedition as hull
from halcyon import expedition_skin
expedition_skin.install()

scene = bpy.context.scene
groups = defaultdict(list)
pivots = {
    'ramp': (0,-.06,15.15), 'ramp-extension': (0,-.06,15.15),
    'gear-nose': (0,.34,-8), 'gear-main-stbd': (5.75,.87,9.3),
    'gear-main-port': (-5.75,.87,9.3),
    'rotor-port': (-6.45,3.33,6.04), 'rotor-stbd': (6.45,3.33,6.04),
    'pilot-seat': (0,1.04,-7.10), 'sensor': (0,.14,-14.0),
    **{'flap-'+tag: axis[0] for tag,axis in hull.flap_axes.items()},
    **hull.gear_door_pivots,
    **hull.petal_pivots,
}
mapping = {'Hull':'exterior','Port':'exterior','Starboard':'exterior','Keel':'exterior',
           'Roof':'exterior','Cabin':'interior','Port liner':'interior'}
palette = mats.library()
palette['glass']=hull.glass
palette['Bamboo composite']=hull.wood
palette['core-basalt']=hull.material('core-basalt',(.22,.179,.118),.04,.81)
palette['equipment-enamel']=hull.material('equipment-enamel',(.055,.115,.118),.19,.49)
# Use the game's material keys. Preserve the approved colours and lacquer response.
for m,name in [(hull.ivory,'hull'),(hull.pale,'panelWhite'),(hull.grey,'metal'),(hull.navy,'accent'),
               (hull.dark,'metalDark'),(hull.black,'rubber'),(hull.bronze,'heat'),(hull.ochre,'paintYellow'),
               (hull.warm,'lampWarm'),(hull.cold,'lampCool'),(hull.cloth,'fabric'),(hull.sand,'linen')]:
    old=palette[name]
    old.name=name+'-unused'
    m.name=name
    palette[name]=m
# Convert from design-space metres into Blender's glTF axis convention exactly once.
to_game = Matrix.Translation((0,0,-1.68)) @ Matrix.Diagonal((1,-1,1,1))
deps=bpy.context.evaluated_depsgraph_get()
for ob in list(scene.objects):
    if ob.type=='LIGHT':
        p=ob.location.copy()
        ob.location=(p.x,-p.y,p.z-1.68)
        continue
    g=ob.get('section')
    if not g: continue
    data=bpy.data.meshes.new_from_object(ob.evaluated_get(deps),depsgraph=deps)
    data.transform(to_game @ ob.matrix_world)
    data.flip_normals()
    # Small differences between separately coated panels survive the glTF join.
    if ob.name.startswith(('Shell course','Chine plating','Nacelle shield','Wing inspection cover',
                           'Hatch face','Roof cassette','Stern dorsal hood','Stern buttress',
                           'Upper vectoring cowl','Lower diffuser cowl','Outboard nozzle cheek',
                           'Engine pylon upper deck','Nozzle petal')):
        color = data.color_attributes.get('Color') or data.color_attributes.new('Color','FLOAT_COLOR','CORNER')
        tint = .22 + .56 * (zlib.crc32(ob.name.encode()) % 1009) / 1008
        rgba = np.tile(np.array([tint,0,0,0],dtype=np.float32), len(color.data))
        color.data.foreach_set('color',rgba)
        data.color_attributes.active_color=color
    ob.modifiers.clear()
    ob.data=data
    ob.matrix_world=Matrix.Identity(4)
    if mapping.get(g,g)=='interior' and any(ob.name.startswith(p) for p in (
            'Field bay','Habitation deck','Flight deck','Bay bulkhead',
            'Cabin end wall','Cabin return wall','Recessed service door')):
        bake.refine(ob, max_edge=0.22, passes=4)
    groups[mapping.get(g,g)].append(ob)

# Pre-join the ~3,500 hull pieces per group before running Kit builders so
# Blender's modifier_apply calls operate on dozens of objects instead of thousands.
from halcyon import common as _common
for gname in list(groups.keys()):
    if len(groups[gname]) > 1:
        groups[gname] = [_common.join(groups[gname], gname + '-hull')]

def collect(kit,zone):
    if len(kit.parts) > 1:
        groups[zone].append(_common.join(kit.parts, zone + '-kit'))
    else:
        groups[zone].extend(kit.parts)
    kit.parts = []
    for name,(parts,pivot) in kit.movers.items():
        if len(parts) > 1:
            groups[name].append(_common.join(parts, name + '-kit'))
        else:
            groups[name].extend(parts)
        pivots[name]=pivot
    kit.movers.clear()

kit=Kit(palette,scene.collection)
for fn in (gauge_mount, glare_shield, flight_deck, pedestal_controls, cockpit_liner, stair_landing):
    fn(kit)
    collect(kit,'cockpit')
seat=Kit(palette,scene.collection)
cockpit.build_seat(seat)
seat_back(seat)
offset=Vector((0,1.04,.68))
for o in seat.parts:
    o.data.transform(Matrix.Translation(G(*offset)))
    groups['cockpit' if o.name.startswith('seat-rail') else 'pilot-seat'].append(o)
for name,(parts,pivot) in seat.movers.items():
    pivots[name]=Vector(pivot)+offset
    for o in parts:
        o.data.transform(Matrix.Translation(G(*offset)))
    groups[name].extend(parts)
living=Kit(palette,scene.collection)
for fn in (cabin, fitted_cabin, galley_and_stowage, berth_fittings, work_desk_and_chair, field_equipment):
    fn(living)
    collect(living,'interior')

outer=Kit(palette,scene.collection)
ramp_outer_face(outer)
# Airlock dog clamps, outer shear rails and recessed access panel on the ramp.
for s in (-1,1):
    for h in (.38,1.34,2.23):
        z=15.15+(h+.06)*.145+.08
        outer.box('metalDark',(.35,.18,.14),(s*1.92,h,z),bevel=.026)
        outer.bolt((s*1.91,h,z+.08),(0,0,1),.049)
outer.label('HALCYON VII',.21,(0,1.82,15.58),(1,0,0),(0,1,0),'decalLight')
outer.label('REG HX-2291   //   EXPEDITION SURVEY',.048,(0,1.64,15.53),(1,0,0),(0,1,0),'decalLight')
outer.label('KEEP CLEAR OF EXHAUST ZONE',.032,(0,1.52,15.51),(1,0,0),(0,1,0),'decalLight')
groups['ramp'].extend(outer.parts)
outer.parts=[]
for s in (-1,1):
    outer.label('DANGER   /   HOT EXHAUST',.094,(s*6.8,2.84,11.88),(s,0,0),(0,0,-s),'decal')
    # Large registry lettering follows the roof's longitudinal and transverse slope.
    normal = Vector((s*.025,1,.013)).normalized()
    right = Vector((0,-.013,1)).normalized()
    up = normal.cross(right).normalized()
    outer.label('H A L C Y O N',.31,(s*1.62,4.677,1.02),right,up,'decal')
    outer.label('SURVEY   /   HX-2291',.108,(s*1.86,4.673,1.02),right,up,'decal')
# End cap at the forebody closes both hull halves around a sensor port.
outer.box('metalDark',(.68,.27,.11),(0,1.24,-18.36),bevel=.044)
outer.rev('metal',[(0,0),(.11,0),(.11,.055),(.081,.067),(.071,.04)],(0,1.24,-18.43),(0,0,-1),24)
outer.rev('glass',[(0,.0),(.069,.0),(.064,.009),(0,.017)],(0,1.24,-18.48),(0,0,-1),24)
groups['exterior'].extend(outer.parts)
for x,y,z,energy,color in [
        (0,3.21,-7.2,105,(.89,.94,1)),(0,2.8,-4.5,66,(1,.83,.60)),(0,3.88,-5.57,91,(.91,.90,.83)),
        (1.1,2.74,.1,92,(1,.81,.55)),(-1.95,2.5,-.8,60,(1,.72,.49)),
        (0,2.77,3.7,105,(1,.82,.62)),(0,2.68,8.7,135,(.76,.87,1))]:
    bpy.ops.object.light_add(type='AREA',location=G(x,y,z))
    ob=bpy.context.object
    ob.data.energy=energy
    ob.data.color=color
    ob.data.size=1.7

nodes={}
for name,objs in groups.items():
    for part in objs:
        if len(part.data.uv_layers)==1:
            part.data.uv_layers[0].name='Metric'
    ob=export.join_group(name,objs,pivots.get(name))
    nodes[name]=ob
    # Joined meshes retain per-part tint where authored; fill unpainted corners.
    me=ob.data
    col=me.color_attributes.get('Color') or me.color_attributes.new('Color','FLOAT_COLOR','CORNER')
    paint=np.empty(len(col.data)*4,dtype=np.float32)
    col.data.foreach_get('color',paint)
    paint=paint.reshape(-1,4)
    paint[paint[:,0]==0,0]=.5
    paint[:,3]=.10
    col.data.foreach_set('color',paint.ravel())
    me.color_attributes.active_color=col
    if not me.uv_layers:
        me.uv_layers.new(name='Metric')
    if name in ('exterior','interior','cockpit','ramp'):
        bake.bake_wear(ob)

def marker(name,xyz,r=1):
    o=bpy.data.objects.new(name,None)
    scene.collection.objects.link(o)
    o.location=G(*xyz)
    o.scale=(r,)*3

for tag,axis in hull.flap_axes.items():
    marker('flap-'+tag+'-axis',axis[1])

for i,s in enumerate((-1,1)):
    marker('engine-'+str(i),(s*6.56,1.40,17.07),.90)
    marker('glow-'+('red' if s<0 else 'green'),(s*11.92,2.30,13.0))
    marker('glow-landing-'+str(i),(s*4.34,.44,-6.38))
if args.export and not args.nobake:
    bake.setup(scene,args.samples)
    probe.ZONES.update(cockpit=(0,2.54,-7.42),cabin=(.5,1.52,.25))
    probe.render(scene,str(out),samples=args.samples)
    interior=[ob for n,ob in nodes.items() if n in ('interior','cockpit','pilot-seat','flight-cassette','stick','throttle','light-switch') or n.startswith(('locker-', 'door-'))]
    bake.bake_irradiance(scene,interior,args.samples)
    ao_targets=[nodes[n] for n in ('exterior','ramp','petals-0','petals-1') if n in nodes]
    bake.bake_occlusion(scene,ao_targets,min(48,args.samples))
    bake.bake_soot(nodes['exterior'], [
        ((-6.56, 1.40, 15.6), 2.1, 2.8),
        ((6.56, 1.40, 15.6), 2.1, 2.8),
        ((-6.45, 3.15, 6.4), 1.5, 3.5),
        ((6.45, 3.15, 6.4), 1.5, 3.5),
    ], strength=0.45)
if args.export:
    export.write(str(out/'halcyon.raw.glb'))
if args.preview:
    from halcyon import preview
    views = {
        'front34': ((26,14,-38),(0,1.4,0),40),
        'rear34': ((-27,15,37),(0,1.5,1),39),
        'side': ((41,10,2),(0,1.4,0),39),
        'top': ((.01,43,1),(0,1,0),38),
        'belly': ((21,-15,-30),(0,1,0),35),
        'mid': ((.67,1.66,2.30),(-2.39,1.08,-.42),22),
        'hold': ((.2,1.62,13.58),(0,1.30,6.35),24),
        'pilot': ((0,2.54,-7.42),(0,2.35,-10.00),22),
        'chase': ((0,9,38),(0,1.4,-2),40),
        'nose': ((-5,3.2,-20),(0,1.2,-13),38),
        'tip': ((-1.3,1.3,-20),(0,1.24,-18.4),48),
        'engines': ((-11,4.7,21),(-6.55,1.23,16),38),
        'close': ((-7,3,-12),(-2.8,2,-8.5),40),
        'ground': ((-15,.4,-26),(0,1.2,-2),30),
        'gear': ((-8,-.85,12.2),(-6.15,-.65,9.7),32),
        'door': ((-4,1.8,21),(0,1.15,15.6),35),
        'intake': ((8.4,6.1,3.2),(6.45,3.33,6.04),39),
        'under': ((-9,-3,-17),(0,-.2,-6),28),
        'dorsal': ((-5.4,8.3,-4.4),(0,4.8,1),38),
        'pilot-down': ((0,2.54,-7.42),(0,1.8,-9),22),
        'pilot-left': ((0,2.54,-7.42),(-1.15,1.71,-8.1),23),
        'door-aft': ((.35,1.55,8),(0,1.13,5.40),22),
        'cockpit-aft': ((.43,2.72,-5.20),(0,2.2,-8.8),22),
        'cockpit-side': ((-1.52,2.68,-6.0),(0,2.16,-8.4),22),
        'mid-fwd': ((0,2.73,-4.93),(0,1.3,2.2),21),
        'galley': ((.35,1.66,2),(2.55,1.3,3.42),22),
        'bunks': ((-.72,1.65,1.4),(-2.38,.95,-.55),22),
        'hold-aft': ((0,1.65,6.33),(0,1.23,14.8),21),
        'hold-bench': ((-.50,1.55,8.80),(-2.09,.93,7.35),23),
    }
    args.preview.mkdir(parents=True,exist_ok=True)
    preview.setup_cycles(scene,args.samples)
    preview.studio_world(scene,.65)
    scene.view_settings.exposure = args.exposure
    if not args.nodebug:
        for material in {m for node in nodes.values() for m in node.data.materials if m and m.use_nodes}:
            mats.backface_flag(material)
    key = preview.add_sun((-.55,.85,-.75),3.3,angle=8)
    cam = preview.add_camera()
    for name in args.views.split(','):
        if name not in views:
            parser.error('unknown preview view '+name)
        key.hide_render = not args.sun and name.split('-')[0] in ('mid','hold','pilot','galley','bunks','cockpit','door')
        preview.aim(cam,*views[name])
        preview.render(str(args.preview/(name+'.png')))
