"""Central equipment rack and the second crew member's topographic display.
The display graphics are modelled stills in the illuminated plane, behind the glass.
"""
from instruments import *

def survey():
    surround('Survey | screen seal',0,14,46,502,192,6,3,5,'seal',.4)
    screen('survey',0,14,47,498,188)
    for k,t in enumerate(('ZOOM −','ZOOM +','TRACE','MARK','STOW','HOME','CHART','SCAN')):
        u=(k-3.5)*59.37
        pane('Survey | seal',u,-103,42,55,21,5,4,'potting',1)
        pane('Survey | softkey',u,-103,45,51,17,4.1,9,'press',1.46)
        letter(t,u,-103,54.29,7.6 if len(t)<6 else 6.8,'inked',500,1.03)
    for s in SIDES:
        for j in SIDES:fastener(s*303,j*110,43,4.09)
        with group('Survey | gain',p(285*s,-70,43)):
            knob(17,'DIM' if s<0 else 'RNG',s*32)
        for k,t in enumerate(('LIDAR','VIS','RAD','IR') if s<0 else ('SYS','NAV','AUX','MAP')):
            u=s*285;v=75-k*33
            pane('Survey | seal',u,v,42,47,28,5,4,'potting',1.1)
            pane('Survey | key',u,v,45,42,24,4,10.5,'press',1.7)
            letter(t,u+1,v,55.8,8.4,'inked',500)
            block('Witness',u-16,v,55.6,2,11,.66,'indicator' if k==(0 if s<0 else 1) else 'case',.23)
    letter('HX   /   8',-272,-109,43,6.42,'inked')

def knob(r,label,angle):
    badge('Encoder | isolator',0,0,1.4,r*1.221,5,'potting',.98)
    badge('Encoder | shoulder',0,0,4,r*1.085,5,'plate',.84)
    badge('Encoder | barrel',0,0,14,r,19,'knob',1.39)
    for j in range(24):
        a=tau*j/24
        block('Encoder | knurl',r*sin(a),r*cos(a),14,2.1,2.33,14,'magnesium',.51,math.degrees(a))
    badge('Encoder | insert',0,0,23,r*.924,4.17,'crown',.753)
    bead('Encoder | trim',24.72,r*.91,.517,'machined')
    a=rad(angle)
    block('Encoder | pointer',.72*r*sin(a),.72*r*cos(a),25.31,1.62,6.98,.65,'inked',.22,angle)
    letter(label,0,-.7,25.39,5.46,'inked')
    for j in range(-8,9):
        a=rad(j*16)
        block('Index',1.44*r*sin(a),1.44*r*cos(a),1,1.07,5 if j%4==0 else 2.45,.81,'inked',.27,16*j)

def stack():
    with group('Radio',(0,-1.533,1.589),(.219,0,0)):
        pane('Rack',0,0,-142,222,284,14,166,'case',3)
        pane('Rack | floated face',0,-2,23,216,268,12,4,'magnesium',1.2)
        pane('Baseband',0,51,26.8,203,129,10,7,'charcoal',1.59)
        screen('radio',0,70,36,182,65)
        surround('Baseband | bezel',0,70,34,189,72,8,4,5.9,'seal',.78)
        for t in SIDES:
            fastener(94*t,-119,27,3.54)
            fastener(96*t,123,27,3.54)
            with group('Audio channel',p(t*61,-64,27.2)):
                knob(22,'VOL' if t<0 else 'SQL',-32 if t<0 else 48)
        for j,t in enumerate(('1','2','3','4','SCAN','MEM')):
            u=(j-2.5)*31.4
            pane('Radio | key',u,11,33.27,26.5,23,4,8,'press',1.23)
            letter(t,u,12.6,41.72,9.4 if j<=3 else 7.4,'inked',500)
            block('Memory lamp',u,3.9,41.54,10,1.17,.73,'indicator' if j==1 else 'plate',.22)
        letter('VOX',0,-32,27.39,5.86,'inked')
        pane('Intercom level',0,-65,26.9,26,52,5,3.1,'potting',.56)
        for k in range(8):
            block('VOX lamp',0,-44.3-5.8*k,30.23,17,3.27,1.33,'press' if k<5 else 'aqua',.44)
        letter('INTERCOM',0,-114,27.63,7.22,'inked',600,1.36)
        for t in SIDES:
            for j in range(3):pane('Port',62*t,-110-j*5.7,26.84,33,3.44,1.57,.96,'charcoal',.25)
    with group('Cabin monitor',(0,-1.632,1.747)):
        pane('Thermal enclosure',0,2,-93,192,64,15,186,'case',5)
        pane('Camera | fillet',0,2,91,178,51,11,7,'plate',1.45)
        pane('Blackout lens',0,2,97,174,47,10,3,'charcoal',1.1)
        for j in SIDES:
            with group('Stereo pair',p(j*49,2,100)):
                badge('Tracking camera',0,0,1.4,18,6,'magnesium',1.22)
                bead('Camera | retainer',4.5,15.2,.7,'machined')
                badge('Shroud',0,0,4.27,14,1.65,'potting',.67)
                bead('Camera | baffle',5.49,11,.6,'crown')
                badge('Sensor',0,0,5.25,8.65,2.1,'lens',.76)
                bead('Camera | witness',6.42,5.79,.537,'quartz')
            fastener(j*77,2,100.1,2.38)
            badge('Pilot telltale',j*10,3,101,2.24,2.15,'aqua' if j>0 else 'plate',.67)
        letter('DMS',0,-11,100.53,4.56,'inked',500,1.34)

def overhead():
    with group('Overhead lights',(0,-1.242,2.322),(-pi/2,0,0)):
        pane('Circuit | moulding',0,0,-8,380,155,12,14,'magnesium',3.3)
        pane('Circuit | isolator',0,0,5,371,145,10,5,'potting',2)
        pane('Circuit | fascia',0,0,9,366,140,10,3,'case',1.3)
        for s in SIDES:
            for t in SIDES:fastener(s*169,56*t,12.8,3.6)
        for j,t in enumerate(('CAB','STEP','FLOOD','BEAM','FOG','AUX','SOS')):
            u=(j-3)*48.1
            letter(t,u,42,12.31,7.22,'inked')
            pane('Circuit | seat',u,0,11,40,58,8,8,'charcoal',1.91)
            with group('Rocker',p(u,0,19),(.201 if j in (0,3) else -.23,0,0)):
                m='enamel' if j==6 else 'press'
                pane('Rocker | face',0,0,-8,33,51,5,17,m,2.33)
                for k in range(3):block('Rocker | ribs',0,8+k*5,9.21,21,2.21,2.33,m,.83)
                letter(t,0,-8,9.4,5.68,'inked')
                block('Switch | telltale',0,-18,9.54,16,2.91,1.52,'aqua' if j in (0,3) else 'magnesium',.36)
            for k in (-19,19):
                roundline('Guard rail',[p(u+k,v,d) for v,d in [(-34,10),(-27,39),(26,39),(34,10)]],.00211,'plate',.007)
            block('Overhead indicator',u,-45,12.54,22,4.78,1.65,'pips' if j in (0,3) else 'seal',.55)

