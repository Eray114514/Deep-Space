"""Apron paving in courses, inset centre datum, recessed lights, guidance and markings."""
from fittings import *

def fastening(x,z,r=.16):
    # Captive transverse pin, free underneath. The retaining ring and tapered
    # seat are a single profile, not a row of circles laid over the paint.
    f=floor
    lathe(f,x,z,[(r,-.002),(r,.007,SEAL),(.96*r,.011,D),(.89*r,.017,STEEL),
                 (.83*r,.018,A),(.72*r,.018,IRON),(.67*r,.016,EDGE),
                 (.64*r,.005,B),(.61*r,.004,SEAL)],48)
    f.link((x-.72*r,z,.014),(x+.72*r,z,.014),.016,STEEL,12)

def inset(x,z,w,h,coat=ICE):
    # Flush machined runway lamp. The lip sits above the lens to carry loads.
    f=floor
    radius=min(.062,w*.37,h*.37)
    last=None
    for margin,d,c in ((.09,-.002,B),(.09,.006,SEAL),(.077,.01,IRON),
                        (.062,.013,STEEL),(.035,.013,S),(.031,.016,A),
                        (.022,.016,IRON),(.012,.009,B),(.0,.009,SEAL)):
        loop=[f.p(a,b,d) for a,b in fillet(x,z,w+2*margin,h+2*margin,radius+margin*.57,3)]
        if last:loft([last,loop],c,caps=False)
        last=loop
    poly(last,coat)
    if coat==TEAL:
        for t in (-1,1):
            b=z+t*(h*.5+.047)
            lathe(f,x,b,[(.012,.012),(.011,.015,B),(.009,.016,STEEL)],12)
            lathe(f,x,b,[(.005,.016),(.004,.0164,D)],6)

def split(x,z,w=4):
    f=floor
    f.wafer(x,z,w,.26,.008,.01,B,.018)
    for k in (-1,1):
        f.wafer(x,z+k*.115,w,.03,.016,.009,IRON,.006,.003)
    for i in range(math.floor(w/.165)):
        f.wafer(x-w*.5+.086+.165*i,z,.06,.212,.016,.009,S,0,.003)

def hatch(x,z,w,h,colour):
    # A shallow, sealed two-leaf cover. Countersunk pull handles are housed
    # in the raised lips either side of the split.
    f=floor
    f.wafer(x,z,w,h,.008,.01,SEAL,.088,.004)
    f.wafer(x,z,w-.027,h-.027,.013,.006,STEEL,.079,.003)
    f.wafer(x,z,w-.069,h-.069,.015,.003,D,.066)
    for s in (-1,1):
        a=x+s*(w*.25-.021)
        f.wafer(a,z,w*.5-.056,h-.097,.019,.005,colour,.049,.004)
        for t in (-1,1):
            q=x+s*(w*.5-.123)
            b=z+t*(h*.5-.124)
            lathe(f,q,b,[(.023,.018),(.021,.021,B),(.017,.023,A),(.013,.023,IRON)],12)
            lathe(f,q,b,[(.008,.023),(.006,.024,B)],6)
        u=x+s*.138
        last=None
        for d,y,c in ((0,.018,B),(.004,.024,IRON),(.009,.026,A),(.016,.026,S),(.021,.02,SEAL)):
            loop=[f.p(a,b,y) for a,b in fillet(u,z,.138-2*d,.338-2*d,.043-d,4)]
            if last:loft([last,loop],c,caps=False)
            last=loop
        poly(last,B)
        f.link((u,z-.13,.03),(u,z+.13,.03),.014,STEEL,14)
        for t in (-1,1):
            f.wafer(u,z+t*.117,.047,.044,.038,.019,S,.008,.003)
            lathe(f,u,z+t*.117,[(.01,.037),(.009,.039,STEEL),(.006,.039,D)],8)

def arrow(x,z,width,depth,colour):
    f=floor
    for s in (-1,1):
        p=[(x,z+depth*.5),(x-s*width*.5,z-depth*.23),
           (x-s*width*.5,z-depth*.5),(x,z+depth*.23)]
        f.face(p if s>0 else p[::-1],.018,colour)

def deck():
    f=floor
    # More vertices where a pool of local light transitions across the pads.
    area('01 • Flight slab',True)
    for i in range(34):
        for j in range(46):
            z=-1-(183/46)*(j+.5)
            x=(i-16.5)*(132/34)
            clr=(.145,.187,.19) if abs(x)<25 and abs(z+94)<35 else (.09,.122,.132) if abs(x)<32 else (.078,.092,.096)
            v=rng.uniform(.945,1.027)
            w,h=132/34,183/46
            c=tuple(v*q for q in clr)
            for a in range(2):
                for b in range(2):
                    f.fill(x+(a-.5)*w/2,z+(b-.5)*h/2,w/2,h/2,0,c)
            # Tiny deck joints. Keep the centreline clean.
            if i!=17:
                f.fill(x-w/2,z,.026,h,.0026,D)
            f.fill(x,z-h/2,w,.026,.002,D)
            if i in (0,33):
                f.fill(x+(-1 if i==0 else 1)*(w/2+.45),z,1,h,0,S)
    area('02 • Guidance',True)
    # The berth lights and hull keep-clear line wrap the actual ship footprint.
    f.ring(0,-94,.014,46.6,64.4,.212,I,3.8)
    f.ring(0,-94,.015,47.26,65.06,.07,W,4)
    f.ring(0,-94,.0145,39.4,52.4,.114,W,1.9)
    for sign in (-1,1):
        for a,b,w,c in ((23.93,-94,.15,Y),(28.68,-94,.12,I),(29.13,-94,.25,I)):
            f.fill(sign*a,b,w,64.3,.014,c)
        for j in range(14):
            z=-125+j*4.53
            x=sign*26.36
            p=[(x-1.82*sign,z),(x+1.82*sign,z+2.01),(x+1.82*sign,z+4.18),(x-1.82*sign,z+2.17)]
            f.face(p if sign==1 else p[::-1],.013,Y)
        for j in range(16):
            z=-124+j*4
            x=sign*21.29
            if j%4==0 or j==15:
                inset(x,z,.28,.82,LED)
            elif j%2==0:
                f.fill(x,z,.53,2.1,.01,W)
            else:
                f.fill(x,z,.16,1.46,.01,I)
            f.fill(x,z+1.44,.55,.13,.01,W)
        for t in (-1,1):
            for i in range(8):
                x=sign*(3.28+1.92*i)
                f.fill(x,-94+t*22.2,1.11,.16,.012,Y)
            f.fill(sign*13.4,-94+t*25.8,5.9,.45,.018,W)
            inset(sign*18.6,-94+t*29.41,2.24,.22)
            hatch(sign*16.36,-94+t*17.84,3.12,6.6,S)
        for i in range(6):
            for x in (2.5,11.5):
                fastening(sign*x,-109+i*6)
        for j in range(22):
            z=-180+j*8
            f.fill(sign*31.1,z,.16,7.92,.013,Y)
            f.fill(sign*30.68,z,.06,7.92,.013,W)
            f.fill(sign*31.4,z+.24,.48,.116,.016,Y)
            inset(sign*32.2,z,.12,1.17,LIGHT if j%4==0 else ICE)
        for j in range(33):
            z=-175+j*5.25
            f.fill(sign*36,z,.44,5.24,.005,B)
            for k in (-1,1):
                f.fill(sign*36+k*.163,z,.044,4.87,.007,A)
            for k in range(4):
                f.fill(sign*36,z-1.97+k*1.24,.38,.158,.008,S)
        for j in range(10):
            z=-166+j*16.9
            hatch(sign*39.65,z,3.6,5.1,D)
            split(sign*39.65,z+3.1)
            split(sign*39.65,z+3.6)
            f.fill(sign*42.7,z,.14,16.9,.011,I)
            f.fill(sign*43.1,z,.14,16.9,.011,Y)
            f.fill(sign*44.6,z,2.95,.11,.013,Y)
            inset(sign*42.06,z,.27,.54,LIGHT)
        f.fill(sign*2.15,-158.3,.098,51.25,.011,W)
        f.fill(sign*2.36,-158.3,.16,51.25,.011,Y)
        for j in range(10):
            z=-181.1+j*5.11
            inset(sign*2.88,z,.09,1.68,TEAL)
            f.fill(sign*1.97,z+.24,.33,.06,.015,W)
            f.fill(sign*2.56,z-.32,.38,.06,.015,Y)
        f.fill(sign*1.26,-34,.134,52,.012,W)
        for j in range(11):
            z=-54+4.49*j
            inset(sign*1.95,z,.169,1.01,ICE)
            f.fill(sign*12,z,.48,2.27,.011,I)
            inset(sign*23,z,.126,1.74,TEAL)
        for j in range(5):
            f.fill(sign*13.71,-135.25-j*.56,15.2,.26,.008,I)
        for j in range(3):
            f.fill(sign*11.2,-147-j*4.11,9.23,.14,.012,A)
            f.print(sign*10.8,-145.9-j*4.11,.014,['ACCESS','TQ   /   01','BAY     A'][j],8.22,1.11,W)
        for j in range(9):
            c=-169+j*18.56
            f.fill(sign*48,c,8.26,.19,.018,I)
            f.fill(sign*49.2,c+.45,5.9,.19,.018,Y)
            f.tape(sign*49,c+1.23,.011,4.94,.83,9)
            f.print(sign*47.7,c-1.18,.012,'D   /   '+str(9-j).zfill(2),4.8,1.24,W)
    for z in (-178,-173,-161,-151,-139,-135,-48,-32,-16):
        for t in (0,.72):arrow(0,z+t,1.45,.82,TEAL if z<-120 else W)
    f.print(0,-168.1,.016,'A 01',3.42,2.01,W)
    f.print(0,-165.83,.014,'BOARDING',3.26,.53,I)
    f.print(0,-144.08,.015,'01',3.55,3.33,W)
    for i in range(4):
        f.fill(0,-159+i*1.02,3.56,.36,.011,A)
    f.print(0,-130.44,.014,'A   /   0 1',13.45,2.95,W)
    f.print(0,-58.72,.014,'DEPARTURE',17,1.95,I)
    f.fill(0,-5,89,.54,.009,Y)
    f.fill(0,-4.41,89,.12,.011,I)
    for x in range(-42,45,3):
        inset(x,-3.85,.85,.153,FIRE)
    for sign in (-1,1):
        f.print(sign*33.3,-7.4,.011,'CAUTION',11.3,1.78,Y)
        f.tape(sign*34,-9.41,.016,13.16,.82,13,Y)
