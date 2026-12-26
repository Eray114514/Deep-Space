"""Yoke in the tilted control plane, in millimetres."""
from instruments import *

def spline(controls,steps=3):
    a=[V(k) if len(k)<5 else k for k in controls]
    out=[]
    for j in range(len(a)-1):
        for i in range(steps):
            t=i/steps
            out.append(tuple(.5*(2*b+(c-k)*t+(2*k-5*b+4*c-e)*t*t+(3*(b-c)+e-k)*t*t*t)
                for k,b,c,e in zip(a[max(j-1,0)],a[j],a[j+1],a[min(len(a)-1,j+2)])))
    return out+[a[-1]]

def grip(s):
    # The thumb wings flare at the upper end. The inner edge tucks under the control paddle.
    stations=[(138,-92,-5,9,12),(147,-90,-4,16,19),(163,-79,-1,20,23),
        (176,-56,2,22,25),(181,-28,6,21,24),(182,5,9.5,19,23.5),
        (182,29,11,20,24.1),(177,51,9,24,28.5),(169,66,8,24.7,28.7),
        (158,78,2,22.5,20.1),(151,83,-3,14,13),(149,85,-4,7,7),(147,85.7,-4,1.4,1.4)]
    path=spline(stations,3)
    def hand(i,a,off=0):
        i=min(len(path)-1.001,max(0,i));j=int(i);x,z,d,r,h=(a1+(b1-a1)*(i-j) for a1,b1 in zip(path[j],path[j+1]))
        # Sections normal to the tangent just at the top, then vertical broad palm.
        return p(s*(x+(r+off)*sin(a)),z,d+(h+off)*cos(a))
    loft('Glove | grip core',[[hand(j,i*tau/20) for i in range(20)] for j in range(len(path))],'leather',0,True)
    for k in (-1,1):
        wire('Leather welt',[hand(i,.682*k,.24) for i in range(3,28)],.00093,'wheel')
        for i in range(5,55):
            a=hand(i/2,.527*k,.48).lerp(hand(i/2+.5,.527*k,.48),0);b=hand((i+1)/2,.527*k,.48)
            wire('Hand stitch',[a.lerp(b,t) for t in (.055,.725)],.00053,'stitch',res=2)
    # Front and rear halves meet around a cast torque skeleton.
    q=[(11,-71),(54,-103),(121,-109),(147,-101),(169,-78),(174,-49),
        (148,-71),(123,-83),(61,-77),(32,-49),(31,-34),(11,-27)]
    plaque('Centre fork',[(x*s,z) for x,z in q],-16,26,'magnesium',3.3)
    q=[(16,-69),(56,-98),(119,-104),(146,-97),(161,-80),(143,-90),(124,-92),(57,-85),(31,-60)]
    plaque('Spoke | milled facet',[(x*s,z) for x,z in q],8,3.8,'plate',.84)
    q=[(54,-95),(120,-101),(141,-95),(124,-90),(58,-83)]
    plaque('Spoke | cut carbon',[(x*s,z) for x,z in q],11,2.4,'fibre',.64)
    for a,b in [(63,-92),(130,-95)]:fastener(a*s,b,13.2,3.15)
    for i in range(3):block('Witness bar',s*(86+i*8),-94+i*.0,13.57,3.9,8,.6,'enamel' if i==0 else 'plate',.147,-s*16)

def shuttle(s):
    # Recessed spring-centred thumbwheel, with capped axle, sitting between two moulded cheeks.
    with group('Trim control',p(s*117,26,34)):
        pane('Roller | gutter',0,0,-6,39,26,8,7.6,'charcoal',1.22)
        for t in SIDES:
            block('Axis yoke',t*16,0,1.3,4,19,6,'magnesium',1.6)
            block('Roller | bearing',t*13.4,0,1.7,2.4,17,5,'machined',.8)
        cyl('Thumbwheel | barrel',p(-13.5,0,.7),p(13.5,0,.7),.0093,'knob',.001,40)
        for k in range(18):
            a=tau*k/18
            box('Thumbwheel | serration',p(0,9.23*sin(a),.7+9.23*cos(a)),(.021,.00173,.00145),'crown',.00049,(a,0,0))
        for t in SIDES:
            ring('Thumbwheel | polished rim',p(t*10.4,0,.7),X,.009,.00084,'machined',36)
        block('Scroll index',0,0,10.43,4.2,1.24,.81,'chalk',.32)
        for k in SIDES:
            trace([(-3.2,13*k),(0,15.2*k),(3.2,13*k)],1,'inked',.58)
    for j in SIDES:
        u=s*(114+j*15.3)
        v=-3.9+j*2
        pane('Key | return seal',u,v,30.92,29,20.2,6,3,'charcoal',.92)
        pane('Key | cap',u,v,33.2,25,17.1,5,4.32,'press',1.1)
        if s<0 and j<0:letter('SET',u,v,37.78,5.51,'inked')
        elif s>0 and j<0:letter('OK',u,v,37.78,5.92,'inked')
        elif s<0:
            arc(4,-95,95,37.8,'inked',.57,u,v)
            trace([(u-4,v),(u-4,v-2),(u+3.99,v-2),(u+3.99,v)],37.68,'inked',.6)
            trace([(u-3.1,v),(u-1,v),(u+1.6,v+2.7)],37.84,'inked',.55)
        else:
            trace([(u-4,v+3),(u+2,v+3),(u+3,v+2),(u+3,v-1),(u+2,v-2),(u-4,v-2)],37.82,'inked',.58)
            trace([(u-1,v),(u-4,v-2),(u-1,v-4)],37.8,'inked',.58)
    letter('PACE' if s<0 else 'VIEW',s*91,27,34.34,4.48,'inked',500,1.14)

def controls(s):
    q=[(30,-29),(82,-36),(146,-21),(177,15),(160,57),(138,59),(66,41),(35,27)]
    plaque('Yoke | forged spar',[(s*x,z) for x,z in q],-23,42,'plate',4.35)
    q=[(37,-25),(82,-30),(148,-16),(171,13),(158,56),(132,56),(82,46),(62,36),(38,24)]
    plaque('Thumb | cladding',[(s*x,z) for x,z in q],14,11,'potting',2.14)
    q=[(69,-16),(81,-25),(146,-17),(158,-4),(155,31),(141,50),(125,52),(84,43),(70,33)]
    plaque('Thumb | bezel',[(s*x,z) for x,z in q],24,4.45,'machined',1.07)
    q=[(71,-15),(82,-23),(145,-15),(156,-4),(153,29),(140,48),(124,50),(85,41),(72,32)]
    plaque('Thumb | pod',[(s*x,z) for x,z in q],28,6.1,'case',2.3)
    for j in (-1,1):
        fastener(s*81,8+14*j,34,2.58)
    shuttle(s)
    # Hand-operated brake and regen levers sit aft of the grips, on bosses cast into the armature.
    q=[(106,-43),(114,-33),(118,-2),(121,49),(137,69),(148,60),(147,6),(137,-36),(127,-51)]
    plaque('Paddle | spine',[(s*x,z) for x,z in q],-48,8,'plate',2.1)
    q=[(128,14),(129,59),(137,67),(146,58),(145,14)]
    plaque('Paddle | contact',[(s*x,z) for x,z in q],-50,11,'enamel' if s>0 else 'knob',2.1)
    cyl('Paddle | pivot',p(s*124,10,-47),p(s*124,10,-15),.011,'case',.001)

def assembly():
    for s in SIDES:
        grip(s)
        controls(s)
    outline=[(-75,24),(-65,45),(-49,54),(49,54),(65,45),(75,24),(68,-25),(39,-62),(18,-69),(-18,-69),(-39,-62),(-68,-25)]
    def path(f,d):return [p(u*f,v*f,d) for u,v in outline]
    loft('Centre | steering boss',[path(f,d) for f,d in ((.663,-62),(.882,-45),(1,-16),(1,23),(.969,32))],'crown',.0043)
    loft('Boss | milled bevel',[path(f,d) for f,d in ((.989,26),(.986,31),(.951,35),(.898,36),(.865,33))],'machined',.0013,loop=True)
    loft('Horn | rubber isolator',[path(f,d) for f,d in ((.926,29),(.943,33),(.908,41))],'potting',.0019)
    loft('Horn | wrapped cap',[path(f,d) for f,d in ((.868,34),(.882,40),(.844,46),(.778,48))],'wheel',.0036)
    for t in SIDES:
        fastener(t*52,11,48,3.54)
        trace([(t*52,-5),(t*47,-14),(t*31,-35)],48.1,'potting',.61,False,'Horn break')
    # Cast badge and raised lettering on a recessed pressure pad.
    for i in (-1,0,1):
        plaque('Type | enamel inlay',[(i*9+x,v) for x,v in [(-6,21),(.3,21),(5.85,7),(-.3,7)]],47.95,1.56,'enamel' if i==1 else 'machined',.32)
    letter('ARGALI',0,-6,48.47,8.48,'machined',600,1.62,.525)
    trace([(-7,-27),(-4,-27),(0,-24),(0,-32),(-4,-29),(-7,-29)],48.16,'charcoal',.55,True,'Horn mark')
    for r in (3.4,6.5):arc(r,54,126,48.21,'charcoal',.55,1,-28)
    pane('Recovery | window',0,33,47.91,61,7.3,2.1,1.46,'charcoal',.5)
    for i in range(-4,5):pane('Recovery | pipe',6.19*i,33,49.29,4.52,3.34,.76,.53,'aqua' if abs(i)<2 else 'magnesium',.224)

