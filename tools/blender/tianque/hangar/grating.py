"""Walking surface service points. Measurements in metres."""
from fittings import *
from deck import hatch, fastening

def drained(x,y,width,length,slats):
    f=floor
    f.wafer(x,y,width,length,.006,.007,B,.027)
    for s in (-1,1):
        f.wafer(x+s*(width*.5-.031),y,.055,length,.017,.012,IRON,.013,.004)
        f.wafer(x,y+s*(length*.5-.018),width-.116,.036,.016,.011,STEEL,.008,.003)
    for i in range(slats):
        q=y+(length-.078)*((i+.5)/slats-.5)
        f.wafer(x,q,width-.116,.43*length/slats,.016,.011,S,0,.003)

def mark(i):return (MUSTARD,B,PAINT,MUSTARD)[i%4]

def plugs(x,z,n):
    f=floor
    hatch(x,z,1.93,2.38,IRON)
    # Identification belongs on the pavement beside the plate, away from
    # the gasket, lifting handles and split line.
    f.tape(x-.689,z-1.339,.012,.417,.126,5,ORANGE)
    f.print(x+.23,z-1.34,.011,('PWR','N  2','O  2','EVAC')[n%4],1.091,.191,PAINT)

def stores_floor():
    area('S6 • Ground services',True)
    f=floor
    for s in (-1,1):
        for i in range(4):
            z=-192-i*6.28
            f.fill(s*3.491,z+1.573,.627,.041,.012,I)
            f.fill(s*3.968,z+1.573,.139,.041,.012,ORANGE)
            f.print(s*4.088,z+1.816,.014,'CARRIER   0'+str(i+1),1.121,.142,I)
            for k in range(3):
                x=s*(4.41-.33*k)
                f.fill(x,z+2.146,.23,.041,.013,mark(k))
            for j in range(5):
                x=s*(1.651+.139*j)
                f.fill(x,z-2.89,.051,.219,.016,mark(j))
            for t in (-1,1):
                f.fill(s*1.871,z+t*2.47,.24,.062,.015,W)
                f.fill(s*1.951,z+t*2.47,.018,.058,.017,B)
        for j in range(12):
            z=-185.5-j*3
            # Recessed cable ducts follow the inlaid drain.
            f.fill(s*6.217,z,.064,2.971,.012,D)
            f.fill(s*6.217,z,.021,2.82,.016,A)
            f.fill(s*5.477,z,.057,2.916,.011,D)
            f.fill(s*5.556,z,.026,2.853,.013,T)
        # One embedded scale at the entrance. Used by pallet drivers to
        # place their claws without obscuring the personnel route.
        for j in range(3):
            z=-186.812+j*.691
            drained(s*3.64,z,1.769,.626,4)
        for j in range(3):
            z=-184.684-j*.3
            f.fill(s*1.227,z,2.33,.073,.017,IRON)
            for k in range(5):
                f.fill(s*(.19+k*.473),z,.111,.066,.019,A)
        for i in range(8):
            z=-189.34-i*3.61
            f.fill(s*1.91,z,.107,.041,.014,I)
            f.fill(s*1.91,z+.105,.107,.041,.014,I)
            f.fill(s*1.82,z+.21,.29,.041,.014,I)

def pad_floor():
    area('10 • Flight deck interfaces',True)
    f=floor
    for s in (-1,1):
        for i in range(4):
            z=-170.01+i*8.288
            plugs(s*5.01,z,i+(s<0))
            for k in range(4):
                z0=z-2.877+1.5*k
                drained(s*6.441,z0,.391,1.487,5)
            f.fill(s*5.023,z+1.641,2.021,.17,.011,PLATE)
            f.fill(s*5.023,z+1.891,2.022,.059,.011,Y)
        for j in range(5):
            z=-121.31+j*13.822
            # Utility covers, tie-down sockets and return gratings.
            plugs(s*34.081,z,j)
            for i in range(5):
                drained(s*20.267,z-5.3+2.58*i,.387,2.483,14)
            for i in range(8):
                f.fill(s*20.502,z-5+.96*i,.089,.852,.008,T)
                f.fill(s*20.601,z-5+.96*i,.034,.852,.008,D)
            for i in range(3):
                fastening(s*(12.67+i*.78),z,.156)
            if j<4:
                f.print(s*18.034,z+.83,.021,'TIE    DOWN',1.76,.214,PAINT)
        for j in range(10):
            z=-122+j*5.982
            f.fill(s*8.651,z,.086,5.914,.005,OIL)
            f.fill(s*8.712,z,.026,5.819,.006,T)
            f.fill(s*8.561,z,.026,5.844,.006,A)
            for t in (-1,1):
                x=s*(4.993+t*.218)
                f.fill(x,z,.043,5.953,.005,OIL)
        for j in range(5):
            z=-55+j*9.41
            plugs(s*18.78,z,j)
            for k in range(3):
                drained(s*20.79,z+2.63*(k-1),.491,2.591,16)
        for t in (-1,1):
            z=-94+t*28.661
            for j in range(5):
                x=s*(1.76+j*3.09)
                drained(x,z,3.063,.44,3)
