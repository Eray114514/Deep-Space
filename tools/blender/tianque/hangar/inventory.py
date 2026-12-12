"""Loads secured to the permanent storage frame. Floor cargo belongs to the game."""
from fittings import *
from bulkheads import panel

def ticket(f,x,y,z,variant):
    # Recessed document sleeve with tag and contrasting transport mark.
    w=.387 if variant%2==0 else .293
    f.wafer(x,y,w+.051,.239,z+.017,.032,IRON,.024)
    f.fill(x,y,w,.193,z+.019,PAINT)
    f.fill(x-.326*w,y+.032,w*.238,.072,z+.021,BRONZE if variant%3 else TE)
    for k in range(3):
        f.fill(x+.126*w,y+.059-.022*k,w*(.553-.072*k),.011,z+.022,D)
    for k in range(9):
        f.fill(x+w*(.097*k-.414),y-.051,w*(.03+.012*((k+variant)%3)),.046,z+.023,D)

def cassettes(f,u,y,n):
    # Freight inserts retained by narrow over-centre straps. Vary fill level,
    # offset and closure position, while keeping the same carrier pitch.
    for i in range(3):
        if (n+3*i)%7==0:continue
        x=u+1.828*(i-1)
        h=(1.34,1.76,1.932,1.514)[(i+2*n)%4]
        z=3.032+.068*((2*i+3*n)%4)
        coat=(TE,T,S,IRON,STEEL)[(n+2*i)%5]
        panel(f,x,y+h*.5,z,1.717,h,coat,2.273,.131)
        panel(f,x,y+h*.464,z+.035,1.574,h*.74,IRON,.12,.09)
        f.fill(x,y+h*.464,1.489,h*.74-.089,z+.038,coat,.077)
        f.wafer(x,y+h*.871,1.65,.066,z+.048,.19,IRON,.024)
        f.fill(x,y+h*.926,.771,.083,z+.005,D,.016)
        f.fill(x,y+h*.943,.617,.019,z+.009,A)
        for t in (-1,1):
            q=x+t*.519
            f.wafer(q,y+h*.5,.076,h-.032,z+.079,2.389,D)
            f.wafer(q,y+h*.307,.151,.124,z+.116,.099,IRON,.021)
            f.fill(q,y+h*.31,.104,.033,z+.119,A)
            f.fill(q,y+.187,.066,.136,z+.085,MUSTARD if t>0 else S)
        ticket(f,x-.203,y+h*.616,z+.041,n+i)

def bottles(f,u,y,n):
    # One low frame carrying a bank of filter cartridges on two saddles.
    for h in (.071,1.914):
        panel(f,u,y+h,3.257,5.241,.137,IRON,2.18,.023)
    for i in (-1,0,1):
        q=u+i*2.568
        f.wafer(q,y+.987,.115,1.832,3.351,.211,T)
        for t in (-1,1):
            f.wafer(q,y+.976+t*.742,.164,.149,3.372,.166,IRON,.017)
    for i in range(6):
        x=u+(i-2.5)*.833
        g=horizontal(f,x,2.586)
        c=(STEEL,T,IRON,TE)[(i//2+n)%4]
        lathe(g,0,0,[(.239,y+.132),(.312,y+.18,IRON),(.34,y+.227,c),
              (.352,y+.329,c),(.35,y+1.468,c),(.342,y+1.53,c),(.313,y+1.593,c),
              (.247,y+1.674,c),(.148,y+1.72,STEEL),(.111,y+1.724,S),
              (.101,y+1.777,BRONZE),(.091,y+1.855,D)],24)
        for h in (.43,1.417):
            g.link((0,0,y+h-.064),(0,0,y+h+.064),.72,IRON if h<1 else c,24)
        f.link((x,y+1.803,2.58),(x,y+1.803,2.864),.089,BRONZE,12)
        ticket(f,x,y+1.156,2.938,n+i)
    for h in (.354,1.429):
        f.wafer(u,y+h,5.266,.091,3.236,.151,S)
        for q in (-1,0,1):
            f.fill(u+2.408*q,y+h,.201,.066,3.242,MUSTARD if h<1 else A)

def chillers(f,u,y,n):
    # Sealed cold-chain pods and their compressor bay. A horizontal motor
    # cover keeps air intakes clear of the storage rails.
    for t in (-1,1):
        x=u+t*1.319
        z=3.182+.074*t
        panel(f,x,y+.979,z,2.531,1.958,T if n%2 else IRON,2.709,.183)
        panel(f,x,y+1.189,z+.024,2.367,1.291,D,.057,.127)
        panel(f,x,y+1.192,z+.049,2.301,1.233,A,.043,.115)
        slot(f,x+.616,y+.306,z+.016,.837,.328,6,STEEL)
        slot(f,x-.321,y+.306,z+.016,.85,.329,6,STEEL)
        f.wafer(x-.908,y+.289,.258,.36,z+.032,.107,SEAL,.048)
        f.fill(x-.91,y+.33,.191,.038,z+.039,OXY if n%2 else LAMP2)
        for i in range(5):
            f.wafer(x+.303*(i-2),y+1.154,.093,.818,z+.071,.08,T,.037)
        for q in (-1,1):
            f.wafer(x+q*1.062,y+1.063,.139,1.323,z+.122,.177,IRON,.027)
            for h in (.698,1.509):
                f.wafer(x+q*1.062,y+h,.193,.174,z+.163,.142,S,.026)
        ticket(f,x-.638,y+1.474,z+.077,n)

def packs(f,u,y,n):
    # Flat spares lie in two offset slotted trays with recessed carry handles.
    for t in (-1,1):
        x=u+t*1.354
        count=1+(n+t+1)%3
        for j in range(count):
            z=2.921+(.18 if j==0 else 0)+.074*t
            h=y+.0745+j*.529
            panel(f,x,h+.19,z,2.569,.529,(T,IRON,TE)[j],1.918,.079)
            f.wafer(x,h+.331,2.587,.061,z+.049,.234,D)
            for k in (-1,1):
                f.fill(x+k*.557,h+.111,.614,.112,z+.007,B,.03)
                f.wafer(x+k*.557,h+.14,.522,.036,z+.036,.074,STEEL)
                f.wafer(x+k*1.127,h+.186,.128,.462,z+.017,.277,IRON,.014)
                f.fill(x+k*1.127,h+.153,.089,.129,z+.023,MUSTARD)
            ticket(f,x,h+.123,z+.019,n+j)

def stock(f,u,y,index,s,level):
    # Retain clear shelves for the next arrival. Avoid a repeated facade
    # across adjacent bays or matching loaded racks on opposite sides.
    rows=(('cbp','-rc','p-c','cpr'),('rc-','c-p','pbc','-cr'))[int(s>0)]
    kind=rows[index][level]
    if kind=='-':return
    {'c':cassettes,'r':chillers,'b':bottles,'p':packs}[kind](
        f,u,y+.121,index*3+level+int(s>0)*13)
