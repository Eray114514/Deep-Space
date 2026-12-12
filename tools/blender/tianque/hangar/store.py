"""Forward stores and transfer lock. The floor continues straight into A01."""
from bulkheads import *
from deck import inset, arrow, hatch
from fittings import IRON, MUSTARD

def paving():
    area('S1 • Transfer way',True)
    f=floor
    for j in range(24):
        z=-184-1.5*(j+.5)
        for i in range(24):
            x=(i-11.5)*1.44
            colour=(.158,.183,.182) if abs(x)<2.13 else ((.093,.125,.129) if abs(x)<7 else (.068,.079,.081))
            variation=rng.uniform(.925,1.067)
            tint=tuple(a*variation for a in colour)
            for k in (-1,1):
                for b in (-1,1):
                    f.fill(x+k*.36,z+b*.375,.72,.75,0,tint)
            f.fill(x-.72,z,.009,1.494,.001,B)
            f.fill(x,z-.75,1.433,.013,.002,B)
        for s in (-1,1):
            # Flush iron keel with drain spacers. The centre remains flat.
            f.wafer(s*5.87,z,.31,1.499,.006,.007,B)
            for a in (-1,1):
                f.wafer(s*5.87+a*.133,z,.026,1.49,.017,.012,IRON,0,.003)
            for a in range(10):
                f.wafer(s*5.87,z-.67+.15*a,.242,.05,.016,.011,S,0,.002)
    for s in (-1,1):
        for x,w,c in ((2.15,.098,W),(2.36,.16,Y),(5.34,.057,I),(6.32,.08,Y)):
            for j in range(12):
                f.fill(s*x,-185.5-j*3,w,2.994,.011,c)
        for i in range(9):
            z=-186.95-i*3.93
            inset(s*2.88,z,.09,1.02,TEAL)
            f.fill(s*2.51,z+.628,.52,.06,.015,I)
            f.fill(s*2.51,z+.724,.38,.032,.016,Y)
            f.fill(s*5.17,z,.47,1.28,.013,I)
        for i in range(4):
            z=-192-i*6.28
            hatch(s*4.11,z,1.37,2.58,S)
            f.fill(s*9.67,z+2.88,5.84,.104,.013,W)
            f.fill(s*9.67,z-2.88,5.84,.104,.013,W)
            f.fill(s*6.75,z,.092,5.72,.013,W)
            f.fill(s*12.61,z,.092,5.72,.013,W)
            f.tape(s*7.26,z-2.35,.014,1.01,.72,5,Y)
            f.print(s*11.83,z+2.34,.015,'0'+str(i+1),1.08,.64,I)
    for z in (-191,-194,-197,-207,-210,-213):
        for j in range(2):arrow(0,z+j*.42,1.16,.45,I if j else W)
    f.print(0,-201.34,.015,'A  /  01',3.31,1.65,W)
    f.print(0,-199.86,.014,'FLIGHT   DECK',3.51,.371,I)
    for i in range(4):
        f.fill(0,-188.82+i*.46,3.55,.18,.013,A)
        f.fill(0,-216.6-i*.46,3.55,.18,.013,A)

from switchgear import console

def post(f,x,w=1.03):
    # The logistics lock uses mechanical bump strips along its entire height.
    panel(f,x,3.64,1.72,w,7.28,A,2.21,.226)
    f.wafer(x,3.66,w*.74,6.99,1.83,.24,S,.119)
    f.fill(x,3.52,w*.48,6.52,1.837,D,.071)
    for i in range(8):
        y=.87+i*.751
        c=Y if i in (0,1,6,7) else T
        f.face([(x-w*.236,y-.29),(x+w*.236,y-.097),(x+w*.236,y+.291),(x-w*.236,y+.092)],1.86,c)
    for y in (.202,2.19,4.84,7.03):
        panel(f,x,y,1.99,w*.93,.296,S,.37,.065)
        for a in (-1,1):
            f.wafer(x+a*w*.313,y,.132,.126,2.024,.053,A,.058)
            f.fill(x+a*w*.313,y,.063,.071,2.029,D,.03)

def dispatch():
    from airlock import gantry, office, bench, personnel, doorplates
    area('S2 • Logistics collar')
    f=Plane((0,0,-184),(-1,0,0))
    f.fill(0,9,34.4,4,.28,D)
    for s in (-1,1):
        f.fill(s*11.1,3.5,12.2,7,.28,S)
    gantry(f)
    area('S2 • Work bays')
    for s in (-1,1):
        x=s*12
        panel(f,x,5.31,1.55,10.66,10.46,S,1.72,.421)
        filterbank(f,x,8.46,1.713,9.87,1.9,8)
        f.wafer(x,6.86,10.33,.23,3.01,1.77,A)
        for k in range(5):
            f.link((x-4.01+k*2,6.81,2.61),(x-4.01+k*2,7.45,1.47),.13,T)
        office(f,x,s)
        doorplates(f,s)
        if s==-1:
            personnel(f,x)
        else:
            panel(f,x,1.49,2.2,9.41,2.98,D,1.21,.26)
            panel(f,x,1.71,2.3,9.16,2.29,S,.31,.16)
            for j in (-1,1):
                console(f,x+j*2.83,1.857,2.688,'OPS   '+str(2+j))
            f.print(x,2.161,2.331,'DISPATCH',2.92,.351,I)
            f.tape(x,1.431,2.339,3.14,.214,14,Y)
            bench(f,x)

def receiver():
    area('S3 • Receiving wall')
    f=Plane((0,0,-220))
    f.fill(0,5.5,34.4,11,0,B)
    for s in (-1,1):
        panel(f,s*12.19,5.251,1.08,9.74,10.49,T,1.43,.25)
        filterbank(f,s*12.26,8.49,1.213,8.86,3.01,11)
        panel(f,s*12.14,4.95,1.23,8.96,2.94,S,.38,.227)
        f.wafer(s*12.08,4.964,8.46,2.631,1.38,.22,D,.14)
        f.print(s*12.12,5.175,1.407,'STORES',7.45,1.357,I)
        f.print(s*12.12,4.117,1.404,'CLEAR    /    4 M',6.04,.31,Y)
        access(f,s*10.83,1.65,T,'STAFF')
        console(f,s*14.14,1.53,1.57,'RHEA')
        # Sealed sliding vehicle transfer to the lower goods lift.
        x=s*3.26
        panel(f,x,3.61,.7,6.49,7.22,S,1.31,.27)
        panel(f,x,3.59,.861,6.23,6.98,T,.41,.214)
        for j in range(5):
            y=.851+1.37*j
            panel(f,x,y,1.025,5.986,1.227,S,.328,.113)
            for k in range(4):
                f.fill(x,y-.34+.217*k,5.611,.068,1.052,B)
        for n in (-1,1):
            f.wafer(x+n*2.59,3.6,.234,6.84,1.18,.376,A,.073)
        f.fill(x,3.62,4.42,.444,1.047,D)
        f.tape(x,3.62,1.073,4.21,.342,11,Y)
        post(f,s*7.027)
        f.wafer(s*.232,3.49,.25,6.97,1.48,1.03,B)
        f.fill(s*.239,3.49,.074,5.18,1.492,FIRE)
        lamp(f,s*12.12,6.71,1.43,6.76,.12,ICE)
    panel(f,0,8.571,1.968,15.97,2.571,A,2.28,.269)
    panel(f,0,8.542,2.17,14.976,2.18,B,.421,.218)
    f.print(0,8.557,2.192,'FREIGHT    /    01',12.23,1.12,W)
    lamp(f,0,7.301,2.24,10.49,.12,LED)

def rack(f,u,width,index,s):
    frame=width-.21
    f.wafer(u,4.54,frame,9.08,.126,.3,S,.12)
    # Tracks belong to the wall. The two spaces between the rack and
    # the yellow balance line are left for cargo actors.
    for i in range(3):
        a=u+frame*.311*(i-1)
        panel(f,a,4.52,.263,frame*.298,8.79,D,.29,.221)
        for j in range(6):
            f.fill(a,.61+1.526*j,frame*.264,.104,.277,A)
    for j in (-1,1):
        a=u+j*(width*.5-.24)
        f.wafer(a,4.44,.258,8.88,3.554,3.68,D)
        f.wafer(a,4.49,.313,8.977,3.66,.35,T)
        f.wafer(a,.42,.377,.84,3.79,.673,Y)
        f.fill(a,.447,.174,.57,3.811,D,.044)
        for k in range(18):
            y=1.18+.418*k
            f.fill(a,y,.094,.155,3.671,B,.036)
        for z in (.7,2.71,3.41):
            f.wafer(a,4.57,.246,8.67,z,.21,A)
    for j in range(4):
        y=.275+2.637*j
        f.wafer(u,y,width-.41,.226,3.41,3.31,S)
        f.wafer(u,y,width-.583,.251,3.51,.21,O if j in (0,3) else A)
        lamp(f,u,y,3.61,1.29,.048,LED if j==0 else LIGHT)
        for k in (-1,1):
            a=u+k*1.86
            f.fill(a,y,.66,.136,3.535,W)
            for q in range(19):
                f.fill(a-.245+q*.029,y,rng.uniform(.004,.024),.103,3.545,B)
        if j==3:continue
        from inventory import stock
        stock(f,u,y,index,s,j)
    f.wafer(u,8.76,width-.46,1.023,3.33,1.99,S,.106)
    f.fill(u,8.76,width-.671,.84,3.35,D)
    f.print(u,8.742,3.371,('P' if s>0 else 'S')+'   /   0'+str(index+1),3.372,.574,W)
    f.wafer(u,8.071,width-.41,.173,4.03,1.93,A)
    lamp(f,u,8.072,4.15,width*.65,.066,ICE)

def carriers():
    area('S4 • Receiving carriers')
    for s in (-1,1):
        f=Plane((s*17.14,0,0),(0,0,s))
        f.fill(-202*s,5.5,36,11,0,D)
        for i in range(4):
            z=-192-i*6.28
            rack(f,z*s,6.28,i,s)
        for y in (9.67,10.21):
            f.link((-219.1*s,y,1.67),(-184.19*s,y,1.67),.482,A if y<10 else M,8)
        for i in range(5):
            z=-188.86-i*6.28
            u=z*s
            from guardrail import barrier
            barrier(f,u)

def crown():
    area('S5 • Transfer spine')
    f=Plane((0,11,0),(1,0,0),(0,0,1))
    f.fill(0,-202,34.4,36,0,B)
    for i in range(6):
        z=-187-i*6
        for j in range(7):
            x=(j-3)*4.81
            panel(f,x,z,.279,4.741,5.923,S if j%2 else T,.37,.193)
            if j==3:
                filterbank(f,x,z,.41,4.16,4.64,13)
        for s in (-1,1):
            for k in range(3):
                x=s*(6.184+k*.55)
                f.link((x,z-3,.99),(x,z+3,.99),.421,S if k else M,8)
                for t in (-1,1):
                    f.link((x,z+2.52*t-.06,.99),(x,z+2.52*t+.06,.99),.512,A,8)
            for j in range(2):
                if j==0 and i in (0,5):continue
                x=s*(3.74+7.13*j)
                d=2.173+j*.971
                for t in (-1,1):
                    f.wafer(x+t*.553,z, .128,5.71,d,.46,S)
                    f.link((x,z+1.977*t,.19),(x,z+1.977*t,d-.11),.131,A)
                panel(f,x,z,d,1,5.03,A,.614,.087)
                f.fill(x,z,.883,4.824,d+.031,B,.053)
                for k in range(6):
                    f.fill(x,z+.78*(k-2.5),.727,.706,d+.052,LED if j==0 else LIGHT,.039)
    for i in range(5):
        z=-190-i*6
        f.wafer(0,z,33.78,.261,1.52,1.611,D)
        f.wafer(0,z,33.78,.542,1.72,.211,T)
        for s in (-1,1):
            f.link((s*14.74,z,2.38),(s*11.21,z,.57),.22,A)
            f.link((s*6.44,z,.42),(s*4.09,z,1.49),.192,A)
    # Tandem transfer rails over the two pallet lines.
    for s in (-1,1):
        x=s*8.755
        f.wafer(x,-202,.319,30.69,3.01,2.98,T)
        f.wafer(x,-202,.773,30.69,3.19,.221,A)
        f.wafer(x,-202,.272,30.69,3.29,.152,D)
        z=-196.21 if s==1 else -208.76
        panel(f,x,z,3.71,1.24,3.11,D,1.243,.211)
        panel(f,x,z,3.84,1.183,2.63,Y,.231,.161)
        f.fill(x,z,.878,2.37,3.862,S)
        f.fill(x,z,.441,1.63,3.881,I)
        for t in (-1,1):
            f.link((x+t*.37,z+1.18,3.77),(x+t*.37,z+1.18,4.52),.08,S)
            f.link((x+t*.37,z-1.18,3.77),(x+t*.37,z-1.18,4.52),.08,S)
        f.wafer(x,z,1.064,2.946,4.71,.293,T)
        f.fill(x,z,.834,2.457,4.737,S)
        f.fill(x,z,.328,1.21,4.751,Y)

def warehouse():
    from grating import stores_floor
    paving()
    stores_floor()
    dispatch()
    receiver()
    carriers()
    crown()
