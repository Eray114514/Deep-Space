"""Portal collar, aft pressure wall and components shared with the gallery frames."""
from loft import *
from fittings import IRON, STEEL

def panel(f,x,y,z,w,h,c=A,d=.27,k=.22):
    f.wafer(x,y,w,h,z,d,c,k,min(d*.21,k*.36))

def lamp(f,x,y,z,w,h=.18,c=ICE):
    f.wafer(x,y,w+.22,h+.24,z,.24,D,.074)
    f.fill(x,y,w,h,z+.012,c,.04)
    if w>3:
        for i in (-1,1):
            f.wafer(x+i*w*.33,y,.054,h+.21,z+.043,.12,S)

def filterbank(f,x,y,z,w,h,n):
    f.wafer(x,y,w,h,z,.15,B,.14)
    for i in range(n):
        yy=y+(i+.5-n*.5)*h/n
        f.wafer(x,yy,w-.18,.48*h/n,z+.08,.105,S,.034)
    for k in (-1,1):
        f.wafer(x+k*.253*w,y,.071,h,z+.11,.12,A)

def access(f,x,z,c,label):
    panel(f,x,1.81,z,3.54,3.62,A,.72,.24)
    panel(f,x,1.73,z+.09,3.28,3.46,D,.23,.33)
    for s in (-1,1):
        panel(f,x+s*.633,1.43,z+.19,1.21,2.86,c,.22,.186)
        f.wafer(x+s*.594,1.69,.756,.416,z+.218,.075,B,.063)
        f.wafer(x+s*.594,1.68,.701,.36,z+.23,.043,G,.05)
        f.fill(x+s*.594,1.768,.62,.034,z+.241,ICE)
        f.fill(x+s*.711,1.16,.975,.14,z+.242,Y)
        f.fill(x+s*1.52,1.76,.051,1.87,z+.154,TEAL)
        f.wafer(x+s*1.63,.37,.11,.744,z+.49,.36,Y)
    lamp(f,x,3.421,z+.42,2.16,.073,LED)
    f.print(x,3.084,z+.119,label,1.723,.21,I)
    f.wafer(x+1.746,1.319,.345,.628,z+.29,.37,D,.05)
    f.fill(x+1.746,1.442,.258,.278,z+.309,TEAL)

def rails(f,x,y,z,w,c=Y):
    count=math.ceil(w/2.95)
    f.wafer(x,y+.045,w,.116,z,.1,S)
    for side in (-1,1):
        f.link((x-w*.5,y+.81+side*.248,z),(x+w*.5,y+.81+side*.248,z),.053,c if side>0 else A,12)
    for i in range(count+1):
        a=x+(i/count-.5)*w
        f.link((a,y+.036,z),(a,y+1.062,z),.064,S,12)
        f.link((a,y+.049,z),(a,y+.153,z),.098,T,12)

def frontwall():
    area('03 • Threshold')
    f=front
    # The portal runs back from the outer leaf into the hull. Every edge
    # is capped by the next frame, including the two lower sill chamfers.
    shapes=[(-1,96,44,6),(-1.6,96,44,6),(-1.88,96.7,44.38,6.17),
            (-2.92,96.7,44.38,6.17),(-3.1,96.24,44.14,6.18),
            (-4.2,96.24,44.14,6.18),(-4.4,97.1,44.51,6.23),
            (-5.89,97.1,44.51,6.23),(-6.34,98.1,45.21,6.44),
            (-6.89,98.1,45.21,6.44),(-7.12,99,45.67,6.65),
            (-8.6,100.9,46.6,7),(-8.9,102.4,47.41,7.19),(-9.01,103,47.8,7.31)]
    rows=[[(x,y,z) for x,y in rect(0,h/2,w,h,t)] for z,w,h,t in shapes]
    rows.append([(x,y,-9.01) for x,y in rect(0,29,133.7,58,.38)])
    for i,col in enumerate((B,I,D,A,B,S,D,Y,O,S,A,D,W,S)):
        # The flight slab already seals the lower edge.
        loft(rows[i:i+2],col,[None]+[col]*7,caps=False)
    # Continuous sill against the flight slab.
    f.wafer(0,51.83,111,6.87,10.05,1.64,D,.58)
    f.wafer(0,55.8,107,1.69,10.1,2.05,A,.28)
    for j in range(13):
        x=(j-6)*8
        panel(f,x,51.76,10.34,7.77,5.81,S,.57,.45)
        if abs(j-6)>1:
            filterbank(f,x,51.65,10.51,6.63,3.37,7)
            lamp(f,x,49.51,10.78,4.85,.18,ICE)
        if abs(j-6)==1:
            lamp(f,x,54.46,10.71,2.41,.12,TEAL)
    f.wafer(0,50.57,22.58,5.11,10.63,.45,B,.197)
    f.print(0,50.3,10.65,'A01',7.6,2.5,W)
    for s in (-1,1):
        for j in range(8):
            x=s*(4.41+j*5.61)
            f.wafer(x,46.74,4.83,2.54,7.74,.65,S,.26)
            f.fill(x,46.59,4.09,.135,7.767,LIGHT)
        # Thrust blocks, hydraulic guides and the outer lock casing.
        x=s*56
        panel(f,x,24,10.64,8.48,46.41,A,2.11,1.12)
        panel(f,x,24.3,11.31,7.71,43.53,D,1.27,.83)
        for t in (-1,1):
            j=x+t*2.88
            f.link((j,2.8,11.97),(j,45,11.97),.88,S,10)
            f.link((j,3,11.97),(j,9.3,11.97),1.39,I,10)
            f.link((j,35,11.97),(j,43,11.97),1.39,I,10)
            for y in (6.2,9.1,23.1,35.87,41.01):
                f.link((j,y,11.97),(j,y+.43,11.97),1.61,M,10)
        panel(f,x,23.41,12.25,4.01,37.1,S,1.18,.52)
        f.fill(x,23.69,3.12,34.21,12.279,B)
        for i in range(13):
            y=7.06+i*2.53
            f.face([(x-1.54,y-.94),(x+1.54,y+.023),(x+1.54,y+1.2),(x-1.54,y+.21)],12.29,Y)
        for k,y in enumerate((4,15.66,33.6,42)):
            panel(f,x, y,13.43,8.56,2.56,A,2.5,.51)
            panel(f,x,y,13.58,7.55,1.76,S,.52,.33)
            lamp(f,x-s*2.41,y,13.84,.77,.23,FIRE if k!=1 else ICE)
            for j in range(6):
                f.wafer(x+s*(-.9+.67*j),y,.37,1.31,13.86,.34,T,.083)
            for j in (-1,1):
                f.link((x-6.46*s,y+j*.63,12.88),(x-3.52*s,y+j*.63,12.88),.275,M,6)
                f.link((x-6.46*s,y+j*.63,12.88),(x-6.46*s,y+j*.63,9.78),.275,M,6)
        panel(f,s*62.7,26.35,10.11,4.09,44.18,S,2,.56)
        for j in range(4):
            filterbank(f,s*62.7,11.38+j*9.2,10.33,3.36,6.94,14)
        # Portable airlock access below the two gantry shoulders.
        access(f,s*62.71,11.23,T,'LOCK   /   '+('P' if s>0 else 'S'))
        for y in (11,29):
            f.wafer(s*48.31,y,1.41,8.19,7.55,1.21,S)
            for j in range(3):
                lamp(f,s*48.3,y-2.7+j*2.74,7.74,.23,1.67,ICE)
        for k in range(8):
            x=s*(6.4+k*5.14)
            f.wafer(x,44.52,3.96,.29,5.12,.96,D)
    # Floor meets the collar along its full width.
    for s in (-1,1):
        for k in range(9):
            x=s*(3.46+k*5.24)
            f.wafer(x,47.89,4.6,.24,9.62,1.2,D)

def buttress(f,x,section,trim):
    # Section rows are height, depth of the face, width and thickness.
    loft([[f.p(a,y,-b) for a,b in rect(x,d*.5-z,w,d,w*.2)] for y,z,w,d in section],S,trim)

def mirrored(points,s,x):
    """Outline given for the starboard half, always counter-clockwise."""
    out=[(x+s*a,b) for a,b in points]
    return out if s>0 else out[::-1]

def aftwall():
    area('04 • Inbound pressure transfer')
    f=back
    f.fill(0,32.5,134,51,0,D)
    for s in (-1,1):
        f.fill(s*36,3.5,62,7,0,S)
        # Hull frames carry the bulkhead. Armour lies in sheets between them,
        # and the crew gallery crosses in front at the second level.
        for j in range(4):
            x=s*(10.6+13.8*j)
            buttress(f,x,[(0,5.1,3.3,5.1),(2.4,4.9,3.3,4.9),(7.6,3.1,2.4,3.1),(15.4,2.9,2.4,2.9),
                          (20.9,3.3,2.4,3.3),(24.2,5.5,2.9,5.5),(27.4,5.5,2.9,5.5),(35.6,3.4,2.3,3.4),
                          (40.4,6.1,2.7,6.1),(51.4,8.4,3.4,8.4)],[A,S,D,D,D,D,D,S])
            f.fill(x,11.3,.34,6.7,3.05,B)
            f.fill(x,11.3,.11,6.5,3.07,ICE)
            f.wafer(x,25.8,1.7,2.3,5.62,.3,D,.3)
            f.fill(x,25.8,1.1,.16,5.64,LED)
            f.wafer(x,1.2,2.5,1.5,5.24,.4,S,.34)
        for j in range(4):
            x=s*(17.5+13.8*j)
            w=5.42
            # Plant level, behind the lockers and the two personnel locks.
            f.wafer(x,3.6,2*w,7,.7,.7,B,.2)
            if j==1:
                access(f,x,2.63,S,'AIR   /   01')
                for k in (-1,1):
                    f.slab(mirrored([(2.1,.3),(w,.3),(w,6.9),(3.1,6.9),(2.1,5.9)],s*k,x),2.3,1.7,T,.13,S)
                    filterbank(f,x+s*k*3.8,4.4,2.36,2.3,2.6,8)
                f.slab(mirrored([(-2.7,4.15),(2.7,4.15),(1.7,6.9),(-1.7,6.9)],s,x),1.9,1.3,S,.13)
            else:
                for k in range(4):
                    a=x+(k-1.5)*2.7
                    f.slab([(a-1.27,.35),(a+1.27,.35),(a+1.27,5.3),(a+.8,5.9),(a+.8,6.9),(a-1.27,6.9)],
                           2.1+.3*((k+j)%2),1.6,T if (k+j)%3 else A,.1,S)
                    f.wafer(a-.1,2.4,1.5,2.5,2.46,.3,D,.16)
                    slotted=(k*2+j)%3
                    for q in range(5 if slotted else 2):
                        f.wafer(a-.1,1.6+q*.4,1.2,.17,2.52,.1,S,.03)
                    f.fill(a-.75,5.1,.12,1.5,2.42,TEAL if slotted else FIRE)
            lamp(f,x,7.55,2.5,6.6,.16,LED)
            # The armour belt. Each sheet keys into its neighbour with a step.
            f.slab(mirrored([(-w,8.2),(1.1,8.2),(2.5,9.6),(2.5,14.9),(-w,14.9)],s,x),2.5,2,S,.2,T)
            f.slab(mirrored([(1.42,8.2),(w,8.2),(w,14.9),(2.82,14.9),(2.82,9.46)],s,x),2.1,1.6,T,.17,S)
            if j%2:
                f.wafer(x-s*2.1,9.35,5.2,.9,2.56,.2,D,.2)
                for q in range(3):
                    f.wafer(x-s*2.1,9.09+q*.26,4.8,.12,2.61,.1,S,.03)
            else:
                f.wafer(x-s*4.2,11.6,.7,4.6,2.56,.2,D,.2)
                f.fill(x-s*4.2,11.6,.1,4,2.57,ICE)
            f.fill(x+s*4.1,13.9,1.7,.09,2.13,LIGHT)
            # Above the gallery the sheets stand proud in two depths.
            f.wafer(x,30.4,2*w,15.4,1.2,1.1,B,.3)
            f.slab(mirrored([(-w,23.1),(w,23.1),(w,27.2),(3.3,29.3),(-2.6,29.3),(-w,27)],s,x),3.7,2.9,S,.28,D)
            f.slab(mirrored([(-w,27.5),(-2.75,29.62),(-.2,29.62),(-.2,37.9),(-3.9,37.9),(-w,36.4)],s,x),2.9,2.1,T,.2,S)
            f.slab(mirrored([(.14,29.62),(3.42,29.62),(w,27.6),(w,36.4),(3.9,37.9),(.14,37.9)],s,x),2.6,1.8,S,.2,T)
            # Hoist track across the sheet, with a parked trolley.
            f.wafer(x,24.3,9.7,.5,3.78,.4,B,.1)
            for q in (-1,1):
                f.wafer(x,24.3+q*.31,9.7,.12,3.9,.3,A,.04)
            f.wafer(x+s*(j*2.3-3.4),24.3,1.5,1,4.15,.5,T,.16)
            if j%2:
                f.wafer(x+s*2,27.3,3.4,1.5,3.76,.3,D,.3)
                for q in range(5):
                    f.wafer(x+s*2,26.78+q*.26,3,.12,3.82,.12,S,.03)
            f.wafer(x-s*2.8,33.6,3.1,5.1,3.02,.4,D,.35)
            for q in range(8):
                f.wafer(x-s*2.8,31.6+q*.57,2.7,.27,3.1,.14,S,.05)
            f.fill(x+s*2.9,36.3,3.2,.13,2.63,ICE)
        x=s*6.86
        panel(f,x,4.1,3.62,3.47,8.2,S,3.85,.42)
        panel(f,x,4.01,3.89,2.81,7.74,A,.52,.39)
        f.wafer(s*5.17,3.49,.33,6.99,4.44,4.51,D)
        f.wafer(s*5.33,3.53,.145,6.89,4.46,.26,TEAL)
        for j in range(4):
            f.fill(x,2+j*1.24,1.96,.52,3.913,D)
            f.fill(x,2+j*1.24,1.36,.083,3.935,I)
        for j in range(7):
            x=s*(12.42+7.82*j)
            f.wafer(x,18.79,7.3,4.54,3.44,3.4,S,.48)
            f.wafer(x,18.79,7.21,3.6,3.56,.36,B,.24)
            for k in range(5):
                c=G if j%3 or k<2 else (.074,.15,.21,1)
                f.fill(x+1.384*(k-2),18.74,1.325,2.94,3.581,c)
                f.fill(x+1.384*(k-2),19.71,1.225,.083,3.595,LED)
                f.wafer(x+1.384*(k-1.5),18.74,.12,3.1,3.7,.24,S)
        f.wafer(s*33.9,16.39,53,1.18,5.04,5.32,A,.19)
        f.fill(s*33.9,16.2,52,.14,5.06,ICE)
        rails(f,s*33.9,16.98,4.83,52.74)
    f.wafer(0,8.21,16.89,2.42,4.37,4.56,D,.31)
    f.print(0,8.27,4.398,'FREIGHT  01',5.6,.74,W)
    lamp(f,0,9.43,4.67,11.71,.19,LED)
    for i in range(4):
        f.wafer(0,7.17,10.18,.33,.16+i*1.23,.27,A)
    # The keel post over the freight lock: two cheeks around a deep channel
    # that holds the door counterweights.
    f.slab([(-6.3,10),(6.3,10),(8.9,13.4),(8.9,37),(6.4,39.6),(-6.4,39.6),(-8.9,37),(-8.9,13.4)],4.1,4.1,D,.34,S)
    for s in (-1,1):
        f.slab(mirrored([(2.7,10.6),(5.9,10.6),(8.3,13.8),(8.3,22.9),(6.6,24.9),(2.7,24.9)],s,0),5.2,1.2,A,.24,S)
        f.slab(mirrored([(2.7,25.25),(6.75,25.25),(8.3,23.4),(8.3,36.6),(6,38.9),(2.7,38.9)],s,0),5,1,S,.24,T)
        f.fill(s*2.36,24.7,.13,27.4,4.12,ICE)
        for k in range(5):
            f.wafer(s*5.5,28+k*.62,3.4,.3,5.08,.16,D,.06)
        f.wafer(s*5.3,35,2.9,3.1,5.12,.2,T,.4)
        f.wafer(s*7.1,15.6,.5,4.4,5.32,.24,D,.15)
        f.fill(s*7.1,15.6,.14,4,5.34,TEAL)
        f.link((s*1.72,10.4,4.5),(s*1.72,39.2,4.5),.3,STEEL,10)
        f.link((s*.62,10.4,4.4),(s*.62,39.2,4.4),.12,IRON,8)
    # Weights hang at different heights on the two cables between the guides.
    for y,h,c in ((13.4,5.4,S),(20.1,2.2,T),(28.7,7.6,S),(36.6,3.2,A)):
        f.slab(rect(0,y,2.9,h,.3),4.86,.8,c,.12,D)
        for q in range(int(h/.62)):
            f.wafer(0,y-h*.5+.42+q*.62,2.3,.09,4.89,.06,D)
        for s in (-1,1):
            f.wafer(s*1.62,y,.5,min(1.4,h*.6),5.02,.7,IRON,.08)
    f.print(5.3,20.8,5.215,'A01',4.2,1.7,I)
    for j in range(3):
        q=6.13+1.05*j
        f.wafer(0,40.31+1.59*j,118,1.31,q,q+.31,S)
        f.fill(0,40.31+1.59*j,117,.37,q+.02,A)
    for s in (-1,1):
        for j in range(6):
            lamp(f,s*(3.71+j*9.2),41.78,7.49,5.84,.21,ICE)
