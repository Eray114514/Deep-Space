"""Bay-wise assemblies share two rails and the pressure wall. No freestanding props."""
from bulkheads import *

def arm(f,u):
    # A rib carries the main crane runway on an inclined seat.
    section=[(0,7.77,6.52,10.4),(.85,7.72,6.49,10.4),
             (1.13,7.57,5.84,10.4),(3.1,7.25,5.52,10.4),
             (10.03,4.52,4.22,7.82),(13.5,4.41,3.8,6.41),
             (21.5,4.41,3.4,6.41),(31.91,8.94,4.3,12.41),
             (35.85,9.52,4.91,13.1),(43.32,8.11,4.41,10.3),
             (56.2,1.34,3.36,5.54)]
    # In-plane axes U,N. U x -N gives the vertical loft normal.
    rows=[]
    for y,z,w,d in section:
        rows.append([f.p(a,y,-b) for a,b in rect(u,-z,w,d,w*.19)])
    loft(rows,S,[S,A,S,D,I,A,S,D])
    panel(f,u,1.21,13.62,3.37,2.38,D,2.7,.32)
    panel(f,u,1.22,13.73,2.94,1.83,A,.34,.28)
    f.fill(u,1.13,2.52,.68,13.749,O)
    f.tape(u,1.13,13.761,2.24,.675,5,B)
    for z in (4.11,4.46,4.81):
        y=12.52-z*.564
        f.link((u-1.6,z,y),(u+1.6,z,y),.13,D)
    for j in range(4):
        h=6.01+j*1.058
        z=12.91-(h-3.1)*.603
        f.link((u-.83,h,z),(u+.83,h,z),.615,S,4,.361)
        f.link((u-.78,h+.113,z+.295),(u+.78,h+.113,z+.295),.106,I)
    for k in (-1,1):
        for j in range(3):
            f.wafer(u+k*.98,1.21+j*.28,.14,.12,13.8,.08,D,.05)
        for t in (0,1):
            a=u+k*(1.9+t*.39)
            f.link((a,4.39,11.44),(a,10.23,7.41),.24,M if t else A,8)
            f.link((a,10.23,7.41),(a,20.52,7.41),.24,M if t else A,8)
            f.link((a,20.52,7.41),(a,31.12,14.86),.24,M if t else A,8)
            f.link((a,31.12,14.86),(a,36.57,14.86),.24,M if t else A,8)
        f.link((u+k*.97,4.27,12.44),(u+k*.97,11.72,7.54),.27,A)
        f.link((u+k*.97,20.44,7.72),(u+k*.97,31.75,15.87),.47,T)
        for j in range(4):
            y=22.17+2.42*j
            z=9.33+j*1.72
            f.wafer(u+k*2.15,y,.81,.26,z,.79,S,.05)
            f.wafer(u+k*.61,y,1.23,.182,z-.11,.61,T,.026)
        f.link((u+k*1.15,2.46,13.19),(u+k*1.15,3.36,12.71),.126,I)
        f.link((u+k*1.15,2.51,13.31),(u+k*1.15,2.76,13.19),.14,Y)
        f.link((u+k*1.14,36.69,14.81),(u+k*1.14,42.71,12.82),.43,M,6)
    panel(f,u,16.05,7.72,2.99,8.86,D,.57,.33)
    filterbank(f,u,16.32,7.93,2.41,5.32,11)
    lamp(f,u,12.56,8.12,1.72,.23,ICE)
    panel(f,u,33.56,16.41,5.92,4.31,S,3.82,.48)
    panel(f,u,33.53,16.82,5.12,3.71,A,.96,.48)
    f.fill(u,33.16,4.13,.211,16.843,D)
    lamp(f,u,32.15,17.04,3.23,.32,LED)

def transfer(f,u,id):
    # Narrow upright locks carried on header and sill rollers.
    panel(f,u,7.62,3.28,18.16,15.16,S,3.66,.53)
    panel(f,u,7.12,3.57,16.84,14.21,B,.62,.48)
    for s in (-1,1):
        x=u+s*3.79
        panel(f,x,6.31,3.81,7.52,12.56,A,.76,.44)
        panel(f,x,6.26,4.02,6.97,11.52,S,.44,.32)
        for i in range(3):
            panel(f,x,1.94+i*4.32,4.11,6.32,2.84,T,.27,.15)
        for i in range(12):
            f.fill(x,1.08+i*.89,6.17,.063,4.128,D)
        f.wafer(u+s*7.71,6.49,1.19,12.9,4.51,1.27,D,.231)
        for i in range(7):
            y=1+i*1.71
            x0=u+s*7.71
            f.face([(x0-.57,y-.59),(x0+.57,y+.03),(x0+.57,y+.91),(x0-.57,y+.23)],4.539,Y)
        f.wafer(u+s*7.71,2.41,1.52,1.08,4.71,.32,A,.151)
        f.wafer(u+s*.39,6.18,.44,12.26,4.28,.32,D,.106)
        lamp(f,u+s*5.96,12.99,4.11,2.52,.22,LIGHT)
    f.wafer(u,14.14,10.08,1.82,4.66,1.64,T,.23)
    f.print(u,14.12,4.69,'TRANSFER    '+str(id).zfill(2),8.83,.893,W)
    f.wafer(u,7.28,5.11,1.16,4.36,.74,B,.26)
    f.tape(u,7.28,4.39,4.71,.84,11)
    for s in (-1,1):
        f.wafer(u+s*8.9,1.44,.391,2.73,4.28,.661,D)
        f.fill(u+s*8.9,1.44,.14,2.63,4.303,FIRE)

def hydraulic(f,u,id):
    # Feed manifold. Larger cylinders are valve housings for two lines.
    from fittings import cable, horizontal, lathe, IRON, STEEL, EDGE
    panel(f,u,7.76,1.72,18.41,15.47,D,2.81,.42)
    for i in range(7):
        a=u-7.66+i*2.51
        sz=1.89 if i%3==0 else .94
        c=M if i in (0,6) else A
        path=[(a,.44,3.73)]
        for j in range(10):
            theta=j*pi/18
            path.append((a,12.97+1.63*sin(theta),2.1+1.63*cos(theta)))
        path.append((a,14.6,1.1))
        cable(f,path,sz*.5,c,24)
        g=horizontal(f,a,3.73)
        r=sz*.5
        for y in (1.49,6.59,11.7):
            lathe(g,0,0,[(r-.01,y),(r+.143,y,IRON),(r+.183,y+.04,EDGE),
                  (r+.183,y+.443,S),(r+.166,y+.48,STEEL),(r-.01,y+.486,D)],24)
        f.link((a,3.14,3.73),(a,6.28,3.73),sz+.16,T,24)
        if sz>1:
            f.link((a,3.14,3.73),(a,3.63,3.73),sz+.196,O,24)
            for y in (1.51,6.51,11.67):
                f.link((a,y,3.73),(a,y+.109,3.73),sz+.61,A,24)
                for t in range(6):
                    u0=a+sin(t*.571-1.429)*1.12
                    z0=3.73+cos(t*.571-1.429)*1.12
                    f.link((u0,y-.02,z0),(u0,y+.61,z0),.115,T,5)
        f.link((a,6.92,4.44),(a,11.18,4.44),.17,D,6)
        if i in (0,1,2,4,5,6):
            lathe(f,a,4.75,[(.24,3.81),(.24,5.16,A),(.403,5.22,IRON),
                 (.415,5.258,EDGE),(.415,5.483,S),(.388,5.51,STEEL)],24)
            f.fill(a,4.75,.41,.42,5.54,D,.121)
            f.fill(a,4.79,.23,.047,5.55,Y)
    for s in (-1,1):
        panel(f,u+s*4.76,.91,6.41,8.26,1.82,S,6.77,.31)
        f.fill(u+s*4.76,1.08,7.23,.313,6.429,T)
        f.wafer(u+s*4.88,8.87,8.69,.75,5.72,4.31,S)
        lamp(f,u+s*4.87,8.79,5.92,5.33,.16,LIGHT)
    f.wafer(u,2.81,17.77,.38,7.84,3.73,S)
    rails(f,u,3.01,7.71,17.51)
    f.plaque(u,5.34,5.81,4.13,1.67,'H  /  '+str(id).zfill(2),I,S)

def counter(f,u,id):
    panel(f,u,7.94,4.06,18.88,15.85,T,4.57,.93)
    panel(f,u,7.58,4.64,17.41,14.88,I,1.65,.57)
    for j in range(3):
        x=u+(j-1)*5.31
        if j==1:
            access(f,u,5.35,S,'CREW   /   '+str(id))
        else:
            filterbank(f,x,2.1,4.96,4.55,3.04,9)
        panel(f,x,6.37,5.38,4.96,3.61,B,.97,.19)
        for a in range(4):
            b=x+1.15*(a-1.5)
            f.fill(b,6.41,1.057,3.1,5.411,(.069,.132,.155,1))
            f.fill(b,7.52,1.03,.095,5.426,LIGHT)
            f.fill(b,5.49,1.057,.162,5.429,B)
            if (j+a)%3!=0:
                f.fill(b,5.96,.79,.52,5.43,S)
                f.fill(b,6.03,.62,.34,5.45,TEAL)
    panel(f,u,4.27,6.49,15.41,.63,A,2.32,.24)
    lamp(f,u,4.17,6.64,4.27,.14,LED)
    panel(f,u,11.68,5.08,15.34,5.24,T,.87,.31)
    f.print(u,11.84,5.11,'D '+str(id).zfill(2),10.18,3.55,I)
    for i in (-1,1):
        f.wafer(u+i*7.99,6.71,.41,12.42,5.74,1.31,D)
        f.fill(u+i*7.99,6.76,.13,10.63,5.767,Y)

def elevator(f,u,id):
    # A double height cheek and nameboard over the personnel lock.
    panel(f,u,7.68,5.3,18.7,15.34,S,5.94,.76)
    panel(f,u,9.34,5.66,17.23,10.67,T,.88,.62)
    f.wafer(u,8.84,15.49,8.35,6.01,.71,D,.42)
    f.print(u,10.67,6.036,'FREIGHT',13.28,2.18,W)
    f.print(u,7.64,6.036,'ELEVATOR',13.28,2.18,W)
    f.tape(u,5.56,6.039,13.11,.76,21)
    for x in (-5.91,-2,2,5.91):
        lamp(f,u+x,13.63,6.22,2.37,.132,ICE)
    for i in (-1,1):
        access(f,u+i*2.36,6.11,S,'LIFT   /   '+('P' if i==1 else 'S'))
        filterbank(f,u+i*6.79,2.08,5.68,4.436,2.884,9)
    panel(f,u,4.19,9.21,10.33,.38,A,4.24,.146)
    lamp(f,u,4.18,9.42,6.15,.105,LED)

def director(f,u,control):
    # Projecting glazed control office above an underslung passenger gallery.
    f.wafer(u,21.14,18.92,10.07,5.34,5.62,S,.41)
    if control:
        for i in (-1,1):
            f.link((u+i*6.74,16.65,5.02),(u+i*5.24,21.7,13.11),1.45,I)
            f.link((u+i*5.32,18.87,6.25),(u+i*5.32,21.7,9.59),.74,M)
        for y,w,d,z in [(20.9,17.97,10.09,12.23),(21.64,17.42,10.21,13.57),(25.83,18.28,10.17,14.52),(26.53,17.74,9.62,13.94)]:
            panel(f,u,y,z,w,.73,I,d,.29)
        f.wafer(u,23.77,16.66,3.86,12.51,9.56,B,.4)
        for j in range(10):
            x=u+1.594*(j-4.5)
            f.wafer(x,23.78,1.516,3.28,12.67,.33,G,.083)
            # Tilt windscreen forward; operator silhouettes sit behind it.
            c=(.013,.051,.056,1) if j not in (2,7) else (.042,.066,.071,1)
            poly([f.p(x-.756,22.17,12.67),f.p(x+.756,22.17,12.67),f.p(x+.756,25.39,14),f.p(x-.756,25.39,14)],c)
            f.link((x-.777,22.04,12.71),(x-.777,25.46,14.05),.09,S)
            for y in (24.71,24.9):
                f.wafer(x,y,1.49,.082,12.72+(y-22.17)*.41,.132,LIGHT if j%4 else ICE)
            if j in (0,2,3,7,9):
                f.wafer(x,22.82,1.508,1.21,13.16,.54,D,.1)
                f.fill(x,23.17,1.04,.073,13.18,TEAL)
        f.print(u,21.63,13.59,'B A Y     O P E R A T I O N S',9.39,.45,B)
        for x in (-6.77,6.77):
            lamp(f,u+x,21.66,13.84,1.13,.16,TEAL)
    else:
        f.wafer(u,20.23,17.76,3.58,6.38,1.56,B,.29)
        for j in range(9):
            c=(.027,.058,.081,1) if rng.random()>.5 else G
            x=u+(j-4)*1.903
            f.fill(x,20.26,1.83,3.07,6.412,c)
            f.fill(x,21.27,1.434,.083,6.43,ICE)
            f.fill(x,19.65,1.84,.086,6.431,A)
            if j in (0,1,3,6,7,8):
                f.fill(x,19.77,1.82,.33,6.454,S)
                f.fill(x-.21,20.07,.59,.56,6.47,D)
                f.fill(x-.21,20.09,.46,.39,6.485,(.23,.43,.58,1))
            f.wafer(x+.91,20.22,.11,3.41,6.63,.41,A)
        filterbank(f,u-3.63,24.03,5.59,9.56,2.43,6)
        lamp(f,u+5.25,24.2,5.62,4.44,.24,FIRE)
    panel(f,u,16.84,9.14,20.74,1.19,A,9.77,.31)
    rails(f,u,17.44,8.96,20.71)
    for j in range(3):
        x=u+6.03*(j-1)
        lamp(f,x,16.82,9.39,4.16,.136,LED if control else LIGHT)
        f.link((x,15.89,5.11),(x,16.34,8.94),.29,S)
    # Air handling train above each bay.
    f.wafer(u,32.22,19.73,9.68,5.14,5.77,D,.43)
    for j in range(3):
        x=u+(j-1)*6.07
        if control or j==0:
            filterbank(f,x,32.71,5.5,5.78,7.28,12)
        else:
            panel(f,x,32.38,5.84,5.88,8.93,T,.89,.34)
            f.fill(x,32.48,4.94,.161,5.85,I)
            f.fill(x,30.38,4.94,.162,5.85,I)
    for k in (-1,1):
        x=u+k*8.93
        f.link((x,26.88,5.47),(x,29.52,5.47),.43,M,8)
        f.link((x,29.52,5.47),(x,29.52,10.24),.43,M,8)
        f.link((x,29.52,10.24),(x,37.14,10.24),.43,M,8)

def galleries():
    bays={1:[elevator,transfer,hydraulic,counter,transfer,hydraulic,counter],
          -1:[hydraulic,counter,transfer,hydraulic,elevator,counter,transfer]}
    for s in (-1,1):
        f=Plane((s*66.93,0,0),(0,0,s))
        area(('05 • Port' if s==1 else '06 • Starboard')+' equipment')
        f.fill(-92.5*s,29,183,58,0,B)
        for i in range(7):
            z=-22.9-i*24.16
            u=z*s
            panel(f,u,28.98,.49,24.04,57.78,D,.55,.88)
            bays[s][i](f,u,i+1)
            director(f,u,(s>0 and i in (2,3)) or (s<0 and i==5))
        area('07 • Crane runway')
        for i in range(8):
            arm(f,(-10.82-i*24.16)*s)
        for j in range(4):
            y=38.2+j*1.31
            f.link((-182*s,y,8.14),(-10*s,y,8.14),1.11,A if j!=2 else M,8)
        for y,z,h,d,c in [(36.7,17,1.23,15.1,D),(37.8,16.5,1.15,9.14,T),
                          (38.6,16.7,.56,6.08,I),(39.1,15.7,.61,.41,S)]:
            f.wafer(-96*s,y,171.6,h,z,d,c)
        for j in range(6):
            f.link((-181*s,28.8+j*.66,4.66),(-10*s,28.8+j*.66,4.66),.41,A if j%3 else M,6)
        for i in range(7):
            z=-22.9-i*24.16
            u=z*s
            x=u-4
            lamp(f,u,37.44,17.81,11.78,.214,ICE)
            f.wafer(u,46.24,20.98,7.06,5.43,6.04,S,.74)
            if i%2==0:
                f.print(u,46.62,5.455,'A   /   '+str(i+1).zfill(2),14.7,3.85,I)
            else:
                filterbank(f,u,46.46,5.54,17.12,5.43,8)
            # Utility trench at deck level. Sockets repeat at human scale.
            f.wafer(u,.239,19.48,.478,10.47,5.5,D,.16)
            for j in (-1,1):
                f.wafer(u+j*8.14,.582,1.38,1.12,10.94,2.32,A,.16)
                f.fill(u+j*8.14,.89,1.03,.084,10.974,FIRE)
