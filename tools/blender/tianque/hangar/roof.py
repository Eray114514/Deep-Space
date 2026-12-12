"""Transverse ship-lift crane, suspended luminaires and the crown of the berth."""
from bulkheads import *
from fittings import cable, slot, lathe, IRON, STEEL, RUBBER

def roof():
    area('08 • Crown')
    f=ceiling
    f.fill(0,-92.5,134,183,0,D)
    for i in range(7):
        z=-22.9-i*24.16
        for j in range(11):
            x=(j-5)*10.68
            panel(f,x,z,1.05,10.43,23.72,T if j in (3,7) else S,1.12,.53)
            if j in (0,5,10):
                filterbank(f,x,z,1.21,8.94,18.43,14)
            if j in (2,8):
                for v in (-1,1):
                    panel(f,x,z+v*5.31,1.84,8.92,9.95,A,1.54,.56)
                    f.fill(x,z+v*5.3,1.15,8.63,1.861,D)
                    for w in (-1,1):
                        f.fill(x,z+v*5.3+w*2.18,.88,3.98,1.876,I)
        for s in (-1,1):
            # Pressure vessel seats cast into the rib at each wall.
            f.wafer(s*57.43,z,17.93,24.16,4.27,4.91,S,.61)
            f.wafer(s*55.32,z,9.42,19.36,5.04,1.15,D,.26)
            for k in range(4):
                x=s*(51.89+2.31*k)
                f.link((x,z-10.36,5.17),(x,z+10.36,5.17),1.69,A if k%2 else M,8)
            # Lamp housings run along the two approaches, directly above
            # matching marks painted on the floor.
            for j in range(2):
                xc=s*(15.9+j*24)
                panel(f,xc,z,5.21,5.43,20.86,S,4.81,.94)
                panel(f,xc,z,5.51,4.63,20.22,T,.74,.72)
                f.wafer(xc,z,4.08,19.67,5.68,.74,B,.71)
                for k in range(7):
                    y=z+(k-3)*2.65
                    f.wafer(xc,y,3.71,2.38,5.79,.31,A,.32)
                    c=LED if j==0 else ICE
                    if i not in (2,3,4):
                        c=(.298,.327,.313,1) if k in ((1,5) if i%2 else (0,3,6)) else T
                    if i==3 and j==1 and k in (3,4,6): c=T
                    f.fill(xc,y,3.5,2.18,5.816,c,.23)
                    for q in (-1,1):
                        f.wafer(xc+q*.638,y,.097,2.48,5.93,.31,D)
                        f.wafer(xc,y+.557*q,3.561,.103,5.943,.17,S)
                for t in (-1,1):
                    f.wafer(xc+t*2.54,z,.15,18,5.53,.81,M)
                    f.link((xc+t*2.41,z-9.08,5.81),(xc+t*2.41,z+9.08,5.81),.17,IRON,6)
                    for b in (-1,0,1):
                        f.wafer(xc+t*2.41,z+b*8.01,.471,.227,5.91,1.596,T)
    for i in range(8):
        z=-10.82-i*24.16
        profile=[(-64,17,4.5,7.05),(-55.3,17.7,4.55,7.7),
                 (-46.02,10.13,3.21,7.41),(-38,6.36,3.39,5.96),
                 (-29,5.19,3.63,5.74),(-15,4.32,2.89,5.12),
                 (15,4.32,2.89,5.12),(29,5.19,3.63,5.74),(38,6.36,3.39,5.96),
                 (46.02,10.13,3.21,7.41),(55.3,17.7,4.55,7.7),(64,17,4.5,7.05)]
        # Sections are in +Z, down. +Z cross -Y is +X.
        curves=[[f.p(x,a,b) for a,b in rect(z,y,w,h,.47)] for x,y,w,h in profile]
        loft(curves,S,[A,S,D,T,S,A,T,D])
        for a,b in zip(profile,profile[1:]):
            for side in (-1,1):
                f.link((a[0],z+side*(a[2]*.5-.33),a[1]+a[3]*.49),
                       (b[0],z+side*(b[2]*.5-.33),b[1]+b[3]*.49),.43,A)
                f.link((a[0],z+side*(a[2]*.5-.024),a[1]),
                       (b[0],z+side*(b[2]*.5-.024),b[1]),.722,D)
                f.link((a[0],z+side*(a[2]*.5+.246),a[1]+.302),
                       (b[0],z+side*(b[2]*.5+.246),b[1]+.302),.148,M,6)
        for side in (-1,1):
            for x in (-19,-8,8,19):
                if side==1:
                    f.wafer(x,z,1.52,4.307,7.263,4.86,S,.31)
                    f.fill(x,z,1.271,3.98,7.294,D,.223)
                    f.fill(x,z,.688,3.66,7.31,IRON)
                f.wafer(x,z+side*1.52,.991,.432,7.489,.643,T)
                f.fill(x,z+side*1.52,.626,.148,7.519,D)
            for j in range(3):
                x=side*16.36
                y=z+side*(1.71+j*.27)
                cable(f,[(x*1.489,y,2.34),(x*1.368,y,4.451),(x*1.23,y,5.791),
                     (x*.902,y,5.763),(x*.733,y,4.761),(x*.683,y,2.38)],.109,M if j==1 else RUBBER,6)
        for s in (-1,1):
            f.wafer(s*29,z,7.84,4.2,8.66,6.16,S,.91)
            f.wafer(s*29,z,6.66,3.8,8.87,.91,A,.56)
            f.fill(s*29,z,5.49,1.18,8.89,D,.28)
            for t in (-1,1):
                f.fill(s*29+t*1.35,z,2.03,.28,8.904,LIGHT if i in (1,3,5) else T)
            for j in range(4):
                x=s*29+(j-1.5)*1.612
                f.wafer(x,z-.997,1.427,.187,8.986,.317,S)
                f.wafer(x,z+.997,1.427,.187,8.986,.317,S)
            f.link((s*63,z,5.43),(s*46,z,12.36),1.3,D)
    for s in (-1,1):
        for j in range(4):
            x=s*(4.62+j*1.05)
            f.link((x,-182,2.6),(x,-10,2.6),.83,S if j%2 else M,8)
        f.wafer(s*21,-94,.73,166.24,2.31,2.81,A)
        f.wafer(s*21,-94,.16,166.51,2.39,.4,B)
        for j in range(14):
            z=-15.82-j*12.01
            f.wafer(s*21,z,.54,1.83,2.51,.85,Y)

def hoist():
    area('09 • Bridge crane')
    z0=-120.64
    for side in (-1,1):
        z=z0+side*4.68
        f=Plane((0,0,z),(side,0,0))
        # Curved girder flanges straddle the movable carriage.
        for y,c in ((40.21,S),(44.23,A)):
            f.wafer(0,y,104.04,.66,1.58,3.16,c,.21)
        panel(f,0,42.22,.73,102.89,3.48,O,1.46,.63)
        for i in range(16):
            x=(i-7.5)*6.12
            f.wafer(x,42.22,5.92,2.91,.824,.21,Y if i%7 else I,.18)
            if i in (7,8):
                f.fill(x,42.22,5.76,2.64,.847,D)
                f.print(x,42.22,.85,'TQ' if i==7 else 'H4',4.26,1.88,I)
            elif i in (0,1,14,15):
                f.tape(x,42.24,.848,4.91,2.59,3,D)
            else:
                f.wafer(x,42.22,5.62,2.44,.891,.14,O,.41)
                f.fill(x,42.22,4.22,.23,.917,S)
                a=1 if i%2 else -1
                for t in (-1,1):
                    f.link((x+t*2.32,42.22-a*1.26,1.022),(x,42.22+a*1.26,1.022),.164,S)
                    f.link((x+t*2.32,42.22-a*1.26,1.141),(x,42.22+a*1.26,1.141),.086,A)
                for t in (-1,1):
                    lathe(f,x+t*2.68,42.283,[(.187,.859),(.187,1.083,IRON),(.141,1.133,STEEL)],6)
            for k in (-1,1):
                f.wafer(x+k*2.92,42.19,.1,3.23,1.42,.84,S)
        rails(f,0,44.55,1.34,97)
        for s in (-1,1):
            x=s*50.91
            panel(f,x,40.31,2.32,6.87,2.44,T,4.62,.31)
            for i in range(2):
                f.link((x-.92+1.84*i,40.08,1.4),(x-.92+1.84*i,40.08,2.56),1.31,D,10)
                f.link((x-.92+1.84*i,40.08,2.58),(x-.92+1.84*i,40.08,2.67),.62,A,10)
            lamp(f,x-s*3.59,39.89,2.53,.31,.25,FIRE)
            slot(f,x,40.849,2.68,3.463,.659,5,S)
        for i in range(9):
            x=(i-4)*9.63
            cable(f,[(x-4.77,39.991,1.314),(x-4.166,39.662,1.874),
                     (x-2.7,39.129,1.944),(x,38.93,2.058),
                     (x+2.6,39.14,1.788),(x+3.683,39.702,1.558),
                     (x+4.719,40.289,1.333)],.101,IRON,6)
            f.wafer(x-4.72,39.867,.566,.712,1.739,.767,T)
        for s in (-1,1):
            for i in range(4):
                lamp(f,s*(5.02+i*10.56),40.28,1.79,4.67,.258,LED)
    f=ceiling
    x0=-35.6
    f.wafer(x0,z0,15.46,13.07,18.96,4.83,S,1.27,.23)
    f.wafer(x0,z0,13.62,12.64,19.43,1.43,T,1.31,.24)
    f.wafer(x0,z0,10.84,10.24,19.84,1.04,D,1.14)
    for s in (-1,1):
        for t in (-1,1):
            x=x0+s*4.2
            z=z0+t*3.12
            f.link((x-1.6,z,19.81),(x+1.6,z,19.81),2.26,A,10)
            for k in range(6):
                f.link((x-1.28+k*.46,z,19.81),(x-1.11+k*.46,z,19.81),2.36,D,10)
            for j in (-1,1):
                f.link((x+j*.7,z,19.76),(x+j*.57-s*.69,z-t*.34,28.37),.138,A,6)
            f.fill(x0+s*5.81,z,.71,2.63,19.46,LIGHT)
    for y,w,d,c in ((28.56,10.27,7.26,S),(29.46,9.31,6.59,Y),(29.83,8.97,6.21,D)):
        f.wafer(x0,z0,w,d,y,1.21,c,.91,.14)
    for s in (-1,1):
        f.wafer(x0,z0+s*2.13,6.91,.44,30.23,.56,A)
        for t in (-1,1):
            f.wafer(x0+t*3.09,z0+s*2.07,.59,.63,30.83,1.43,Y)
            f.fill(x0+t*3.09,z0+s*2.07,.39,.45,30.87,FIRE)
