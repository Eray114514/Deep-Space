"""Cast panel frames, pilot lights, pushbuttons and guarded key caps."""
from fittings import *

INK=(.042,.05,.052)
BACK=(.022,.027,.028)
LEGEND=(.708,.734,.677)

def key(f,x,y,z,w,h,top,face=IRON,light=None):
    r=min(w,h)
    rounded(f,x,y,z+.008,w,h,.027,BACK,r*.229,r*.058,3)
    gasket(f,x,y,z+.009,w-.006,h-.006,r*.212,.0025,T,4)
    rounded(f,x,y,z+.026,w*.82,h*.792,.035,face,r*.159,r*.074,4)
    if light:
        rounded(f,x,y+.226*h,z+.03,.461*w,.061*h,.008,light,.026*h,.0013,3)
    f.print(x,y-.04*h,z+.0276,top,w*.56,h*.243,LEGEND)

def selector(f,x,y,z,r,amber=False):
    lathe(f,x,y,[(r*a,z+r*b,c) for a,b,c in
        ((1.24,-.116,INK),(1.24,.11,D),(1.191,.151,A),(1.03,.168,IRON),(.91,.18,OIL),
        (.886,.326,SEAL),(.834,.387,T),(.822,.614,BRONZE if amber else TE),
        (.731,.713,ORANGE if amber else T),(.67,.742,ORANGE if amber else IRON))],32)
    for i in range(13):
        theta=(i-1)*pi/10
        a,b=1.114*r*cos(theta),1.114*r*sin(theta)
        f.fill(x+a,y+b,.064*r,.064*r,z+.178*r,PAINT)
    # Thin friction grip flutes run along the spindle.
    for i in range(16):
        t=tau*(i+.5)/16
        a,b=x+.832*r*cos(t),y+.832*r*sin(t)
        f.link((a,b,z+.393*r),(a,b,z+.61*r),.04*r,D,6)
    f.fill(x,y+.34*r,.064*r,.632*r,z+.753*r,MILK)
    f.fill(x,y,.173*r,.173*r,z+.76*r,LAMP if amber else GUIDE,.076*r)

def reader(f,x):
    # 520 mm card reader. Recessed back shell with snap ring and a separate
    # rubber keypad. The status glass is inset under the upper visor.
    rounded(f,x,1.687,2.638,.615,.612,.112,IRON,.09,.019,6)
    rounded(f,x,1.687,2.646,.602,.593,.019,BACK,.081,.006,5)
    rounded(f,x,1.687,2.666,.592,.582,.023,TE,.078,.01,6)
    rounded(f,x,1.752,2.672,.54,.322,.032,INK,.034,.005,5)
    gasket(f,x,1.752,2.674,.529,.308,.027,.004,EDGE)
    f.face(list(fillet(x,1.752,.516,.293,.023,5)),2.676,(.004,.016,.018,1))
    f.print(x-.054,1.777,2.678,'A  /  01',.294,.096,(.495,.753,.683,1))
    f.fill(x,1.704,.438,.003,2.679,(.069,.233,.217,1))
    f.print(x-.093,1.664,2.679,'ACCESS   CLEAR',.242,.028,(.396,.823,.679,1))
    for k in range(4):
        f.fill(x+.119+.026*k,1.755+.013*k,.013,.028+.026*k,2.679,GUIDE if k<3 else OXY)
    for i,txt in enumerate(('1','2','3','OK')):
        key(f,x-.165+.11*i,1.532,2.668,.091,.081,txt,T if i<3 else TE,GUIDE if i==3 else None)
    for s in (-1,1):
        for y in (1.454,1.943):thread(f,x+s*.234,y,2.666,.018)
        rounded(f,x+s*.246,1.53,2.705,.025,.086,.049,IRON,.01,.004,3)
    rounded(f,x,1.932,2.723,.394,.021,.081,IRON,.009,.004,4)
    f.fill(x,1.925,.234,.004,2.724,GUIDE)
    label(f,x,2.026,2.605,.519,.102,'ACCESS')

def console(f,x,y,z,identity):
    # The monitor is carried by a cantilever, not attached to its keyboard.
    rounded(f,x,y,z-.157,.977,.924,.362,D,.112,.021)
    for s in (-1,1):
        rounded(f,x+s*.751,y,z-.106,.114,1.228,.321,IRON,.047,.014)
    rounded(f,x,y,z-.034,1.718,1.33,.317,D,.132,.029,7)
    rounded(f,x,y,z-.009,1.701,1.309,.047,T,.129,.012,6)
    rounded(f,x,y,z+.002,1.68,1.291,.021,B,.119,.008,6)
    rounded(f,x,y,z+.041,1.652,1.267,.067,TE,.104,.019,8,edge=A)
    gasket(f,x,y,z+.042,1.594,1.201,.087,.005,D,6)
    rounded(f,x,y+.133,z+.064,1.526,.897,.071,IRON,.061,.013,6)
    rounded(f,x,y+.133,z+.079,1.491,.864,.024,SEAL,.047,.008,6)
    gasket(f,x,y+.133,z+.081,1.45,.836,.034,.006,T)
    # Runtime dispatch overlay remains exactly at the original glass centre.
    f.face(list(fillet(x,y+.133,1.407,.796,.027,6)),z+.086,(.011,.036,.051,1))
    f.print(x-.335,y+.362,z+.09,identity,.554,.165,(.334,.792,.9,1))
    f.fill(x+.021,y+.131,.006,.681,z+.093,(.18,.365,.4,1))
    for k in range(6):
        w=rng.uniform(.18,.5)
        f.fill(x+.106+w/2,y+.369-.083*k,w,.023,z+.095,(.127,.37,.391,1))
    f.fill(x-.33,y+.184,.548,.02,z+.091,(.23,.54,.67,1))
    for k in range(3):
        f.fill(x-.362,y+.083-.074*k,.51-k*.053,.013,z+.094,(.16,.365,.415,1))
    # Indices printed on the fixed casting stay put when the key is pushed.
    rounded(f,x,y-.445,z+.053,1.419,.214,.037,D,.05,.008)
    for i,k in enumerate(('ESC','1','2','3','4','SET')):
        a=x-.565+.151*i
        key(f,a,y-.443,z+.055,.143,.121,k,IRON if i!=5 else TE,
            NOTICE if i==0 else GUIDE if i==5 else None)
        f.fill(a,y-.524,.052,.003,z+.055,A)
    for s in (-1,1):
        for h in (-.442,.311):
            thread(f,x+s*.772,y+h,z+.042,.027)
        rounded(f,x+s*.738,y-.45,z+.104,.029,.183,.091,S,.012,.006)
        for k in range(4):
            f.fill(x+s*.785,y-.207+.048*k,.018,.026,z+.044,INK)
        # Grip rails are real curved tubes with feet anchored to the side casting.
        q=x+s*.825
        cable(f,[(q,y-.31,z-.177),(q+s*.073,y-.31,z-.134),(q+s*.094,y-.26,z-.059),
                 (q+s*.094,y+.244,z-.059),(q+s*.073,y+.298,z-.11),
                 (q,y+.298,z-.177)],.023,IRON,14,1.75)
    for i in range(4):
        f.fill(x+.432+i*.021,y-.452,.011,.061,z+.055,GUIDE if i<2 else OXY)
    selector(f,x+.34,y-.438,z+.053,.061)
    selector(f,x+.58,y-.438,z+.053,.067,True)
    rounded(f,x,y-.634,z+.124,1.748,.075,.444,S,.031,.011)
    f.fill(x,y-.632,1.465,.018,z+.126,INK)
    for i in range(3):
        f.fill(x+.614+.046*i,y-.631,.028,.009,z+.127,LAMP if i==1 else GUIDE)

def keyboard(f,x):
    # The body rests on feet. Transform all caps into its 13-degree sloped
    # surface. A click stop, four rubber feet and gasketed back cover enclose it.
    slope=math.radians(13)
    g=Plane(f.p(x,1.139,3.407),f.u,f.v*sin(slope)-f.n*cos(slope))
    for s in (-1,1):
        rounded(f,x+s*.489,1.078,3.289,.123,.114,.129,SEAL,.023,.005)
    rounded(g,0,0,.017,1.26,.535,.061,S,.058,.013)
    rounded(g,0,0,.028,1.214,.491,.024,B,.045,.009)
    keys=[
        ['ESC',*'1234567890','CLR','INS','BS'],
        ['TAB',*'QWERTYUIOP','PG','UP','FN'],
        ['CAP',*'ASDFGHJKL','LT','DN','RT','DEL'],
        ['SH',*'ZXCVBNM','F1','F2','F3','F4','F5','ENT'],
        ['CTL','ALT','LOG','','','','','','','','ALT','SET','END','ACK']]
    for i in range(5):
        h=.181-.089*i
        for k in range(14):
            if i==4 and 3<=k<=8:continue
            u=-.538+.0829*k
            width=.071
            if i==4 and k==9:
                u-=.0829*3
                width+=.0829*6
            col=STEEL if i==0 else (BRONZE if k==13 and i==3 else IRON)
            rounded(g,u,h,.049,width,.071,.032,col,.009,.005,2)
            legend=keys[i][k]
            if legend:
                g.print(u,h,.0504,legend,.049,.021 if len(legend)==1 else .015,LEGEND)
                if legend in ('F','J'):g.fill(u,h-.018,.021,.003,.0505,PAINT)
    for t in (1,-1):
        g.fill(.586,t*.148,.008,.088,.031,MUSTARD if t>0 else A)
