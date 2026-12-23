"""Y-up construction planes in metres, converted to Blender coordinates on assembly."""
import math
import random
from math import sin, cos, pi, tau
from mathutils import Vector

sides = (-1, 1)
def octagon(x,y,w,h,b):
    b = min(b,w*.47,h*.47)
    a,c=x-w*.5,x+w*.5
    l,r=y-h*.5,y+h*.5
    return [(a+b,l),(c-b,l),(c,l+b),(c,r-b),(c-b,r),(a+b,r),(a,r-b),(a,l+b)]

class Yard:
    def __init__(self,name,detail):
        self.name=name
        self.detail=detail
        self.faces=[]
        self.turned=[]
        self.angle=0
        self.rng=random.Random(name)
        self.parts=[]
        self.bevel=0

    def point(self,x,y,z):
        s,c=sin(self.angle),cos(self.angle)
        return (c*x+s*z,y,c*z-s*x)

    def skin(self,loops,coat,closed=False,trims=None):
        n=len(loops[0])
        if not closed: self.faces.append((coat,loops[0][::-1]))
        for k,r in enumerate(loops):
            if k==0 and not closed: continue
            q=loops[k-1]
            for i in range(n):
                j=(i+1)%n
                material=trims[i] if trims else coat
                self.faces.append((material,[q[i],q[j],r[j],r[i]]))
        if not closed: self.faces.append((coat,loops[-1]))

    def arc(self,section,a,b,coat,trims=None,steps=None):
        closed = abs(b-a-tau)<.00001
        count=steps or max(2,math.ceil((b-a)*41))
        rings=[]
        for i in range(count+int(not closed)):
            t=self.angle+b+(a-b)*i/count
            rings.append([(r*sin(t),y,r*cos(t)) for r,y in section])
        self.skin(rings,coat,closed,trims)

    def ring(self,r,y,w,h,c='steel',a=0,b=tau,bevel=0):
        self.arc(octagon(r,y,w,h,bevel or min(w,h)*.15),a,b,c)

    def fair(self,rows,c,axis=2,trim=None):
        rings=[]
        for z,x,y,w,h,b in rows:
            loop=octagon(x,y,w,h,b)
            if axis==2: rings.append([self.point(i,j,z) for i,j in loop])
            if axis==1: rings.append([self.point(i,z,-j) for i,j in loop])
            if axis==0: rings.append([self.point(z,j,-i) for i,j in loop])
        self.skin(rings,c,trims=trim)

    def rod(self,a,b,w,c='steel',h=None,n=4):
        p,q=Vector(a),Vector(b)
        normal=(q-p).normalized()
        u=normal.cross(Vector((0,0,1) if abs(normal.y)>.96 else (0,1,0))).normalized()
        v=normal.cross(u)
        r=.707107 if n==4 else .5
        profile=[u*(r*w*cos(tau*(i+.5)/n))+v*(r*(h or w)*sin(tau*(i+.5)/n)) for i in range(n)]
        if n>=8 and self.name.startswith('District'):
            # Only the barrel. Leave both caps and rectangular beams flat.
            self.turned.extend(range(len(self.faces)+1,len(self.faces)+n+1))
        self.skin([[self.point(*(x+i)) for i in profile] for x in (p,q)],c)

    def vessel(self,x,z,rows,c,n=20):
        self.skin([[self.point(x+sin(i*tau/n)*r,y,z+cos(i*tau/n)*r) for i in range(n)]
                  for y,r in rows],c)

    def conduit(self,points,d,c='alloy',n=8):
        line=[Vector(p) for p in points]
        loops=[]
        for i,p in enumerate(line):
            normal=(line[min(i+1,len(line)-1)]-line[max(i-1,0)]).normalized()
            u=normal.cross(Vector((1,0,0))).normalized()
            v=normal.cross(u)
            loops.append([self.point(*(p+(u*cos(tau*j/n)+v*sin(tau*j/n))*(d*.5))) for j in range(n)])
        self.skin(loops,c)

# Across each flight level three pressure halls sit in a C-shaped saddle.
# Tapered ribs terminate *inside* the two rolling flanges. Gaps between
# jackets expose a dark secondary beam, collector pipes and transfer lines.
def thermal_field(f,r,y,w,h,d,m,q,index):
    # Service wells follow the same sloping deck as the adjacent armour.
    # Long edges return around two unequal radiator banks and a header.
    def layer(u,v,lo,hi,a,b,coat,trim='steel'):
        def surface(x): return .531*d+(.353-.531*d)*(x+.111)/.404
        # All inserts follow the same five chords. Independently subdividing
        # narrow covers would lift them off the substrate on a long arc.
        def corner(x,z,t):
            part=min(4,int(t*5))
            frac=t*5-part
            angle=f.angle+m+(q-m)*part/5
            end=angle+(q-m)/5
            radius=r+w*x
            return (radius*((1-frac)*sin(angle)+frac*sin(end)),y+h*(surface(x)+z),
                    radius*((1-frac)*cos(angle)+frac*cos(end)))
        cuts=[b]+[j/5 for j in (4,3,2,1) if a<j/5<b]+[a]
        f.skin([[corner(x,z,t) for x,z in ((u,lo),(v,lo),(v,hi),(u,hi))] for t in cuts],
               trim,False,[trim,trim,coat,trim])
    layer(-.112,.293,-.075,.006,0,1,'basalt')
    for u,v in ((-.111,-.085),(.251,.292)):
        layer(u,v,-.014,.055,.01,.99,'pearl','slate')
    layer(-.081,.249,.003,.013,.055,.946,'seam')
    # Vary the actual plant, keeping the same curved flange and deck pitch.
    # A heat-exchanger field has two braced coolant trunks and a bank of
    # staggered inspection hatches. A collector has long divided glass runs.
    if index%3==1:
        for u in (-.052,.008):
            layer(u,u+.046,.009,.052,.082,.92,'slate','alloy')
            layer(u+.009,u+.037,.051,.056,.084,.918,'copper')
        for a,b in ((.074,.34),(.36,.697),(.718,.91)):
            layer(.078,.223,.008,.036,a,b,'alloy','steel')
            layer(.088,.203,.035,.038,a+.01,b-.01,'basalt')
            for k in range(5):
                u=.091+k*.022
                layer(u,u+.009,.037,.047,a+.014,b-.014,'pearl')
        for a in (.086,.28,.66,.91):
            layer(-.067,.064,.005,.061,a-.011,a+.011,'steel')
        return
    if index%3==2:
        for u,v in ((-.072,.132),(.145,.232)):
            layer(u,v,.01,.03,.067,.932,'blue')
            for j in range(4):
                a=.082+j*.212
                layer(u+.008,v-.008,.029,.035,a,a+.198,'cells')
            for j in range(5):
                a=.075+j*.212
                layer(u-.004,v+.004,.01,.053,a-.006,a+.006,'alloy')
        layer(.132,.145,.004,.046,.054,.946,'copper')
        return
    gap=.37+.1*(index%3)
    for a,b in ((.043,gap-.023),(gap+.023,.954)):
        layer(-.076,.042,.005,.021,a,b,'cells')
        layer(.048,.241,.005,.018,a,b,'blue')
        for i in range(6):
            u=.051+i*.031
            layer(u,u+.014,.013,.043,a+.006,b-.006,'alloy' if i in (0,5) else 'slate')
        for u in (-.061,-.032,-.003,.026):
            layer(u,u+.006,.018,.028,a,b,'steel')
    for a in (.021,gap,.978):
        layer(-.094,.268,-.006,.064,a-.018,a+.018,'pearl')
        layer(-.056,.207,.062,.072,a-.01,a+.01,'copper')

def thermal_shield(f, r, y, w, height, d, a, b, colour, index):
    """Swept roof. The longitudinal expansion bed follows the rim and
    terminates at the edge beams. All section depths are in metres."""
    outer = Vector((r+w*.293, y+height*.353))
    inner = Vector((r-w*.111, y+height*.531*d))
    along = inner-outer
    normal = Vector((along.y, -along.x)).normalized()
    def at(t, depth):
        return tuple(outer + t*along + depth*normal)
    split = (.23, .62, .62, .39, .23)[index%5]
    scale = min(1.,height/1750)
    lip = 5.*scale/along.length
    groove = 21.*scale/along.length
    # Keep both bearing surfaces at the mounting datum. Existing piping
    # crosses the expansion bed and sits on the far side of the return.
    def recess(t, depth):
        return at(t, -depth*scale)
    # Turn down both edges, rounding into a steel lip above a dark liner.
    profile = [(r-w*.112, y+height*.442*d), (r+w*.293, y+height*.307),
               recess(0,16), at(3*lip,0), at(.091,0), recess(.091+lip,4),
               recess(.091+1.6*lip,4), at(.091+2*lip,0),
               at(split-2*lip,0), recess(split,7), recess(split+lip,25),
               recess(split+groove,25), recess(split+groove+lip,7),
               at(split+groove+2*lip,0), at(.88,0), recess(.88+lip,6),
               recess(.88+2*lip,6), at(.88+3*lip,0), at(1-2*lip,0), recess(1,15)]
    f.arc(profile,a,b,'steel',['basalt','steel','alloy','pearl','steel','slate',
          'alloy',colour,'alloy','steel','seam','steel','alloy',colour,'alloy',
          'slate','alloy','pearl','steel','slate'],steps=4)
    # Reinforce only the ends that bear on a bulkhead. Interrupting the lip
    # here gives a sideways view down the joint when flying along the rim.
    for angle, sign in ((a, 1), (b, -1)):
        start, end = sorted([angle+sign*x/r for x in (4., 42. if sign>0 else 24.)])
        f.arc([at(.114,-18), at(.114,1), at(.126,3), at(.823,3),
               at(.872,1), at(.872,-18)],start,end,'slate',
              ['steel','alloy','pearl' if index%3 else 'alloy','steel','slate','basalt'],steps=1)


def orbital_band(f, r, y, w, height, count, colour, phase, split=0):
    t=tau/count
    f.angle=phase
    base='blue' if colour=='pearl' else 'steel'
    if not f.detail:
        f.ring(r,y,w*.55,height*.49,'basalt')
        f.ring(r+w*.43,y-height*.16,w*.105,height*.34,'slate')
        f.ring(r-w*.54,y+height*.09,w*.097,height*.135,'alloy')
        f.ring(r+w*.52,y+.02*height,w*.04,height*.033,'copper')
    else:
        for i in (-1,1):
            f.ring(r+i*w*.285,y-.14*height,w*.042,height*.042,'copper')
            f.ring(r+i*w*.225,y-height*.243,w*.061,height*.056,'alloy')
            f.ring(r+w*.45,y+height*.028*i,w*.015,height*.016,'steel')
    for j in range(count):
        a,b=j*t+.0014,(j+1)*t-.0014
        if not f.detail:
            f.ring(r,y-height*.16,w*1.155,height*.18,base,a-.004,a+.006)
            f.ring(r-w*.18,y,w*.93,height*.48,'steel',a-.005,a+.004)
        if split and j%split==split-1:
            if not f.detail:
                f.ring(r,y+.22*height,w*.48,height*.09,'pearl',a+.02,b-.01)
            continue
        a+=.004
        b-=.002
        # The three jackets have different centres and slopes. A narrow
        # parapet and a ribbon window follow the inner face exactly.
        d=1-.12*(j%3==0)
        if not f.detail:
            shape=[(-.522,-.1),(-.38,-.288),(.31,-.42),(.459,-.25),
                   (.47,.147),(.34,.32),(-.16,.518*d),(-.435,.36),(-.522,.17)]
            f.arc([(r+u*w,y+v*height) for u,v in shape],a,b,base,
                  ['steel','slate','basalt',base,'alloy',colour,colour,'pearl','blue'])
            f.ring(r+w*.397,y-.283*height,w*.225,height*.23,'steel',a,b)
            f.ring(r-w*.384,y-.242*height,w*.194,height*.14,'pearl',a,b)
            f.ring(r+w*.12,y-.403*height,w*.46,height*.096,'slate',a,b)
        else:
            f.ring(r-w*.52,y+.038*height,w*.043,height*.137,'glass',a,b)
            f.ring(r-w*.53,y+.128*height,w*.07,height*.04,'alloy',a,b)
            f.ring(r+w*.469,y-.018*height,w*.039,height*.207,'seam',a,b)
            f.ring(r+w*.49,y-.01*height,w*.022,height*.074,'atrium' if j%3 else 'glass',a+.001,b-.001)
            f.ring(r+w*.481,y+.130*height,w*.041,height*.046,'pearl',a+.002,b-.003)
            f.ring(r+w*.479,y-.15*height,w*.059,height*.07,'slate',a,b)
            f.ring(r+w*.435,y-.39*height,w*.049,height*.06,'copper',a,b)
            f.ring(r-w*.214,y+height*(.516*d-.033),w*.149,height*.047,base,a+.003,b-.005)
            f.ring(r-w*.212,y+height*(.516*d-.006),w*.076,height*.017,'cells',a+.005,b-.007)
            # Directional expansion joints and broken-out thermal tiles.
            n=4+(j*7+count)%3
            for k in range(n):
                m=a+(b-a)*k/n
                q=m+(b-a)*.975/n
                if (k==1+j%(n-2) and j%4!=3) or (k==n-2 and j%4==0):
                    thermal_field(f,r,y,w,height,d,m,q,j*7+k*5+count)
                    continue
                thermal_shield(f,r,y,w,height,d,m,q,'pearl' if (j+2*k)%13==0 else colour,j*7+k)
                if k==0 or k==n-1:
                    f.ring(r+w*.506,y+.057*height,w*.019,height*.016,
                           'ice' if k else 'gold',m+.001,m+.0035)
            if j%4==0:
                f.ring(r-w*.06,y+.493*d*height,w*.123,height*.052,'red',a+.013,a+.061)
        if not f.detail and j%3==1:
            f.ring(r+w*.355,y-.332*height,w*.368,.218*height,colour,a+.017,b-.033)
    f.angle=0

def crossover(f,side,y,hub,r,index):
    # An offset pressure gallery over the tapered run, with flared ends
    # on the roof and the cable trunk passing through its underside.
    w=abs(side)
    start=hub+2200
    span=r*.68-start
    line=[.148,.506,.841][index%3]
    length=min(span*.245,w*(1.09+.38*(index%2)))
    def profile(rows,coat,trims=None):
        sections=[]
        for t,x,v,a,b,cut in rows:
            z=start+line*span+t*length
            q=(z-start)/span
            xx=side*(.42-.077*q+x)
            yy=y+w*(.219-.078*q+v)
            sections.append((z,xx,yy,w*a,w*b,w*cut))
        f.fair(sections,coat,trim=trims)
    def rail(a,b,x,v,s,h,c):
        profile([(t,x,v,s,h,min(s,h)*.18) for t in (a,b)],c)
    profile([(-.5,0,-.013,.16,.108,.022),(-.32,0,.033,.365,.198,.039),
             (.24,.021,.044,.326,.183,.034),(.46,.018,0,.223,.126,.024)],
             'slate',['steel','steel','blue','pearl','alloy','pearl','blue','steel'])
    rail(-.281,.218,.012,.135,.268,.035,'steel')
    rail(-.297,.214,.012,.157,.293,.026,'ivory')
    for s in sides:
        rail(-.25,.211,.012+s*.135,.135,.013,.021,'office')
        rail(-.251,.176,.012+s*.112,.169,.018,.016,'copper')
        rail(-.321,.205,.013+s*.171,.062,.031,.026,'alloy')
    if index%2:
        for j in range(7):
            t=-.22+j*.047
            rail(t,t+.032,.013,.174,.181,.015,'blue')
    else:
        profile([(-.16,0,.154,.123,.051,.01),(-.052,0,.192,.112,.092,.02),
                 (.071,0,.205,.095,.113,.013),(.164,0,.162,.062,.035,.01)],'pearl')
        rail(-.024,.058,0,.262,.064,.021,'slate')
        rail(.006,.013,0,.307,.009,.085,'alloy')
        rail(.006,.013,0,.352,.009,.006,'strobe')

def spoke(f, r, y, w, hub, phase, number):
    for k in range(number):
        f.angle=phase+tau*k/number
        for sign in sides:
            side=sign*w
            if not f.detail:
                f.fair([(hub,side*.5,y,w*.84,w*.86,w*.14),
                        (hub+2200,side*.42,y,w*.498,w*.438,w*.095),
                        (r*.68,side*.343,y,w*.325,w*.282,w*.057),
                        (r*.829,side*.49,y,w*.438,w*.455,w*.092),
                        (r,side*1.77,y,w*.72,w*.738,w*.12)],'pearl',2,
                        ['steel','alloy','slate','blue','ivory','pearl','steel','blue'])
                f.rod((side*.38,y-w*.15,hub+200),(side*.2,y-w*.24,r-.15*w),
                      w*.176,'slate',w*.186)
                f.rod((side*.36,y,hub+620),(side*1.24,y,r-500),w*.059,'alloy')
            else:
                for j in range(3):
                    if j!=(k+sign)%4: crossover(f,side,y,hub,r,j+3*k+(3 if sign<0 else 0))
                f.rod((side*.38,y+w*.222,hub+2120),(side*.29,y+w*.152,r*.68),w*.142,'blue',w*.045)
                f.rod((side*.51,y+.14*w,hub+720),(side*.452,y+.066*w,r*.684),w*.068,'copper',n=8)
                for j in range(13):
                    z=hub+(r-hub)*(.17+.061*j)
                    x=side*(.42+.034*j/13)
                    f.rod((x,y-.174*w,z),(side*.19,y-.31*w,z+371),.048*w,'alloy')
                f.rod((side*.26,y+.051*w,r*.735),(side*.33,y+.214*w,r*.965),w*.056,'steel')
    f.angle=0

def residence(f):
    orbital_band(f,23800,17800,2670,1460,12,'ivory',.03,4)
    spoke(f,23800,17800,1400,3200,.654,3)
    if not f.detail:
        f.ring(3290,17800,426,1810,'steel')
        for s in sides:
            f.ring(3230,17800+s*831,510,140,'copper')
        f.ring(25900,17720,379,265,'pearl')
        f.ring(26240,17720,95,85,'steel')
    for j in range(24):
        f.angle=tau*j/24
        if not f.detail:
            f.rod((0,17660,23600),(0,17740,26250),178,'steel',129)
        elif j%2==0:
            f.rod((0,17580,24400),(-188,17720,25900),41,'alloy')
            f.rod((0,17580,24400),(188,17720,25900),41,'alloy')
            f.rod((0,17640,25990),(0,17910,25990),78,'blue')
            f.rod((0,17900,25990),(0,17977,25990),44,'ice')
    f.angle=0

def works(f):
    orbital_band(f,28600,-16600,1840,1720,12,'pearl',.091,3)
    spoke(f,28600,-16600,1790,3400,0,3)
    orbital_band(f,13100,-29700,1150,770,8,'alloy',.01)
    spoke(f,13100,-29700,910,2110,.61,3)
    if not f.detail:
        f.ring(27750,-17800,690,360,'steel')
        f.ring(29400,-17500,570,370,'pearl')
        f.ring(14300,-29700,230,167,'copper')
    for j in range(6):
        f.angle=tau*(j+.5)/6
        if not f.detail:
            f.fair([(-22100,0,-28000,510,640,148),(-19600,0,-28410,860,1110,174),
                    (-18400,0,-28500,1220,1700,290),(-16400,0,-28500,1810,2400,370)],'slate',1)
            f.rod((0,-29700,12700),(0,-29650,14410),336,'steel')
        for s in sides:
            for i in range(3 if j%2==0 else 2):
                x=s*(890+535*i)
                h=20800+i*1120 if j%2==0 else 20100-i*500
                if not f.detail:
                    f.rod((0,-18220,28500),(x,-17800,28300),210,'blue',380)
                    f.vessel(x,28300,[(-h,107),(-h+310,245),(-18300,255),(-17730,137)],'pearl')
                    f.vessel(x,28300,[(-18670,261),(-18480,261)],'red')
                else:
                    f.vessel(x,28300,[(-h+310,258),(-h+470,258)],'alloy')
                    f.conduit([(x,-h+250,28480),(x,-h+600,28560),(x,-18000,28565),
                               (x,-17700,28420),(x,-17360,28420)],71,'steel')
            if not f.detail:
                f.rod((s*90,-17680,27750),(s*1980,-16840,28200),265,'steel',161)
    f.angle=0


def equator(f):
    orbital_band(f,34800,0,3610,2230,18,'ivory',-.165,6)
    spoke(f,34800,0,2300,4450,0,3)
    if f.detail:
        customs(f)
    if not f.detail:
        f.ring(34000,-2020,490,286,'steel')
        f.ring(34000,-2190,330,147,'alloy')
        f.ring(37000,-170,550,340,'slate')
        f.ring(37500,-170,290,180,'copper')
    for i in range(72):
        f.angle=tau*i/72
        if not f.detail:
            f.rod((0,-510,35100),(0,-1980,33930),268,'steel',310)
            f.rod((0,-820,33410),(0,-1980,34000),264,'blue',300)
            f.rod((0,-580,35900),(0,-167,37650),450,'slate',265)
        else:
            for s in sides:
                f.rod((s*171,-550,35100),(s*177,-2040,34000),43,'alloy')
                f.rod((s*240,-515,36000),(s*220,-71,37500),56,'alloy')
            if i%2==0:
                f.rod((0,-180,37500),(0,-80,37500),75,'gold')
    for k in range(3):
        f.angle=(k*2+.86)*pi/3
        # Paired photovoltaic wings share a torque tube and a raked perimeter spar.
        if not f.detail:
            f.fair([(33600,0,-227,4150,2210,350),(36700,0,-435,2920,1960,337),
                    (38600,0,-780,1420,1200,330),(40200,0,-710,1720,1330,260),
                    (41600,0,-620,940,920,180)],'blue',trim=['slate','pearl','steel','slate','ivory','ivory','blue','blue'])
            f.rod((-6200,-690,39850),(6200,-690,39850),290,'alloy',340)
        for s in sides:
            def panel(x,y,offset=0):
                return (s*x,y,39850+(y+690)*.16+offset)
            if not f.detail:
                f.rod((s*1120,-310,36200),panel(6100,-690),186,'steel',275)
                for x in (1110,3620,6130):
                    f.rod(panel(x,-690),panel(x,-8800),108,'pearl',166)
                for y in (-1140,-5000,-8840):
                    f.rod(panel(1060,y),panel(6180,y),136,'alloy',192)
            for x in (2365,4875):
                for top in (-1210,-5070):
                    base=top+(-3710 if top==-1210 else -3700)
                    if not f.detail:
                        f.fair([(y,s*x,-panel(x,y)[2],2438,85,21) for y in (base,top)],'cells',1)
                        for y in (base+76,top-76):
                            f.rod(panel(x-1190,y),panel(x+1190,y),62,'copper',131)
                        continue
                    for face in sides:
                        for i in range(-2,3):
                            u=x+i*404
                            f.rod(panel(u,base,face*48),panel(u,top,face*48),
                                  34 if not i else 15,'alloy' if not i else 'blue')
                        for i in range(1,8):
                            y=base+(top-base)*i/8
                            f.rod(panel(x-1210,y,face*50),panel(x+1210,y,face*50),
                                  38 if i==4 else 15,'slate')
                if f.detail:
                    for side in sides:
                        f.rod(panel(x,-703),panel(x+side*1020,-1160),72,'steel')
                        for y in (-690,-5000,-8840):
                            u=x+side*1120
                            f.rod(panel(u-120,y),panel(u+120,y),243,'slate',270)
                    f.rod(panel(x,-8840),panel(x,-9030),460,'steel',218)
                    f.rod(panel(x,-9030),panel(x,-9100),116,'strobe')
    f.angle=0

def customs(f):
    # Pressurised concourses on the city side of the equator. The housing
    # runs in long scallops, terminating at the spoke or at exposed lifts.
    for j in range(18):
        a=-.165+j*tau/18+.012
        b=a+tau/18-.031
        if j%6==5: continue
        f.arc([(32600,-45),(32810,-141),(33040,11),(33060,407),
               (32960,704),(32810,639),(32570,140)],a,b,'slate',
              ['steel','blue','steel','steel','pearl','ivory','slate'])
        for r,y,w,h,coat in [(32580,121,48,98,'glass'),(32572,186,101,32,'pearl'),
                             (32592,41,85,36,'steel'),(32748,544,126,69,'alloy'),
                             (33146,628,118,92,'copper'),(36609,378,121,67,'slate'),
                             (36669,408,61,24,'alloy'),(36609,359,206,35,'blue')]:
            f.ring(r,y,w,h,coat,a,b)
        if j%3!=1:
            m=a+.093
            f.ring(32640,88,921,786,'blue',m,m+.091,174)
            f.ring(32240,142,501,390,'slate',m+.004,m+.084,103)
            f.ring(32051,172,251,220,'atrium' if j%2 else 'office',m+.006,m+.082,48)
            f.ring(32058,327,381,99,'ivory',m+.004,m+.084)
            f.ring(32058,13,310,67,'alloy',m+.006,m+.082)
            f.ring(32470,538,477,245,'pearl',m+.023,m+.081,76)
        for i in range(10):
            f.angle=a+.012+i*.031
            f.rod((0,48,32530),(0,916,33280),91,'steel',200)
            f.rod((0,260,32570),(0,919,33150),48,'pearl')
            f.rod((0,70,32514),(0,142,32517),43,'ice' if i%4 else 'gold')
            f.rod((0,394,36675),(0,-31,36960),83,'alloy')
            if i in (0,1,7):
                length=1254+f.rng.random()*744
                f.vessel(0,33180,[(583,143),(1020,167),(length,116),(length+90,73)],'slate',12)
                f.vessel(0,33180,[(length-198,140),(length-79,131)],'pearl',12)
                f.rod((0,length,33180),(0,length+426,33180),33,'alloy')
                f.rod((0,length+420,33180),(0,length+452,33180),47,'strobe')
        f.angle=0

def train(f):
    for i in range(8):
        for j in range(9):
            f.angle=tau*i/8+j*.006
            f.rod((0,-2240,34000),(0,-2430,34000),92,'steel',161)
            f.rod((-99,-2430,34000),(99,-2430,34000),165,'slate' if j%4 else 'red',222,8)
            for s in sides:
                f.rod((-49,-2440,34000+s*108),(47,-2440,34000+s*108),31,
                      'ice' if j==8 else 'hot' if j==0 else 'gold')
    f.angle=0

def terminal(f,index):
    # The same passenger/freight interchange meets the orbital line at three
    # levels. A opens onto a vaulted passenger court, B has two crane booms
    # projecting into space, C is a broadside cargo transhipment yard.
    f.angle=index*tau/3
    trim=['steel','alloy','slate','pearl','ivory','pearl','blue','basalt']
    if not f.detail:
        f.fair([(30400,0,0,3500,1210,277),(32900,0,70,5830,2280,417),
                (35100,0,280,6330,3030,513),(37400,0,370,4850,2620,663),
                (39200,0,420,2440,1740,430),(41400,0,220,1470,1050,238),
                (43100,0,120,1270,780,150)],'slate',trim=trim)
        f.fair([(33900,0,-1030,3830,1580,380),(37300,0,-830,2670,1450,347),
                (40000,0,-220,1730,1180,290),(42790,0,-87,1160,493,152)],'steel')
        f.fair([(32400,0,800,4000,690,158),(34600,0,1770,3920,890,173),
                (36400,0,2080,2740,700,239),(39200,0,1300,1460,500,118),
                (41600,0,733,850,147,55)],'pearl',trim=['steel','steel','blue','pearl','ivory','pearl','blue','steel'])
        if index==2:
            f.fair([(42560,0,120,1140,682,109),(43230,0,120,970,603,92),
                    (43450,0,120,715,499,82)],'blue')
    else:
        for x in [-360,360]:
            f.conduit([(x,2070,34400),(x,2380,36100),(x,2340,36600),(x,1480,39500),
                      (x,840,41600),(x,506,43050)],88,'copper')
        for s in sides:
            f.fair([(36400,s*1120,2340,363,262,56),(39100,s*590,1510,244,238,57),
                    (41690,s*330,796,147,126,37)],'steel')
            f.rod((s*1300,2090,36400),(s*668,1320,39300),129,'glass',256)
            f.rod((s*932,377,40500),(s*610,340,43070),105,'slate',195)
            f.rod((s*971,369,40500),(s*657,330,43070),38,'atrium',81)
            for i in range(6):
                z=40500+i*417
                x=s*(982-i*61)
                # Twin frames. A single deep rib reads as a moulded fin.
                for dz in (0,39,78): f.fair([(z+dz,x,238,163,367,39),(z+dz+13,x,239,161,364,39)],'slate' if dz==39 else 'alloy')
            for j in range(3):
                f.rod((s*(377+j*64),-470,40770),(s*(325+j*61),-305,42710),51,'steel',n=8)
    for s in sides:
        # Composite piers and lateral access going out to the free-standing
        # remote docks. Individual aprons have a clear view out over the limb.
        reach = 45010 if index==0 and s==1 else 42840 if index==0 else 44200 if index==1 else 40400
        x=s*(3260 if index==0 else 4190 if index==1 else 5360)
        if not f.detail:
            f.fair([(32700,s*3600,-380,2080,1510,300),(34800,s*4200,-145,2770,2430,560),
                    (36900,s*4150,120,2260,2080,489),(39600,x,244,1140,1150,260),
                    (reach-350,x,260,824,890,166),(reach,x,245,698,640,146)],'slate',trim=trim)
            f.rod((s*1170,390,38600),(x,350,39950),779,'pearl',509)
            f.rod((s*665,-38,41020),(x,189,40240),409,'blue',274)
            f.rod((s*2450,-1800,36100),(x,110,39800),582,'steel',401)
            # Load-transfer fillets below the outriggers.
            f.rod((s*2360,-1420,35000),(s*2330,-1840,36520),1300,'blue',1640)
            if index==0 and s==1:
                f.fair([(981,x,-(reach-770),618,660,134),(3540,x,-(reach-1010),473,570,102),
                        (4860,x,-(reach-1700),237,360,61)],'pearl',1)
                f.rod((x,4680,reach-1700),(x,6120,reach-1700),38,'alloy')
            elif index==1:
                f.rod((x,820,38200),(x,1910,41800),401,'steel',340)
                f.rod((x,1910,41800),(x,690,reach-1640),215,'alloy')
                f.rod((x,1830,41290),(x,2030,reach+320),340,'copper',316)
                f.rod((x,1430,reach+190),(x,2180,reach+190),421,'steel')
        else:
            for t in sides:
                if reach<41500: break
                f.rod((x+385*t,358,39650),(x+383*t,325,reach-1500),62,'glass',163)
                f.rod((x+390*t,466,39650),(x+389*t,433,reach-1500),70,'alloy',41)
                f.rod((x+357*t,704,39600),(x+322*t,655,reach-1500),64,'red' if not index else 'steel',50)
            for j in range(9):
                z=39710+j*(reach-1500-39700)/9
                if reach<41500: break
                f.rod((x-467,515,z),(x+467,515,z),80,'slate',166)
                f.rod((x-s*462,569,z),(x-s*360,569,z),24,'gold' if j%3 else 'ice')
            f.rod((s*1210,536,38750),(x,460,40100),344,'blue',193)
            f.rod((s*1280,586,38940),(x,515,40290),151,'glass',89)
        harbour_lift(f,s,x,reach,index)
        if index==2:
            cargo(f,s,x)
    f.angle=0

def cargo(f,s,x):
    if not f.detail:
        f.rod((x,-340,38140),(x+s*8190,-1800,36900),881,'steel',1030)
        f.rod((s*4650,-570,36180),(x+s*8400,-1880,36920),466,'alloy',590)
    for i in range(5):
        a=x+s*(2490+i*1330)
        z=37760-206*i
        y=-780-i*218
        h=3500+610*(i%3)
        if not f.detail:
            f.vessel(a,z,[(y-h,219),(y-h+412,496),(y-390,510),(y,371),(y+439,280)],'pearl')
            f.vessel(a,z,[(y-1200,513),(y-860,513)],'blue')
        else:
            f.vessel(a,z,[(y-h+440,502),(y-h+510,502)],'red')
            f.conduit([(a,y-h, z),(a,y-h, z+190),(a,y-h+400,z+509),(a,y-180,z+511),
                       (a,y+177,z+280)],69,'copper')


def lift_gallery(f,x,z,side,index):
    """Concentric bearing, segmented pressure jacket and two maintenance cars."""
    # The outer race follows the 40 sided steel flange. Both trolley rails
    # stand on a common web over the projecting lip of the transfer deck.
    for coat,section in [
        ('basalt',[(917,491),(920,496),(941,496),(946,491)]),
        ('alloy',[(920,495),(921,499),(923,499),(924,495)]),
        ('slate',[(939,495),(940,501),(943,501),(945,495)]),
        ('blue',[(955,475),(959,478),(962,475),(964,466)]),
        ('alloy',[(963,461),(966,464),(968,461)]),
        ('steel',[(1072,401),(1077,422),(1087,424),(1090,416)]),
        ('alloy',[(1086,422),(1087,427),(1089,427),(1091,417)]),
        ('slate',[(1224,395),(1229,416),(1243,425),(1253,410)])]:
        f.vessel(x,z,section,coat,40)
    for j in range(20):
        a=tau*(j+.5)/20
        # Local U runs around the tower, Y up, R outward. The 20 facets
        # of the well set the rake of the jacket; the rails have twice
        # as many facets. Seat each rib in the underlying face.
        def xyz(u,y,r):
            return x+r*sin(a)+u*cos(a),y,z+r*cos(a)-u*sin(a)
        def line(p,q,d,c,n=8):
            f.rod(xyz(*p),xyz(*q),d,c,n=n)
        def jacket(rows,coat,trims=None):
            rings=[]
            for y,u,r,w,d,b in rows:
                rings.append([f.point(*xyz(k,y,-t)) for k,t in octagon(u,-r,w,d,b)])
            f.skin(rings,coat,trims=trims)
        style=(j*7+index*3+side)%9
        # Access ribs replace the old square spars that cut through glass.
        if abs(sin(a))>.78:
            jacket([(960,0,446,34,51,6),(979,0,446,32,55,6),
                    (1074,0,418,21,36,4),(1218,0,410,19,30,4),
                    (1246,0,425,28,58,5),(1322,0,438,37,48,7)],'slate',
                   ['pearl','alloy','blue','slate','steel','slate','blue','alloy'])
            for s in sides:
                line((s*6,980,474),(s*4,1074,437),3,'alloy')
                line((s*4,1074,437),(s*4,1218,426),3,'alloy')
        # Unequal insulated leaves either side of a continuous recessed
        # cable chase. The top and toe returns expose the dark substrate.
        chase=23 if j%3 else -22
        jacket([(961,0,422,125,24,3),(1076,0,398,117,21,3)],'blue')
        for l,r in [(-61,chase-9),(chase+9,61)]:
            m=(l+r)/2
            if abs(sin(a))>.78 and l<0<r: continue
            col=('pearl','alloy','slate','steel','alloy','pearl','alloy','slate','steel')[style]
            jacket([(966,m,431,r-l-5,13,2),(973,m,430,r-l,19,3),
                    (1058,.94*m,412,r-l-3,18,3),(1067,.94*m,408,r-l-8,11,2)],
                   col,[col,'alloy','steel','slate','steel','slate','steel','alloy'])
            def plane(t): return 439.5-(t-973)*.212
            # The panel return folds over a compressible seal at the foot.
            def trim(u,v,t,diam,stand,coat):
                line((u,t,plane(t)+stand),(v,t,plane(t)+stand),diam,coat,4)
            trim(l+4,r-4,976,1.42,.23,'slate')
            trim(l+6,l+15,978,1.2,.35,'alloy')
            if r-l>60:
                # Shrouded exchanger and service bypass use different
                # cutouts, with a folded rim and centre blade supports.
                y=993+style%3*22
                if style in (0,3,7):
                    for u in (-11,11):
                        jacket([(t,m+u,plane(t)+1,19,4,1) for t in (y-12,y+12)],'blue')
                        jacket([(y-10,m+u,plane(y-10)+2,15,4,1),
                                (y-7,m+u,plane(y-7)+4,16,6,2),
                                (y+9,m+u,plane(y+9)+3,16,6,2)],'alloy')
                        trim(m+u-5,m+u+5,y+5,1.6,6,'steel')
                        trim(m+u-4,m+u,y+5,.67,6.9,'amber')
                else:
                    jacket([(t,m,plane(t),49,5,1) for t in (y-10,y+10)],'basalt')
                    for i in range(10):
                        t=y-7.7+i*1.7
                        trim(m-22,m+22,t,.83,2.77,'alloy')
                    for u in (-23,-8,8,23):
                        line((m+u,y-10,plane(y-10)+3),(m+u,y+10,plane(y+10)+3),1.46,'steel',4)
                    for t in (y-10,y+10): trim(m-25,m+25,t,2.22,2.7,'pearl')
                trim(m-19,m+19,1054,.94,.18,'steel')
                trim(m+7,m+16,1052,1.3,.27,'red')
        for u,diam,c in [(chase-4,4,'copper'),(chase+2,6,'alloy')]:
            line((u,962,439),(.94*u,1076,414),diam,c)
        for y in (974,1017,1065):
            u=chase*(1-.00055*(y-962))
            line((u-10,y,442-(y-962)*.22),(u+10,y,442-(y-962)*.22),4,'steel',4)
        # A sunken pivot bridges each expansion joint on the bearing.
        for k in (-1,1):
            t=a+k*tau/80
            def at(r,h): return x+r*sin(t),h,z+r*cos(t)
            f.rod(at(494,931),at(498,931),12,'steel',n=16)
            f.rod(at(497,931),at(499,931),9.5,'alloy',n=16)
            f.rod(at(498,931),at(499.4,931),7.4,'basalt',n=16)
            f.rod(at(499,931),at(500,931),5,'slate',n=8)
            # Short runners follow the exact chord of the return.
            for h in (926,936):
                ends=[(x+497*sin(t)+u*cos(t),h,z+497*cos(t)-u*sin(t)) for u in (-32,32)]
                f.rod(*ends,2.8,'alloy',n=6)
        if style in (1,5):
            # Inspection cradle clamped across both runners.
            jacket([(912,0,497,49,12,2),(918,0,500,67,22,4),
                    (941,0,500,67,22,4),(949,0,495,51,14,2)],'steel')
            jacket([(919,0,512,50,5,1),(938,0,512,58,6,1)],'pearl')
            line((-20,930,515),(14,930,515),5,'blue',4)
            line((-18,930,518),(-3,930,518),1.2,'gold',4)
            for s in sides:
                line((s*25,913,506),(s*31,943,507),5,'alloy',4)
                line((s*31,945,502),(s*30,961,463),4,'copper')

def sector(f,x,z,a,b,rows,coat,trims=None,n=16):
    """A closed profile of (radius, height) swept from bearing a to b."""
    count=max(1,round((b-a)*n/tau-.2))
    f.skin([[f.point(x+r*sin(t),y,z+r*cos(t)) for r,y in rows]
            for t in (b+(a-b)*i/count for i in range(count+1))],coat,trims=trims)

def storeys(f,x,z,y,top,reach,seed,core,n=16):
    """Decks around a shaft. Each is a ring of rooms of unequal reach, height
    and paint with recesses between them, so no two sides look alike.
    `reach` gives the outline at a height."""
    rnd=random.Random(seed)
    up=1 if top>y else -1
    step=tau/n
    lean=None
    while abs(top-y)>40:
        h=min(rnd.choice((44,58,58,76,96,124,168)),abs(top-y))
        lo,hi=sorted((y,y+up*h))
        ro=reach((lo+hi)*.5)
        coat=rnd.choice(('ivory','ivory','pearl','pearl','alloy','slate'))
        i=rnd.randrange(n)
        end=i+n
        while i<end:
            k=min(rnd.choice((1,1,2,2,3,4)),end-i)
            out=ro*rnd.choice((1,1,1.05,1.09,.94,.88))
            c=coat if rnd.random()<.7 else rnd.choice(('alloy','slate','pearl','steel','ivory'))
            l,m=lo+rnd.choice((0,0,0,9)),hi-rnd.choice((0,0,0,12,22))
            void=rnd.random()<.15
            if void: out,c=ro*.74,'steel'
            p,q=i*step+.006,(i+k)*step-.006
            cut=min(13,h*.16)
            if not f.detail:
                sector(f,x,z,p,q,[(core*.8,l),(out-cut,l),(out,l+cut),(out,m-cut),(out-cut,m),(core*.8,m)],c,
                       ['basalt','slate',c,'alloy' if c!='alloy' else 'pearl','slate',c],n)
            else:
                # Glazing between the slabs, broken by fire walls.
                floors=max(1,int((m-l-2*cut)/19))
                for j in range(floors):
                    if void or rnd.random()<.42: continue
                    v=l+cut+5+j*19
                    s0=p+rnd.uniform(.02,.16)*k
                    while s0<q-.05:
                        s1=min(q-.02,s0+rnd.choice((.05,.09,.16,.24)))
                        sector(f,x,z,s0,s1,[(out-3,v),(out+1.2,v),(out+1.2,v+8),(out-3,v+8)],rnd.choice(('glass','office','office','atrium','hotel')),n=n)
                        s0=s1+rnd.choice((.012,.03,.09))
                # Fascia of the deck, and plant in its open bays.
                sector(f,x,z,p+.004,q-.004,[(out-cut-4,m-1),(out-cut+3,m-1),(out-cut+3,m+4),(out-cut-4,m+4)],'alloy',n=n)
                if void:
                    for j in range(k*4):
                        t=p+(q-p)*(j+.5)/(k*4)
                        d=rnd.choice((13,19,28))
                        at=lambda r,v: (x+r*sin(t),v,z+r*cos(t))
                        f.rod(at(out+d*.5,l+2),at(out+d*.5,m-2),d,rnd.choice(('alloy','copper','steel','pearl')),n=8)
            i+=k
        gap=rnd.choice((7,7,14,22,34))
        y+=up*(h+gap)
        if f.detail and gap>12:
            g0,g1=sorted((y,y-up*gap))
            for i in range(n*2):
                t=(i+.5)*step/2
                r=ro*(.8 if i%2 else .89)
                f.rod((x+r*sin(t),g0-3,z+r*cos(t)),(x+r*sin(t),g1+3,z+r*cos(t)),15,'steel' if i%4 else 'alloy')
    return y

def outline(rows):
    """Straight lines through (height, radius)."""
    def at(y):
        for (a,p),(b,q) in zip(rows,rows[1:]):
            if y<=b: return p+(q-p)*max(0,(y-a)/(b-a))
        return rows[-1][1]
    return at

def buttress(f,x,z,rows,bearings,w,coat):
    """Tapered main frame up the side of a tower: (height, inner, outer)."""
    for t in bearings:
        u=Vector((cos(t),0,-sin(t)))
        o=Vector((sin(t),0,cos(t)))
        base=Vector((x,0,z))
        ring=lambda y,a,b,k: [tuple(base+o*r+u*(v*k)+Vector((0,y,0))) for r,v in ((a,-w*.5),(b-w*.2,-w*.5),(b,-w*.3),(b,w*.3),(b-w*.2,w*.5),(a,w*.5))]
        if not f.detail:
            f.skin([[f.point(*p) for p in ring(y,a,b,1)] for y,a,b in rows],coat,trims=['slate','slate','steel',coat,'steel','slate'])
        else:
            for (y,a,b),(v,c,d) in zip(rows,rows[1:]):
                n=max(1,round((v-y)/120))
                for i in range(n):
                    k=(i+.5)/n
                    p=base+o*(b+(d-b)*k)+Vector((0,y+(v-y)*k,0))
                    f.rod(tuple(p-u*w*.56-o*w*.16),tuple(p+u*w*.56-o*w*.16),w*.36,'slate',13)
            (y,a,b),(v,c,d)=rows[0],rows[-1]
            for q in (-.12,.12):
                f.conduit([tuple(base+o*(r+4)+u*w*q+Vector((0,h,0))) for h,_,r in rows],9,'copper' if q<0 else 'alloy')

def aerials(f,x,z,y,r,seed,n=9):
    """Uneven crop of masts on a tower head."""
    rnd=random.Random(seed)
    if not f.detail: return
    for i in range(n):
        t=tau*(i+rnd.random()*.6)/n
        d=r*rnd.uniform(.2,.95)
        h=rnd.choice((60,90,140,140,260,420))
        p=(x+d*sin(t),y-30,z+d*cos(t))
        f.rod(p,(p[0],y+h*.6,p[2]),rnd.uniform(9,17),'alloy')
        f.rod((p[0],y+h*.55,p[2]),(p[0],y+h,p[2]),rnd.uniform(3,7),'steel')
        if h>200: f.rod((p[0],y+h-3,p[2]),(p[0],y+h+5,p[2]),9,'strobe')
        for k in range(rnd.randint(0,3)): f.rod((p[0]-26,y+h*(.3+.17*k),p[2]),(p[0]+26,y+h*(.3+.17*k),p[2]),5,'alloy')

def harbour_lift(f,s,x,reach,index):
    """Tower at the head of a pier. The pier ends in one hull; the lift stack
    rises from its roof and hangs from its keel."""
    z=reach-770
    seed='lift/%d/%d'%(index,s)
    tall=index==0 and s==1
    diagonal=[tau*(i+.5)/4 for i in range(4)]
    if not f.detail:
        f.fair([(max(reach-1900,38700),x,235,930,860,190),(reach-1480,x,170,1400,1080,250),(reach-250,x,170,1400,1080,250),
                (reach-60,x,166,1190,850,210),(reach+30,x,166,870,640,160)],'slate',
               trim=['basalt','steel','slate','pearl','ivory','pearl','slate','steel'])
        # Shaft of the lifts. The gallery is fitted to this taper.
        f.vessel(x,z,[(610,591),(980,426),(1540,306)],'slate')
        f.vessel(x,z,[(1500,300),(1990 if index!=1 else 1700,190)],'steel')
        f.vessel(x,z,[(-1590,70),(-1400,190),(-300,330)],'steel')
    else:
        lift_gallery(f,x,z,s,index)
    storeys(f,x,z,690,905,outline([(690,610),(905,560)]),seed+'/plinth',430)
    storeys(f,x,z,1335,1600 if index==1 else 1790,outline([(1335,505),(1500,540),(1640,500),(1800,400)]),seed+'/head',330)
    if index!=1 and not tall: storeys(f,x,z,1800,2080,outline([(1800,330),(1950,240),(2080,130)]),seed+'/crown',150,12)
    storeys(f,x,z,-385,-1500,outline([(-1520,150),(-1330,270),(-1010,400),(-800,460),(-385,560)]),seed+'/keel',200)
    buttress(f,x,z,[(560,420,665),(930,400,650),(1330,360,590),(1500,330,585),(1660,300,520)],diagonal,104,'pearl')
    buttress(f,x,z,[(-1180,150,372),(-830,250,520),(-330,330,640)],diagonal,96,'alloy')
    aerials(f,x,z,1620 if index==1 else 1800 if tall else 2080,360 if index==1 or tall else 150,seed)
    if tall and f.detail:
        for i in range(9):
            y=1910+i*177
            f.rod((x-255,y,z+240-23*i),(x+270,y,z+240-23*i),56,'blue',81)
        for t in sides:
            f.rod((x+t*255,1800,z+264),(x+t*192,3510,z+48),67,'alloy')
            f.rod((x+t*216,3510,z+48),(x+t*99,4810,z-743),64,'steel')
            f.rod((x+t*173,4530,z-822),(x+t*127,5350,z-922),33,'steel')
            f.rod((x+t*64,4780,z-815),(x+t*54,5790,z-870),11,'alloy')
        f.rod((x,1710,z+263),(x,3510,z+69),424,'glass',41)
        f.rod((x,3520,z+67),(x,4770,z-714),234,'red',40)
    # Halfway along, the substation that feeds the pier.
    xx,at=.5*(s*4150+x),38300
    if not f.detail:
        f.vessel(xx,at,[(700,470),(1180,350),(1640,190)],'steel')
        f.vessel(xx,at,[(-1420,120),(-1100,300),(-420,420)],'steel')
    storeys(f,xx,at,900,1560,outline([(900,560),(1130,520),(1350,430),(1560,300)]),seed+'/plant',300)
    storeys(f,xx,at,-560,-1330,outline([(-1340,200),(-1100,350),(-560,520)]),seed+'/sump',200)
    buttress(f,xx,at,[(760,400,625),(1180,350,575),(1420,260,460)],diagonal,92,'pearl')
    aerials(f,xx,at,1560,250,seed+'/plant')
    if not f.detail: return
    # Airside bridge across the nose, with swept transoms.
    f.fair([(reach+26,x,144,830,529,152),(reach+85,x,144,793,463,111),
            (reach+106,x,144,708,393,88)],'basalt')
    f.fair([(reach+85,x,168,713,287,78),(reach+139,x,168,666,223,56)],'glass')
    f.fair([(reach+13,x,318,856,133,57),(reach+158,x,301,772,84,21),
            (reach+188,x,293,757,47,19)],'pearl')
    f.rod((x-320,109,reach+142),(x+320,109,reach+142),25,'slate',49)
    for i in range(-5,6):
        f.rod((x+i*54,49,reach+141),(x+i*61,273,reach+168),16,'steel')
        f.rod((x+i*54,269,reach+165),(x+i*54+27,269,reach+165),11,'gold' if i%3 else 'ice')
    for t in sides: f.rod((x+t*344,298,reach+173),(x+t*343,344,reach+146),12,'strobe')
    if reach<41500: return
    # A gallery spans the return to each terminal. Exposed conduits
    # run along the lower edge and feed the service tower.
    start,end=39650,reach-1500
    for j in range(11):
        u=(j+.5)/11
        zz=start+(end-start)*u
        xx=x-s*(506-103*u)
        f.rod((xx,9,zz),(xx,624,zz-31),76,'slate',138)
        f.rod((xx-s*46,440,zz),(xx-s*46,602,zz),27,'copper')
        if j%3==0: f.rod((xx-s*57,471,zz),(xx-s*57,503,zz),26,'ice')
    for t in range(3):
        f.rod((x-s*532,78+t*64,39620),(x-s*442,78+t*64,end),37,'alloy' if t else 'copper',n=8)
    f.rod((x-s*516,382,39610),(x-s*426,384,end),69,'office',202)
    f.rod((x-s*532,510,39610),(x-s*440,510,end),89,'pearl',35)
