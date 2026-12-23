"""Transhipment loop, power manifolds and inspection hoists. The running
rails sit in the same socket across all stations, including the return leg
along the inside of a radial arm. Units are metres."""
from math import sin, cos, tau, pi
from layout import sides

def inspection(f,lod,beam,skid,rod):
    """Circular service lock on the inward face, above the cable gallery.
    The centre is set back behind the gasket. Keep an actual open annulus
    all the way to the lip so the wall casts its own shadow at grazing angles.
    """
    x,z=78,31
    def at(a,r,h):
        return (x+sin(a)*r,h,z+cos(a)*r)
    def collar(profile,coat,n=48):
        f.skin([[at(tau*i/n,r,y) for i in range(n)] for r,y in profile],coat,True)
    if lod=='B':
        skid([(-174,22,23,162,36,13),(-72,29,78,287,156,38),
              (207,29,78,287,156,38),(302,29,29,138,52,19)],'slate',
             ['blue','steel','steel','pearl','alloy','pearl','slate','blue'])
        f.vessel(x,z,[(142,141),(161,135),(174,123),(183,106)],'blue',32)
        collar([(117,166),(117,186),(110,192),(93,192),(90,175),(90,151)],'steel')
        collar([(106,188),(106,209),(99,219),(84,219),(80,215),(80,182)],'pearl')
        f.vessel(x,z,[(176,84),(187,84)],'basalt',48)
        for s in sides:
            beam(-83,213,156,z+s*131,29,32,'pearl',7)
            # Tie back the outboard flange to separate feet on the web.
            for d in sides:
                rod((x+d*74,173,z+s*87),(x+d*201,31,z+s*121),34,'slate',42)
        return
    if lod=='M':
        collar([(81,185),(81,208),(77,208),(77,188)],'seam')
        collar([(103,207),(103,215),(100,218),(99,217),(99,207)],'copper')
        collar([(95,216),(95,220),(93,221),(89,221),(89,215)],'alloy')
        collar([(74,185),(74,192),(70,195),(66,195),(66,185)],'steel')
        f.vessel(x,z,[(186,65),(189,65)],'seam',48)
        # Two recessed sliding leaves. Backing plates track the edge of
        # the bore, leaving room over the runners for the lock dogs.
        for s in sides:
            def leaf(a,b,y,w,h,coat,cut=0):
                l,r=sorted((x+s*a,x+s*b))
                beam(l,r,y,z,w,h,coat,cut)
            stations=[(1,127),(22,119),(43,91),(57,55),(63,19)]
            skid([(x+s*u,z,191,w,6,2) for u,w in (stations if s==1 else stations[::-1])],'steel')
            leaf(2,7,194,122,4,'blue',1)
            leaf(3,5,196,116,1.3,'amber')
            leaf(8,41,194,72,3,'slate',1)
            leaf(11,38,195,63,4,'pearl',1)
            leaf(42,52,194,58,4,'blue',1)
            for d in sides:
                rod((x+s*8,196,z+d*52),(x+s*39,196,z+d*37),6,'alloy')
                rod((x+s*37,195,z+d*35),(x+s*58,195,z+d*14),7,'steel')
                beam(*sorted((x+s*9,x+s*43)),198,z+d*21,5,4,'blue',1)
                beam(*sorted((x+s*29,x+s*42)),201,z+d*21,2.4,2,'red')
                f.vessel(x+s*48,z+d*18,[(193,6),(199,6),(200,4)],'slate',12)
            for j in range(3):
                beam(*sorted((x+s*11,x+s*38)),197.4,z-10+j*10,1,1,'slate')
            for k in (0,1):
                u=x+s*(133+k*18)
                f.conduit([(u+s*94,45,-67),(u+s*61,107,-66),
                        (u,176,-62),(u,185,-47),(u,185,93),
                        (u-s*14,183,117),(u-s*39,158,138)],10 if k else 13,
                        'alloy' if k else 'copper',12)
            beam(-81,211,172,z+s*131,16,6,'blue',2)
            beam(-29,109,176,z+s*131,5,3,'red')
        for j in range(12):
            a=tau*(j+.5)/12
            rod(at(a,128,165),at(a,105,205),16,'steel',18)
            rod(at(a,93,222),at(a,108,222),12,'blue',19)
            rod(at(a,97,229),at(a,105,229),4,'gold' if j%3==0 else 'alloy')
        # Keep the entire ID plate on one leaf, clear of the seal.
        beam(x+8,x+48,199,z,12,4,'blue',1.4)
        f.faces.append(('legend',[(x+47,201.2,z-4.75),(x+9,201.2,z-4.75),
                                  (x+9,201.2,z+4.75),(x+47,201.2,z+4.75)]))
        # Locking dog linkage on the opposite leaf.
        beam(x-39,x-26,199,z,41,4,'slate',1)
        rod((x-33,201,z-20),(x-33,201,z+20),3,'alloy',n=10)
        f.vessel(x-33,z,[(199,9),(203,9),(205,7)],'blue',24)
        f.vessel(x-33,z,[(205,5),(206,5),(207,4)],'steel',12)
        beam(x-37,x-29,207,z,1.6,1,'amber')
        return
    # Fine hardware appears only at the two nearest kilometres.
    for r,y,c in [(84,219,'seam'),(87,219,'copper'),(97,219,'slate'),(76,190,'alloy')]:
        collar([(r,y-2),(r,y+1),(r-1.6,y+1),(r-1.6,y-2)],c,64)
    for j in range(36):
        a=tau*j/36
        if j%3!=1:
            p=at(a,91,221)
            f.vessel(p[0],p[2],[(220,1.66),(223,1.66)],'steel',6)
        if j%3==0:
            rod(at(a-.048,83,219.5),at(a+.048,83,219.5),1.4,'ice')
    for s in sides:
        for h in (112,155):
            beam(-73,218,175,z+s*h,2,2,'steel')
        for j in range(15):
            u=-69+j*20
            rod((u,159,z+s*119),(u,176,z+s*112),2,'alloy')
            beam(u,u+11,174,z+s*140,3,1.8,'ice' if j%4 else 'gold')
        for j in range(5):
            u=x+s*142
            height=-41+j*31
            beam(u-21,u+21,174,height,5,51,'steel',1)
            for t in sides:
                f.vessel(u+16*t,height,[(199,1.7),(202,1.7)],'alloy',6)
        for d in sides:
            for j in range(3):
                u=x+s*(14+j*8)
                f.vessel(u,z+d*21,[(199,1.55),(201,1.55)],'alloy',8)
            f.vessel(x+s*48,z+d*18,[(200,3.8),(202,3.8)],'copper',12)

def transfer(f,k,lod):
    def beam(a,b,y,z,width,height,paint='slate',bevel=0):
        c=min(width*.38,height*.38,bevel)
        f.fair([(i,-z,y,width,height,c) for i in (a,b)],paint,0)
    def skid(rows,c,trim=None):
        f.fair([(x,-z,y,w,h,t) for x,z,y,w,h,t in rows],c,0,trim)
    def rod(p,q,d,c='steel',h=None,n=4):
        f.rod(p,q,d,c,h,n)
    # A suspended box truss above twin ducts. Split cable runs on the
    # uphill side, a lookout, freight crane or hydraulic pack to the left.
    car=[-194,160,-80,314][k]
    if k==3: inspection(f,lod,beam,skid,rod)
    if lod=='B':
        beam(-506,506,1,6,194,44,'blue',9)
        beam(-506,506,28,-67,69,34,'steel',5)
        beam(-506,506,27,82,76,45,'slate',6)
        beam(-505,505,49,59,39,19,'office')
        beam(-504,504,64,78,73,11,'ivory',3)
        beam(-504,504,55,-86,43,32,'pearl',3)
        for i in range(5):
            x=-497+199*i
            rod((x,21,-45),(x+74,93,0),17,'alloy',24)
            rod((x+74,93,0),(x+185,10,-55),15,'steel',22)
        beam(-502,502,90,3,58,18,'blue',4)
        beam(-502,502,100,2,41,9,'alloy',2)
        beam(-502,502,104,-4,9,2,'amber')
        if k in (0,1):
            l,r=car-130,car+140
            skid([(l-78,55,24,44,59,8),(l,42,66,167,133,18),
                  (r-27,31,80,169,161,19),(r,32,55,90,94,12)],'slate',
                 ['steel','slate','pearl','steel','blue','steel','slate','blue'])
            beam(l+11,r-32,153,29,152,45,'hotel' if k==1 else 'glass',9)
            beam(l-13,r-20,179,31,181,14,'ivory',4)
            beam(l+8,r-36,183,17,121,13,'slate',3)
        if k==1:
            # Low signal cabin with a swept visor on the return track.
            skid([(-356,33,86,88,31,9),(-257,35,135,121,96,12),
                  (-129,41,137,123,101,17),(-53,42,76,108,58,8)],'steel')
            beam(-269,-127,183,36,137,26,'atrium',4)
            skid([(-324,33,182,79,8,2),(-266,34,201,158,17,4),
                  (-111,38,202,163,14,4),(-88,40,186,149,10,3)],'ivory')
        elif k==0:
            # Paired retaining yokes and a long tapered jib.
            x=car+83
            for z in (-52,104):
                f.fair([(6,x,-z,91,51,6),(117,x+14,-z,65,57,9),
                        (202,x+55,-z,53,42,7),(285,x+110,-z,32,25,5)],'steel',1)
                rod((x-193,190,z),(x+65,241,z),17,'pearl')
                rod((x-190,190,z),(x-228,82,z),19,'steel')
            skid([(x-280,25,202,67,13,4),(x-220,25,217,180,28,5),
                  (x+148,25,283,182,32,6),(x+194,25,279,79,14,4)],'pearl')
            rod((x-180,239,23),(x-196,344,23),19,'slate')
            rod((x-196,344,23),(x-196,349,23),6,'strobe')
        elif k==2:
            # Two bottle saddles feed one common heat exchanger. The
            # manifold to starboard has its own armoured access hood.
            for x in (-337,-201):
                f.vessel(x,85,[(31,53),(57,58),(108,58),(120,55),(134,46),
                    (142,34),(146,19)],'slate',20)
                f.vessel(x,85,[(81,59),(90,59)],'alloy',20)
            skid([(-91,58,50,123,53,9),(-6,58,79,158,121,22),
                  (278,58,80,169,126,21),(417,61,51,127,45,11)],'blue',
                 ['steel','slate','pearl','pearl','alloy','pearl','steel','steel'])
            beam(-12,293,142,59,114,14,'seam')
            beam(-409,421,61,145,22,27,'steel',5)
        return
    if lod=='M':
        for y,z in ((55,17),(58,-29),(75,24),(62,-61)):
            rod((-507,y,z),(507,y,z),14,'copper' if z in (17,-29) else 'steel',n=10)
        for z in (19,-21):
            beam(-502,502,111,z,4,9,'steel')
            beam(-502,502,116,z,6,4,'alloy')
        for z in (85,91,97):
            beam(-503,503,72,z,5,8,'blue')
        for i in range(14):
            x=-493+71*i
            beam(x,x+6,63,82,89,21,'slate',2)
            beam(x,x+43,52,119,4,2,'ice' if i%4 else 'gold')
            beam(x,x+4,53,-70,91,53,'blue',6)
            rod((x,8,-135),(x,53,-91),12,'steel')
            beam(x-2,x+8,78,-45,75,8,'slate')
            beam(x+2,x+25,96,34,2,2,'gold')
        if k in (0,1):
            for s in sides:
                for j in range(3): beam(car-128,car+119,185,29+s*(74+j*9),8,12,'steel')
            for i in range(9):
                x=car-123+26*i
                beam(x,x+18,191,28,81,8,'steel',2)
                beam(x+3,x+12,197,25,66,7,'cells')
                beam(x+5,x+15,182,-50,3,4,'ice')
        if k==1:
            for s in sides:
                rod((-348,43,38+s*56),(-257,180,38+s*67),12,'steel')
                rod((-271,205,38+s*66),(-112,206,38+s*66),7,'copper')
                for j in range(7):
                    u=-263+j*21
                    rod((u,170,36+s*68),(u+6,203,36+s*72),4,'steel')
            beam(-237,-133,211,39,89,6,'blue')
            for u in (-214,-193):
                f.vessel(u,52,[(212,6),(226,6),(229,2),(275,1)],'alloy',10)
                f.vessel(u,52,[(274,1.8),(278,1.8)],'strobe',8)
        elif k==0:
            x=car+83
            for z in (98,-50):
                rod((x-271,222,z),(x+149,300,z),7,'steel')
                for i in range(7):
                    y=222+i*10
                    rod((x-265+i*55,y,z),(x-199+i*55,y-24,z),7,'slate')
                    rod((x-244+i*55,y-27,z),(x-201+i*55,y+12,z),6,'steel')
            rod((x-233,231,20),(x+144,301,20),26,'cells',98)
            rod((x-160,199,22),(x-216,211,22),43,'amber',73)
            rod((x-180,231,22),(x-196,341,22),6,'ivory')
            for z in (-40,92): rod((x-196,341,23),(x+135,292,z),2.6,'alloy')
        elif k==2:
            for x in (-337,-201):
                f.vessel(x,85,[(143,24),(148,24),(151,16),(164,16)],'alloy',16)
                for y in (70,111):
                    f.vessel(x,85,[(y,59),(y+4,59)],'copper',20)
                f.conduit([(x,159,85),(x,169,85),(x,179,73),(x,179,22),
                           (x,168,10),(x,101,10)],12,'copper',12)
                for s in sides:
                    rod((x+44*s,65,136),(x+40*s,131,117),8,'alloy')
                    rod((x+40*s,131,117),(x+13*s,149,91),6,'steel')
            for x in (-405,-265,-134,6,137,284,376):
                rod((x,54,151),(x,113,144),8,'slate')
            beam(-404,378,113,144,11,9,'alloy')
            beam(-387,360,87,152,8,7,'copper')
            for x in range(0,272,18):
                beam(x,x+10,151,59,101,12,'slate',2)
            for z in (2,116):
                beam(-11,290,153,z,7,9,'pearl',2)
                beam(27,109,158,z,4,3,'red')
        return
    # Personnel access, individual lamp housings and sleeve fasteners.
    for i in range(35):
        x=-496+i*28.5
        for z in (-27,26):
            beam(x,x+1.6,108,z,1.3,15,'slate')
            beam(x+3,x+13,105,z,1.8,1.2,'ice')
        beam(x,x+1.2,59,66,85,14,'steel')
        beam(x+4,x+23,61,-113,1.3,3,'ice' if i%5 else 'gold')
        for z in (-33,-46):
            rod((x,37,z),(x+22,37,z),5,'slate',n=7)
    for z in (27,-29,115):
        beam(-503,503,115 if z!=115 else 64,z,1.3,.8,'alloy')
    if k==2:
        for x in (-337,-201):
            for i in range(12):
                a=tau*i/12
                rod((x+20*sin(a),147,85+20*cos(a)),(x+20*sin(a),150,85+20*cos(a)),2,'steel',n=6)
            for z in (146,151):
                beam(x-62,x+62,92,z,1.4,1.4,'alloy')
        for x in range(0,272,18):
            beam(x+2,x+7,157,92,17,1.8,'steel')
    elif k in (0,1):
        for i in range(21):
            x=car-123+i*11
            beam(x,x+1.2,163,26,174,3,'slate')
            beam(x,x+1.2,172,26,174,1,'steel')
            beam(x+2,x+9,188,115,2,3,'gold')

def loop(mounts):
    # Cable galleries along the top of the outer rail and around the
    # pressure wall. Size by chord to avoid cumulative gaps in the curve.
    def belt(r,y,s,wall,rot,order,recess=None):
        count=round(tau*r/(1000*s))
        dx=2*r*sin(pi/count)/1000
        for i in range(count):
            angle=tau*i/count
            if recess:
                n,t,skip=recess
                m=((angle-t)%tau)*n/tau
                if int(m)%skip==skip-1 or not .064<m%1<.935: continue
            si,co=sin(angle),cos(angle)
            x=(dx*co,0,-dx*si)
            b=(0,s,0)
            z=(s*si,0,s*co)
            if wall: x,b,z=tuple(-e for e in x),z,b
            mounts.append([16+order[i%len(order)],rot,*x,*b,*z,si*r,y,co*r])
    belt(37030,-9,.96,False,0,[3,1,2,0,2,0,2,3,2,1,2,0,2,0,3,2,1])
    belt(36602,303,.69,True,0,[3,2,1,2,0,2,1,3,2,1,0,2],(18,-.165,6))
    belt(25130,17988,.59,True,1,[1,2,3,1,0,2,0],(12,.03,4))
    belt(29514,-16378,.51,True,0,[3,2,1,0,2,3,2,0,2,1,2],(12,.091,3))
