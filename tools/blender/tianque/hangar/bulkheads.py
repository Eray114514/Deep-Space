"""Portal collar, aft pressure wall and components shared with the gallery frames."""
from loft import *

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
    f.print(0,50.01,10.65,'A  /  01',15.8,3.41,W)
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

def aftwall():
    area('04 • Inbound pressure transfer')
    f=back
    f.fill(0,32.5,134,51,0,D)
    for s in (-1,1):
        f.fill(s*36,3.5,62,7,0,S)
        for i in range(6):
            x=s*(10.44+i*9.53)
            f.wafer(x,29,9.54,56.63,1.17,1.3,D,.7)
            for j in range(3):
                y=7.5+17.6*j
                panel(f,x,y+1.17,1.49,8.89,16.9,S if j==2 or i==1 else T,.91,.42)
                f.wafer(x,y+1.2,8.12,15.75,1.62,.26,A if j!=2 else S,.28)
                f.fill(x,y+4.5,8.02,.091,1.645,D)
                f.fill(x,y-2.44,8.02,.091,1.645,D)
                if i%2==0:
                    filterbank(f,x,y-4.19,1.79,6.81,2.41,6)
            if i>=1:
                f.wafer(x-s*4.8,27,1.51,53.01,2.32,2.71,S,.34)
                f.wafer(x-s*4.8,24,.53,42.01,2.64,.55,M)
            if i in (1,4):
                access(f,x,2.63,S,'AIR   /   01')
            lamp(f,x,15.66,2.11,4.73,.26,LED)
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
            f.wafer(x,18.79,7.3,4.54,3.44,4.8,S,.48)
            f.wafer(x,18.79,7.21,3.6,3.56,.36,B,.24)
            for k in range(5):
                c=G if j%3 or k<2 else (.074,.15,.21,1)
                f.fill(x+1.384*(k-2),18.74,1.325,2.94,3.581,c)
                f.fill(x+1.384*(k-2),19.71,1.225,.083,3.595,LED)
        f.wafer(s*33.9,16.39,53,1.18,5.04,5.32,A,.19)
        rails(f,s*33.9,16.98,4.83,52.74)
    f.wafer(0,8.21,16.89,2.42,4.37,4.56,D,.31)
    f.print(0,8.27,4.398,'FREIGHT    /    01',13.9,1.06,W)
    lamp(f,0,9.43,4.67,11.71,.19,LED)
    for i in range(4):
        f.wafer(0,7.17,10.18,.33,.16+i*1.23,.27,A)
    panel(f,0,23.93,4.411,15.2,29.03,S,4.67,.831)
    f.wafer(0,24,13.42,26.89,4.53,.24,D,.88)
    f.fill(0,32.96,9.89,4.07,4.554,O)
    f.print(0,32.93,4.571,'A    /    BERTH',8.01,1.53,W)
    f.print(0,23.98,4.612,'01',11.861,10.81,I)
    f.print(0,15.98,4.62,'T I A N Q U E',10.23,1.21,I)
    f.tape(0,12.76,4.56,10.23,1.518,13)
    for j in range(3):
        q=6.13+1.05*j
        f.wafer(0,40.31+1.59*j,118,1.31,q,q+.31,S)
        f.fill(0,40.31+1.59*j,117,.37,q+.02,A)
    for s in (-1,1):
        for j in range(6):
            lamp(f,s*(3.71+j*9.2),41.78,7.49,5.84,.21,ICE)
