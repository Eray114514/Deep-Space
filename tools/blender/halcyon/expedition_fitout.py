"""Fitted cabin, flight station and exterior hardware. All coordinates in game metres."""
import math
from mathutils import Matrix, Vector

from . import cockpit, habitation
from .interior import Kit, crate, portal_frame, sewn_pad

def pitch(degrees):
    return Matrix.Rotation(math.radians(degrees), 3, 'X')

def yaw(degrees):
    return Matrix.Rotation(math.radians(degrees), 3, 'Y')

def flight_deck(k):
    # The central instrument cassette has a yoke at each end and a cross tube
    # tying both bearings to the console legs. The side devices stay on the arms.
    # Top-hung aerospace rudder pedal mechanism: torque tube bolted across the lower
    # console frame, twin cast swing arms, stirrup foot plates and hydraulic dampers.
    k.box('metalDark',(.98,.020,.72),(0,1.052,-8.36),bevel=.006,name='pedal-heelplate')
    for s in (-1, 1):
        # Recessed rubber heel rest pads bolted to the floor plate.
        k.box('rubber',(.34,.014,.32),(s*.25,1.064,-8.24),bevel=.005)
        for ri in range(4):
            k.box('metal',(.28,.008,.014),(s*.25,1.072,-8.13-ri*.072),bevel=.002)
    # Crosswise rudder torque tube spanning between the two instrument-pedestal cheeks at y=1.42, z=-8.88.
    k.rev('metalDark',[(0,0),(.036,0),(.036,1.26),(0,1.26)],(-.63,1.42,-8.88),(1,0,0),24)
    k.rev('metal',[(0,0),(.022,0),(.022,1.32),(0,1.32)],(-.66,1.42,-8.88),(1,0,0),20)
    for bx in (-.54, 0.0, .54):
        k.box('panelGrey',(.075,.14,.14),(bx,1.42,-8.90),bevel=.010)
        k.bolt((bx,1.42,-8.825),(0,0,1),.012)
    # Central bellcrank gearbox and fore-aft linkage running back into the nose bulkhead.
    k.box('metalDark',(.18,.15,.22),(0,1.42,-8.96),bevel=.012)
    k.tube('chrome',[(0,1.42,-8.98),(0,1.42,-9.24)],.018,16)
    pedal_rot = pitch(-56)
    for s in (-1, 1):
        px = s * .25
        # Cast pivot collar on the torque tube + twin parallel swing arms reaching down to the stirrup.
        k.rev('metal',[(.036,0),(.050,.008),(.050,.14),(.036,.148)],(px-.07,1.42,-8.88),(1,0,0),24)
        for dx in (-.052,.052):
            k.tube('metalDark',[(px+dx,1.42,-8.88),(px+dx,1.34,-8.68),
                                (px+dx,1.23,-8.50)],.016,12)
        k.box('panelGrey',(.125,.055,.045),(px,1.31,-8.64),rot=pitch(24),bevel=.006)
        # Toe-brake hydraulic master cylinder linking the swing arm forward into the bulkhead boot.
        k.tube('metalDark',[(px,1.31,-8.65),(px,1.28,-8.88)],.020,14)
        k.tube('chrome',[(px,1.28,-8.86),(px,1.26,-9.12)],.011,12)
        k.rev('rubber',[(.028,0),(.034,.012),(.024,.035),(.016,.050)],(px,1.26,-9.10),(0,0,1),18)
        # Articulated stirrup pedal built purely in its own tilted local frame so all ribs stay flush.
        pc = Vector((px, 1.22, -8.46))
        ploc = lambda lx, ly, lz: pc + pedal_rot @ Vector((lx, ly, lz))
        # Rear cast-alloy carrier yoke + pivot pin.
        k.box('metalDark',(.18,.038,.095),ploc(0,-.024,-.04),rot=pedal_rot,bevel=.008)
        k.rev('heat',[(0,0),(.014,0),(.014,.16),(0,.16)],(px-.08,1.225,-8.50),(1,0,0),16)
        # Machined cast-aluminium footplate with side curb rails, flush non-slip rubber treads & heel lip.
        k.box('panelGrey',(.23,.022,.28),ploc(0,0,0),rot=pedal_rot,bevel=.007,name='rudder-pedal')
        k.box('rubber',(.19,.014,.23),ploc(0,.014,-.005),rot=pedal_rot,bevel=.004)
        for sx in (-.108,.108):
            k.box('metal',(.018,.026,.27),ploc(sx,.012,0),rot=pedal_rot,bevel=.004)
        for hi in range(5):
            k.box('metal',(.175,.010,.015),ploc(0,.022,-.084+hi*.042),rot=pedal_rot,bevel=.002,name='tread')
        # Lower heel cradle lip catching the pilot's boot heel.
        k.box('metalDark',(.23,.042,.024),ploc(0,.022,.135),rot=pedal_rot,bevel=.005)
        k.box('paintYellow',(.15,.008,.014),ploc(0,.024,-.115),rot=pedal_rot,bevel=.002)
    k.begin('flight-cassette',(0,2.04,-8.95))
    tilt=pitch(-22)
    c=Vector((0,1.906,-8.95))
    k.box('panelDark',(1.23,.50,.19),c-tilt@Vector((0,0,.11)),rot=tilt,bevel=.036,name='cast-instrument-body')
    cockpit.mfd(k,0,'attitude',c,tilt,.78,.32,.013)
    local = lambda x,y,z: c+tilt@Vector((x,y,z))
    normal = tilt@Vector((0,0,1))
    # Aerospace annunciator strip recessed along the upper cassette brow.
    k.box('metalDark',(.80,.038,.020),local(0,.208,.006),rot=tilt,bevel=.006)
    ann = ('btnAmber','panelGrey','btnGreen','panelGrey','panelGrey','btnWhite',
           'panelGrey','btnGreen','panelGrey','btnAmber','panelGrey','btnGreen')
    for idx, key in enumerate(ann):
        k.box(key,(.048,.022,.010),local(-.33+.060*idx,.208,.014),rot=tilt,bevel=.003)
    for s,labels in [(-1,('BARO','REF','DIM')), (1,('RANGE','MAP','SEL'))]:
        # Rear lugs wrap around the shaft while the bearing cheeks stay fixed.
        k.box('metalDark',(.073,.187,.226),(s*.584,2.040,-9.012),bevel=.020)
        k.rev('metal',[(0,0),(.075,0),(.074,.056),(.060,.068),(0,.068)],
              (s*.562,2.04,-8.95),(s,0,0),40)
        for j,label in enumerate(labels):
            y=.14-j*.126
            at=local(s*.495,y,.008)
            k.rev('metal',[(.023,0),(.037,0),(.037,.008),(.030,.012)],at,normal,40)
            k.rev('cap',[(.023,.006),(.028,.012),(.028,.039),(.024,.046),(0,.046)],at,normal,32)
            k.box('decalLight',(.004,.018,.002),local(s*.495,y+.010,.055),rot=tilt,bevel=0)
            k.label(label,.018,local(s*.495,y-.051,.003),(1,0,0),tilt@Vector((0,1,0)),'decalLight')
        for y in (-.205,.205):
            k.bolt(local(s*.574,y,0),normal,.012)
    k.box('panelGrey',(1.278,.042,.271),local(0,.260,-.099),bevel=.012,rot=tilt)
    k.box('cushion',(1.31,.037,.26),local(0,.287,-.101),bevel=.012,rot=tilt)
    k.label('ATTITUDE   /   FLIGHT DIRECTOR',.017,local(0,-.212,.002),
            (1,0,0),tilt@Vector((0,1,0)),'decalLight')
    k.end()
    for s,kind in [(-1,'systems'),(1,'nav')]:
        cx=s*.95
        # Crisp modular avionics pedestal replacing the old rounded plastic block.
        k.box('panelDark',(.58,.68,1.58),(cx,1.44,-7.91),bevel=.026,name='side-pedestal')
        k.box('metalDark',(.60,.055,1.60),(cx,1.81,-7.91),bevel=.012)
        k.box('panelGrey',(.55,.026,1.52),(cx,1.835,-7.91),bevel=.008)
        # Side access bay hatches with louvres and fasteners on the inboard face.
        inboard = cx - s * .292
        for zz in (-8.30, -7.52):
            k.box('panelGrey',(.018,.44,.64),(inboard,1.44,zz),bevel=.008)
            for dy in (-.17,.17):
                for dz in (-.27,.27):
                    k.bolt((inboard-s*.009,1.44+dy,zz+dz),(-s,0,0),.009)
            for li in range(5):
                k.box('metalDark',(.012,.014,.42),(inboard-s*.008,1.32+li*.042,zz),bevel=.003)
        face=yaw(-s*16)@pitch(-49)
        c=Vector((cx,1.96,-8.37))
        k.box('metalDark',(.54,.36,.15),c-face@Vector((0,0,.08)),bevel=.018,rot=face)
        k.box('panelGrey',(.57,.045,.18),c-face@Vector((0,-.17,.08)),bevel=.008,rot=face)
        cockpit.mfd(k,1 if s<0 else 2,kind,c,face,.43,.255,.018)
        for i in range(2):
            cockpit.switch_row(k,(cx,1.855,-7.96+i*.11),pitch(-90),6,seed=3+i,lit=.22)
        k.label('ENV  /  ELEC' if s<0 else 'NAV  /  SURVEY',.026,(cx,1.852,-8.08),(1,0,0),(0,0,-1),'decalLight')
    # Twin-lever throttle grip seated inside the slotted mechanical quadrant (built in pedestal_controls).
    tq=(-.75,1.86,-7.53)
    k.begin('throttle',tq)
    for dx in (-.046,.046):
        k.box('metal',(.016,.185,.034),(tq[0]+dx,1.955,tq[2]),rot=pitch(-18),bevel=.004)
    k.box('metalDark',(.13,.024,.024),(tq[0],2.005,tq[2]-.018),bevel=.005)
    k.box('rubber',(.18,.062,.078),(tq[0],2.042,tq[2]-.034),bevel=.018)
    k.box('metal',(.032,.018,.024),(tq[0]+.092,2.045,tq[2]-.034),bevel=.004)
    k.box('btnAmber',(.016,.014,.014),(tq[0]+.072,2.070,tq[2]-.046),bevel=.003)
    k.end()


def cabin(k):
    # Field bay fittings. The habitation deck is habitation.py and habitation_fitout.py.
    for i in range(7):
        z=5.98+i*1.35
        for s in (-1,1):
            x=s*2.74
            k.box('panelGrey',(.12,2.42,1.28),(x,1.25,z),bevel=.024)
            k.box('metalDark',(.10,.18,1.24),(s*2.65,.20,z),bevel=.018)
            for height in (1.92,2.06):
                k.tube('metal',[(s*2.60,height,z-.68),(s*2.60,height,z+.68)],.032,16)
            k.box('metalDark',(.12,.33,.085),(s*2.59,2.0,z-.58),bevel=.012)
        k.box('panelGrey',(4.75,.11,1.28),(0,2.89,z),bevel=.020)
        k.box('metalDark',(.34,.056,1.35),(0,2.812,z),bevel=.011,name='service-spine')
        k.box('metal',(.27,.036,1.10),(0,2.782,z),bevel=.009,name='lamp-tray')
        k.box('rubber',(.225,.014,1.02),(0,2.762,z),bevel=.006,name='diffuser-seat')
        for s in (-1,1):
            k.box('lampCool',(.044,.014,.87),(.055*s,2.752,z),bevel=.005,name='task-diffuser')
            k.box('metalDark',(2.18,.042,.054),(1.26*s,2.822,z+.645),bevel=.008,name='deck-rib')
            k.box('metalDark',(.265,.025,1.17),(1.57*s,2.819,z),bevel=.006,name='air-return')
            for j in range(5):
                k.box('metal',(.014,.019,1.065),((1.48+.045*j)*s,2.801,z),bevel=.004,name='air-vane')
    # Work lamps hang from the outboard duct on two short cantilevers.
    for s in (-1,1):
        x = 1.99*s
        for z in (6.32,8.26):
            k.box('metalDark',(.69,.09,.082),(s*2.235,2.46,z),bevel=.016,name='bench-arm')
            k.box('metal',(.13,.21,.067),(x,2.37,z),bevel=.01,name='bench-hanger')
        k.box('metalDark',(.29,.10,2.28),(x,2.262,7.29),bevel=.024,name='light-trough')
        k.box('metal',(.235,.012,2.18),(x,2.211,7.29),bevel=.004,name='reflector')
        k.box('lampCool',(.139,.013,1.96),(x,2.202,7.29),bevel=.004,name='bench-diffuser')
        for z in (6.32,8.26):
            k.box('crateOrange',(.296,.073,.047),(x,2.26,z),bevel=.009,name='captive-clip')
        habitation.lamp_strip((x,2.18,7.29),68,(.72,.90,1),.13,1.94)
        habitation.lamp_spot((s*.69,2.77,6.51),24,(1,.82,.59),77,.85,(s*.64,-.91,-.9),.09)
        for z in (7.36,9.82,12.58):
            k.box('metalDark',(.136,.102,.63),(s*1.41,.054,z),bevel=.014,name='sill-guard')
            k.box('lampWarm',(.018,.021,.375),(s*1.342,.067,z),bevel=.004,name='aisle-guide')
            habitation.lamp_strip((s*1.32,.066,z),3.2,(1,.58,.32),.025,.34,(-s,-.28,0))
    # Recessed guide lights and threshold inlays lead from the pressure leaf to the lab.
    for side in (-1, 1):
        for z in (6.6, 8.6, 10.6, 12.6, 14.3):
            k.box('metalDark',(.13,.018,.44),(side*1.82,.017,z),bevel=.008)
            k.box('lampWarm',(.028,.009,.26),(side*1.82,.031,z),bevel=.003)
    # Recessed cargo deck L-track rails with anchor tie slots.
    for x in (-1.64,1.64):
        k.box('metalDark',(.12,.022,8.85),(x,.012,10.42),bevel=.005)
        k.box('metal',(.082,.028,8.81),(x,.018,10.42),bevel=.005)
        for ti in range(18):
            k.box('rubber',(.034,.010,.055),(x,.030,6.25+ti*.48),bevel=.002)
    portal_frame(k,5.43,.92,.012,2.36,.22,'metalDark',chamfer=.16,t=.09,lamp='lampWarm')
    k.label('FIELD LAB   /   02',.124,(1.98,2.15,5.658),(1,0,0),(0,1,0),'decalLight')
    for s in (-1,1):
        for i in range(2):
            crate(k,s*2.07,9.80+i*1.04,(.87,.61,.75),'crateOrange' if i==0 and s<0 else 'crateGrey')
    # Individual survey samples nest in a shock-mounted rack with locking collars on the port workbench.
    for i in range(4):
        z=6.69+i*.37
        k.rev('metalDark',[(0,0),(.148,0),(.148,.043),(.105,.066),(0,.066)],(-2.06,1.015,z),(0,1,0),28)
        k.rev('metal',[(.094,0),(.108,.028),(.102,.25),(.086,.28),(.086,.315),(0,.315)],(-2.06,1.062,z),(0,1,0),28)
        k.rev('metalDark',[(.106,.055),(.118,.060),(.118,.092),(.106,.098)],(-2.06,1.062,z),(0,1,0),24)
        k.rev('paintYellow',[(.094,0),(.098,.027),(.094,.037)],(-2.06,1.32,z),(0,1,0),24)
        k.box('metal',(.042,.024,.022),(-2.06,1.385,z),bevel=.004)
