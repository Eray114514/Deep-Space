"""One kilometre of the slung viaduct on each outer web. In the
construction frame +X follows the pressure hull, +Y faces out and
+Z points toward the roof. Attach with the actual taper at each run."""
import math
from mathutils import Vector
from layout import sides

def causeway(f,k,lod):
    def beam(x0,x1,y,z,w,h,coat='steel',b=0):
        # y = standoff, z = local storey.
        b=min(b,h*.44,w*.38)
        f.fair([(x0,-z,y,h,w,b),(x1,-z,y,h,w,b)],coat,0)
    def mould(rows,coat='steel',trim=None):
        f.fair([(x,-z,y,h,w,b) for x,y,z,w,h,b in rows],coat,0,trim)
    tip=[-170,157,-28,269][k]
    span=[267,176,160,103][k]
    tone=['pearl','ivory','slate','pearl'][k]
    glass=['atrium','glass','glass','office'][k]
    a,b=tip-span,tip+span
    if lod=='B':
        # The lower level is unpressurised. The line above it has long
        # clamshell hoods and a pier carrying paired lift shafts.
        beam(-504,504,-14,0,82,294,'seam',19)
        beam(-503,503,24,121,67,61,tone,12)
        beam(-503,503,25,-124,73,40,'slate',9)
        beam(-505,505,51,43,83,74,'blue',12)
        beam(-505,505,94,49,11,45,glass,2)
        beam(-505,505,93,76,45,9,'alloy',2)
        beam(-505,505,91,15,37,8,'slate')
        beam(-504,504,79,-78,58,32,'steel',5)
        beam(-504,504,89,-57,41,12,'copper')
        mould([(a,31,53,92,81,11),(a+44,86,52,134,139,20),
               (b-68,86,52,134,139,20),(b,42,59,105,78,9)],
              tone,['steel','slate',tone,'alloy',tone,tone,'slate','blue'])
        beam(a+48,b-66,151,53,11,53,glass)
        for side in sides: beam(a+44,b-64,153,53+side*34,38,19,tone,4)
        if k in (0,1):
            # Two deep vertical gussets carry load back to the hull.
            for x in (a+29,b-42):
                f.fair([(-188,x,4,50,45,8),(-147,x,56,52,145,13),
                        (-32,x,123,41,85,11),(89,x,148,34,65,11),
                        (155,x,115,31,97,8),(183,x,32,55,131,12)],'steel')
        if k==2:
            for i in range(3):
                x=-330+281*i
                # Vented pressure cowl. Retract the middle service port,
                # leaving the flanges and returns in the same footprint.
                end=(244,202,229)[i]
                f.vessel(x,24,[(48,37),(110,50),(168,43),(end-13,30),(end,27)],'alloy',24)
                f.vessel(x,24,[(end-18,33),(end-14,35),(end-8,34),(end-6,30)],'slate',24)
                f.vessel(x,24,[(end-6,30),(end+2,29)],'pearl',24)
                f.vessel(x,24,[(end+2,24),(end+3,23)],'seam',24)
                f.vessel(x,24,[(end+3,12),(end+4,10)],'steel',16)
        if k==3:
            # Local switch-house. A setback glass bridge is suspended
            # between two inclined bents below a ribbed solar visor.
            mould([(-452,11,154,56,28,5),(-392,77,154,145,35,6),
                   (-103,76,154,141,34,6),(-61,15,150,62,18,4)],'steel')
            beam(-391,-104,148,150,9,23,'atrium')
            beam(-394,-100,140,132,48,13,'slate',2)
            mould([(-476,15,177,45,10,3),(-395,88,176,168,18,4),
                   (-101,82,176,155,17,4),(-61,15,173,63,11,3)],'alloy')
            beam(-395,-101,157,176,24,16,'red',3)
            for x in (-372,-171):
                f.fair([(-123,x-53,27,64,74,9),(-72,x-32,81,49,93,9),
                         (132,x,134,41,80,7),(186,x+7,93,33,124,7)],'slate')
                f.rod((x-102,4,43),(x,134,139),14,'alloy')
        # Drop hanger returning the lower chord to the service ribs.
        for x in (-298,268):
            f.rod((x,68,-102),(x+50,0,-227),21,'slate',32)
            f.rod((x,68,-102),(x-28,0,-224),16,'steel',27)
            beam(x-32,x+58,16,-216,48,25,'steel',4)
        beam(-504,504,39,-179,48,29,'blue',5)
        beam(-504,504,62,-172,14,9,'office')
        return
    if lod=='M':
        if k==3:
            beam(-389,-97,77,184,99,5,'blue',1)
            beam(-382,-108,74,186,72,5,'cells')
            for x in (-380,-293,-206,-119):
                beam(x,x+6,91,188,142,12,'alloy',2)
                beam(x+2,x+4,98,195,56,3,'ice')
                f.rod((x+1,158,124),(x+1,169,186),7,'steel')
            for z in (137,160):
                beam(-392,-103,155,z,14,3,'alloy')
            beam(-341,-210,154,149,10,32,'blue',2)
            f.faces.append(('legend',[(-216,159.4,134),(-336,159.4,134),
                                       (-336,159.4,164),(-216,159.4,164)]))
            for s in sides:
                f.rod((-183,164,132+s*2),(-183,160,262+s*2),4,'steel')
            f.rod((-183,160,259),(-183,160,265),5,'strobe')
        for i in range(9):
            x=-498+i*111
            beam(x,x+5,63,-157,22,58,'alloy',2)
            beam(x+6,x+57,69,-177,1,1.3,'ice')
            f.rod((x+1,65,-185),(x-17,41,-138),6,'steel')
        for y in (22,48):
            f.rod((-504,y,-203),(504,y,-203),12,'copper',n=8)
        for x in (-298,268):
            f.rod((x+40,16,-224),(x+7,81,-86),8,'alloy')
        for y,z,h,w,c in [(88,96,7,30,'alloy'),(106,84,5,21,'ivory'),
                (111,8,7,15,'slate'),(83,-95,6,54,'alloy'),(65,-133,41,15,'blue'),
                (38,148,5,51,'ivory'),(46,114,12,29,'copper')]:
            beam(-502,502,y,z,w,h,c,2)
        for z in (36,49,62):
            beam(-503,503,101,z,6,1.9,'alloy')
            beam(a+46,b-66,158,z,4,1.46,'steel')
        for z in (-25,-44,-110):
            f.rod((-504,63,z),(504,63,z),13.3,'copper' if z==-25 else 'alloy',n=10)
        for i in range(10):
            x=-485+i*101
            beam(x,x+6,63,-63,71,99,'slate',7)
            f.rod((x,33,-150),(x+31,114,-82),10,'steel')
            f.rod((x,114,-82),(x+65,93,18),7,'alloy')
            beam(x+19,x+21,103,50,8,48,'steel')
            if i%2==0:
                beam(x,x+3,86,-117,4,8,'gold')
                beam(x+14,x+26,109,66,2.4,1.8,'ice')
        for x in (a+39,b-58):
            for m in (-8,8):
                f.rod((x+m,95,-88),(x+m,174,10),4.8,'copper',n=8)
                f.rod((x+m,174,10),(x+m,178,132),4.8,'copper',n=8)
            beam(x-10,x+12,177,73,6,143,'alloy',2)
            beam(x-4,x+6,181,77,2,70,'red')
            beam(x-3,x+4,182,138,3,6,'strobe')
        beam(a+59,b-82,156,107,14,24,'blue',2)
        beam(a+61,b-85,164,107,3,16,'seam')
        for s in sides:
            for j in range(4):
                x=tip+s*(38+17*j)
                beam(x,x+7,166,107,5,14,'steel',1)
        if k==0 or k==1:
            beam(a+46,b-68,155,-1,22,32,'slate',5)
            beam(a+51,b-73,167,-1,4,15,'basalt')
            beam(a+54,b-74,170,-4,2,2,'amber')
        if k==2:
            for i in range(3):
                x=-330+281*i
                for m in range(3):
                    f.vessel(x,24,[(119+m*22,52-m*3),(125+m*22,52-m*3)],'slate' if m!=1 else 'copper',24)
                end=(244,202,229)[i]
                for j in range(16):
                    theta=j*math.tau/16
                    u,v=math.sin(theta),math.cos(theta)
                    f.rod((x+10*u,end+3,24+10*v),(x+24*u,end+3,24+24*v),2,'alloy')
                for s in sides:
                    f.rod((x+s*31,end-11,24),(x+s*60,109,24),6.6,'steel',n=10)
                    beam(x+s*59-6,x+s*59+6,91,24,44,21,'steel',3)
        return
    # Guard rails and sleeve couplings, rolled seals on the train's glass
    # band, vent backplates and segmented lighting over the personnel way.
    for j in range(25):
        x=-490+40*j
        for z in (-25,-44,-110):
            f.rod((x,63,z),(x+2.3,63,z),16,'steel',n=8)
        f.rod((x,99,29),(x,104,75),1.2,'slate')
        beam(x+3,x+36,104,69,2.3,.77,'ice' if j%5 else 'gold')
        for m in range(4):
            beam(x+m*9,x+m*9+1,158,50,3,61,'steel') if a+48<x<b-107 else None
        beam(x,x+1,114,15,1.4,15,'alloy')
        beam(x+6,x+12,113,13,1.4,1,'gold')
        for m in range(3):
            beam(x+5+m*12,x+16+m*12,113,-79,13,13,'slate',1)
            beam(x+6+m*12,x+15+m*12,120,-78,2,9,'glass')
    for z in (12,18): beam(-501,501,115,z,1.6,.8,'alloy')
    if k==3:
        for j in range(26):
            x=-389+j*11
            beam(x,x+1.4,152,149,3,23,'steel')
            beam(x+2,x+8,170,174,3,.8,'ice' if j%4 else 'gold')
        for z in (128,130):
            beam(-383,-113,164,z,1.3,.75,'alloy')
        for j in range(6):
            x=-380+43*j
            beam(x,x+40,163,185,12,6,'slate',1)
            for t in range(5): beam(x+2+7*t,x+6+7*t,163,188,9,2,'steel')
    for i in range(8):
        x=a+58+(b-a-151)*i/8
        beam(x,x+11,167,90,7,4,'slate')
        beam(x+1,x+9,171,89,1.5,2,'ice')
    for z in (29,69):
        beam(a+44,b-65,161,z,3,.87,'copper')
        beam(a+44,b-65,160,z+2,3,.55,'slate')

def dorsal(f,k,lod):
    """Removable service spine, in the gutter between the crown and outer web."""
    def rail(a,b,y,z,w,h,c,cut=0):
        f.fair([(i,-z,y,w,h,cut) for i in (a,b)],c,0)
    def cover(a,b,y,z,w,h,c):
        f.fair([(a,-z,y-h*.28,w*.82,h*.44,2),(a+15,-z,y,w,h,5),
                (b-24,-z,y,w,h,5),(b,-z,y-h*.28,w*.84,h*.44,2)],c,0,
               ['slate','alloy','steel','steel',c,'alloy','slate','steel'])
    l,r=[(-401,-143),(63,403),(-208,32)][k]
    lines=[(-18,17,'steel'),(6,14,'copper'),(30,23,'alloy')]
    saddles=[u for u in (-444,-366,-252,-196,-89,28,144,204,306,414)
             if not l-20<u<r+21 and not (k==1 and -350<u<-99)]
    if lod=='B':
        # Two continuous cable ducts, one closed and one in an open tray.
        rail(-500,500,-1,0,145,8,'slate',2)
        rail(-500,500,3,14,106,5,'seam')
        rail(-499,499,9,-51,32,21,'alloy',4)
        rail(-499,499,11,63,12,22,'steel',3)
        cover(l,r,19,10,89,35,['pearl','slate','alloy'][k])
        if k==1: cover(-332,-120,23,10,87,42,'ivory')
        return
    if lod=='M':
        for z,d,tone in lines:
            f.rod((-500,4+d*.49,z),(500,4+d*.49,z),d,tone,n=24)
        for i in saddles:
            # Cast bridge with flared shoes, rolled shoulders and a shallow
            # channel. End the transverse brace before the walking path.
            f.fair([(i-9,-10,28,96,3,1),(i-5,-10,30,96,6,2),
                    (i+5,-10,30,96,6,2),(i+9,-10,28,96,3,1)],'alloy',0)
            for z in (-34,54):
                f.fair([(4,i,-z,24,10,2),(16,i,-z,17,7,1.5),
                        (31,i,-z,13,9,2)],'steel',1)
        rail(l+28,r-34,37,8,56,4,'blue',1)
        rail(l+30,r-39,39,-22,5,5,'ivory',1)
        rail(l+30,r-39,39,39,5,5,'alloy',1)
        # A low counterweight and two feet seat each removable truss.
        for u in (l+21,r-29):
            rail(u-4,u+4,37,10,83,7,'pearl',2)
            for z in (-34,54): rail(u-5,u+5,20,z,9,38,'slate',2)
        if k==1:
            rail(-305,-159,44,12,23,2,'slate')
            rail(-297,-208,45,12,9,2,'red')
        # Separate compression collars on each pipe. The flanges follow
        # the line centrelines instead of overlapping the adjacent pipe.
        for z,d,_ in lines:
            for u in (-483,483):
                y=4+d*.49
                f.rod((u-6,y,z),(u+6,y,z),d+3,'steel',n=24)
                f.rod((u-2,y,z),(u+2,y,z),d+4,'alloy',n=24)
        return
    # Recessed heat exchanger with interlocking flanges, separate from the
    # exposed line. Leave one side free as a walking path along the tray.
    for u in range(l+34,r-40,9): rail(u,u+3,40.5,9,49,4,'alloy',1)
    for z in (-15,29): rail(l+30,r-39,43,z,2,2,'steel')
    for z in (-58,-45): rail(-498,498,20,z,3,2,'blue')
    for u in (-457,-262,-64,122,326,471):
        rail(u-6,u+6,20,-52,32,4,'slate',1)
        rail(u-23,u+23,22,63,8,2,'blue')
        rail(u-21,u+14,23,63,3,1.4,'gold' if k else 'ice')
    for i in saddles:
        rail(i-3,i+3,33,10,66,1.5,'blue',.4)
        for z in (-31,51):
            f.vessel(i,z,[(32,3.8),(34,3.8),(35,3.1)],'slate',12)
            f.vessel(i,z,[(34.9,2.4),(36.3,2.4)],'pearl',6)
        if i in (-366,28,204):
            rail(i-1,i+1,34,10,23,1.2,'red')
    if k==2:
        for u in (61,104,245,275):
            f.rod((u-2,15.27,30),(u+2,15.27,30),24.5,'pearl',n=24)

def arteries(mounts):
    # Stations run along both sides of each tapered radial double girder.
    # X of the kit is reversed on the port side, preserving handedness.
    for r,y,w,hub,phase,rot in [(34800,0,2300,4450,0,0),(23800,17800,1400,3200,.654,1),
                (28600,-16600,1790,3400,0,0),(13100,-29700,910,2110,.61,0)]:
        for i in range(3):
            t=phase+i*math.tau/3
            co,si=math.cos(t),math.sin(t)
            def turn(v):
                return (co*v.x+si*v.z,v.y,co*v.z-si*v.x)
            for s in sides:
                # Top surface of the second tapered girder in layout.spoke.
                # Resolve an orthogonal frame on its slope so feet cannot
                # peel away from the crown as the beam narrows.
                base=Vector((s*w*.532,y+w*.219,hub+2200))
                end=Vector((s*w*.405,y+w*.141,r*.68))
                span=end-base
                axis=-s*span.normalized()
                n=Vector((0,span.z,-span.y)).normalized()
                across=axis.cross(n)
                sections=round(span.length/(w*.42))
                size=w/2300
                order=(0,2,1,2,0,1,0,2,2,1,0)
                for j in range(sections):
                    style=order[(j*s+i+int(r/100))%len(order)]
                    mounts.append([20+style,rot,*turn(axis*(span.length/sections/1000)),
                                   *turn(n*size),*turn(across*size),*turn(base.lerp(end,(j+.5)/sections))])
                prev=None
                for d,c,b,h in [(hub,.5,.84,.86),(hub+2200,.42,.498,.438),
                        (r*.68,.343,.325,.282),(r*.829,.49,.438,.455),(r,1.77,.72,.738)]:
                    a=Vector((s*w*(c+b*.5),y,d))
                    inside=Vector((s*w*(c-b*.5),y,d))
                    if prev is not None:
                        axis=(a-prev).normalized()*s
                        vertical=Vector((0,1,0))
                        outward=vertical.cross(axis)
                        dist=(a-prev).length
                        count=max(1,round(dist/(w*.48)))
                        for j in range(count):
                            m=(j+.5)/count
                            p=prev.lerp(a,m)
                            size=min(1.48,w*(last+(h-last)*m)/708)
                            # Separate large equipment banks with lower
                            # runs. Reverse the sequence on the return line.
                            style=(3,1,0,2,0,1,3,0,2,1,0,3,2,0,1,2,0)[(i*5+j*s+int(r/100))%17]
                            mounts.append([12+style,rot,*turn(axis*(dist/count/1000)),*turn(outward*size),
                                           *turn(vertical*size),*turn(p)])
                            # The return of each girder is visible when flying
                            # between the pressure hulls. Use low equipment
                            # where the roots of both legs converge.
                            if p.z>hub+2200:
                                inward=(inner-inside).normalized()*s
                                back=vertical.cross(inward)
                                # Stagger the tall hoists. Opposite service
                                # doors share a level but not a centreline.
                                section=(j+5*i+int(abs(y)/100))%13
                                duty=((2,3,2,0,2,1,2,1,3,2,0,2,1) if s<0 else
                                      (1,2,0,2,3,2,1,2,0,2,3,1,2))[section]
                                if duty in (0,1) and p.z<r*.68 and size*349*.719>w*.115:
                                    duty=2
                                mounts.append([16+duty,rot,*turn(inward*((inside-inner).length/count/1000)),
                                    *turn(back*(size*.719)),*turn(vertical*(size*1.14)),*turn(inner.lerp(inside,m))])
                    prev=a
                    inner=inside
                    last=h
