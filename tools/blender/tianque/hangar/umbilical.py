"""Jamb track and reefer servicing at the edge of the pad."""
from fittings import *

def rollerway():
    area('12 • Pressure transfer bearings')
    for s in (-1,1):
        # Runs face inwards from the rear collar. Narrow ceramic lips take
        # the small inspection shuttles along the groove on either wall.
        a=Plane((s*4.988,0,0),(0,0,s))
        u=-181.82*s
        a.fill(u,3.519,4.36,7.044,.003,S)
        for k in range(4):
            q=u+(k-1.5)*1.043
            a.wafer(q,3.48,.981,6.94,.049,.153,IRON,.092)
            for i in range(5):
                h=.68+i*1.387
                if k%2==0:
                    embedded(a,q,h,.887,1.24,.083,S)
                    if i%2==1:slot(a,q,h,.122,.623,.476,6)
                else:
                    plate(a,q,h,.111,.861,1.294,.126,T,.073)
                    a.fill(q,h,.726,1.121,.122,RUBBER,.081)
                    a.wafer(q,h,.437,1.018,.17,.22,IRON,.076)
                    for t in (-1,1):
                        z=h+t*.36
                        lathe(a,q,z,[(.139,.165),(.139,.192,T),(.131,.222,A),(.097,.224,S),
                              (.072,.234,D),(.056,.241,STEEL),(.041,.243,IRON)],24)
                        lathe(a,q,z,[(.026,.24),(.026,.248,T),(.017,.249,D)],6)
                    a.fill(q,h,.11,.343,.193,SEAL)
                    a.fill(q,h,.031,.311,.198,GUIDE if i in (0,1,3) else S)
            a.wafer(q+.458,3.496,.078,6.99,.186,.273,D)
            a.fill(q+.466,3.5,.027,6.81,.192,STEEL)
        for h in (.344,2.833,6.221):
            a.link((u-2.067,h,.182),(u+2.067,h,.182),.056,BRONZE if h<1 else STEEL,16)
            for i in (-2,-1,0,1,2):
                q=u+i*1.013
                a.link((q-.061,h,.182),(q+.061,h,.182),.081,IRON,16)
                rounded(a,q,h,.17,.093,.237,.178,T,.023,.007,3)
        for j in range(4):
            q=u+(j-1.5)*1.03
            a.wafer(q,.136,.996,.214,.207,.28,D)
            a.fill(q,.134,.839,.046,.211,MUSTARD if j%2==0 else A)
            a.wafer(q,6.693,.984,.28,.194,.217,D)
            a.fill(q,6.678,.823,.051,.201,LAMP2 if j in (0,3) else TE)
        label(a,u,1.781,.202,.512,.331,'TQ')
    a=Plane((0,7.1,0),(1,0,0),(0,0,1))
    for j in range(4):
        z=-183.39+j*1.097
        a.wafer(0,z,9.803,1.061,.078,.156,TE)
        for k in (-1,1):
            a.wafer(k*3.634,z,1.991,.741,.104,.158,D)
            a.fill(k*3.634,z,1.762,.23,.112,LAMP if j in (0,3) else S)
        slot(a,0,z,.083,4.946,.91,4,S)
    # The moving runners end in matched keyblocks. Outer frames mate with
    # the existing door deck and carry the recoverable compressed-air band.
    a=back
    for s in (-1,1):
        x=6.881*s
        rounded(a,x,1.354,4.479,2.863,2.707,.821,S,.273,.041,6)
        embedded(a,x,1.337,2.463,2.131,4.54,TE)
        apron_socket(a,x,1.523,4.778,s)
        label(a,x,2.232,4.591,.766,.177,'DECK')
        for q in (-1,1):
            p=x+1.238*q
            cable(a,[(p,.644,4.216),(p,.644,4.931),(p,2.101,4.931),
                     (p,2.101,4.216)],.043,MUSTARD,16,1.8)
            for y in (.644,2.101):
                lathe(a,p,y,[(.126,4.417),(.125,4.523,IRON),(.092,4.557,STEEL),
                       (.09,4.581,S),(.054,4.625,D)],20)
            for j in range(3):
                x0=x+q*(1.223-j*.183)
                cable(a,[(x0,2.62,4.117),(x0,2.88,4.431),(x0,3.016,4.487),
                       (x0,5.264,4.487),(x0,5.563,4.329),(x0,5.911,3.74)],
                      .071,RUBBER if j else BRONZE)
        slot(a,x,3.822,4.147,1.332,1.434,10)
        a.wafer(x,5.912,2.128,.307,4.331,.77,S)
        a.fill(x,5.858,1.821,.081,4.344,LAMP2)
        from actuator import journal
        x0,y0=x+s*1.246,3.323
        x1,y1=x+s*4.042,8.314
        axis=a.u*(x1-x0)+a.v*(y1-y0)
        n=axis.normalized()
        g=Plane(a.p(x0,y0,3.581),a.n,n.cross(a.n))
        lathe(g,0,0,[(.141,.225),(.164,.371,IRON),(.203,.406,T),(.208,.514,STEEL),
              (.208,1.013,S),(.181,1.047,D),(.181,2.794,T),(.214,2.827,STEEL),
              (.213,2.918,MUSTARD),(.183,2.968,IRON),(.128,3.067,SEAL),
              (.121,axis.length-.537,CHROME),(.162,axis.length-.517,D),
              (.161,axis.length-.247,T)],24)
        for u,y in ((x0,y0),(x1,y1)):
            rounded(a,u,y,3.677,1.233,1.476,3.421,S,.134,.027)
            journal(a,u,y,4.014,.348,.983,8)
        for j in range(3):
            y=7.406+j*.37
            a.link((x+s*1.18,y,2.224),(x+s*17.84,y,2.224),.292,M if j==1 else A,8)

def reels():
    area('13 • Apron access cabinets')
    # The wall kit is far behind these. Keep fixtures clear of the mobile
    # pallets which occupy x=43–46 along the same utility route.
    for s in (-1,1):
        f=Plane((s*40.38,0,0),(0,0,s))
        for i,z in enumerate((-151.74,-123.22,-99.821,-81.44,-65.91,-32.517)):
            if (s==1 and i in (2,4)) or (s==-1 and i in (3,5)):continue
            u=s*z
            rounded(f,u,.061,.686,4.538,.122,1.507,D,.056,.011)
            rounded(f,u,.217,.528,4.334,.271,1.31,IRON,.062,.015)
            rounded(f,u,1.043,.567,3.748,1.581,1.21,S,.247,.053,6)
            for t in (-1,1):
                q=u+t*1.619
                f.link((q,.33,.648),(q,1.811,.648),.132,TE,20)
                for y in (.441,1.634):
                    lathe(f,q,y,[(.092,.47),(.092,.704,IRON),(.083,.742,T),
                          (.076,.758,STEEL),(.058,.766,S)],20)
                    thread(f,q,y,.763,.067)
            a=u-.683
            if (i+s)%3:
                apron_socket(f,a,1.22,.793,s)
                label(f,a,1.704,.582,1.019,.158,'SERVICES')
            else:
                lathe(f,a,1.081,[(.628,.522),(.624,.832,IRON),(.599,.871,A),(.488,.895,RUBBER),
                             (.313,.917,T),(.277,.925,D),(.164,.947,STEEL)],40)
                for j in range(6):
                    theta=j*tau/6
                    thread(f,a+.544*cos(theta),1.081+.544*sin(theta),.927,.073)
            b=u+.683
            rounded(f,b,1.066,.612,1.286,1.253,.107,SEAL,.14,.012,6)
            rounded(f,b,1.066,.644,1.219,1.184,.073,TE,.121,.011,6)
            gasket(f,b,1.066,.647,1.155,1.129,.098,.009,D)
            for h in (.587,1.545):
                rounded(f,b,h,.66,.387,.058,.049,IRON,.024,.004)
                f.fill(b,h,.286,.031,.664,SEAL,.01)
                for d in (-1,1):
                    q=b+d*.505
                    rounded(f,q,h,.679,.069,.151,.093,S,.017,.007)
                    thread(f,q,h,.677,.041)
            slot(f,u+.673,.866,.664,.874,.386,6)
            label(f,u+.681,1.277,.676,.861,.261,'A  /  '+'0'+str(i+1))
            for t in (-1,1):
                for y in (.241,1.662):
                    f.wafer(u+t*1.274,y,.363,.157,.706,.32,D,.026)
                    f.fill(u+t*1.274,y,.257,.056,.713,NOTICE if y>1 else T)
                q=u+t*2.091
                g=horizontal(f,q,.36)
                lathe(g,0,0,[(.143,.084),(.143,.228,RUBBER),(.138,.253,T),
                     (.134,.331,STEEL),(.117,.371,S),(.117,.716,IRON),
                     (.136,.738,BRONZE),(.135,.834,MUSTARD),(.115,.854,IRON),
                     (.115,1.213,S),(.133,1.241,BRONZE),(.133,1.303,MUSTARD),
                     (.109,1.323,STEEL),(.075,1.331,IRON)],24)
                thread(g,0,0,1.331,.066)
            rounded(f,u,1.857,.863,3.211,.117,1.426,IRON,.041,.013)
            f.fill(u,1.844,1.667,.037,.874,LAMP2 if i%2 else LAMP)
            # Two separate floor loops nest inside each other. The drain
            # cable lies on the slab and returns to a second swaged port.
            for side in (-1,1):
                a=u+(.295 if side<0 else 1.409)
                rounded(f,a,.211,.704,.408,.174,.227,IRON,.035,.01)
            for t in range(2):
                q=u+1.324+.17*t
                p=u+.38-.17*t
                d=1.493+.179*t
                for port in (p,q):
                    lathe(f,port,.212,[(.071,.689),(.071,.737,S),(.064,.748,EDGE),
                            (.055,.753,RUBBER),(.048,.829,IRON),(.045,.848,BRONZE),
                            (.041,.873,SEAL)],20)
                cable(f,[(q,.212,.851),(q,.212,.903),(q,.189,.973),
                         (q,.054,1.106),(q,.038,1.211),(q,.038,d-.092),
                         (q-.104,.038,d-.022),(q-.249,.038,d),
                         (p+.322,.038,d),(p+.104,.038,d-.036),
                         (p,.038,d-.162),(p,.038,1.224),(p,.051,1.124),
                         (p,.185,.949),(p,.212,.902),(p,.212,.854)],
                         .036,RUBBER if t else BRONZE,14,1.9)
            f.fill(u+.807,.245,.501,.04,.529,IRON)

def umbilical():
    rollerway()
    reels()
