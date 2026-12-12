"""Inner pressure cut-off, jamb restraint and attended dispatch recess."""
from fittings import *
from bulkheads import lamp, rails

def locking_post(f,s):
    # At rest the pressure partition retracts behind the twin jamb return.
    # Its rollers and extinguishing mains make a strong irregular silhouette.
    def u(x):return s*x
    for x,w,c,z in [(4.894,.212,IRON,.59),(5.171,.48,OIL,1.98),(5.52,.411,S,2.14),
                      (5.99,.53,IRON,1.71),(6.613,.628,S,1.85)]:
        plate(f,u(x),3.49,z,w,6.98,z,c)
    for x,y,z,d,t in [(4.776,3.54,.71,.13,T),(4.849,3.54,1.31,.221,D),
                         (4.883,3.54,1.79,.139,STEEL),(4.861,3.54,1.95,.067,SEAL),
                         (5.072,3.54,2.06,.099,EDGE),(5.278,3.54,2.11,.077,BRONZE),
                         (5.354,3.54,2.31,.139,RUBBER),(5.497,3.54,2.437,.121,IRON)]:
        f.wafer(u(x),y,d,6.96,z,z-.5,t)
    for j in range(6):
        y=.625+1.123*j
        f.wafer(u(5.156),y,.179,1.046,2.14,.227,D)
        f.fill(u(5.156),y,.072,.881,2.144,GUIDE if j in (0,1,3,4) else (.035,.28,.249,1))
        f.fill(u(5.156),y,.034,.877,2.147,(.491,.732,.617,1))
        f.wafer(u(5.491),y+.523,.367,.096,2.439,.47,S)
        for t in (-1,1):
            f.fill(u(5.491+.102*t),y+.523,.054,.052,2.45,D,.013)
    # A machined shaft sits between the jamb and fan of guard braces.
    for i in range(3 if s>0 else 2):
        x=u(5.972+.193*i)
        f.link((x,.34,2.114),(x,6.816,2.114),.138 if i else .21,BRONZE if i else EDGE,20)
        for y in (.774,1.031,2.72,3.314,5.63,6.5):
            f.link((x,y,2.114),(x,y+.135,2.114),.198 if i else .303,RUBBER,20)
            f.link((x,y+.021,2.114),(x,y+.064,2.114),.208 if i else .331,STEEL,20)
    if s<0:
        slot(f,-6.468,4.104,1.91,.413,1.92,16)
        for i in range(3):
            y=3.12+i*1.013
            plate(f,-6.481,y,2.278,.401,.131,.48,A,.031)
    # The thrust pad steps forward as the member meets the ground.
    section=[(0,5.922,1.691,2.931,D),(.157,5.922,1.691,2.931,S),
             (.182,5.922,1.685,2.928,STEEL),(.193,5.922,1.651,2.911,EDGE),
             (.214,5.922,1.641,2.897,IRON),(.226,5.922,1.628,2.891,D),
             (.239,5.922,1.617,2.878,IRON),(.281,5.977,1.568,2.836,S),
             (.672,5.977,1.568,2.836,T),(.713,5.977,1.547,2.819,T),
             (.822,5.942,1.462,2.714,T),(.884,5.918,1.421,2.668,T),
             (1.157,5.841,1.301,2.521,T),(1.196,5.84,1.278,2.492,PLATE),
             (1.218,5.84,1.246,2.476,STEEL)]
    def row(y,w0,w,z):
        return [f.p(a,y,-b) for a,b in fillet(s*w0,-(z+.83)*.5,w,z-.83,.146,6)]
    last=row(*section[0][:4])
    poly(last[::-1],IRON)
    for parts in section[1:]:
        r=row(*parts[:4])
        loft([last,r],parts[4],caps=False)
        last=r
    poly(last,IRON)
    rounded(f,u(5.942),.38,2.921,1.22,.16,.428,RUBBER,.036,.014)
    for j in range(4):
        x=u(5.52+j*.277)
        f.fill(x,.41,.186,.058,2.924,ORANGE)
        thread(f,x,.126,2.94,.058)
    rounded(f,u(5.951),.689,2.891,.953,.335,.345,D,.074,.022)
    rounded(f,u(5.951),.689,2.907,.941,.327,.041,IRON,.071,.011)
    gasket(f,u(5.951),.689,2.91,.891,.282,.043,.007,STEEL)
    slot(f,u(5.941),.684,2.912,.729,.203,6)
    for t in (-1,1):
        thread(f,u(5.951+t*.406),.689,2.908,.029)
    g=Plane(f.p(u(5.803),.992,2.61),f.u,(f.v-.544*f.n).normalized())
    rounded(g,0,0,.033,.591,.201,.073,T,.038,.007)
    label(g,0,0,.034,.552,.172,'A01    /    LOCK')
    for y,h in ((1.24,.24),(2.14,.312),(4.79,.203),(6.58,.351)):
        rounded(f,u(6.036),y,2.461,1.109,h,.834,T,.051,.011)
        for q in (-1,1):
            thread(f,u(6.036+.391*q),y,2.467,.061)
    # Narrow guard blades over the mechanisms; avoid a uniform warning stripe.
    for y,h in [(3.54,1.937),(5.713,1.272)]:
        x=u(5.87)
        h*=1.08 if s<0 else .97
        rounded(f,x,y,2.541,.594,h,.381,IRON,.091,.024)
        f.face(list(fillet(x,y,.481,h-.143,.063,5)),2.55,SEAL)
        gasket(f,x,y,2.552,.521,h-.1,.083,.01,STEEL)
        for t in (-1,1):thread(f,x,y+t*(h*.5-.045),2.544,.042)
        for j in range(4):
            q=y+h*(j-1.67)/4.89
            f.face([(x-.224,q-.097),(x+.224,q+.032),(x+.224,q+.213),(x-.224,q+.084)],2.554,
                   MUSTARD if j<2 or s<0 else T)
    # Inset access reader, service cap and a loomed tether at eye height.
    x=u(5.786)
    rounded(f,x,1.672,2.59,.77,.786,.34,S,.15,.038,6)
    gasket(f,x,1.669,2.594,.671,.682,.101,.027,D)
    if s<0:
        from switchgear import reader
        reader(f,x)
    else:
        quick(f,x,1.691,2.596,.198,False)
        label(f,x,1.409,2.6,.431,.11,'N 2')
    for i in range(3):
        q=6.02+.063*i
        cable(f,[(u(q),1.52,2.461),(u(q+.139),1.47,2.696),(u(q+.279),1.138,2.735),
                 (u(q+.399),1.11,2.677),(u(q+.569),1.213,2.424),(u(q+.581),2.18,2.098),
                 (u(q+.513),2.661,1.53)],.023,BRONZE if i==1 else RUBBER)
    # Socket on the inboard edge facing a player passing through.
    g=Plane((s*4.766,0,0),(0,0,s))
    a=-185.16*s
    g.fill(a,3.48,1.63,6.96,.002,IRON)
    for i in range(4):
        b=a+s*(.817-.53*i)
        g.wafer(b,3.48,.074,6.96,.027,.154,S)
        if i!=0:g.fill(b,3.49,.032,6.717,.033,B)
    for j in range(6):
        y=.647+j*1.107
        embedded(g,a-.511*s,y,.477,.887,.061,TE)
        g.wafer(a+.311*s,y,.367,.894,.071,.149,IRON)
        g.fill(a+.31*s,y,.204,.628,.073,D,.041)
        for i in (-1,1):
            lathe(g,a+.31*s,y+i*.171,[(.077,.071),(.084,.102,T),(.058,.131,A),(.037,.135,D)],20)
    for y in (1.72,4.91):
        label(g,a+.02*s,y,.061,.356,.282,'TQ')

def gantry(f):
    for i in range(9):
        x=(i-4)*1.44
        plate(f,x,8.426,1.72,1.426,2.834,1.54,S,.083)
        f.fill(x,7.263,1.31,.397,1.739,B)
        for q in range(3):
            f.fill(x,7.117+q*.134,1.19,.06,1.747,T)
        for y in (7.076,9.748):
            f.wafer(x,y,1.363,.143,2.29,1.71,D)
    # Solid reaction pads connect both hydraulic locks to the lintel.
    from actuator import ram
    for s in (-1,1):
        rounded(f,s*5.981,8.084,2.344,1.21,1.761,.74,TE,.132,.034)
        slot(f,s*5.977,8.199,2.367,.911,1.262,10)
        ram(f,s)
    # One uninterrupted gasket and two concealed strobe slots.
    for h,z,d,c in ((7.112,1.648,.221,B),(7.122,1.936,.143,IRON),(7.247,2.053,.066,A)):
        f.wafer(0,h,10.36,d,z,z,c)
    for j in range(8):
        x=(j-3.5)*1.178
        f.wafer(x,7.236,1.11,.207,2.302,.44,T,.043)
        f.fill(x,7.233,.821,.044,2.319,GUIDE if j in (0,1,6,7) else T)
        for t in (-1,1):
            thread(f,x+.464*t,7.237,2.323,.037)
    f.wafer(0,8.412,10.728,1.873,2.227,.631,IRON,.107)
    f.wafer(0,8.412,10.554,1.736,2.256,.112,OIL,.104)
    f.fill(-4.366,8.396,1.566,1.481,2.267,ORANGE,.063)
    f.print(-4.39,8.419,2.286,'A',.988,1.094,PAINT)
    f.print(3.42,8.407,2.286,'01',1.814,1.314,MILK)
    f.print(-.523,8.634,2.286,'F L I G H T    D E C K',4.825,.54,MILK)
    f.print(-.611,8.034,2.286,'R H E A     /     T I A N Q U E',4.319,.182,PLATE)
    f.fill(2.059,8.422,.032,1.184,2.287,STEEL)
    for i in range(7):
        f.fill(4.753,7.872+i*.17,.326 if i%3==0 else .157,.042,2.29,BRONZE)
    for i in range(8):
        x=(i-3.5)*1.352
        f.wafer(x,9.469,1.189,.346,2.717,.965,S,.061)
        f.wafer(x,9.432,.977,.169,2.757,.151,D)
        if i in (0,3,4,7):
            f.fill(x,9.397,.798,.049,2.771,LAMP)
    return_line(f,0,10.204,1.412,25.9,4,.083)
    for i in (-1,1):
        locking_post(f,i)

def office(f,centre,s):
    # Recessed gallery. The two sides are occupied by different equipment;
    # all baffles and overhead cassettes can be seen in parallax.
    x=centre
    plate(f,x,4.866,1.68,10.175,3.58,.47,D,.128)
    f.fill(x,4.809,9.812,3.277,1.712,(.007,.014,.017,1))
    f.wafer(x,6.577,10.238,.323,3.801,2.167,S)
    f.wafer(x,3.334,10.292,.188,3.577,2.073,D)
    for a in range(9):
        b=x+(a-4)*1.086
        plate(f,b,4.87,1.871,1.049,2.652,.427,IRON,.071)
        f.fill(b,5.063,.944,1.876,1.89,G)
        if a in (0,2,6,7): slot(f,b,5.178,1.919,.773,.967,8,T)
        else:
            c=(.043,.061,.053,1) if s<0 else (.028,.046,.069,1)
            f.fill(b,5.121,.742,.901,1.931,c)
            for i in range(5):
                f.fill(b-.071,5.369-.071*i,.43-i*.021,.021,1.94,LIME if s<0 else OXY)
    for j in range(5):
        a=x+1.892*(j-2)
        f.wafer(a,6.16,1.766,.061,2.94,.742,T)
        f.fill(a,6.118,1.472,.047,2.961,
               (LAMP3 if s>0 else LAMP) if (j+s)%3 else OIL)
        f.wafer(a,4.341,1.811,.069,2.962,.741,A)
        if s>0 and j!=2:
            f.wafer(a-.14,4.692,1.21,.648,2.812,.129,D,.071)
            f.fill(a-.14,4.702,1.129,.56,2.817,(.011,.052,.054,1))
            for q in range(12):
                h=rng.uniform(.069,.341)
                f.fill(a-.61+.076*q,4.5+h*.5,.052,h,2.821,(.042,.213,.226,1))
            f.wafer(a+.646,4.353,.14,.82,2.532,.267,IRON)
        elif s<0:
            f.wafer(a,4.231,1.38,1.637,2.639,1.253,S,.071)
            slot(f,a,4.34,2.68,1.191,.898,6)
            f.fill(a,4.913,.842,.07,2.701,NOTICE if j==3 else EDGE)
    for i in range(8):
        a=x+(i-3.5)*1.363
        f.link((a,3.52,3.062),(a,6.281,3.53),.14,IRON)
        f.link((a,3.52,3.156),(a,6.281,3.632),.053,EDGE)
    for y,z in ((3.634,3.15),(5.503,3.466),(6.237,3.612)):
        f.wafer(x,y,9.78,.093,z,.164,T)
    # Closed blast screen over the workshop annex. The return is deliberately
    # asymmetric when seen from the spawn position.
    if s<0:
        for i in range(10):
            y=6.145-.246*i
            x0=x+1.965
            c=S if i<7 else TE
            poly([f.p(x0+q,y+r,z) for q,r,z in
                 [(-2.731,-.135,3.719),(2.731,-.135,3.719),
                  (2.731,.136,3.602),(-2.731,.136,3.602)]],c)
            f.fill(x0,y-.116,5.343,.021,3.728,A)
        f.wafer(x0,3.713,5.476,.197,3.816,.424,IRON)
        f.fill(x0,3.713,4.21,.074,3.829,MUSTARD)
    for i in (-1,1):
        a=x+4.916*i
        f.wafer(a,4.974,.31,3.48,3.79,2.119,IRON,.057)
        f.wafer(a,4.93,.176,2.974,3.847,.291,S)
        for j in range(5):thread(f,a,3.766+j*.578,3.866,.052)
    f.wafer(x,3.627,9.633,.271,3.899,1.217,T,.101)
    for k in range(5):
        a=x+1.874*(k-2)
        f.wafer(a,3.625,1.81,.181,3.958,.113,D)
        f.fill(a,3.624,1.47,.051,3.967,IRON if k%2 else LAMP3)
    rounded(f,x,3.243,3.614,9.546,.139,1.432,IRON,.054,.014)
    for j in range(5):
        a=x+1.914*(j-2)
        if s<0 and j not in (0,4): continue
        rounded(f,a,3.15,3.938,1.65,.192,.552,S,.043,.012)
        rounded(f,a,3.123,3.949,1.442,.101,.038,D,.021,.005)
        f.fill(a,3.112,1.286,.062,3.953,LAMP if s>0 else LAMP3,.014)
        for t in (-1,1):thread(f,a+t*.766,3.147,3.941,.039)
    for a in (x-4.569,x+4.569):
        rounded(f,a,2.623,2.535,.267,1.26,.439,IRON,.049,.015)
        f.link((a,2.381,2.404),(a,3.223,3.504),.113,STEEL,16)
        rounded(f,a,2.424,2.648,.203,.274,.427,S,.056,.013)
        thread(f,a,2.379,2.653,.053)

def personnel(f,x):
    plate(f,x,1.64,2.41,9.614,3.28,1.19,IRON,.289)
    for j in (-1,1):
        a=x+j*2.311
        plate(f,a,1.477,2.596,4.149,2.961,.621,D,.278)
        plate(f,a,1.391,2.656,3.891,2.781,.141,TE,.287)
        for t in (-1,1):
            u=a+t*.831
            plate(f,u,1.269,2.732,1.609,2.544,.142,IRON,.167)
            embedded(f,u,.761,1.341,1.127,2.752,S)
            rounded(f,u,1.796,2.761,1.261,.692,.126,SEAL,.171,.025,7)
            f.face(list(fillet(u,1.796,1.138,.551,.148,7)),2.767,G)
            gasket(f,u,1.796,2.769,1.194,.606,.168,.014,STEEL)
            f.fill(u,1.91,1.109,.031,2.774,LAMP2)
            f.fill(u,2.304,1.362,.076,2.748,ORANGE)
            f.wafer(a+t*.055,1.337,.052,2.531,2.802,.174,RUBBER)
            q=a+t*.244
            cable(f,[(q,1.051,2.661),(q,1.051,2.926),(q,1.541,2.926),
                     (q,1.541,2.661)],.027,EDGE,16,2)
            for y in (1.051,1.541):
                lathe(f,q,y,[(.065,2.697),(.063,2.744,T),(.058,2.756,STEEL),(.041,2.777,D)],20)
            f.wafer(a+t*1.913,1.38,.133,2.63,2.738,.193,S)
            f.fill(a+t*1.913,1.712,.035,1.58,2.745,GUIDE if j>0 else OIL)
        f.wafer(a,2.81,2.191,.286,2.864,.47,B)
        f.print(a,2.81,2.873,'LIFT   /   '+('P' if j==1 else 'S'),1.64,.149,MILK)
        f.wafer(a,3.049,3.427,.112,3.111,.79,IRON)
        f.fill(a,3.033,2.61,.031,3.129,LAMP3)
    apron_socket(f,x,1.243,3.016)
    return_line(f,x,.119,2.98,9.086,2,.031)

def bench(f,x):
    # A working bench with under-counter drawers, angled keyboard,
    # loose-leaf work orders, recessed bins, gauges and retention caps.
    for k in range(3):
        a=x-3.188+k*3.188
        plate(f,a,.47,3.259,2.831,.936,.913,D,.061)
        for i in range(4):
            h=.139+.221*i
            rounded(f,a,h,3.318,2.736,.19,.178,TE if k!=1 else IRON,.027,.009,3)
            rounded(f,a,h+.023,3.362,.731,.057,.128,S,.016,.005,3)
            f.fill(a,h+.024,.584,.023,3.366,B)
            f.fill(a-.937,h,.196,.059,3.326,MILK)
            f.print(a-.937,h,3.327,'A'+str(10+k*4+i),.134,.037,IRON)
            thread(f,a+1.249,h,3.327,.037)
    for j in range(3):
        a=x+(j-1)*3.041
        rounded(f,a,.984,3.759,3.037,.101,1.044,STEEL,.028,.011)
        f.fill(a,.983,2.893,.034,3.762,SEAL)
    for j in (-1,1):
        a=x+j*2.83
        from switchgear import keyboard
        keyboard(f,a)
        for i in range(3):
            u=x+j*(1.159+.263*i)
            g=horizontal(f,u,3.204)
            z=1.147+.037*((i+j)%3)
            lathe(g,0,0,[(.088,1.032),(.088,1.053,IRON),(.084,1.06,STEEL),
                  (.076,z-.06,IRON),(.082,z-.052,RUBBER),(.08,z-.045,EDGE),
                  (.08,z-.009,(ORANGE,S,EDGE)[i]),(.074,z,STEEL),(.042,z+.002,D)],24)
            thread(g,0,0,z+.002,.051)
        f.wafer(x+j*4.38,1.49,.648,.947,2.581,.467,D,.076)
        for h in range(6):
            b=1.177+h*.123
            f.wafer(x+j*4.38,b,.61,.112,2.677,.231,IRON)
            f.fill(x+j*4.377,b,.391,.036,2.678,T if h!=3 else BRONZE)
    g=horizontal(f,x-.334,3.432)
    rounded(g,0,0,1.043,.252,.366,.01,IRON,.018,.003)
    for j in range(4):
        g.fill(.005*j,.004*j,.218,.314,1.044+.001*j,I,.004)
    g.fill(.016,.162,.147,.024,1.048,D)
    g.print(.016,.162,1.049,'A01   TQ',.063,.014,MILK)
    for i in range(12):
        g.fill(.011,.119-i*.017,.165,.003,1.049,IRON)
    g.link((.161,-.089,1.044),(.184,.07,1.044),.015,STEEL,14)
    # A shift mug and silicone foot. Open inner wall, rolled rim and liquid.
    g=horizontal(f,x+.158,3.41)
    lathe(g,0,0,[(.045,1.034),(.047,1.043,SEAL),(.048,1.046,STEEL),(.049,1.142,TE),
          (.051,1.145,EDGE),(.051,1.149,EDGE),(.048,1.151,MILK),(.045,1.149,EDGE),
          (.044,1.124,D),(.044,1.123,COAL)],32)
    cable(f,[(x+.191,1.065,3.41),(x+.224,1.065,3.41),(x+.24,1.084,3.41),
             (x+.24,1.127,3.41),(x+.196,1.13,3.41)],.0065,TE,12,1.6)

def doorplates(f,s):
    from actuator import outrigger
    outrigger(f,s)
    return_line(f,s*11.7,7.084,3.672,10.56,4,.061)
    for i in range(4):
        a=6.673+i*.141
        cable(f,[(s*a,.21,2.511),(s*a,1.54,2.541),(s*(a+.193),1.88,2.622),
                 (s*(a+.25),2.031,2.777),(s*(a+.45),2.441,3.146),(s*(a+.48),2.842,3.256),
                 (s*(a+.49),3.132,3.141)],.046,RUBBER if i%2 else BRONZE)
    apron_socket(f,s*6.68,1.337,2.641,s)
