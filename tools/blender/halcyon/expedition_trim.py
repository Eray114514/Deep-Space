"""Interior liner sections, printed plates, pocket doors and fitted storage."""
import math
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

from .common import G, new_object
from .expedition_fitout import pitch
from .interior import crate


from .surfacing import metric_uv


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
            # Lower plinth, mid avionics liner, upper padded fascia, and top sill shelf sealing to glazing.
            for key,xa,xb,ya,yb in [('panelDark',1.92,2.04,.82,1.24),
                                      ('panelGrey',2.04,2.24,1.24,1.68),
                                      ('fabric',2.24,None,1.68,None)]:
                q=[(s*xa,ya,z1),(s*(xb or (w1-.16)),yb or (h1-.04),z1),
                   (s*(xb or (w2-.16)),yb or (h2-.04),z2),(s*xa,ya,z2)]
                k.quads(key,[q],toward=(0,2,-8),name='flight-sidewall')
            # Horizontal sill return lip bridging interior liner out past the outer glass foot.
            sill_q=[(s*(w1-.18),h1-.05,z1),(s*(w1+.10),h1+.02,z1),
                    (s*(w2+.10),h2+.02,z2),(s*(w2-.18),h2-.05,z2)]
            k.quads('panelDark',[sill_q],toward=(0,3,-8),name='cockpit-sill-cap')
            k.tube('rubber',[(s*(w1-.06),h1-.01,z1),(s*(w2-.06),h2-.01,z2)],.052,14)
        # Structural sidewall ribs anchored continuously from the floor plinth up into the window sill.
        def sill_at(zz):
            for (za,wa,ha),(zb,wb,hb) in zip(sections,sections[1:]):
                if za <= zz <= zb:
                    t = (zz - za) / (zb - za)
                    return wa + (wb - wa) * t, ha + (hb - ha) * t
            return sections[-1][1], sections[-1][2]
        for rz in (-9.50, -8.40, -7.20, -5.90):
            wx, wy = sill_at(rz)
            k.tube('metalDark',[(s*1.92,.98,rz),(s*2.04,1.24,rz),
                                (s*2.24,1.68,rz),(s*(wx-.10),wy-.02,rz)],.028,12)
        # Conduits clipped along the mid sidewall.
        for dy in (0.0,.058):
            k.tube('metal',[(s*2.12,1.42+dy,-9.6),(s*2.18,1.46+dy,-8.2),
                            (s*2.22,1.48+dy,-6.8),(s*2.24,1.48+dy,-5.1)],.016,12)
        for cz in (-9.1,-7.9,-6.6,-5.4):
            k.box('metalDark',(.045,.11,.032),(s*2.18,1.45,cz),bevel=.005)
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
        # Cockpit sidewall boarding grab rail near the stairs.
        k.tube('metal',[(s*1.92,1.88,-5.20),(s*1.84,1.88,-5.24),
                        (s*1.84,1.88,-6.05),(s*1.92,1.88,-6.09)],.016,14)
    # Industrial anti-slip cockpit deck grating and edge trim strips.
    metric_uv(k.box('deckRunner',(2.45,.018,4.90),(0,1.048,-7.35),bevel=.006))
    for s in (-1,1):
        for n in range(4):
            metric_uv(k.box('deckPlate',(.52,.020,.72),(s*1.16,1.058,-5.35-n*.76),bevel=.010))
            k.box('metal',(.54,.012,.024),(s*1.16,1.064,-5.73-n*.76),bevel=.003)
        k.tube('metal',[(s*.27,1.10,-6.08),(s*.27,1.10,-7.88)],.024,14)
        k.box('metalDark',(.07,.022,1.88),(s*.27,1.068,-6.98),bevel=.005)
        for ti in range(12):
            k.box('metal',(.042,.010,.028),(s*.27,1.080,-6.18-ti*.14),bevel=.002)


def fitted_cabin(k):
    # The berth and the rest of the habitation deck are in habitation_fitout.py.
    # The pocket door between habitation and field bay (doors.py).
    from .doors import pocket_door
    pocket_door(k)
    k.box('metalDark',(.245,.31,.055),(-1.14,1.27,5.675),bevel=.014)
    k.begin('light-switch',(-1.14,1.22,5.715))
    k.box('paintYellow',(.074,.10,.047),(-1.14,1.24,5.724),bevel=.008)
    k.end()
    k.label('CABIN',.032,(-1.14,1.36,5.709),(1,0,0),(0,1,0),'decalLight')
    for s,tag in [(-1,'port'),(1,'stbd')]:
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
            k.box('metalDark',(.034,.14,.18),(s*1.556,.60,handle_z),bevel=.010)
            k.box('metal',(.042,.028,.12),(s*1.534,.62,handle_z),bevel=.005)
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
            k.box('metalDark',(.10,.26,.042),(s*2.58,1.99,cz),bevel=.006)
    k.box('metalDark',(1.22,.34,.04),(1.90,1.52,5.64),bevel=.014)
    print_plate(k,(1.90,1.52,5.667),(1,0,0),(0,1,0),1.18,.295,.001,.249)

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
    mesh.materials.append(k.M['metal'])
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
    for i in range(2):
        start=len(k.parts)
        crate(k,-2.08,9.80+1.03*i,(.84,.70,.79),'crateGrey')
        for part in k.parts[start:]:
            part.data.transform(Matrix.Translation(G(0,.808,0)))
        zz=9.80+i*1.03
        # Paired vertical retention straps hugging the crate front and anchored into the shelf bar.
        for dz in (-.20,.20):
            sz = zz + dz
            k.box('fabricOrange',(.014,.74,.044),(-1.648,1.158,sz),bevel=.003)
            k.box('fabricOrange',(.86,.014,.044),(-2.08,1.522,sz),bevel=.003)
            k.box('metalDark',(.032,.042,.058),(-1.622,.775,sz),bevel=.005)
            k.box('metal',(.030,.095,.064),(-1.630,1.18,sz),bevel=.006)
            k.box('metalDark',(.016,.050,.052),(-1.612,1.18,sz),bevel=.004)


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
