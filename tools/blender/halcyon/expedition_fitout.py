"""Fitted cabin, flight station and exterior hardware. All coordinates in game metres."""
import math
from mathutils import Matrix, Vector

from . import cockpit
from .interior import Kit, crate, portal_frame, sewn_pad

def pitch(degrees):
    return Matrix.Rotation(math.radians(degrees), 3, 'X')

def yaw(degrees):
    return Matrix.Rotation(math.radians(degrees), 3, 'Y')

def flight_deck(k):
    # The central instrument cassette has a yoke at each end and a cross tube
    # tying both bearings to the console legs. The side devices stay on the arms.
    # Rudder pedal assembly with floor hinge clevises, pushrods and hydraulic dampers.
    k.box('metalDark',(.92,.024,.64),(0,1.055,-8.15),bevel=.008,name='pedal-floorplate')
    for i in range(6):
        k.box('metal',(.84,.010,.022),(0,1.068,-7.90-i*.095),bevel=.003)
    for s in (-1, 1):
        px = s * .25
        k.box('rubber',(.26,.042,.40),(px,1.18,-8.10),rot=pitch(-26),bevel=.012,name='rudder-pedal')
        k.box('metalDark',(.29,.024,.43),(px,1.16,-8.11),rot=pitch(-26),bevel=.008)
        for h in range(5):
            k.box('metal',(.215,.012,.016),(px,1.19+.026*h,-8.24+.056*h),bevel=.003,name='tread')
        # Heel hinge block on deck, pushrod into the nose rack and parallel damper tube.
        k.box('metalDark',(.14,.085,.12),(px,1.095,-7.92),bevel=.010)
        k.rev('heat',[(0,0),(.016,0),(.016,.18),(0,.18)],(px-.09,1.095,-7.92),(1,0,0),16)
        k.tube('metal',[(px,1.19,-8.15),(px,1.16,-8.72)],.018,12)
        k.tube('metalDark',[(px+s*.07,1.24,-8.20),(px+s*.07,1.21,-8.52)],.024,14)
        k.tube('chrome',[(px+s*.07,1.21,-8.50),(px+s*.07,1.19,-8.75)],.013,12)
    k.begin('flight-cassette',(0,2.04,-8.95))
    tilt=pitch(-22)
    c=Vector((0,2.072,-8.95))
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
    # Liners have a hard sill, a window reveal and removable overhead panels.
    for y in [-2.9,-1.45,0,1.45,2.90,4.35]:
        for s in (-1,1):
            x=s*3.29
            k.box('panelWhite',(.12,.74,1.39),(x,.42,y+.65),bevel=.024)
            k.box('metalDark',(.24,.095,1.42),(s*3.23,.83,y+.65),bevel=.018)
            k.box('panelGrey',(.38,.13,1.40),(s*2.78,2.84,y+.65),bevel=.022)
        k.box('panelWhite',(4.91,.12,1.39),(0,2.98,y+.65),bevel=.024)
        from . import bake as _bake
        sconce = k.box('panelGrey',(.47,.08,1.24),(1.61,2.882,y+.65),bevel=.016)
        _bake.refine(sconce, max_edge=0.075, passes=4)
        k.box('lampWarm',(.033,.022,.92),(1.39,2.832,y+.65),bevel=.005)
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
        k.box('lampStrip',(.11,.026,.90),(0,2.817,z),bevel=.005)
        for s in (-1,1):
            k.box('deckMat',(.78,.016,1.24),(s*1.10,.012,z),bevel=.006)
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
    # Bedside latch clips and articulated reading lamp positioned cleanly below the framed atlas.
    for y in (.31,.51):
        k.box('metalDark',(.08,.024,.20),(-1.825,y,-.29),bevel=.008)
    # Wall baseplate for the reading lamp stays static; lamp head toggles under bunk-lamp-0.
    k.box('metalDark',(.11,.13,.026),(-1.94,1.05,-1.832),bevel=.007)
    k.tube('metal',[(-1.94,1.05,-1.82),(-1.94,1.05,-1.74),(-1.94,1.00,-1.71)],.011,12)
    k.begin('bunk-lamp-0',(-1.94,1.00,-1.71))
    k.box('metalDark',(.22,.056,.078),(-1.94,1.00,-1.71),bevel=.010)
    k.box('lampWarm',(.19,.020,.056),(-1.94,.972,-1.71),bevel=.005)
    k.end()

