"""Build HALCYON VII in Blender 5.3. See README.md for packing and preview."""
import argparse
import sys
from pathlib import Path
from collections import defaultdict

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from halcyon import bake, binnacle, cockpit, cockpit_shell, export, habitation, mats, probe, ramp_bay, surfacing
from halcyon import cockpit_avionics, command_seat
from halcyon.expedition_trim import cockpit_liner, fitted_cabin, galley_and_stowage, seat_back, stair_landing
from halcyon.expedition_assemblies import (
    field_equipment, gauge_mount, glare_shield, pedestal_controls,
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
parser.add_argument('--skip', default='', help='comma list of bake stages to leave out: probes, probe-cockpit, probe-cabin, occlusion, cockpit')
parser.add_argument('--hull-only', action='store_true', help='outer hull and its moving parts, for graft-hull.mjs')
parser.add_argument('--probe-width', type=int, default=2048, help='reflection probe width in pixels')
args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
if not (args.export or args.preview):
    parser.error('supply --export or --preview')
out = (args.export or args.preview).resolve()
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
from halcyon import expedition_decks as hull
from halcyon import dorsal, isobath, reaction, stern, ventral

ventral.build()
dorsal.build()
stern.build()
jet_anchors = reaction.build()

scene = bpy.context.scene
groups = defaultdict(list)
pivots = {**isobath.pivots, 'pilot-seat': (0,1.04,-7.10)}
mapping = {'Cabin':'interior','Port liner':'interior'}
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
surfacing.retarget_hull(scene, palette)
def mirror(data, transform):
    """Reflect a mesh with its shading. Authored normals are stored relative to
    the winding round each vertex, so they do not survive a reflection."""
    def corners():
        vertex=np.empty(len(data.loops),dtype=np.int64)
        data.loops.foreach_get('vertex_index',vertex)
        face=np.repeat(np.arange(len(data.polygons)),[len(p.vertices) for p in data.polygons])
        return np.lexsort((vertex,face))
    authored=data.has_custom_normals
    if authored:
        normal=np.empty(len(data.loops)*3,dtype=np.float32)
        data.corner_normals.foreach_get('vector',normal)
        normal=normal.reshape(-1,3) @ np.array(transform.to_3x3().inverted(),dtype=np.float32)
        normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-9)
        before=corners()
    data.transform(transform)
    data.flip_normals()
    if authored:
        placed=np.empty_like(normal)
        placed[corners()]=normal[before]
        data.normals_split_custom_set(placed)

# Convert from design-space metres into Blender's glTF axis convention exactly once.
to_game = Matrix.Translation((0,0,-1.68)) @ Matrix.Diagonal((1,-1,1,1))
deps=bpy.context.evaluated_depsgraph_get()
for ob in list(scene.objects):
    if ob.type=='LIGHT':
        p=ob.location.copy()
        ob.location=(p.x,-p.y,p.z-1.68)
        continue
    g=ob.get('isobath') or ob.get('section')
    if not g: continue
    if args.hull_only and not ob.get('isobath'):
        bpy.data.objects.remove(ob,do_unlink=True)
        continue
    data=bpy.data.meshes.new_from_object(ob.evaluated_get(deps),depsgraph=deps)
    transform=Matrix.Diagonal((1,-1,1,1)) if ob.get('isobath') else to_game
    mirror(data,transform @ ob.matrix_world)
    if ob.type != 'MESH':
        name=ob.name
        bpy.data.objects.remove(ob,do_unlink=True)
        ob=bpy.data.objects.new(name,data)
        scene.collection.objects.link(ob)
    else:
        ob.modifiers.clear()
        ob.data=data
    ob.matrix_world=Matrix.Identity(4)
    if mapping.get(g,g)=='interior' and any(ob.name.startswith(p) for p in (
            'Field bay','Habitation deck','Flight deck','Bay bulkhead',
            'Cabin end wall','Cabin return wall','Recessed service door')):
        bake.refine(ob, max_edge=0.22, passes=4)
    groups[mapping.get(g,g)].append(ob)

# Join authored parts by articulation group before applying fit-out modifiers.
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

if not args.hull_only:
    kit=Kit(palette,scene.collection)
    for fn in (cockpit_avionics.gauge_mount, glare_shield, cockpit_avionics.flight_deck, binnacle.build, cockpit_liner, stair_landing, cockpit_shell.build):
        fn(kit)
        collect(kit,'cockpit')
    seat=Kit(palette,scene.collection)
    command_seat.build(seat)     # deck fittings + carriage in parts; `pilot-seat-swivel` and `stick` as movers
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
    for fn in (cabin, fitted_cabin, galley_and_stowage, field_equipment, surfacing.build):
        fn(living)
        collect(living,'interior')

    # Aft ramp bay: portal, liner and lock seats are fixed; the ramp's inner face
    # and the two actuators are their own nodes (ramp-liner, ramp-strut-*, ramp-rod-*).
    bay=Kit(palette,scene.collection)
    ramp_bay.build(bay)
    collect(bay,'interior')

    for x,y,z,energy,color in [
            (0,3.21,-7.2,46,(.89,.94,1)),(0,2.8,-4.5,66,(1,.83,.60)),(0,3.88,-5.57,40,(.91,.90,.83)),
            (0,2.68,8.7,135,(.76,.87,1))]:
        bpy.ops.object.light_add(type='AREA',location=G(x,y,z))
        ob=bpy.context.object
        ob.data.energy=energy
        ob.data.color=color
        ob.data.size=1.7
    habitation.lights()      # the habitation deck is lit from its own fixtures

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
    if name == 'exterior' or name in isobath.pivots:
        # Blender initializes a new FLOAT_COLOR layer to white. On the outer
        # skin G=1 means a fully recessed seam and B=1 means fully occluded.
        # Isobath models its seams; preserve authored panel tints, then bake AO.
        blank = np.all(paint[:,:3] == 1, axis=1) | (paint[:,0] == 0)
        paint[blank,:3] = (.5, 0, 0)
    else:
        paint[paint[:,0]==0,0]=.5
    paint[:,3]=.10
    col.data.foreach_set('color',paint.ravel())
    me.color_attributes.active_color=col
    if not me.uv_layers:
        me.uv_layers.new(name='Metric')
    if name in ('exterior','interior','cockpit','ramp','ramp-liner','pilot-seat-swivel','flight-cassette','stick','throttle'):
        bake.bake_wear(ob)
if not args.hull_only:
    bake.canopy_clearance(nodes['exterior'], nodes['cockpit'])
# The seat turns on its carriage: the swivel node rides the sliding one.
if 'pilot-seat-swivel' in nodes:
    nodes['pilot-seat-swivel'].parent=nodes['pilot-seat']
    nodes['pilot-seat-swivel'].matrix_parent_inverse=nodes['pilot-seat'].matrix_world.inverted()

def marker(name,xyz,r=1):
    o=bpy.data.objects.new(name,None)
    scene.collection.objects.link(o)
    o.location=G(*xyz)
    o.scale=(r,)*3

for i,s in enumerate((-1,1)):
    mouth = isobath.throat(s,0.31,0)
    marker('engine-'+str(i),(mouth.x,mouth.z,mouth.y),.80)
    marker('glow-landing-'+str(i),isobath.landing_lights[i])
for name,(xyz,radius) in jet_anchors.items():
    marker(name,xyz,radius)

if args.export and not args.nobake:
    bake.setup(scene,args.samples)
    skip=set(args.skip.split(','))
    probe.ZONES.update(cockpit=(0,2.54,-7.42),cabin=(.5,1.52,.25))
    if 'probes' not in skip and not args.hull_only:
        probe.render(scene,str(out),width=args.probe_width,samples=args.samples,
                     zones=[z for z in probe.ZONES if 'probe-'+z not in skip])
    flight=('cockpit','pilot-seat','pilot-seat-swivel','flight-cassette','stick','throttle')
    interior=[ob for n,ob in nodes.items() if n in ('interior',*flight,'light-switch') or n.startswith(('locker-', 'door-', 'bunk-lamp-', 'ramp-'))]
    if 'cockpit' in skip:
        interior=[ob for ob in interior if ob.name not in flight]
    if interior:
        bake.bake_irradiance(scene,interior,args.samples)
    if 'cockpit' not in skip and not args.hull_only:
        bake.bake_daylight(scene,[nodes[n] for n in flight],args.samples)
    if 'occlusion' not in skip:
        bake.bake_occlusion(scene,[nodes[n] for n in ('exterior','ramp','wing-port','wing-stbd')],min(48,args.samples),distance=2.2)
        bake.bake_soot(nodes['exterior'],ventral.exhaust_stains(),.42)
if args.export:
    isobath.far_shell()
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
        'prow': ((-7,2.6,-26),(0,-.4,-18.6),42),
        'prow-side': ((15,.2,-19.5),(0,-.5,-17.5),42),
        'prow-low': ((-5,-2.6,-25),(0,-.6,-18.5),42),
        'prow-top': ((-3,9,-22),(0,0,-17),40),
        'canopy-top': ((-8,9.5,-14),(0,3.1,-8.2),40),
        'pilot-wide': ((0,2.54,-7.42),(0,2.75,-10.00),13),
        'pilot-up': ((0,2.54,-7.42),(0,4.2,-9.2),14),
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
        'door-lamps': ((-.62,1.52,6.75),(-1.13,1.30,5.52),30),
        'door-aft': ((.35,1.55,8),(0,1.13,5.40),22),
        'cockpit-aft': ((.43,2.72,-5.20),(0,2.2,-8.8),22),
        'cockpit-side': ((-1.52,2.68,-6.0),(0,2.16,-8.4),22),
        'mid-fwd': ((0,2.73,-4.93),(0,1.3,2.2),21),
        'nose-look': ((.55,2.75,-6.4),(0,2.45,-10.5),24),
        'cockpit-up': ((0,2.6,-7.0),(0,4.6,-7.9),24),
        'stair-top': ((.35,2.6,-5.1),(1.6,1.4,-5.7),22),
        'stair-from-hab': ((0,1.6,-2.2),(0,2.0,-5.6),24),
        'tail-chase': ((0,4.2,32),(0,1.6,12),26),
        'tail-top': ((0,8.5,25),(0,2.2,13),34),
        'tail-top-l': ((-6,7.5,24),(-3.5,2.4,13),40),
        'galley': ((.35,1.66,2),(2.55,1.3,3.42),22),
        'bunks': ((-.72,1.65,1.4),(-2.38,.95,-.55),22),
        'hold-aft': ((0,1.65,6.33),(0,1.23,14.8),21),
        'hold-bench': ((-.50,1.55,8.80),(-2.09,.93,7.35),23),
        'door-hab': ((.30,1.55,2.30),(0,1.25,5.40),22),
        'door-close': ((.62,1.50,3.95),(.10,1.32,5.40),24),
        'airlock-close': ((.95,1.50,12.55),(.15,1.30,14.88),24),
        'hab-aft': ((0,1.70,-1.0),(0,1.45,5.3),17),
        'hab-fwd': ((0,1.70,4.3),(0,1.50,-3.0),17),
        'hab-desk': ((.2,1.70,.6),(2.9,.95,-.45),17),
        'hab-bunk': ((-.2,1.70,1.6),(-2.5,1.05,.25),17),
        'hab-galley': ((.35,1.70,1.9),(2.7,1.15,3.5),17),
        'hab-port': ((.9,1.70,2.2),(-3.3,1.25,3.6),17),
        'hab-up': ((0,1.55,1.2),(0,2.98,2.4),17),
        'hab-wall': ((1.9,1.55,-2.2),(3.4,1.45,-2.5),24),
        'seat-front': ((.75,2.45,-8.75),(0,1.85,-7.05),24),
        'seat-rear': ((-.80,2.55,-5.35),(0,1.85,-7.0),24),
        'seat-side': ((1.55,2.25,-7.35),(0,1.75,-7.05),24),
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
        key.hide_render = not args.sun and name.split('-')[0] in ('mid','hold','pilot','galley','bunks','cockpit','door','hab')
        preview.aim(cam,*views[name])
        preview.render(str(args.preview/(name+'.png')))
