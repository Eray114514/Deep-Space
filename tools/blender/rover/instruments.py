"""ARGALI. Sealed instrument pack for the right-hand pilot.
All drawing coordinates in the plane of the dial are in mm. Positive u is to
the driver's right, v is up and depth projects out of the case toward the driver.
"""
from form import *
import form
from plating import shade
import random

def p(u,v,d):
    return V((-u*.001,d*.001,v*.001))

def block(name,u,v,d,w,h,l,m,b=0,a=0):
    return box(name,p(u,v,d),(w*.001,l*.001,h*.001),m,b*.001,(0,-rad(a),0))

def badge(name,u,v,d,R,t,m,b=0,n=96):
    return disc(name,p(u,v,d),Y,R*.001,t*.001,m,b*.001,n)

def band(name,pts,m,n=144):
    return turn(name,(0,0,0),Y,[(d*.001,r*.001) for d,r in pts],m,n)

def bead(name,d,r,t,m,n=128):
    return ring(name,p(0,0,d),Y,r*.001,t*.001,m,n,10)

def smooth(points, n=4):
    """A closed outline with no corner in it, through these points."""
    m = len(points)
    out = []
    for j in range(m):
        k, b, c, e = (V((*points[(j+o) % m], 0)) for o in (-1, 0, 1, 2))
        for i in range(n):
            t = i/n
            q = .5*(2*b+(c-k)*t+(2*k-5*b+4*c-e)*t*t+(3*(b-c)+e-k)*t*t*t)
            out.append((q.x, q.y))
    return out

def swell(points, by):
    """The same outline, wider by so many millimetres all round."""
    m = len(points)
    turn_ = sum(points[i][0]*points[(i+1) % m][1]-points[(i+1) % m][0]*points[i][1] for i in range(m))
    k = by if turn_ > 0 else -by
    out = []
    for i, (x, z) in enumerate(points):
        a, b = points[i-1], points[(i+1) % m]
        dx, dz = b[0]-a[0], b[1]-a[1]
        l = sqrt(dx*dx+dz*dz) or 1
        out.append((x+dz/l*k, z-dx/l*k))
    return out

def slab(name, points, steps, m, limit=.6, loop=False):
    """An outline run through (how much wider, how high), so that its edge is as round as it is asked to be."""
    return shade(loft(name, [[p(u, v, d) for u, v in swell(points, by)] for by, d in steps], m, loop=loop), limit)

def trace(points,d,m,w=.35,closed=False,name='Screen | line'):
    return wire(name,[p(u,v,d) for u,v in points],w*.001,m,closed,1)

def plaque(name,points,d,t,m,b=0):
    return poly(name,[p(u,v,d) for u,v in points],m,b*.001,(0,t*.001,0))

def rounded(w,h,r,u=0,v=0,seg=None):
    return rect(w,h,r,u,v,seg or (1 if r<4 else 2 if r<9 else 3) if form.LEAN else 8)

def pane(name,u,v,d,w,h,r,t,m,b=0):
    return plaque(name,rounded(w,h,r,u,v),d,t,m,b)

def surround(name,u,v,d,w,h,r,border,t,m,b=.28):
    a=[p(x,z,d) for x,z in rounded(w,h,r,u,v,3)]
    b1=[p(x,z,d) for x,z in rounded(w-2*border,h-2*border,max(.55,r-border),u,v,3)]
    return frame(name,a,b1,(0,t*.001,0),m,b*.001)

def letter(t,u,v,d,h,m='frost',weight=600,tracking=1.025,extr=.045):
    key=('panel',str(t),h,m,weight,tracking,extr)
    if key not in CACHE:
        f=('panel font',weight)
        if f not in CACHE:
            path=MEDIA/('Barlow-'+str(weight)+'.ttf')
            CACHE[f]=bpy.data.fonts.load(str(path)) if path.exists() else font
        data=bpy.data.curves.new('Dial lettering','FONT')
        data.font=CACHE[f];data.body=str(t)
        data.size=h*.00142857;data.align_x='CENTER';data.align_y='CENTER'
        data.space_character=tracking;data.resolution_u=1 if form.LEAN else 6;data.extrude=0 if form.LEAN else extr*.001
        data.materials.append(M[m])
        CACHE[key]=data
    return link_obj('Engraved  /  '+str(t),CACHE[key],p(u,v,d+(extr if form.LEAN else 0)),Matrix((-X,Z,Y)).transposed().to_quaternion())

def arc(r,a,b,d,m,w=.42,x=0,z=0):
    k=max(6,int((b-a)/2.5))
    return trace([(x+r*sin(rad(a+(b-a)*j/k)),z+r*cos(rad(a+(b-a)*j/k))) for j in range(k+1)],d,m,w)

def clean_stock():
    # Keep the instrument faces, gaskets and anodised rings out of the regolith shader.
    for k,c,met,rough,coat,grain in (
        ('magnesium','41474c',.67,.35,.19,.175),('case','222a30',.47,.347,.19,.153),
        ('face','191d20',.16,.495,.04,.143),('charcoal','0d1114',.24,.381,.13,.114),
        ('knob','232425',.1,.512,.077,.23),('potting','101317',.015,.633,.065,.247),
        ('plate','6b7479',.83,.273,.225,.142),('machined','b4b8b9',.91,.236,.145,.096),
        ('brightcut','d8d9d4',.94,.163,.16,.075),('copper','b37542',.82,.29,.097,.119),
        ('crown','293137',.773,.249,.14,.124),('seal','191c1e',.02,.66,.017,.19),
        ('wheel','202124',.02,.413,.18,.23),('fibre','181c1d',.27,.364,.26,.139),
        ('press','383e41',.25,.408,.13,.163),('enamel','d44b14',.21,.303,.3,.083)):
        a=mat(k,c,met,rough,coat,wear=.275,bump=grain)
        if met>.62 and 'Anisotropic' in a.inputs:a.inputs['Anisotropic'].default_value=.31
    for k,c,power in (
        ('frost','dae6ea',1.21),('lit marker','b5d8e2',1.33),('inked','cfd3ce',.37),
        ('beam','b7eeff',2.24),('aqua','5dcadb',1.35),('muted','7eabb7',.795),
        ('scale','577883',.579),('safe','c4e6d3',1.19),('vermilion','fe4316',1.93),
        ('caution','ffa15a',1.96),('indicator','ffad62',3.3),('speed','eef3e9',2.77),
        ('redline','dc421b',.86),('pips','98f5fa',1.86),('lowlight','32505f',.68)):
        mat(k,c,.085,.32,.13,power)
    mat('filter','0b202b',.29,.35,.096,.923)
    mat('LCD dark','11191d',.21,.36,.15,.23)
    mat('backlit','18424a',.19,.39,.01,.62)
    for k,tint,ior,r in [('dial crystal','f9fcff',1.255,.091),('LCD crystal','f2fbff',1.205,.132)]:
        a=mat(k,tint,0,r)
        a.inputs['IOR'].default_value=ior
        a.inputs['Transmission Weight'].default_value=1
        a.inputs['Specular IOR Level'].default_value=.38
        a.inputs['Coat Weight'].default_value=.021
        a.inputs['Coat Roughness'].default_value=.095
        a.inputs['Coat Tint'].default_value=color('92c4e0')
        n=M[k].node_tree.nodes;bind=M[k].node_tree.links.new
        tx=n.new('ShaderNodeTexNoise');tx.location=(-739,0)
        tx.inputs['Scale'].default_value=5;tx.inputs['Detail'].default_value=6
        res=n.new('ShaderNodeMapRange');res.location=(-365,0)
        for i,v in enumerate((.283,.688,r-.034,r+.043)):res.inputs[1+i].default_value=v
        bind(tx.outputs[0],res.inputs[0]);bind(res.outputs[0],a.inputs['Roughness'])
    # Satin twill weave on the load-bearing spokes.
    nd=M['fibre'].node_tree.nodes;ln=M['fibre'].node_tree.links.new
    a=nd.get('Principled BSDF')
    t=nd.new('ShaderNodeNewGeometry');t.location=(-1554,-666)
    f=nd.new('ShaderNodeVectorRotate');f.location=(-1252,-728)
    f.inputs['Axis'].default_value=(0,1,0);f.inputs['Angle'].default_value=.73
    ln(t.outputs['Position'],f.inputs[0])
    c=nd.new('ShaderNodeTexChecker');c.location=(-934,-711);ln(f.outputs[0],c.inputs[0])
    c.inputs['Scale'].default_value=613
    c.inputs[1].default_value=color('24272a');c.inputs[2].default_value=color('1b1f21')
    ln(c.outputs[0],a.inputs['Base Color'])
    bb=nd.new('ShaderNodeBump');bb.location=(-304,-619)
    bb.inputs['Strength'].default_value=.19;bb.inputs['Distance'].default_value=.000097
    ln(c.outputs[1],bb.inputs['Height']);ln(bb.outputs[0],a.inputs['Normal'])

def fastener(u,v,d,r=4):
    # Recessed six-lobe socket in a shouldered washer.
    if form.LEAN:
        badge('Button head',u,v,d+1.2,r*1.1,2.2,'machined',0,10)
        badge('Bristol socket',u,v,d+2.33,r*.52,.1,'charcoal',0,6)
        return
    badge('Fitted cup',u,v,d,r*1.41,2.1,'charcoal',.55,32)
    badge('Spring washer',u,v,d+.89,r*1.16,.95,'plate',.19,40)
    badge('Button head',u,v,d+1.37,r,1.55,'machined',.43,40)
    a=rad((u*53+v*13)%60)
    loop=[(u+r*(.474+.091*sin(j*pi/4))*sin(a+j*tau/48),v+r*(.474+.091*sin(j*pi/4))*cos(a+j*tau/48)) for j in range(48)]
    plaque('Bristol socket',loop,d+2.126,.113,'charcoal')

def card(name,point,target,w,h,power,col,roll=0,reflect=True):
    l=bpy.data.lights.new(name,'AREA');l.energy=power;l.shape='RECTANGLE'
    l.size=w*.001;l.size_y=h*.001;l.color=col
    aim=(p(*target)-p(*point)).to_track_quat('-Z','Y')
    o=link_obj(name,l,p(*point),aim@Quaternion(Z,roll))
    o.visible_glossy=reflect;o.visible_camera=False;o.visible_transmission=False
    return o

# where each lit face sits on the one canvas the game draws (px of 1024, from the top left)
ATLAS={'cluster':(0,0,512,668),'survey':(0,684,900,340),'radio':(524,0,500,178),'range':(524,190,240,74),'volts':(774,190,240,74)}

def screen(name,u,v,d,w,h):
    x,y,a,b=(t/1024 for t in ATLAS[name])
    o=mesh('Screen | '+name,[p(u+i*w/2,v+j*h/2,d) for i,j in ((-1,-1),(1,-1),(1,1),(-1,1))],[(0,1,2,3)],'screen',fix=False)
    uv=o.data.uv_layers.new(name='UVMap')
    for l,(i,j) in zip(uv.data,((0,1),(1,1),(1,0),(0,0))):
        l.uv=(x+i*a,1-(y+j*b))
    if o.data.polygons[0].normal.y<0:o.data.flip_normals()
    return o

def dial_well(battery):
    # The clamping collar, gasket, anti-reflection crystal and sloping scale are separate parts.
    band('Meter | sleeve',[(23,93.3),(25,99),(42,99),(46,98),(49,96),(49,87),(28,87)],'potting')
    band('Meter | turned lockring',[(41,97),(46,97),(53,96.8),(61,95),(67,91.7),(68,90.4),(68,89),(46,88)],'plate')
    band('Meter | crown',[(50,97),(54,97),(66,94.6),(69.1,93.3),(69.9,91.8),(69.9,90.5),(67.8,89.3),(65.7,89),(61,88),(52,90)],'crown')
    band('Meter | diamond cut',[(66.2,94.5),(67.2,94.4),(70.1,92.4),(70.1,91.7),(69.9,91.3),(68.3,92)],'machined')
    bead('Polished edge',70,91.24,.53,'brightcut',192)
    bead('Copper gasket',65.15,94.87,.57,'copper')
    bead('Isolation O-ring',67.12,88.77,1.35,'seal',160)
    bead('Retaining lip',68.8,89.44,.52,'magnesium',160)
    band('Meter | chapter ring',[(40,87.6),(61.5,89.4),(64.8,88.2),(63,86.2),(48.5,80.8),(43.8,79.7),(38,80)],'face')
    badge('Meter | printed scale',0,0,38.3,87,7.3,'face',.65,144)
    badge('Meter | centre',0,0,41.98,53.35,.61,'charcoal',.27,144)
    bead('Dial | centre groove',42.3,53,.278,'plate')
    badge('Meter | recessed hub',0,0,42.38,50.4,.74,'face',.29,128)
    bead('Dial | perimeter',44.3,79.85,.44,'plate',160)
    bead('Dial | index base',42.5,68.6,.33,'magnesium',160)
    if battery:
        values=list(range(0,101,10));major=5
        a0=-133;da=266/10
        needle=a0+8.6*da
        arc(79.4,a0,a0+da,46.6,'redline',1.28)
        arc(79.4,a0+da,a0+2*da,46.6,'caution',.86)
        arc(79.4,a0+2*da,a0+10*da,46.6,'aqua',.62)
    else:
        values=list(range(-100,301,50));major=5
        a0=-133;da=266/8
        needle=a0+2*da
        arc(79.4,a0,a0+da*2,46.6,'aqua',1.48)
        arc(79.4,a0+da*2,a0+da*7,46.6,'muted',.58)
        arc(79.4,a0+da*7,133,46.6,'redline',1.54)
        for j in range(14):
            a=rad(101+2.34*j)
            block('Power limiter',73*sin(a),73*cos(a),43.17,1.09,9.3,.57,'redline',.13,math.degrees(a))
    for k in range((len(values)-1)*major+1):
        a=a0+da*k/major
        s,c=sin(rad(a)),cos(rad(a))
        hot=(a<(-107 if battery else -400) or (not battery and a>100))
        ink='caution' if hot else 'aqua' if not battery and a<a0+da*2 else 'lit marker'
        block('Dial | inclined marker',84.3*s,84.3*c,55.8,2.31 if k%major==0 else .888,2.12,7.6 if k%major==0 else 4.5,'magnesium' if k%major else 'machined',.15,a)
        if k%major==0:
            with group('Sapphire index',p(73*s,73*c,42.53),(0,-rad(a),0)):
                block('Milled index',0,0,1.37,3.8,12.68,3.2,'machined',.52)
                block('Luminous compound',0,0,3.036,2.37,10.81,.38,ink,.12)
            letter(values[k//major],58.3*s,58.3*c-(7.8 if not battery and k==10 else 0),42.68,7.9 if battery else 7.72,'frost')
        else:
            block('Scale | subdivision',75.4*s,75.4*c,42.49,1.01,5.2,.89,ink,.207,a)
    letter('CHARGE' if battery else 'POWER',0,33.6,42.976,9.4,'frost',500,1.12)
    letter('%   SOC' if battery else 'kW',0,20.6,42.976,7.6,'muted',500,1.06)
    # Display windows sit below the axle, clear of the analogue travel.
    pane('Inset | bezel',0,-35.6,42.63,60,21,4,1.1,'plate',.29)
    pane('Inset | gasket',0,-35.6,43.72,58.6,19.5,3.6,.86,'charcoal',.24)
    screen('range' if battery else 'volts',0,-35.6,44.7,56.9,17.42)
    letter('RANGE' if battery else 'DC  BUS',0,-55.6,42.36,8.2,'inked',500,1.10)
    for j in (-1,1):
        fastener(j*30,-17,42.71,2.19)
    for k in range(12):
        block('Telemetry tail',(-5.5+k)*3.95,-68,42.62,2.68,3.1,.36,'aqua' if k<(10 if battery else 2) else 'magnesium',.09)
    # Steel poise, illuminated blade and a turned cap on an actual axle.
    badge('Moving spindle',0,0,48.2,9,10.7,'plate',.77,64)
    with moving('needle-charge' if battery else 'needle-power'):
        plaque('Poised pointer',[(-2.2,-21),(-4,-18),(-4,-5),(-2.7,13),(-1.06,78),(1.06,78),(2.7,13),(4,-5),(4,-18),(2.2,-21)],51,3.76,'enamel',.53)
        plaque('Light pipe',[(-1.77,8),(-.67,78),(.67,78),(1.77,8)],54.3,1.27,'vermilion',.19)
        block('Balance shoe',0,-15,54.2,7.53,10.5,2.56,'crown',.61)
    for r,d,t,m in ((11,54.8,3.8,'magnesium'),(10.2,57.1,2.21,'machined'),(8.7,58.28,1.88,'crown'),(6.6,59.35,1.54,'face')):
        badge('Needle | pivot',0,0,d,r,t,m,.52,56)
    bead('Pivot ring',59.9,6.9,.249,'brightcut',56)

def centre():
    # Clamped colour display with a glass / polariser gap. Readings are a snapshot of the installed pose.
    pane('Flight computer | back can',0,9,38,172,221,17,17,'case',1.51)
    surround('Display | bevel',0,9,53,169,215,16,5.2,4.5,'magnesium',.85)
    surround('Display | milled accent',0,9,57,166,212,15,1.3,1.16,'plate',.34)
    pane('Display | light trap',0,9,54,161,207,12,4,'charcoal',.8)
    surround('Display | flock',0,9,57.95,161,207,12,3,7.44,'seal',.77)
    screen('cluster',0,9,58.6,152,198)

def housing():
    outline=[(-322,-75),(-294,-125),(-261,-137),(261,-137),(294,-125),(322,-75),(329,23),
        (322,81),(302,119),(269,137),(106,146),(-106,146),(-269,137),(-302,119),(-322,81),(-329,23)]
    outline=smooth(outline,3)
    def path(f,d):return [p(u*f,v*f,d) for u,v in outline]
    loft('Binnacle | integrated hood',[path(f,d) for f,d in [(.824,-178),(.976,-66),(1,4),(1,24)]],'case',.010)
    loft('Cluster | cushioned mouth',[path(f,d) for f,d in [(1.025,-32),(1.024,-19),(1.019,24),(1,34),(.973,37),(.97,9)]],'leather',.0036,loop=True)
    loft('Cluster | machined reveal',[path(f,d) for f,d in [(.98,30),(.977,36),(.97,39),(.959,39),(.956,32)]],'plate',.0008,loop=True)
    loft('Cluster | carrier',[path(f,d) for f,d in [(.969,18),(.966,31),(.951,42),(.918,42)]],'case',.0029)
    # A scalloped brow overhangs the three lenses. Stitches follow the return on the leading lip.
    knots=[(-328,40,43),(-326,66,79),(-315,79,107),(-299,103,127),(-271,117,138),
        (-221,126,143),(-171,124,145),(-102,121,147),(-63,124,148),(0,126,149)]
    knots+= [(-x,d,v) for x,d,v in knots[-2::-1]]
    rim=[]
    for i,(x,d,v) in enumerate(knots):
        prev=knots[max(0,i-1)];nex=knots[min(i+1,len(knots)-1)]
        a=atan2(nex[2]-prev[2],nex[0]-prev[0])
        def off(l,k):return p(x-sin(a)*k,v+cos(a)*k,l)
        rim.append([off(-91,-11),off(d-9,-9),off(d,-6),off(d+1,-1.2),off(d-1.6,3),off(d-8,6),off(-88,9)])
    loft('Driver | shade',rim,'leather',.0022,True)
    wire('Sun lip | piping',[r[2] for r in rim],.00181,'potting')
    for a,b in zip(rim,rim[1:]):
        v1=a[4]-Y*.001;v2=b[4]-Y*.001
        n=max(1,round((v1-v2).length/(.012 if form.LEAN else .006)))
        for i in range(n):
            wire('Visor thread',[v1.lerp(v2,(i+j)/n)+Y*.00119 for j in (.09,.726)],.00052,'stitch',res=1)
    for t in SIDES:
        for u,v in [(303,49),(295,-63),(102,100),(102,-101)]:
            fastener(t*u,v,42,3.84)
        # Captive controls in the clear corners of the fascia.
        with group('Display | adjuster',p(268*t,-82,42)):
            badge('Knob gasket',0,0,0,23,6,'potting',1)
            badge('Knob | milled base',0,0,3.5,19,6,'plate',1)
            badge('Brightness knob',0,0,13,16.9,22,'knob',1.63)
            for i in range(32):
                a=tau*i/32
                block('Control | flute',16.6*sin(a),16.6*cos(a),14,1.52,2.55,15,'case',.52,math.degrees(a))
            badge('Knob | endcap',0,0,23.1,14.4,3.61,'crown',.91)
            bead('Knob | ring',24.8,13.4,.512,'machined')
            block('Knob | line',0,10.6,25.13,1.92,7.2,.96,'inked',.23)
            letter('BRT' if t<0 else 'SEL',0,-.8,25.17,7.0,'inked',500)
            for k in range(-5,6):
                a=k*rad(21)
                block('Control scale',25*sin(a),25*cos(a),1.01,1.32,4 if not k else 2,1.52,'inked',.38,k*21)
        letter('XR 6' if t<0 else 'HX  /  3',t*164,-101,42.15,5.1,'scale',500,1.19)
    for i,(u,tx) in enumerate(zip((-61,-20.3,20.3,61),('MAP','TILT','SUSP','SYS'))):
        pane('Selection | surround',u,-107,40,39,22,4,4,'charcoal',1.2)
        pane('Selection | cap',u,-107,43,35,18,3.4,7.5,'press',1.4)
        letter(tx,u,-105.4,50.7,8.2,'inked',500,1.04)
        block('Selection | witness',u,-113,50.74,9,1.16,.33,'aqua' if i==2 else 'plate',.1)
    for i in SIDES:
        with group('Energy cell' if i<0 else 'Traction cell',p(191*i,12,0)):
            dial_well(i<0)
    centre()

def instruments():
    clean_stock()
    with group('Pilot cluster',(-.477,-1.614,1.683),(.413,0,0)):
        housing()

