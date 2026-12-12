"""Interior liner sections, printed plates, pocket doors and fitted storage."""
import math
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

from .common import G, new_object
from .expedition_fitout import pitch


from .surfacing import metric_uv
from . import flight_sidewall


def print_plate(k, center, right, up, width, height, vmin, vmax, artwork='survey-plates.png', key='survey-print'):
    plate = bpy.data.materials.get(key)
    if plate is None:
        plate = bpy.data.materials.new(key)
        plate.use_nodes = True
        nodes = plate.node_tree.nodes
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = bpy.data.images.load(str(Path(__file__).with_name(artwork)))
        tex.image.pack()
        uv_map = nodes.new('ShaderNodeUVMap')
        uv_map.uv_map = 'Metric'
        plate.node_tree.links.new(uv_map.outputs['UV'], tex.inputs['Vector'])
        surface = nodes.get('Principled BSDF')
        surface.inputs['Roughness'].default_value = .70
        plate.node_tree.links.new(tex.outputs['Color'], surface.inputs['Base Color'])
    p, r, u = Vector(center), Vector(right)*width/2, Vector(up)*height/2
    data = bpy.data.meshes.new('printed-sheet')
    data.from_pydata([G(*v) for v in (p-r-u,p+r-u,p+r+u,p-r+u)], [], [(0,1,2,3)])
    uv = data.uv_layers.new(name='Metric')
    for loop, pair in zip(uv.data, [(0,vmin),(1,vmin),(1,vmax),(0,vmax)]):
        loop.uv = pair
    data.materials.append(plate)
    k.parts.append(new_object('printed-sheet', data, k.col))


def cockpit_liner(k):
    # Continuous side liner rises cleanly into the outer glazing sill (station j=3)
    # so no daylight slot can open between interior wall and canopy glass.
    for s in (-1,1):
        # (z, sill_x, sill_y) tracking hull stations j=3 closely from nose to cockpit rear.
        sections = [(-9.95,2.97,1.72),(-8.50,3.18,1.84),
                    (-6.60,3.28,1.90),(-4.88,3.58,2.10)]
        for (z1,w1,h1),(z2,w2,h2) in zip(sections,sections[1:]):
            # Horizontal sill return lip bridging interior liner out past the outer glass foot.
            sill_q=[(s*(w1-.18),h1-.05,z1),(s*(w1+.10),h1+.02,z1),
                    (s*(w2+.10),h2+.02,z2),(s*(w2-.18),h2-.05,z2)]
            k.quads('panelDark',[sill_q],toward=(0,3,-8),name='cockpit-sill-cap')
            k.tube('rubber',[(s*(w1-.06),h1-.01,z1),(s*(w2-.06),h2-.01,z2)],.052,14)
        # Kick panel, equipment band and padded band, in bays between pressed frames.
        flight_sidewall.build(k, s)
        # Sidewall avionics breaker box (port) and flight manual stowage pocket (starboard).
        if s < 0:
            k.box('panelDark',(.08,.34,.62),(-2.12,1.52,-6.55),bevel=.012)
            k.box('metalDark',(.024,.28,.54),(-2.075,1.52,-6.55),bevel=.006)
            for bi in range(6):
                k.box('metal',(.028,.018,.018),(-2.055,1.58,-6.72+bi*.068),bevel=.003)
            k.box('paintYellow',(.024,.045,.12),(-2.060,1.43,-6.42),bevel=.004)
            k.label('O2 / ECS',.022,(-2.055,1.63,-6.55),(0,0,-1),(0,1,0),'decalLight')
        else:
            k.box('panelDark',(.09,.30,.56),(2.12,1.50,-6.55),bevel=.014)
            k.box('cushion',(.05,.20,.48),(2.065,1.46,-6.55),bevel=.010)
            k.box('fabricOrange',(.03,.24,.22),(2.085,1.53,-6.52),bevel=.005)
            k.label('CHECKLIST',.022,(2.035,1.46,-6.55),(0,0,1),(0,1,0),'decalLight')
    # Industrial anti-slip cockpit deck grating and edge trim strips.
    # The structural deck is bare alloy; nothing of it shows between the walkway plates.
    k.box('rubber',(4.04,.010,5.50),(0,1.043,-7.62),bevel=0,name='flight-deck-underlay')
    metric_uv(k.box('deckRunner',(2.45,.018,4.90),(0,1.048,-7.35),bevel=.006))
    for s in (-1,1):
        for n in range(4):
            metric_uv(k.box('deckPlate',(.52,.020,.72),(s*1.16,1.058,-5.35-n*.76),bevel=.010))
            k.box('metal',(.54,.012,.024),(s*1.16,1.064,-5.73-n*.76),bevel=.003)
        # The seat's rails are the command seat's own (command_seat.py).


def lab_bulkhead(k, s):
    """Two replaceable instruments and a separate supply riser on the bay wall."""
    right, up, out = (1,0,0), (0,1,0), (0,0,1)
    def panel(mat,x,y,front,w,h,d,r=.008):
        k.box(mat,(w,h,d),(s*x,y,front-d/2),bevel=r,seg=4)
    panel('metalDark',1.936,1.35,5.546,1.486,2.088,.048,.019)
    panel('rubber',1.873,1.668,5.560,1.169,1.342,.021)
    panel('equipment-enamel',1.873,1.678,5.584,1.148,1.300,.038,.015)
    for x in (1.245,2.493):
        panel('metal',x,1.35,5.583,.044,2.036,.051)
        for y in (.39,.94,1.70,2.30):
            k.bolt((s*x,y,5.582),out,.009,'metalDark')
    panel('panelDark',2.60,1.35,5.598,.164,2.038,.064)
    for y in (1.92,2.06):
        panel('metal',2.60,y,5.606,.15,.13,.015,.006)
    panel('panelGrey',1.873,.665,5.582,1.148,.623,.046,.016)
    panel('metalDark',1.873,.76,5.588,.87,.082,.016,.005)
    panel('metal',1.873,.78,5.613,.76,.032,.029)
    # Stencilling sits on a single enamel face, inside the edge radius.
    k.label('FIELD LAB' if s>0 else 'SURVEY',.072,(s*1.873,2.198,5.582),right,up,'decalLight')
    panel('metalDark',1.873,2.085,5.594,1.07,.014,.016,.003)
    panel('paintYellow',1.457,2.085,5.597,.205,.014,.01,.002)
    panel('rubber',1.873,1.862,5.602,.97,.32,.022)
    panel('metal',1.873,1.862,5.609,.943,.294,.014,.005)
    panel('metalDark',1.873,1.862,5.619,.901,.262,.015,.005)
    art = () if s>0 else ('equipment-plates.png','equipment-print')
    print_plate(k,(s*1.873,1.862,5.621),right,up,.872,.218,
                *([.001,.249] if s>0 else [.502,.997]),*art)
    for x in (1.36,2.386):
        for y in (1.086,1.63,2.265):
            k.rev('metalDark',[(0,0),(.018,0),(.018,.004),(.014,.007),(0,.007)],
                  (s*x,y,5.583),out,24)
            k.bolt((s*x,y,5.588),out,.009)
    # A removable intake grille, quarter-turn latches and a protected power panel.
    panel('metalDark',1.707,1.36,5.612,.665,.427,.036,.014)
    panel('rubber',1.707,1.36,5.619,.577,.362,.012,.005)
    for i in range(10):
        k.box('metal',(.543,.012,.046),(s*1.707,1.205+.034*i,5.636),
              rot=Matrix.Rotation(.47,3,'X'),bevel=.004,seg=3)
    for x in (1.401,2.013):
        for y in (1.22,1.50):
            k.bolt((s*x,y,5.611),out,.011)
    panel('panelDark',2.214,1.36,5.618,.277,.427,.048,.014)
    k.label('POWER',.027,(s*2.214,1.51,5.616),right,up,'decalLight')
    for i,y in enumerate((1.416,1.302)):
        k.rev('metal',[(0,0),(.049,0),(.049,.022),(.041,.027),(0,.027)],
              (s*2.246,y,5.615),out,32)
        k.rev('rubber',[(0,0),(.037,0),(.037,.024),(.032,.030),(0,.030)],
              (s*2.246,y,5.639),out,32)
        panel('metal',2.246,y,5.685,.018,.061,.021,.005)
        panel('btnGreen' if not i else 'btnAmber',2.142,y,5.622,.036,.012,.009,.003)
    k.label('28 VDC',.019,(s*2.214,1.202,5.616),right,up,'decalLight')


def cabin_selector(k):
    """Rotary day/night selector, pivoting ±0.3 rad about the wall normal."""
    from .cockpit_avionics import fluted
    right, up, out = (1,0,0), (0,1,0), (0,0,1)
    x, y = -1.14, 1.235
    # Full-depth back box on the door jamb, gasket and removable faceplate.
    k.box('panelDark',(.185,.273,.114),(x,1.27,5.603),bevel=.014,seg=4)
    k.box('rubber',(.200,.286,.012),(x,1.27,5.665),bevel=.005,seg=4)
    k.box('metal',(.197,.283,.015),(x,1.27,5.677),bevel=.006,seg=4)
    k.box('metalDark',(.184,.270,.009),(x,1.27,5.688),bevel=.004,seg=4)
    for sign in (-1,1):
        for dy in (-.117,.117):
            k.bolt((x+sign*.076,1.27+dy,5.689),out,.005)
        a = sign * .3
        k.box('decalLight',(.003,.012,.0015),
              (x-math.sin(a)*.065,y+math.cos(a)*.065,5.693),
              rot=Matrix.Rotation(a,3,'Z'),bevel=.0005)
        k.label('DAY' if sign > 0 else 'NIGHT',.012,(x-sign*.037,1.321,5.6895),right,up,'decalLight')
    k.label('CABIN',.024,(x,1.368,5.6895),right,up,'decalLight')
    k.box('metal',(.146,.002,.0015),(x,1.345,5.693),bevel=.0005)
    k.rev('metal',[(.052,0),(.052,.006),(.049,.009),(.042,.009),(.042,0)],(x,y,5.692),out,64)
    k.rev('rubber',[(0,0),(.043,0),(.043,.010),(.038,.012),(0,.012)],(x,y,5.692),out,64)
    k.begin('light-switch',(x,y,5.703))
    fluted(k,'metalDark',(x,y,5.703),out,.037,.028,40,depth=.055)
    k.rev('metal',[(0,0),(.031,0),(.031,.002),(.029,.004),(0,.004)],(x,y,5.730),out,64)
    k.rev('panelDark',[(0,0),(.027,0),(.026,.002),(0,.002)],(x,y,5.7335),out,64)
    k.box('btnAmber',(.004,.018,.0018),(x,y+.020,5.736),bevel=.0007)
    k.end()


def fitted_cabin(k):
    # The berth and the rest of the habitation deck are in habitation_fitout.py.
    # The pocket door between habitation and field bay (doors.py).
    from .doors import pocket_door
    pocket_door(k)
    cabin_selector(k)
    for s,tag in [(-1,'port'),(1,'stbd')]:
        lab_bulkhead(k,s)
        # Locker bins and closing leaves stay below the worktop.
        x=s*2.08
        for z in (6.34,7.46,8.45):
            k.box('metalDark',(.91,.83,.055),(x,.45,z),bevel=.012)
        for h in (.10,.49):
            k.box('panelGrey',(.89,.047,2.12),(x,h,7.40),bevel=.012)
        k.box('panelGrey',(.07,.82,2.13),(s*2.49,.48,7.40),bevel=.016)
        for i in range(3):
            k.box('fabric',(.60,.23,.39),(x,.25,6.75+i*.56),bevel=.026)
        # Outer-hinged double locker doors: hinges sit on the outer stiles (z=6.39 / 8.49)
        # while handles meet cleanly at the centreline so both leaves swing outward without clipping.
        for leaf, edge, mid, handle_z in [(0,6.39,6.89,7.25),(1,8.49,7.99,7.63)]:
            k.begin('locker-'+tag+'-'+str(leaf),(s*1.60,.45,edge))
            k.box('equipment-enamel',(.056,.76,.98),(s*1.60,.46,mid),bevel=.012)
            k.box('panelDark',(.032,.66,.88),(s*1.622,.46,mid),bevel=.008)
            k.box('metalDark',(.035,.157,.21),(s*1.556,.60,handle_z),bevel=.014,seg=4)
            k.box('rubber',(.012,.115,.173),(s*1.537,.60,handle_z),bevel=.005)
            for dz in (-.071,.071):
                k.box('metal',(.050,.038,.025),(s*1.516,.619,handle_z+dz),bevel=.009)
            k.box('metal',(.027,.033,.164),(s*1.496,.619,handle_z),bevel=.011,seg=4)
            k.box('metalDark',(.014,.015,.129),(s*1.566,.695,handle_z),bevel=.004)
            for hy in (.16,.764):
                k.box('panelDark',(.012,.023,.82),(s*1.57,hy,mid),bevel=.005)
                for dz in (-.386,.386):
                    k.bolt((s*1.565,hy,mid+dz),(-s,0,0),.009)
            # Visible hinge knuckles seated on the outer stile pivot line.
            for hy in (.22,.68):
                k.rev('metal',[(.010,0),(.016,.004),(.016,.078),(.010,.082)],
                      (s*1.572,hy,edge+(0.015 if leaf==0 else -0.015)),(0,1,0),18)
            k.end()
        # Clean overhead cable raceway and mounting cleats along the cargo cove (no clipping hooks).
        k.box('panelDark',(.18,.26,9.20),(s*2.64,2.54,10.22),bevel=.022)
        k.box('metalDark',(.12,.06,9.15),(s*2.50,2.40,10.22),bevel=.010)
        for ci in range(7):
            cz = 6.20 + ci * 1.32
            k.box('metal',(.22,.30,.07),(s*2.60,2.53,cz),bevel=.008)

    # Spans between ceiling panels and sidewall keep all wire runs inside a sealed liner.
    for s in (-1,1):
        k.quads('panelGrey',[[(s*2.37,2.89,5.53),(s*2.81,2.43,5.53),
                              (s*2.81,2.43,14.98),(s*2.37,2.89,14.98)]],
                toward=(0,1,10),name='cargo-cove')

def wash_counter(k):
    # The counter and its deep-drawn bowl are one sheet. Start at the outside
    # of the rolled edge and turn it down into a circular waste fitting.
    cx, cz = 2.65, 2.83
    rings = [[] for _ in range(10)]
    for step in range(96):
        a = math.tau * step / 96
        c, s = math.cos(a), math.sin(a)
        side_x = .496 / max(abs(c), .00001)
        side_z = (1.51 if s > 0 else .50) / max(abs(s), .00001)
        reach = min(side_x, side_z)
        ox, oz = reach*c, reach*s
        u = math.copysign(abs(c)**.52, c)
        v = math.copysign(abs(s)**.52, s)
        for ring, (dx, y, dz) in zip(rings, [
                (.992*ox,.934,.992*oz),(ox,.943,oz),(ox,.987,oz),
                (.992*ox,.996,.992*oz),(.327*u,.996,.363*v),
                (.312*u,1.001,.348*v),(.301*u,.986,.337*v),
                (.269*u,.841,.299*v),(.237*u,.822,.266*v),(.044*c,.804,.044*s)]):
            ring.append(G(cx+dx,y,cz+dz))
    verts = [v for ring in rings for v in ring]
    faces = []
    for row in range(len(rings)-1):
        for n in range(96):
            a, b = row*96+n, row*96+(n+1)%96
            faces.append((a,a+96,b+96,b))
    mesh = bpy.data.meshes.new('pressed sink and drainboard')
    mesh.from_pydata(verts,[],faces)
    mesh.materials.append(k.M['habSteel'])
    for face in mesh.polygons:
        face.use_smooth = face.index//96 in (0,1,4,5,6,7)
    k.parts.append(new_object('galley-counter',mesh,k.col))
    k.rev('chrome',[(.043,0),(.047,.003),(.043,.007),(.034,.007),(.031,.002)],
          (cx,.804,cz),(0,1,0),40)
    k.rev('rubber',[(0,0),(.035,0),(.035,.002),(0,.002)],(cx,.803,cz),(0,1,0),32)
    for a in (0,60,120):
        d = Vector((math.cos(math.radians(a)),0,math.sin(math.radians(a))))*.032
        p = Vector((cx,.809,cz))
        k.tube('metal',[p-d,p+d],.0025,8)
    for i in range(5):
        zz=3.24+i*.039
        k.box('metal',(.46,.009,.012),(cx, .997,zz),bevel=.004)
    k.rev('metalDark',[(0,0),(.043,0),(.045,.014),(.031,.024),(.026,.080),(0,.080)],
          (3.037,.994,2.81),(0,1,0),36)
    k.tube('chrome',[(3.037,1.060,2.81),(3.037,1.23,2.81),(3.032,1.26,2.81),
                     (3.014,1.283,2.81),(2.986,1.294,2.81),(2.811,1.294,2.81),
                     (2.782,1.285,2.81),(2.770,1.263,2.81)],.017,24)
    k.rev('metalDark',[(.017,0),(.022,.001),(.022,.018),(.015,.020)],
          (2.77,1.266,2.81),(0,-1,0),32)
    k.rev('metal',[(.015,0),(.023,0),(.023,.030),(.016,.035)],(3.037,1.082,2.81),(0,0,1),28)
    k.tube('metal',[(3.037,1.082,2.842),(3.019,1.082,2.862),(2.957,1.099,2.862)],.010,16)


def galley_and_stowage(k):
    # The galley itself is in habitation_fitout.py; what is left here is the field bay's rack.
    # Strapped transit cases in a double-height port rack. Tight flat webbing wraps
    # each crate top-to-bottom into shelf anchor rings with metal ratchet buckles.
    for zz in (9.28,11.40):
        for xx in (-2.60,-1.59):
            k.box('metalDark',(.073,1.87,.086),(xx,.96,zz),bevel=.013)
    for h in (.76,1.67):
        k.box('metal',(.99,.078,2.18),(-2.08,h,10.34),bevel=.016)
    from . import transit_cases
    transit_cases.build(k)


def seat_back(k):
    # Machined aviation seat spine: perimeter frame, vented shell, twin harness retractors & pouch.
    tilt=pitch(12)
    c=Vector((0,.95,-7.45))
    face=lambda x,y,z: c+tilt@Vector((x,y,z))
    for s in (-1,1):
        k.tube('metalDark',[face(s*.245,-.38,.082),face(s*.245,.30,.082),
                            face(s*.18,.40,.082)],.022,14)
        # Compact top harness retractor housings (replaces chunky orange bars).
        k.box('metalDark',(.082,.092,.048),face(s*.125,.34,.095),rot=tilt,bevel=.009)
        k.box('fabricOrange',(.042,.065,.010),face(s*.125,.39,.072),rot=tilt,bevel=.002)
        for y in (-.29,.15):
            k.bolt(face(s*.175,y,.102),tilt@Vector((0,0,1)),.011)
    k.box('panelGrey',(.42,.56,.024),face(0,-.06,.086),rot=tilt,bevel=.014)
    for i in range(6):
        k.box('metalDark',(.28,.014,.012),face(0,-.04+i*.034,.101),rot=tilt,bevel=.003)
    # Lower stowage pocket & rear rescue grab bar.
    k.box('fabric',(.34,.18,.032),face(0,-.22,.106),rot=tilt,bevel=.009)
    k.box('metalDark',(.34,.018,.036),face(0,-.13,.108),rot=tilt,bevel=.004)
    k.tube('rubber',[face(-.14,.28,.085),face(-.14,.30,.128),face(.14,.30,.128),face(.14,.28,.085)],.015,14)


def stair_landing(k):
    # Close the cut between the tall flight-deck pressure hull and the lower
    # hab ceiling, and seal the hab forward bulkhead cleanly to both hull sides.
    from .interior import bulkhead, portal_frame, portal_poly
    from .bake import refine
    from .habitation import box_uv
    z = -4.88
    # The bulkhead takes the Isobath skin's own section, so its shoulders meet the hull.
    from .cockpit_shell import bulkhead_outline
    outline=bulkhead_outline(z)
    bulkhead(k,'cockpit-pressure-bulkhead',z,.16,outline,
             portal_poly(1.055,.96,3.51,.18),'panelGrey','panelWhite','trim')
    portal_frame(k,z,1.055,1.035,3.51,.19,'metalDark',chamfer=.18,t=.080)
    # Seal the forward habitation bulkhead at z=-3.08 all the way into the outer hull skin (|x| up to 4.18)
    # so looking forward from the desk or berth never exposes any black gap beside the window frame.
    for s in (-1,1):
        k.box('panelDark',(2.42,3.04,.16),(s*2.29,1.52,-3.08),bevel=.014)      # lined on the habitation side (habitation.py)
        k.box('metalDark',(3.12,.12,.18),(s*2.64,.06,-3.08),bevel=.008)
    for s in (-1,1):
        k.box('panelDark',(.92,1.35,.10),(s*1.76,2.19,z-.128),bevel=.026)
        k.box('panelGrey',(.81,1.22,.055),(s*1.76,2.19,z-.207),bevel=.018)
        for i in range(7):
            k.box('metalDark',(.47,.026,.020),(s*1.76,2.38+i*.054,z-.244),bevel=.006)
        # Stairwell cheeks carry full-height structural ribs terminating cleanly in the sloped headliner.
        cheek=k.quads('habPanel',[[(s*1.10,-.03,-4.80),(s*1.10,3.53,-4.80),
                                   (s*1.10,2.98,-3.01),(s*1.10,-.03,-3.01)]],
                      toward=(0,2,-3.85),name='stairwell-cheek')
        refine(cheek,max_edge=.11,passes=6)
        box_uv(cheek)
        k.tube('habFrame',[(s*1.07,3.48,-4.82),(s*1.07,2.92,-3.02)],.040,12)
    liner=k.quads('habHeadliner',[[(-1.11,3.53,-4.81),(1.11,3.53,-4.81),
                                   (1.11,2.98,-2.98),(-1.11,2.98,-2.98)]],
                  toward=(0,2,-3.89),name='stair-headliner')
    refine(liner,max_edge=.12,passes=6)
    box_uv(liner)
    k.box('metalDark',(1.66,.17,.11),(0,3.68,z-.127),bevel=.018)
    k.label('H A B I T A T I O N',.070,(0,3.69,z-.188),(-1,0,0),(0,1,0),'decalLight')
    k.label('F L I G H T    D E C K',.084,(0,3.70,z+.09),(1,0,0),(0,1,0),'decal')
