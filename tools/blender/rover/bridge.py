"""Fitted flight instruments, sealed switch packs and the rover's field yoke."""
from form import *
from plating import shade

def rimbox(name,w,h,r,y,depth,wall,m,x=0,z=0):
    def pts(w,h,r):return [(x+u,y,z+v) for u,v in rect(w,h,r)]
    frame(name,pts(w,h,r),pts(w-2*wall,h-2*wall,max(.001,r-wall)),(0,depth,0),m,min(.0018,depth*.23,wall*.25))

def display():
    # The internal screen axes read to the right for the seated pilot, facing -Y.
    with group('Geology station',(.457,-1.572,1.676),(.285,0,.052)):
        outline=[(-.343,-.071),(-.317,-.141),(.321,-.141),(.343,-.071),(.338,.122),(.311,.15),(-.311,.15),(-.338,.122)]
        loft('Binnacle | integrated hood',[[(x*k,y,z*k) for x,z in outline] for k,y in ((.8,-.211),(.993,-.06),(1,.014))],'leather',.012)
        for j in SIDES:
            side('Sun shade',j,.33,[(-.07,.11),(.063,.082),(.101,.144),(-.116,.162)],.014,'onyx',.004)
        # Tapered visor returns to the moulded dash.
        for j in SIDES:
            box('Visor support',(j*.307,-.021,.127),(.022,.195,.041),'iron',.007,(-.05,0,0))
        deck('Visor core',.142,[(-.336,-.128),(.336,-.128),(.346,.052),(.312,.098),(-.312,.098),(-.346,.052)],.017,'leather',.005)
        wire('Visor seam',[(x,y,.159) for x,y in [(-.33,.047),(-.3,.085),(.3,.085),(.33,.047)]],.00095,'stitch')
        box('Shade | lip',(0,.097,.149),(.619,.009,.013),'rubber',.004)
        box('Shock gasket',(0,.012,0),(.66,.043,.272),'rubber',.019)
        box('Die cast support',(0,.031,0),(.65,.022,.265),'iron',.01)
        rimbox('Cover fillet',.64,.253,.016,.042,.005,.0035,'nickel')
        rimbox('Glazing rebate',.517,.205,.011,.04,.012,.008,'onyx',z=.014)
        box('OLED | laminated face',(0,.043,.014),(.502,.006,.192),'filter',.002)
        import auxiliary
        auxiliary.survey()

def yoke():
    """The column comes out from under the instruments and ends where a driver sitting back has the yoke before the
    chest, with bent elbows and well clear of the knees."""
    a = V((-.477, -1.660, 1.506)); b = V((-.477, -1.100, 1.812))
    v = (b-a).normalized(); n = X.cross(v).normalized()
    if n.z < 0: n = -n
    # a cowl in two shells, screwed together from below, that the column runs in
    rings = [(0, .064, .056), (.090, .064, .056), (.300, .058, .051), (.440, .050, .045), (.462, .045, .040), (.468, .036, .032)]
    for k in SIDES:
        rows = []
        for t, w, h in rings:
            row = []
            for i in range(17):
                q = pi*i/16
                row.append(a+v*t+X*(w*abs(cos(q))**.62*(1 if cos(q) >= 0 else -1))+n*k*(.0011+h*sin(q)**.62))
            rows.append(row)
        shade(loft('Column | cowl', rows, 'case', .0022), .6)
    rows = [[a+v*t+X*((w-.0030)*cos(tau*i/28))+n*((h-.010)*sin(tau*i/28)) for i in range(28)] for t, w, h in rings]
    loft('Column | seam', rows, 'seal')
    for t in (.17, .38):
        for x in SIDES:
            c = a+v*t+X*(x*.026)-n*(.0515 if t < .3 else .0462)
            disc('Column | screw', c, -n, .0052, .003, 'nickel', .0008)
    # where it leaves the dash
    rows = [[a+v*t+X*((.064+g)*cos(tau*i/32))+n*((.056+g)*sin(tau*i/32)) for i in range(32)] for t, g in ((.050, .004), (.052, .016), (.078, .018), (.094, .010), (.097, .001))]
    loft('Column | gaiter', rows, 'rubber')
    cyl('Column | slider', a+v*.44, b, .0300, 'alloy', .002)
    for d, r, w, m in ((.128, .0385, .012, 'ink'), (.110, .0355, .006, 'nickel')):
        disc('Column | ring', b-v*d, v, r, w, m, .002)
    # lamps and washer to one side, the drive's hold to the other: stalks a finger reaches from the grips
    for s in SIDES:
        root = a+v*.405+X*(s*.046)+n*.010
        tip = root+X*(s*.074)+n*.016+v*.012
        d = (tip-root).normalized()
        disc('Stalk | boot', root+d*.004, d, .0130, .016, 'rubber', .004)
        cyl('Stalk | arm', root, tip, .0056, 'ink', .001)
        cyl('Stalk | grip', tip-d*.030, tip+d*.010, .0098, 'panel', .0035)
        disc('Stalk | collar', tip-d*.032, d, .0090, .004, 'nickel', .0008)
    # the lever underneath that frees reach and tilt
    pin = a+v*.300-n*.050
    grip = pin-n*.020+v*.080-X*.012
    cyl('Reach lever | arm', pin, grip, .0062, 'nickel', .001)
    cyl('Reach lever | grip', grip, grip+(grip-pin).normalized()*.040, .0100, 'rubber', .004)
    for r, d, w, m in ((.046, .050, .016, 'ink'), (.040, .036, .010, 'nickel')):
        disc('Tilt collar', b-v*d, v, r, w, m, .003)
    with moving('yoke', b, (.487, 0, 0)):
        import yoke as hand
        hand.assembly()

def console():
    side('Tunnel',1,-.116,[(-1.644,1.505),(-1.383,1.392),(-1.179,1.31),(-.49,1.31),(-.414,1.23),(-.414,.966),(-1.66,.966)],.232,'leather',.027)
    box('Panel | recess',(0,-.96,1.305),(.228,.54,.026),'iron',.01)
    for s in SIDES:
        box('Hand brace',(s*.115,-.967,1.28),(.018,.582,.066),'nickel',.008)
        for y in (-1.203,-.73):screw((s*.092,y,1.32),Z,.006)
    with group('Selector barrel',(0,-.866,1.318)):
        for z,r,h,m in ((0,.074,.008,'void'),(.006,.069,.009,'nickel'),(.013,.065,.009,'onyx'),(.021,.055,.024,'alloy'),(.041,.052,.022,'iron'),(.051,.046,.006,'leather')):
            disc('Mode dial',(0,0,z),Z,r,h,m,.002)
        for i in range(24):
            a=pi*i/12
            box('Rotary knurl',(.054*sin(a),.054*cos(a),.028),(.007,.006,.02),'onyx',.001,(0,0,-a))
        text3('MODE',(0,0,.055),-X,-Y,.012,'chalk')
        for k,t in enumerate(('LO','SAND','ICE','ROCK','HI')):
            a=rad((k-2)*32)
            text3(t,(-.089*sin(a),-.089*cos(a),.003),-X,-Y,.009,'chalk')
        box('Detent',(0,-.04,.055),(.005,.009,.002),'sun',.0005)
    for j,t in enumerate(('P','R','N','D')):
        x=(1.5-j)*.047
        box('Direction interlock',(x,-1.152,1.326),(.043,.061,.024),'onyx',.005)
        text3(t,(x,-1.151,1.339),-X,-Y,.016,'day' if not j else 'chalk')
        box('Drive status',(x,-1.177,1.338),(.019,.003,.001),'amber' if not j else 'nickel',0)
    for j,t in enumerate(('DIFF','CRAWL','LIFT')):
        x=(1-j)*.062
        box('Gate',(x,-1.039,1.323),(.049,.064,.019),'rubber',.004)
        box('Rocker',(x,-1.043,1.337),(.033,.045,.015),'clay' if j==2 else 'iron',.004,(-.22,0,0))
        text3(t,(x,-1.087,1.32),-X,-Y,.008,'chalk')
        for k in range(4):box('Ridges',(x,-1.058+k*.005,1.349-k*.0011),(.029,.002,.003),'nickel',.0006)
    with group('Breaker pack',(0,-1.371,1.396),(-.411,0,0)):
        box('Switch bracket',(0,0,0),(.239,.289,.047),'iron',.01)
        box('Switch plate',(0,0,.023),(.226,.266,.009),'ink',.004)
        for x in (-.097,.097):
            for y in (-.116,.116):screw((x,y,.028),Z,.005)
        for j,t in enumerate(('SUSP','COM','CAB','PWR','WINCH','VENT','HOLD','AUX')):
            x=(1.5-j%4)*.048;y=(j//4-.5)*.11
            text3(t,(x,y-.033,.029),-X,-Y,.008,'chalk')
            disc('Bakelite pot',(x,y,.03),Z,.016,.009,'void',.002)
            disc('Jam nut',(x,y,.037),Z,.012,.008,'nickel',.001,6)
            cyl('Toggle',(x,y,.038),(x,y+.011,.061),.004,'edge',.001,12,.006)
            cyl('Toggle tip',(x,y+.008,.055),(x,y+.014,.067),.006,'sun' if j in (3,4) else 'nickel',.002)
            box('Switch status',(x,y+.031,.028),(.014,.004,.002),'ice' if j in (0,1,2,3,6) else 'nickel',.0007)
        for k in range(3):
            x=(k-1)*.095
            roundline('Switch guard',[(x,-.101,.023),(x,-.095,.071),(x,.086,.071),(x,.101,.023)],.003,'alloy',.024)
    box('Arm pad',(0,-.575,1.325),(.232,.28,.072),'leather',.033)
def pedals(s):
    for t in SIDES:
        with group('Pedal',(s*.475+.115*t,-1.456,1.11),(.427,0,0)):
            box('Heel support',(0,-.07,0),(.072,.129,.15),'iron',.016)
            box('Tread pad',(0,0,0),(.151 if t>0 else .094,.028,.17),'nickel',.013)
            for u in (-1,1):
                for d in SIDES:screw((u*(.064 if t>0 else .036),.015,d*.073),Y,.005,'iron')
            for k in range(7):
                box('Sipe',(0,.016,(k-3)*.02),(.125 if t>0 else .082,.012,.011),'rubber',.004)

def footrest():
    with group('Observer footrest',(.481,-1.481,1.091),(.57,0,0)):
        box('Brace weldment',(0,-.074,.02),(.404,.134,.173),'iron',.016)
        box('Foot brace',(0,0,.01),(.511,.034,.206),'nickel',.012)
        box('Isolation mat',(0,.016,.01),(.467,.019,.184),'rubber',.007)
        for k in range(10):
            box('Tread strip',(0,.029,.012+(k-4.5)*.017),(.425,.009,.007),'onyx',.002)
        for i in SIDES:
            for j in SIDES:screw((.245*i,.016,.01+.083*j),Y,.006)

def extinguisher():
    turn('Bottle',(0,0,0),Z,[(0,.012),(.007,.042),(.019,.052),(.033,.055),(.273,.055),(.291,.052),(.301,.045),(.313,.021),(.323,.018),(.323,.011)],'red',48)
    disc('Rubber boot',(0,0,.017),Z,.058,.031,'rubber',.007)
    for z in (.066,.24):
        box('Wall mount',(0,.084,z),(.095,.12,.043),'iron',.007)
        ring('Bracket seat',(0,0,z),Z,.055,.006,'rubber',40)
        turn('Quick clamp',(0,0,z),Z,[(-.011,.053),(-.011,.058),(.011,.058),(.011,.053)],'alloy',48)
        box('Release clip',(-.053,-.021,z),(.014,.039,.028),'ink',.004)
        screw((-.061,-.023,z),-X,.005)
    box('Bottle label',(-.054,0,.157),(.004,.054,.116),'salt',.001)
    flank(-1,'FIRE',.057,0,.19,.012,'print')
    flank(-1,'PULL',.057,0,.113,.008,'red')
    box('Field label',(-.056,0,.167),(.001,.047,.015),'print',0)
    flank(-1,'FK  5-1-12',.0571,0,.167,.0063,'chalk')
    for n,tx in enumerate(('1   PULL  PIN','2   AIM  LOW','3   SQUEEZE','4   SWEEP')):
        flank(-1,tx,.05665,0,.152-n*.008,.0052,'print')
    for z,r,h,m in ((.319,.024,.016,'brass'),(.335,.019,.027,'nickel'),(.358,.014,.025,'brass')):disc('Valve',(0,0,z),Z,r,h,m,.002,8)
    box('Release lever',(0,.034,.372),(.027,.113,.015),'ink',.003,(.167,0,0))
    box('Release lever',(0,.034,.348),(.023,.107,.013),'iron',.003,(-.185,0,0))
    ring('Safety pin',(-.02,.024,.361),X,.019,.002,'warn',20)
    disc('Pressure dial',(-.027,0,.342),X,.022,.03,'nickel',.002)
    disc('Scale',(-.044,0,.342),X,.017,.007,'chalk',.001)
    ring('Pressure dial rim',(-.048,0,.342),X,.017,.002,'alloy',36)
    for i in range(-9,10):
        theta=.221*i
        box('Pressure indication',(-.0477,.013*sin(theta),.342+.013*cos(theta)),(.001,.0017,.004),'red' if abs(i)>6 else 'iron',0,(-theta,0,0))
    box('Gauge hand',(-.0483,-.003,.345),(.0016,.0019,.019),'red',.0004,(.43,0,0))
    disc('Gauge pin',(-.049,0,.342),X,.003,.004,'iron',.0006,16)
    roundline('Hose',[(0,0,.336),(0,-.077,.335),(0,-.083,.277),(0,-.07,.15)],.008,'rubber',.039)
    cyl('Discharge horn',(0,-.07,.156),(0,-.07,.062),.012,'onyx',.003,24,.023)
