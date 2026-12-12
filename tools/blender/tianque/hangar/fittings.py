"""Production details shared by the pressure transfer and anchorages."""
from loft import *

# Enamel, abraded galvanized steel, insulation, flush anodized trim.
TE=(.152,.213,.198)
IRON=(.134,.148,.156)
STEEL=(.283,.266,.235)
PLATE=(.318,.354,.336)
EDGE=(.421,.419,.377)
PAINT=(.458,.463,.411)
BRONZE=(.345,.157,.046)
ORANGE=(.533,.134,.027)
MUSTARD=(.518,.291,.042)
SEAL=(.019,.022,.023)
RUBBER=(.026,.028,.027)
MILK=(.635,.663,.596)
OIL=(.047,.048,.045)
LIME=(.469,.566,.353)
LAMP=(.937,.828,.647,1)
LAMP2=(.631,.694,.702,1)
LAMP3=(.468,.691,.751,1)
OXY=(.024,.178,.169,1)
GUIDE=(.09,.698,.53,1)
NOTICE=(.973,.286,.031,1)
COAL=(.045,.039,.037)
CHROME=(.464,.439,.392)

def fillet(x,y,w,h,r,steps):
    # Counterclockwise corner arcs, starting at the lower right.
    r=min(r,.494*w,.494*h)
    for i,(a,b) in enumerate(((1,-1),(1,1),(-1,1),(-1,-1))):
        cx=x+a*(.5*w-r)
        cy=y+b*(.5*h-r)
        for j in range(steps+1):
            angle=pi*.5*(i-1+j/steps)
            yield cx+r*cos(angle),cy+r*sin(angle)

def rounded(f,x,y,z,w,h,d,c,r=.038,b=.007,n=4,edge=None):
    # Cast face with constant-radius corners and a rolled outer edge.
    # Side faces end exactly at the start of the lip, with no stack of caps.
    r=min(r,min(w,h)*.47)
    b=min(r*.86,b,d*.7)
    def row(q,inset):
        pts=fillet(x,y,w-2*inset,h-2*inset,r-inset,n)
        return [f.p(a,t,q) for a,t in pts]
    rear=row(z-d,0)
    lip=row(z-b,0)
    poly(rear[::-1],c)
    loft([rear,lip],c,caps=False)
    if b>.0001:
        for i in range(1,4):
            a=i*pi/6
            current=row(z-b*(1-sin(a)),b*(1-cos(a)))
            loft([lip,current],edge if edge and i==2 else c,caps=False)
            lip=current
    poly(lip,c)

def gasket(f,x,y,z,w,h,r,thick,c,n=5):
    outer=[f.p(a,t,z) for a,t in fillet(x,y,w,h,r,n)]
    inner=[f.p(a,t,z) for a,t in fillet(x,y,w-2*thick,h-2*thick,r-thick,n)]
    loft([outer,inner],c,caps=False)

def horizontal(f,x,z):
    # A local work plane centred on a vertical shaft. Positive plane depth
    # points up so that a lathe profile is specified directly in heights.
    return Plane(f.p(x,0,z),f.u,-f.n)

def lathe(f,x,y,spec,sides=8,col=IRON):
    # Captive, concentric machined profiles. Each course can carry its own
    # oxide, rubber, facing or brass rather than stacking coplanar caps.
    def ring(r,z):
        return [f.p(x+r*cos(tau*(i+.5)/sides),y+r*sin(tau*(i+.5)/sides),z) for i in range(sides)]
    last=ring(*spec[0][:2])
    for step in spec[1:]:
        r,z=step[:2]
        course=ring(r,z)
        loft([last,course],step[2] if len(step)>2 else col,caps=False)
        last=course
    poly(last,spec[-1][2] if len(spec[-1])>2 else col)

def thread(f,x,y,z,d=.031,t=EDGE):
    d*=.5
    lathe(f,x,y,[(d*1.41,z-d*.18),(d*1.41,z+d*.29,D),(d*.91,z+d*.31,A),
                 (d*.88,z+d*.74,t),(d*.573,z+d*.76,IRON)],6)
    f.fill(x,y,d*.67,d*.17,z+d*.82,B)

def wedge(f,xy,d,z,c,wall=D,flip=False):
    if flip:xy=xy[::-1]
    result=[[f.p(a,b,q) for a,b in xy] for q in (d,z)]
    loft(result,wall,caps=False)
    poly(result[-1],c)

def cable(f,path,r,c,sides=12,detail=1):
    # Cut the tangent distance on each side of a bend, then trace a curved
    # fillet. The endpoint tangents of the lead remain coaxial with the plugs.
    nodes=[Vector(f.p(*p)) for p in path]
    vectors=[nodes[0]]
    for a,b,d in zip(nodes,nodes[1:],nodes[2:]):
        v,w=b-a,d-b
        angle=v.angle(w,0)
        if angle<.045:
            vectors.append(b)
            continue
        l=min(v.length,w.length)*.474
        p,q=b-v.normalized()*l,b+w.normalized()*l
        count=max(2,math.ceil(angle*detail*3.6))
        for i in range(count+1):
            t=i/count
            vectors.append(p*(1-t)**2+b*(2*t*(1-t))+q*t*t)
    vectors.append(nodes[-1])
    loops=[]
    for i,p in enumerate(vectors):
        d=(vectors[min(len(vectors)-1,i+1)]-vectors[max(0,i-1)]).normalized()
        if i==0:
            a=d.cross(f.n if abs(d.dot(f.n))<.95 else f.v).normalized()
        else:
            a=(a-d*d.dot(a)).normalized()
        b=d.cross(a)
        loops.append([tuple(p+(a*cos(tau*j/sides)+b*sin(tau*j/sides))*r) for j in range(sides)])
    loft(loops,c)

def plate(f,x,y,z,w,h,d,c,cut=.06,lip=.012):
    t=min(w,h)
    f.wafer(x,y,w,h,z,d,c,min(cut,t*.36),min(lip,t*.15,d*.53))

def slot(f,x,y,z,w,h,k,c=IRON):
    # A row of stamped louvers; the top edge of each blade catches light.
    f.fill(x,y,w,h,z,B,min(w,h)*.07)
    step=h/(k+.16)
    for i in range(k):
        a=y+(i+.5)*step-h*.5
        poly([f.p(x+q*w*.473,a+t*step,z+.003+.21*step*(.5-t)) for q,t in
              [(-1,-.314),(1,-.314),(1,.315),(-1,.315)]],c)
        f.fill(x,a-.299*step,w*.94,step*.065,z+.003+.176*step,A)

def quick(f,x,y,z,r,plugged=True):
    # Segmented locking collar around a recessed hose socket.
    lathe(f,x,y,[(a*r,z+d*r,c) for a,d,c in
                 [(1.27,-.17,D),(1.27,.13,S),(1.17,.23,EDGE),(.93,.23,T),
                  (.91,.26,B),(.91,.42,S),(.98,.48,BRONZE),(.99,.88,STEEL),
                  (.92,.94,CHROME),(.723,.94,S),(.709,.67,D),(.66,.65,B)]],28)
    if plugged:
        lathe(f,x,y,[(a*r,z+d*r,c) for a,d,c in
                     [(.664,.62,B),(.664,1.016,RUBBER),(.577,1.061,IRON),
                      (.52,1.087,STEEL),(.52,1.34,T),(.414,1.49,B)]],20)
    else:
        lathe(f,x,y,[(.61*r,z+.643*r),(.61*r,z+.674*r,IRON),(.521*r,z+.709*r,CHROME),
                     (.487*r,z+.712*r,RUBBER),(.404*r,z+.683*r,B)],20)
        for k in range(3):
            angle=k*tau/3+.21
            lathe(f,x+r*.23*cos(angle),y+r*.23*sin(angle),
                  [(.079*r,z+.674*r),(.076*r,z+.782*r,BRONZE),(.057*r,z+.804*r,EDGE)],10)
    for i in range(4):
        t=tau*(i+.5)/4
        lathe(f,x+r*1.079*cos(t),y+r*1.079*sin(t),
              [(.094*r,z+.212*r),(.089*r,z+.286*r,IRON),(.049*r,z+.289*r,B)],6)

def label(f,x,y,z,w,h,top,ink=MILK,bg=OIL):
    f.fill(x,y,w,h,z,bg,h*.053)
    f.print(x-.07*w,y+.117*h,z+.0017,top,w*.72,h*.404,ink)
    for i in range(4):
        f.fill(x-.224*w,y-(.116+i*.061)*h,w*(.346-i*.038),h*.026,z+.0018,A)
    for j in range(9):
        f.fill(x+(.103+j*.027)*w,y-.224*h,w*(.01+.004*(j%3)),.215*h,z+.0018,ink)
    f.fill(x+.433*w,y,w*.031,h*.825,z+.0022,MUSTARD)

def return_line(f,x,y,z,w,k=3,r=.037):
    for i in range(k):
        h=y+(i-(k-1)/2)*r*2.47
        l=x-w*.5
        b=x+w*.5
        c=(STEEL,D,BRONZE,S)[i%4]
        cable(f,[(l,h,z-.41),(l,h,z-.174),(l+.043,h,z-.066),(l+.129,h,z),
                (b-.131,h,z),(b-.044,h,z-.067),(b,h,z-.179),(b,h,z-.434)],r,c)
    for t in range(int(w/1.49)+2):
        a=x+(.5-t/(int(w/1.49)+1))*(w-.537)
        f.wafer(a,y,.093,r*(k*2.47+.82),z+r+.023,.46,S)
        f.fill(a,y,.034,r*(k*2.47),z+r+.026,EDGE)

def embedded(f,x,y,w,h,z,coat=TE):
    # A deep seal and a floating access panel with retaining clips.
    k=min(w,h)
    plate(f,x,y,z,w,h,.107,B,k*.11)
    plate(f,x,y,z+.03,w-.067,h-.067,.073,coat,k*.103)
    f.ring(x,y,z+.036,w-.131,h-.124,.011,D,k*.1)
    for t in (-1,1):
        a=y+t*(h*.5-.148)
        f.fill(x,a,w*.31,.076,z+.041,D,.023)
        f.fill(x,a,w*.234,.033,z+.045,IRON)
        for q in (-1,1):
            b=x+q*(w*.5-.134)
            f.wafer(b,a,.074,.137,z+.053,.039,S,.017)
            f.fill(b,a,.027,.093,z+.055,B)

def apron_socket(f,x,y,h,s=1):
    # Strain reliefs sit behind the removable enclosure. The plugs and
    # tether use a smaller section than the flexible hose running below.
    rounded(f,x,y,h,.958,.684,.28,IRON,.135,.027)
    rounded(f,x,y,h+.018,.853,.547,.077,B,.082,.009)
    gasket(f,x,y,h+.02,.822,.513,.072,.006,STEEL)
    for k in range(3):
        q=x+s*(k-1)*.243
        quick(f,q,y+.054,h+.02,.076,k!=2)
        f.fill(q,y-.147,.164,.035,h+.041,(ORANGE,Y,A)[k])
        f.print(q,y-.147,h+.042,('PWR','LN','AIR')[k],.116,.022,B)
        if k!=2:
            lo=x-s*(.254+k*.133)
            cable(f,[(q,y+.054,h+.126),(q,y+.052,h+.248),(q,y+.012,h+.326),
                     (q,y-.11,h+.396),(q-s*.012,y-.36,h+.439),(q-s*.064,y-.611,h+.443),
                     (q-s*.225,y-.81,h+.319),(lo,y-.901,h+.223),(lo-s*.128,y-.876,h+.156),
                     (lo-s*.216,y-.81,h+.032),(lo-s*.218,y-.697,h-.28)],.027,
                     [RUBBER,BRONZE][k],12)
    for t in (-1,1):
        for q in (-1,1):
            thread(f,x+t*.397,y+q*.244,h+.028,.035)
