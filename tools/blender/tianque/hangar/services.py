"""Launch services. Mechanisms tied to an existing deck level or service route."""
from fittings import *
from bulkheads import rails, lamp

def arch(f,u,n):
    # The bearing and reaction tie form a pair at every other column.
    for sign in (-1,1):
        for j in range(2):
            x=u+sign*(1.17+.24*j)
            f.link((x,3.54,12.58),(x,9.98,7.99),.117,STEEL if j else D,5)
            f.link((x,11.02,7.29),(x,20.56,7.23),.115,T if j else M,6)
            f.link((x,20.53,7.23),(x,32.14,15.87),.153,S,5)
        for y in (1.22,2.13):
            x=u+sign*1.36
            f.wafer(x,y,.474,.454,13.826,.586,D,.086)
            lathe(f,x,y,[(.174,13.808),(.169,13.947,T),(.093,13.965,EDGE)],6)
        for j in range(2):
            x=u+sign*(2.461+.327*j)
            for y in (2.54,10.02):
                d=11.839 if y<3 else 7.483
                f.link((x,y-.359,d),(x,y+.319,d),.312,IRON,6)
            cable(f,[(x,1.323,9.132),(x,1.513,10.78),(x,1.951,11.53),
                     (x,2.54,11.84),(x,3.2,11.74),(x,3.817,11.43),(x,9.562,7.726),
                     (x,10.02,7.483),(x,13.461,7.332),(x,15.02,6.39),(x,15.31,4.3)],
                  .119 if j else .091,BRONZE if j else D,6)
        f.wafer(u+sign*2.613,2.731,1.141,.387,12.116,1.893,S,.083)
        f.wafer(u+sign*2.613,10.22,1.73,.383,7.842,1.81,IRON,.123)
    # Hydraulic accumulator and overhaul shutter set in the main tie.
    for j in range(3):
        y=23.541+j*2.311
        d=10.351+j*1.631
        f.link((u-1.42,y,d),(u+1.42,y,d),.163,S)
    if n%2==0:
        for i in (-1,1):
            x=u+i*.57
            p,q=(x,5.174,12.321),(x,9.524,9.216)
            f.link(p,q,.567,IRON,8)
            f.link((x,6.09,11.667),(x,8.52,9.932),.599,EDGE,8)
            f.link((x,7.82,10.431),(x,8.05,10.267),.729,OIL,8)
        f.link((u-1.23,5.147,12.361),(u+1.231,5.147,12.361),.711,S,8)
        f.link((u-1.23,9.55,9.228),(u+1.231,9.55,9.228),.611,TE,8)
        for y,d in ((5.147,12.317),(9.55,9.176)):
            for j in (-1,1):
                f.link((u+j*1.03,y,d),(u+j*1.03,y-.414,d-.781),.335,IRON)
    else:
        for i in range(2):
            f.link((u-.843+i*.993,4.12,12.29),(u-.843+i*.993,8.91,9.13),.444,S)
        for j in range(6):
            y=4.46+j*.78
            d=12.177-j*.524
            f.link((u-1.093,y,d),(u+1.093,y,d),.346,A if j!=4 else BRONZE)
    # The heel carries an isolated reading head for ground crew.
    f.wafer(u,.424,3.226,.387,13.881,.648,SEAL,.081)
    for k in range(6):
        f.fill(u+.49*(k-2.5),.418,.397,.124,13.891,STEEL if k%2 else IRON)
    if n in (1,4,5):apron_socket(f,u,2.783,13.337)
    else:
        f.wafer(u,2.593,1.026,.321,13.287,.768,S,.041)
        f.fill(u,2.573,.81,.053,13.307,LAMP3 if n%2 else NOTICE)
    for sign in (-1,1):
        for j in range(3):
            x=u+sign*1.414
            y=13.262+2.521*j
            f.wafer(x,y,.21,.626,8.143,.884,IRON)
            f.fill(x,y,.091,.334,8.166,D)
    # Immense truss above the service platform.
    if n in (0,3,7):
        f.wafer(u,34.02,4.34,1.98,17.03,.633,B,.167)
        slot(f,u,34.02,17.057,4.07,1.81,7,TE)
    else:
        f.wafer(u,34.15,3.87,1.69,17.128,.48,S,.121)
        f.fill(u,34.14,3.73,1.512,17.139,IRON)
        f.print(u,34.14,17.148,'0'+str(n),2.039,1.137,I)
    for sign in (-1,1):
        x=u+sign*2.152
        for y in (32.674,34.989):
            lathe(f,x,y,[(.223,16.788),(.216,17.064,S),(.149,17.117,A)],8)

def mezzanine(f,u,s,idx):
    # Turnouts run to the lower deck on alternate frames. Fold plates wrap
    # their entire length so they read as stair stringers in profile.
    for k in range(4):
        x=u+(k-1.5)*5.013
        f.link((x,12.419,4.76),(x,16.61,8.86),.327,IRON)
        f.link((x,14.971,5.194),(x,15.269,7.51),.204,A)
        f.link((x,16.078,7.263),(x,15.133,6.131),.126,BRONZE)
    for t in (-1,1):
        x=u+t*8.01
        f.wafer(x,16.237,2.74,.34,9.563,1.718,D,.081)
        f.fill(x,16.227,2.224,.168,9.581,T)
        for k in range(4):
            f.fill(x+.521*(k-1.5),16.227,.327,.072,9.592,EDGE)
    if idx in (1,5):
        a=u+4.441*s
        # A dogleg access stair joining the service levels. Riser 180 mm.
        for j in range(27):
            x=a+s*(j*.281-3.54)
            f.wafer(x,12.619+.18*j,.329,.073,11.887,1.437,TE)
            f.fill(x,12.619+.18*j,.276,.061,11.914,MUSTARD if j%4==0 else EDGE)
        for z in (10.51,11.876):
            f.link((a-s*3.67,12.41,z),(a+s*3.981,17.34,z),.217,S)
            for t in (0.62,1.163):
                f.link((a-s*3.67,12.41+t,z),(a+s*3.981,17.34+t,z),.052,A if t<1 else MUSTARD,6)
            for j in range(6):
                x=a+s*(1.482*j-3.495)
                f.link((x,12.54+.947*j,z),(x,13.72+.947*j,z),.071,S)
        for x,y in ((a-4.45*s,12.496),(a+4.84*s,17.362)):
            f.wafer(x,y,1.899,.165,11.964,7.891,S)
            f.link((x,y-.088,11.14),(x,y-2.57,5.41),.247,T)
            f.link((x,y-.088,9.78),(x,y-1.302,6.11),.163,D)
        f.wafer(a-4.45*s,12.398,1.418,.174,12.172,.469,D)
        f.fill(a-4.45*s,12.354,1.13,.052,12.186,NOTICE)
    if idx in (0,3,6):
        # Shallow old blast shutters in different positions.
        a=u+s*(3.073 if idx!=3 else -1.667)
        width=(6.55 if idx!=3 else 12.21)
        for j in range(7 if idx in (0,6) else 4):
            y=21.848-.454*j
            poly([f.p(a+q*width,y+h,z) for q,h,z in
                 [(-.5,-.221,7.128),(.5,-.221,7.128),(.5,.241,6.854),(-.5,.241,6.854)]],IRON)
            f.fill(a,y-.176,width-.143,.062,7.151,S)
        f.wafer(a,y-.292,width,.154,7.323,.482,S)
        f.fill(a,y-.303,width-.271,.059,7.336,BRONZE)
    # Suspended service harnesses return above the crane rail.
    for j in range(3):
        a=u+2.83*j
        y=31.211+.144*j
        cable(f,[(a-8,y+5.372,9.13),(a-8,y+4.98,13.237),(a-7.129,y+3.711,14.314),
                 (a-6.243,y+3.209,14.671),(a-4.231,y+2.987,14.673),
                 (a-2.221,y+3.63,14.314),(a-1.289,y+4.735,14.172),(a-1.289,y+5.72,12.461)],
              .138,RUBBER if j!=2 else M,6)
    if idx in (0,2,5):
        for j in range(3):
            x=u+s*(8.334-j*.321)
            cable(f,[(x,2.38,4.13),(x,3.148,7.119),(x,4.152,8.12),
                     (x,8.02,8.12),(x,11.771,7.74),(x,12.878,6.17),
                     (x,13.284,5.92),(x,16.74,5.92)],.093 if j!=2 else .126,RUBBER if j else M,7)
            f.wafer(x,7.42,.321,.162,8.347,3.21,TE)
            f.wafer(x,4.432,.321,.128,8.347,3.211,STEEL)

def keeper(f,x,z,c):
    # Feed column: lower and upper jaw rebound off a captive spring.
    f.wafer(x,.089,.639,.178,z,.781,D,.043)
    f.wafer(x,.216,.511,.163,z-.06,.697,IRON,.043)
    f.wafer(x,1.02,.429,1.661,z-.084,.647,S,.054)
    f.fill(x,1.217,.334,1.019,z-.071,SEAL)
    f.fill(x,1.213,.144,.826,z-.066,IRON)
    for y in (.478,1.553):
        f.wafer(x,y,.506,.214,z-.024,.714,c,.043)
        for k in (-1,1):
            f.fill(x+k*.141,y,.069,.083,z-.016,D)
    f.wafer(x,1.863,.441,.149,z-.029,.629,D,.073)
    f.fill(x,1.859,.277,.047,z-.011,NOTICE if c==MUSTARD else LAMP2)

def connection(f,u,s,n):
    # Recessed utility kerb. Fans and coupler doors replace the single flat
    # block. The operator platform steps around a load path into the floor.
    for j in (-1,1):
        x=u+j*8.14
        f.wafer(x,.551,1.591,1.12,10.994,2.363,S,.127)
        f.wafer(x,.634,1.43,.93,11.109,.364,D,.116)
        f.fill(x,.83,1.065,.082,11.122,NOTICE)
        slot(f,x,.44,11.128,1.13,.341,4)
        f.wafer(x,.123,1.88,.24,11.194,2.59,IRON,.043)
        for i in (-1,1):
            f.fill(x+i*.703,.138,.206,.091,11.214,MUSTARD)
    for k in range(4):
        a=u+(k-1.5)*3.411
        f.wafer(a,.237,3.32,.411,10.539,.376,IRON,.071)
        slot(f,a,.24,10.562,3.124,.244,3,T)
    if n in (0,2,4,6):
        # Mechanical loading stations stand between the cargo and wall.
        a=u+4.37*s
        plate(f,a,1.071,13.952,3.82,2.128,3.721,S,.227,.072)
        plate(f,a,1.134,14.06,3.543,1.824,.39,T,.126)
        apron_socket(f,a-.923,1.234,14.321,s)
        f.print(a-.921,1.827,14.097,'FEED',1.224,.291,MILK)
        embedded(f,a+.795,1.063,1.361,1.384,14.14,IRON)
        label(f,a+.82,1.276,14.198,.843,.327,'CHARGE')
        for q in (-1,1):
            keeper(f,a+q*2.113,14.93,MUSTARD if q<0 else IRON)
        for j in range(2):
            cable(f,[(a+1.6,1.68,13.528),(a+2.11,1.563,13.624),(a+2.36,.944,13.598),
                     (a+2.74,.216,13.193),(a+2.734,.13,12.56),(a+2.341,.14,11.474),
                     (a+1.296,.21,10.827),(a+1.031,.54,9.973+j*.18)],.096,RUBBER if j else BRONZE,6)
        # Removable light cowl with a drip edge.
        f.wafer(a,2.213,3.79,.182,14.471,1.517,D,.084)
        f.fill(a,2.21,2.081,.047,14.483,LAMP)
    else:
        a=u-3.071*s
        # Low cable-reel manifold. Two branch sizes match different tank
        # feeds. Retaining shafts share a common motor and return duct.
        plate(f,a,.266,14.33,5.218,.53,4.704,IRON,.156)
        for t in (-1,1):
            x=a+1.342*t
            f.wafer(x,1.317,2.236,2.44,11.948,1.136,S,.164)
            lathe(f,x,1.379,[(1.026,11.72),(1.04,12.341,T),(1.092,12.399,A),
                    (.978,12.52,IRON),(.972,13.72,RUBBER),(.99,13.74,S),(1.07,13.805,A),
                    (1.074,13.91,S),(.941,13.973,TE),(.891,13.979,D),(.861,13.991,IRON),
                    (.63,14.061,S),(.371,14.113,D),(.21,14.144,A)],16)
            for i in range(7):
                t0=tau*i/7
                f.link((x+.278*cos(t0),1.379+.278*sin(t0),14.121),
                       (x+.863*cos(t0),1.379+.863*sin(t0),14.037),.089,STEEL)
                lathe(f,x+.917*cos(t0),1.379+.917*sin(t0),[(.059,13.917),(.048,14.059,T)],6)
            lathe(f,x,1.379,[(.293,14.047),(.279,14.181,IRON),(.176,14.284,BRONZE)],8)
        for i in (-1,1):
            keeper(f,a+i*2.84,14.982,ORANGE)
        f.wafer(a,.26,.681,.094,14.392,.44,IRON)
    # Crew height line on the access track.
    for t in (-1,1):
        f.wafer(u+t*8.712,1.337,.551,1.096,11.163,.742,IRON,.073)
        f.fill(u+t*8.712,1.457,.271,.516,11.171,D)
        f.fill(u+t*8.712,1.41,.148,.224,11.187,GUIDE if n in (2,3) else NOTICE)
    if s>0 and n==0:
        return_line(f,u,15.41,6.871,18.181,4,.119)
        for a in range(4):
            x=u+(a-1.5)*3.66
            f.link((x,14.817,6.918),(x,14.58,8.832),.17,IRON)
            f.wafer(x,14.278,1.148,.51,9.071,.868,IRON,.12)
            f.fill(x,14.181,.816,.109,9.092,LAMP3)

def servicing():
    area('11 • Runway connections')
    for s in (-1,1):
        f=Plane((s*66.93,0,0),(0,0,s))
        for j in range(8):
            u=(-10.82-j*24.16)*s
            arch(f,u,j)
        for j in range(7):
            u=(-22.9-j*24.16)*s
            mezzanine(f,u,s,j)
            connection(f,u,s,j)
