"""Hard surface assemblies in ship coordinates, in metres."""
import math

import bmesh
from mathutils import Vector

from . import prims
from .common import G, add_bevel, apply_modifiers
from .expedition_fitout import pitch
from .expedition_trim import print_plate


def casting(k, name, material, rings, radius=.008):
    """Closed ruled shell, with a rolled or machined edge on its hard corners."""
    bm = bmesh.new()
    rows = [[bm.verts.new(G(*p)) for p in ring] for ring in rings]
    bm.faces.new(rows[0])
    bm.faces.new(rows[-1])
    for first, last in zip(rows, rows[1:]):
        for i in range(len(first)):
            j = (i + 1) % len(first)
            bm.faces.new((first[i], first[j], last[j], last[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    obj = prims._finish(name, bm, k.col, k.M[material], smooth=False)
    if radius:
        add_bevel(obj, radius, 3)
        apply_modifiers(obj)
    k.parts.append(obj)
    return obj


def gauge_mount(k):
    """Two cast cheek plates carry a common shaft. Each foot bolts to the rack."""
    for side in (-1, 1):
        x = side * .69
        k.box('metalDark', (.26, .085, .59), (x, 1.091, -9.04), bevel=.017)
        for z in (-9.26, -8.83):
            for dx in (-.081, .081):
                k.bolt((x+dx, 1.135, z), (0,1,0), .024)
        # Y/Z section has a heel over the rear foot and a narrow bearing seat.
        outline = [(1.123,-9.30),(1.123,-8.78),(1.38,-8.84),(1.94,-8.83),
                   (2.086,-8.855),(2.151,-8.925),(2.132,-9.033),(2.060,-9.090),
                   (1.87,-9.112),(1.36,-9.210)]
        casting(k, 'trunnion-cheek', 'panelGrey',
                [[(x+dx,y,z) for y,z in outline] for dx in (-.065,.065)], .016)
        # Spigot, axial thrust washer, retaining plate and safety-wired end cap.
        axis = (side,0,0)
        origin = (side*.58,2.04,-8.95)
        k.rev('chrome', [(0,0),(.060,0),(.060,.187),(0,.187)], origin, axis, 48)
        k.rev('metalDark', [(.060,.033),(.101,.033),(.103,.054),(.089,.062),(.060,.062)], origin, axis, 40)
        k.rev('metal', [(.057,.173),(.106,.173),(.106,.186),(.092,.193),(.057,.193)], origin, axis, 48)
        k.rev('heat', [(0,.185),(.052,.185),(.056,.192),(.051,.204),(0,.204)], origin, axis, 40)
        for a in (-.82,1.28,3.38):
            k.bolt((side*.774,2.04+.077*math.cos(a),-8.95+.077*math.sin(a)),axis,.011)
        # A reinforced front face makes the bearing's load path readable head-on.
        k.box('metalDark',(.084,.35,.025),(x,1.68,-8.852),bevel=.010,rot=pitch(1))
        k.box('metal',(.031,.29,.021),(x,1.68,-8.831),bevel=.006)
    k.box('metalDark',(1.45,.16,.22),(0,1.38,-9.05),bevel=.022)
    k.box('panelDark',(1.16,.56,.30),(0,1.55,-9.16),bevel=.038)
    k.box('panelGrey',(1.09,.43,.037),(0,1.55,-8.994),bevel=.011)
    for x in (-.49,.49):
        for y in (1.40,1.70):
            k.bolt((x,y,-8.973),(0,0,1),.016)
    for i in range(16):
        k.box('rubber',(.023,.144,.012),(-.43+.034*i,1.55,-8.968),bevel=.006)
    k.box('cap',(.394,.124,.014),(.289,1.582,-8.969),bevel=.006)
    print_plate(k,(.289,1.582,-8.961),(1,0,0),(0,1,0),.378,.095,.003,.498,
                'equipment-plates.png','equipment-print')
    # Protected cable glands enter the enclosure directly behind the pivot.
    for x in (-.45,.45):
        k.rev('metal',[(.025,0),(.035,0),(.035,.025),(.022,.034)],(x,1.83,-9.13),(0,1,0),16)
        k.tube('rubber',[(x,1.845,-9.13),(x,1.89,-9.16),(x,1.97,-9.155),
                         (x,2.01,-9.12),(x,2.04,-9.07)],.018,16)


def glare_shield(k):
    """A continuous dashboard skin connects both sills to the windshield foot."""
    # Fall away toward the glazing toe and the two landing sight lines.
    stations = [(-2.60,.78,-9.35,.56,-12.65),(-1.75,1.37,-9.24,.76,-12.65),
                (-.91,1.66,-9.57,1.14,-12.65),(0,1.92,-9.66,1.36,-12.65),
                (.91,1.66,-9.57,1.14,-12.65),(1.75,1.37,-9.24,.76,-12.65),
                (2.60,.78,-9.35,.56,-12.65)]
    for idx, (left,right) in enumerate(zip(stations,stations[1:])):
        def section(st, inset=0):
            x, front, zf, back, zb = st
            return [(x,front-.24,zf-.032),(x,front-.075,zf+.014),(x,front-.015,zf+.006),
                    (x,front,zf-.045),(x,back-.022,zb+.085),(x,back-.046,zb),
                    (x,back-.19,zb),(x,front-.25,zf-.18)]
        casting(k,'coaming-structural-pan','panelDark',[section(left),section(right)],.009)
        rows=[]
        for this, other in ((left,right),(right,left)):
            t=.006 / abs(other[0]-this[0])
            x,h,z,b,zb = (a+(c-a)*t for a,c in zip(this,other))
            rows.append([(x,h-.073,z+.020),(x,h-.024,z+.024),(x,h+.009,z-.037),
                         (x,b-.012,zb+.091),(x,b-.019,zb+.112),(x,h-.007,z-.053)])
        casting(k,'padded-crash-roll','panelDark',rows,.008)
    # The exterior's glazing longerons form both sides of the actual canopy.
    for side in (-1,1):
        # The demister is a duct with an actual air slot between its two lips.
        x=side*.72
        z=-11.03
        h=1.72+(1.19-1.72)*((z+9.57)/(-12.65+9.57))
        r=pitch(-10)
        center=Vector((x,h+.006,z))
        local=lambda dx,dy,dz:center+r@Vector((dx,dy,dz))
        k.box('rubber',(1.10,.020,.162),local(0,.004,0),rot=r,bevel=.011)
        for dz in (-.084,.084):
            k.box('metalDark',(1.13,.035,.021),local(0,.021,dz),rot=r,bevel=.005)
        for i in range(12):
            k.box('panelGrey',(.017,.045,.147),local(-.515+i*.093,.026,0),rot=r,bevel=.004)
        for dx in (-.56,.56):
            k.box('metalDark',(.045,.034,.188),local(dx,.019,0),rot=r,bevel=.004)
        k.label('LH   /   DEMIST' if side<0 else 'DEMIST   /   RH',.027,
                local(0,.006,.142),(1,0,0),(0,.19,-.982),'decalLight')
    # Compact overhead flight-systems bridge at z=-8.48 tucked inside the canopy glazing width.
    k.box('panelDark',(1.46,.11,.20),(0,3.68,-8.48),bevel=.012)
    k.box('metalDark',(1.26,.14,.42),(0,3.64,-8.36),rot=pitch(14),bevel=.016)
    k.box('panelGrey',(1.16,.03,.34),(0,3.57,-8.35),rot=pitch(14),bevel=.006)
    from . import cockpit as _ck
    for row_i, dz in enumerate((-.09,.02)):
        _ck.switch_row(k,(0,3.555,-8.35+dz),pitch(104),12,pitch=.048,lit=.35,seed=20+row_i)
    for sx in (-1,1):
        k.rev('metalDark',[(.034,0),(.036,.024),(.022,.024),(.022,0)],(sx*.48,3.57,-8.22),(0,-1,0),16)
        k.rev('lampWarm',[(.022,.010),(0,.012)],(sx*.48,3.57,-8.22),(0,-1,0),16)


def field_equipment(k):
    # Worktop port station: insulated transit sockets, sample identity tabs and
    # an inventory scale. The right fixture is a core scanner on a linear bed.
    for side in (-1,1):
        x=side*2.05
        for z in (6.32,8.27):
            for dx in (-.33,.33):
                k.box('metalDark',(.13,.12,.16),(x+dx,.075,z),bevel=.013)
        k.box('metalDark',(1.038,.047,2.49),(x,.895,7.3),bevel=.012)
        for z in (6.20,8.39):
            k.box('metal',(.98,.063,.047),(x,.995,z),bevel=.009)
    k.box('rubber',(.54,.026,1.60),(-2.06,1.021,7.225),bevel=.019)
    for i in range(4):
        z=6.69+i*.37
        k.label('S' + str(i+1).zfill(2),.031,(-1.800,1.039,z),(0,0,1),(-1,0,0),'decalLight')
    cx,cy,cz=2.10,1.322,7.27
    k.box('metalDark',(.77,.105,1.62),(cx,1.069,cz),bevel=.031)
    for dx in (-.285,.285):
        k.rev('metal',[(0,0),(.026,0),(.026,1.44),(0,1.44)],
              (cx+dx,1.145,cz-.72),(0,0,1),28)
    for dz in (-.53,.53):
        # Chamfered saddle with an open V seat and transverse hold-down.
        shape=[(-.33,1.105),(.33,1.105),(.31,1.29),(.20,1.405),
               (.15,1.405),(0,1.215),(-.15,1.405),(-.20,1.405),(-.31,1.29)]
        casting(k,'specimen-saddle','metal',
                [[(cx+x,y,cz+dz+o) for x,y in shape] for o in (-.056,.056)],.012)
    rings=[]
    for row in range(24):
        ring=[]
        for col in range(42):
            a=math.tau*col/42
            rad=.143+.005*math.sin(5*a+row*.28)+.002*math.cos(11*a-row*.43)
            ring.append((cx+rad*math.cos(a),cy+rad*math.sin(a),cz-.685+1.37*row/23))
        rings.append(ring)
    casting(k,'survey-core-sample','core-basalt',rings,0)
    for dz in (-.54,-.28,.28,.54):
        k.rev('metalDark',[(.139,0),(.161,.007),(.162,.036),(.141,.043)],
              (cx,cy,cz+dz-.02),(0,0,1),40)
    k.box('panelGrey',(.65,.13,.19),(cx,1.18,cz+.775),bevel=.021)
    for dx in (-.23,.23):
        k.bolt((cx+dx,1.18,cz+.876),(0,0,1),.019)
    # The scanner head rides an articulated U-gantry bridging the core on twin linear bearings.
    gx = cx
    gz = cz + .16
    for dx in (-.285,.285):
        k.box('metalDark',(.085,.095,.18),(gx+dx,1.16,gz),bevel=.012)
        k.box('panelGrey',(.065,.36,.12),(gx+dx,1.38,gz),bevel=.010)
    k.box('metalDark',(.68,.075,.14),(gx,1.56,gz),bevel=.012)
    k.box('accent',(.22,.11,.18),(gx,1.54,gz),bevel=.016)
    k.rev('metal',[(.028,0),(.036,0),(.036,.038),(.022,.048)],(gx,1.49,gz),(0,-1,0),24)
    k.box('lampCyan',(.024,.008,.024),(gx,1.465,gz),bevel=.002)
    k.box('btnGreen',(.022,.014,.014),(gx-.14,1.56,gz-.072),bevel=.003)
    k.box('btnAmber',(.022,.014,.014),(gx-.10,1.56,gz-.072),bevel=.003)
    k.rev('metalDark',[(0,0),(.034,0),(.036,.024),(.028,.030),(0,.030)],(gx-.34,1.16,gz),(-1,0,0),24)
    k.tube('rubber',[(gx+.30,1.38,gz+.06),(2.46,1.32,7.66),(2.46,1.16,7.84),
                     (2.44,1.14,8.02),(2.46,1.19,8.12),(2.555,1.21,8.12)],.019,16)
    k.box('panelDark',(.14,.48,.92),(2.66,1.32,8.02),bevel=.035)
    k.rev('metal',[(.031,0),(.042,0),(.042,.033),(.028,.04)],(2.598,1.21,8.12),(-1,0,0),20)
    k.rev('rubber',[(.024,0),(.034,.018),(.035,.077),(.026,.105)],
          (2.488,1.21,8.12),(1,0,0),28)
    print_plate(k,(2.588,1.424,8.025),(0,0,1),(0,1,0),.71,.177,.502,.997,
                'equipment-plates.png','equipment-print')
    for side in (-1,1):
        # A continuous backing closes the reveals between individual liner panels.
        k.box('trim',(.054,2.50,9.46),(side*2.815,1.26,10.14),bevel=.007)
        for h in (1.92,2.06):
            k.rev('metalDark',[(.038,0),(.057,0),(.057,.085),(.039,.10)],
                  (side*2.60,h,5.40),(0,0,1),24)
    # Transform the uninterrupted port liner into a replaceable filter bank.
    for z in (7.0,7.73):
        k.box('metalDark',(.14,.64,.64),(-2.62,1.61,z),bevel=.026)
        k.box('rubber',(.032,.54,.55),(-2.535,1.61,z),bevel=.012)
        for i in range(12):
            k.box('metal',(.042,.017,.494),(-2.519,1.39+i*.039,z),bevel=.004)
        for dz in (-.26,.26):
            k.box('panelGrey',(.048,.57,.040),(-2.505,1.61,z+dz),bevel=.007)
    # Feet, edge protectors and cargo rating plates explain how the rack is restrained.
    for zz in (9.28,11.40):
        for xx in (-2.60,-1.59):
            k.box('metal',(.16,.054,.18),(xx,.033,zz),bevel=.012)
    for xx in (-2.07,2.07):
        for i in range(2):
            zz=9.8+1.04*i
            s=1 if xx<0 else -1
            face=xx+s*.427
            for y in (.21,.41):
                k.box('metalDark',(.036,.028,.52),(face,y,zz),bevel=.007)
            k.box('panelGrey',(.028,.16,.24),(face+s*.018,.32,zz),bevel=.006)
            k.label('HX  '+str(i+1).zfill(2),.037,(face+s*.034,.32,zz),
                    (0,0,-s),(0,1,0),'decalLight')


def ramp_outer_face(k):
    slope=.145
    # The pressure leaf is extruded aft from its inner walking surface. Set
    # the roots just inside the weather skin so stampings actually emerge.
    z0=15.15+slope*.06+.096
    def skin(x,y,d=0):
        return Vector((x,y,z0+y*slope+d))
    normal=Vector((0,-slope,1)).normalized()
    up=Vector((0,1,slope)).normalized()
    orient=pitch(math.degrees(math.atan(slope)))
    def emboss(name,points,d1,d2,key):
        casting(k,name,key,[[skin(x,y,d) for x,y in points] for d in (d1,d2)],.012)
    for side in (-1,1):
        # The outer face is a pressed shear web, each diagonal terminates
        # at the weather seal around the leaf or at its centre stiffener.
        web=[(side*x,y) for x,y in [(.14,.27),(1.65,.27),(1.88,.47),(1.88,1.26),
                                     (1.66,1.36),(1.47,1.17),(.62,.72),(.14,.70)]]
        emboss('Cargo leaf tooling seam',web,.026,.058,'rubber')
        centroid=(side*1.05,.74)
        inset=[(centroid[0]+.955*(x-centroid[0]),centroid[1]+.91*(y-centroid[1])) for x,y in web]
        emboss('Lower shear web',inset,.057,.078,'metalDark')
        corners=[(side*x,y) for x,y in [(.16,2.12),(1.80,2.12),(1.92,2.33),
                                        (1.65,2.72),(.34,2.72),(.16,2.55)]]
        emboss('Upper stiffener rebate',corners,.018,.057,'rubber')
        emboss('Upper stiffener face',[(side+(.96*(x-side)),2.41+.90*(y-2.41)) for x,y in corners],
               .051,.077,'accent')
        # Clamping heads and operating slots face aft, accessible with the leaf shut.
        for x,y in ((.29,.40),(1.65,.43),(1.68,1.17),(.30,2.29),(1.65,2.38)):
            k.rev('metal',[(0,0),(.035,0),(.035,.006),(.025,.013),(0,.013)],
                  skin(side*x,y,.077),normal,24)
            k.box('rubber',(.029,.006,.004),skin(side*x,y,.092),rot=orient,bevel=.002)
        for x in (.32,1.50):
            k.box('metalDark',(.22,.14,.084),skin(side*x,.185,.043),rot=orient,bevel=.018)
        k.rev('metal',[(0,0),(.055,0),(.055,1.20),(0,1.20)],skin(side*.31,.17,.089),(side,0,0),32)
    # Split structural vertical box-beam stiffeners framing a clean recessed horizontal nameplate transom
    # (y=1.40..2.00 stays 100% clear so HALCYON VII & registry markings read crisply without clipping!).
    for s in (-1, 1):
        for y0, y1 in ((.28, 1.32), (2.06, 2.66)):
            ym, yh = (y0 + y1) * .5, y1 - y0
            k.box('metalDark', (.13, yh, .072), skin(s*.76, ym, .036), rot=orient, bevel=.010)
            k.box('panelGrey', (.072, yh-.08, .022), skin(s*.76, ym, .074), rot=orient, bevel=.005)
            k.bolt(skin(s*.76, y0+.09, .086), normal, .013)
            k.bolt(skin(s*.76, y1-.09, .086), normal, .013)
    # Slim horizontal structural transom framing bars above and below the HALCYON VII nameplate band.
    for hy in (1.36, 2.02):
        k.box('metalDark', (3.34, .048, .042), skin(0, hy, .046), rot=orient, bevel=.006)
        k.box('panelGrey', (3.18, .022, .018), skin(0, hy, .068), rot=orient, bevel=.003)
    # Recessed industrial micro-chevron warning threshold along the bottom ramp skirt.
    k.box('rubber', (3.72, .11, .035), skin(0, .14, .038), rot=orient, bevel=.006)
    for ci in range(16):
        cx_c = -1.65 + ci * .22
        k.box('paintYellow', (.085, .068, .014), skin(cx_c, .14, .060), rot=orient, bevel=.002)
    # Centerline lower twin structural latch beams & heavy rubber bumper pads (below the transom).
    for x in (-.095, .095):
        k.box('metalDark', (.058, .82, .064), skin(x, .86, .042), rot=orient, bevel=.008)
    for x in (-1.18, 1.18):
        k.box('rubber', (.44, .095, .082), skin(x, .085, .058), rot=orient, bevel=.012)
    # Externally accessible airlock release + illuminated status keypad bezel (human-scale cue!).
    pos=skin(-1.42,1.68,.050)
    k.box('metalDark',(.46,.34,.058),pos,rot=orient,bevel=.014)
    k.box('panelGrey',(.40,.28,.024),pos+normal*.022,rot=orient,bevel=.006)
    k.box('paintYellow',(.22,.038,.056),pos-Vector((.06,0,0))+up*.042+normal*.045,rot=orient,bevel=.008)
    # Illuminated status keypad & green pressurized indicator right beside the pull handle.
    k.box('panelDark',(.12,.14,.024),pos+Vector((.11,0,0))+up*.02+normal*.036,rot=orient,bevel=.004)
    k.box('btnGreen',(.032,.018,.010),pos+Vector((.11,0,0))+up*.068+normal*.050,rot=orient,bevel=.002)
    for kr in range(3):
        for kc in range(3):
            k.box('panelGrey',(.018,.018,.008),pos+Vector((.082+kc*.028,0,0))+up*(.032-kr*.026)+normal*.050,rot=orient,bevel=.001)
    k.label('MANUAL RELEASE',.024,pos-up*.078+normal*.040,(1,0,0),up,'decalLight')
    k.label('BAY 01  /  18.4T',.052,skin(1.24,2.44,.088),(1,0,0),up,'decalLight')
    k.label('PRESSURIZED',.044,skin(-1.24,2.44,.088),(1,0,0),up,'decalLight')


def pedestal_controls(k):
    for s in (-1,1):
        x=s*.95
        # A screwed cover plate bounds each control bank; its lips contain the
        # throttle and selector bases, leaving travel space on the centre side.
        z=-7.52
        k.box('metalDark',(.54,.044,.58),(x,1.842,z),bevel=.010)
        k.box('panelDark',(.50,.022,.54),(x,1.870,z),bevel=.007)
        for dx in (-.216,.216):
            for dz in (-.232,.232):
                k.bolt((x+dx,1.884,z+dz),(0,1,0),.011)
        # Padded wrist rest at the aft end of each console top.
        k.box('cushion',(.48,.038,.18),(x,1.862,-7.14),bevel=.014)
        if s>0:
            # Survey range selector dial with graduated index marks.
            k.rev('metal',[(.075,0),(.081,0),(.081,.017),(.063,.020)],(x+.04,1.884,z+.06),(0,1,0),48)
            k.rev('rubber',[(.058,.008),(.062,.015),(.062,.063),(.055,.073),(0,.073)],
                  (x+.04,1.884,z+.06),(0,1,0),40)
            k.box('decalLight',(.009,.003,.034),(x+.04,1.958,z+.030),bevel=.002)
            for n in range(11):
                a=math.radians(-120+n*24)
                dx,dz=math.sin(a)*.099,-math.cos(a)*.099
                k.rev('decalLight',[(0,0),(.005,0),(.005,.003),(0,.003)],
                      (x+.04+dx,1.884,z+.06+dz),(0,1,0),10)
            k.label('SURVEY RANGE',.020,(x+.04,1.884,z+.19),(1,0,0),(0,0,-1),'decalLight')
            # Landing gear lever with wheel-shaped knob and three green down-lock indicators.
            gx, gz = x - .14, z - .10
            k.box('metalDark',(.075,.038,.16),(gx,1.892,gz),bevel=.006)
            k.box('rubber',(.024,.012,.12),(gx,1.910,gz),bevel=.003)
            k.tube('metal',[(gx,1.90,gz),(gx,1.975,gz-.025)],.010,12)
            k.rev('metal',[(0,0),(.028,0),(.028,.024),(0,.024)],(gx-.012,1.982,gz-.028),(1,0,0),24)
            k.rev('rubber',[(.026,.004),(.032,.007),(.032,.017),(.026,.020)],(gx-.012,1.982,gz-.028),(1,0,0),24)
            for gi in range(3):
                k.box('btnGreen',(.016,.010,.016),(gx-.025+gi*.025,1.888,gz+.10),bevel=.002)
            k.label('GEAR',.018,(gx,1.884,gz+.135),(1,0,0),(0,0,-1),'decalLight')
            # Compact MFK numeric keypad inboard-forward.
            for r in range(3):
                for c_i in range(4):
                    k.box('panelGrey' if (r+c_i)%3 else 'btnWhite',(.026,.010,.024),
                          (x+.01+c_i*.036,1.885,z-.18+r*.034),bevel=.003)
        else:
            # Slotted mechanical throttle quadrant housing the twin throttle levers at (-.75, 1.86, -7.53).
            qx, qz = -.75, -7.53
            # Three parallel cheeks leave two clean longitudinal travel slots at qx +- .046.
            for bx, bw in ((qx-.102,.048),(qx,.046),(qx+.102,.048)):
                k.box('metalDark',(bw,.064,.38),(bx,1.902,qz),bevel=.008)
                k.box('panelGrey',(bw-.012,.012,.34),(bx,1.936,qz),bevel=.003)
            for sx in (-.046,.046):
                k.box('rubber',(.040,.018,.34),(qx+sx,1.884,qz),bevel=.004)
            # Detent gate ticks and friction tension wheel on the outboard quadrant cheek.
            for di in range(6):
                k.box('decalLight',(.014,.004,.006),(qx-.102,1.943,qz-.12+di*.048),bevel=.001)
            k.rev('metalDark',[(0,0),(.044,0),(.046,.024),(.038,.030),(0,.030)],(qx-.126,1.906,qz),(-1,0,0),28)
            k.rev('heat',[(0,.024),(.022,.024),(.022,.034),(0,.034)],(qx-.126,1.906,qz),(-1,0,0),20)
            k.label('THRUST',.019,(qx,1.884,qz+.22),(1,0,0),(0,0,-1),'decalLight')
            # Guarded power bus toggles & circuit breaker array outboard of the throttle quadrant.
            for dz,tag in ((-.10,'BUS A'),(.06,'BUS B')):
                bx = x - .11
                k.rev('metal',[(0,0),(.018,0),(.020,.012),(.012,.015)],(bx,1.883,z+dz),(0,1,0),18)
                k.tube('metal',[(bx,1.894,z+dz),(bx,1.948,z+dz-.012)],.007,12)
                k.tube('metalDark',[(bx-.028,1.88,z+dz+.034),(bx-.028,1.958,z+dz+.018),
                                    (bx-.028,1.958,z+dz-.032),(bx-.028,1.88,z+dz-.042)],.006,10)
                k.label(tag,.014,(bx,1.885,z+dz+.054),(1,0,0),(0,0,-1),'decalLight')
            for bi in range(4):
                k.rev('metalDark',[(0,0),(.013,0),(.013,.016),(0,.016)],(x-.11,1.884,z+.16+bi*.032),(0,1,0),12)
        # Toe kick terminates the pedestal in a bolted flange on the raised deck.
        k.box('trim',(.62,.082,1.61),(x,1.099,-7.91),bevel=.014)
