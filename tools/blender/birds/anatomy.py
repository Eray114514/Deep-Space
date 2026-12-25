"""Shared orbit, leg and feather construction. Species supply landmarks and anatomy."""
from math import sin, cos, pi, sqrt
from plumage import Skin, V, X, Y, Z, INK, WHITE


def eyes(s, xyz, r, iris, lid_tone, slope=.18, angle=.23):
    x, y, z = xyz
    if not s.lod:
        return
    for side in (-1, 1):
        # A shallow, asymmetric palpebral fissure. Carry the upper lid
        # past the outer canthus and blend the orbital folds into feathers.
        def rim(q, lid):
            arch = max(0, 1-q*q)**.67
            return V((side*(x-r*(angle*q+.18*q*q)),
                      y+r*((.685-.102*q if lid>0 else -.665-.06*q)*arch-slope*q),
                      z+r*q))

        def cornea(u, v):
            q, w = u*2-1, v*2-1
            base = rim(q,-1).lerp(rim(q,1),v)
            base.x += side*.19*r*(1-q*q)*(1-w*w)
            n = V((side,w*.72,q*.7+angle)).normalized()
            s.vertex(base,n,V(iris),6,u,v)
        count = 20 if s.lod==2 else 6
        s.patch(count,count//2,cornea)
        for lid in (-1,1):
            def margin(u,v):
                q = u*2-1
                base = rim(q,lid)
                thick = v*r*(.174+.34*(1-abs(q)))*(.84 if lid<0 else 1.0)
                base += V((side*r*(.093-.59*v*v), thick*lid, .29*r*q*v))
                n = V((side,(v-.16)*lid, q*.27+angle)).normalized()
                pigment = INK.lerp(V(lid_tone),min(1,3.8*v))
                s.vertex(base,n,pigment,5,u,v)
            s.patch(count,5 if s.lod==2 else 2,margin)
            if s.lod==2:
                def orbital(u,v):
                    q = u*2-1
                    edge = rim(q,lid)
                    k = max(.01,1-q*q)**.51
                    h = .07+.475*v
                    edge.y += lid*r*k*(h+.17*v*v)
                    edge.x += side*r*(.099+.041*sin(pi*v)-.634*v*v)
                    edge.z += .45*r*q*v
                    pigment = V(lid_tone).lerp(INK,.31+.66*sin(pi*v)**2)
                    normal = V((side,lid*(.75*v-.17),q*.38+angle)).normalized()
                    s.vertex(edge,normal,pigment,5,u,v)
                s.patch(count,5,orbital)


def jaws(s, base, length, outline, color, nostril, groove=.001):
    # Independent dorsal and mandibular profiles meet at a recessed commissure.
    y, z = base
    for sign in (-1, 1):
        def face(u,v):
            width, seam, height = outline(v, sign)
            t = pi*u
            arch = sin(t)**.70
            pos = V((-width*cos(t), y+seam+sign*(.39*groove+height*arch), z+length*v))
            def roof(k):
                w, a, b = outline(k,sign)
                return a+sign*b*arch
            slope = (roof(min(1,v+.001))-roof(max(0,v-.001)))/(.002*length)
            n = V((-cos(t)*height/max(.0001,width),sign*sin(t),-sign*sin(t)*slope)).normalized()
            s.vertex(pos,n,V(color(v,sign,cos(t),arch)),4,u,v)
        s.patch([4,8,24][s.lod],[7,14,42][s.lod],face)
    def cleft(u,v):
        w, a, h = outline(v,1)
        s.vertex(V(((u*2-1)*w*.99, y+a, z+length*v)),Y,INK,5,u,v)
    s.patch(1,[6,14,38][s.lod],cleft)
    # Bilateral gape flanges bridge the keratin to the skull, following
    # the outline of each species' maxilla, with a shadow in the mouth.
    if s.lod:
        for side in (-1,1):
            def flange(u,v):
                t = .46*v
                width, level, high = outline(t,1)
                taper = (1-v)**1.68
                r = 2*u-1
                drop = outline(t,-1)[2]
                depth = (.006+width*.52)*taper
                x = width*(1-.19*r*r)+depth*(1-.72*r*r)
                pos = V((side*x, y+level+r*(high if r>0 else drop)*.76,z+t*length-.012*taper))
                n = V((side,r*.81,.38)).normalized()
                pigment = V(color(t,1 if r>0 else -1,side,.2))
                ink = pigment.lerp(V((53,35,25)),.86 if abs(r)<.10 else .28*taper)
                s.vertex(pos,n,ink,4,u,t)
            s.patch(12,9,flange)
    if s.lod==2:
        for side in (-1,1):
            def seam(t):
                w,a,_ = outline(t,1)
                return V((w*side,y+a,z+t*length))
            s.tube(seam,lambda v: groove*(.95-.64*v),V((62,38,21)),5,28)
            a, h, size = nostril
            w, seam_y, high = outline(a,1)
            p = V((side*w*sqrt(1-h*h),y+seam_y+h*high,z+length*a))
            s.sphere(p,(size*.21,size*.28,size),V((39,24,16)),5)


def legs(s, offset, skin, plumage, web=0, claw=1, scale=1):
    for side in (-1,1):
        knee = V((.037*side,-.047,offset+.033))
        hock = V((.037*side,-.122,offset-.023))
        heel = V((.037*side,-.193,offset+.004))
        flesh = V(skin)
        joint = flesh*.84
        if not s.lod:
            s.tube(lambda t:knee.lerp(hock,t),lambda t:.008,flesh,21,1,3,X)
            s.tube(lambda t:hock.lerp(heel,t),lambda t:.005,flesh,22,1,3,X)
            continue
        def thigh(t):
            return knee.lerp(hock,t)
        s.tube(thigh,lambda t:scale*(.006+.025*(1-t)**1.12),V(plumage),25,6,9,X)
        if s.lod==2:
            for j in range(64):
                t = s.rng.uniform(.02,.69)
                a = s.rng.random()*6.283
                n = V((cos(a),-.56*sin(a),.83*sin(a)))
                s.contour(thigh(t)+n*scale*(.006+.025*(1-t)**1.12), n, -Y-.55*Z,
                          .034,.008,.0018,V(plumage),25)
        s.tube(thigh,lambda t:.006*scale,joint,21,2,7,X)
        s.sphere(hock,(.0069*scale,.009*scale,.0078*scale),joint,22)
        def shin(t):
            return hock.lerp(heel,t)
        s.tube(shin,lambda t:scale*(.0047+.0012*(1-t)**3+.0011*t**4),flesh,22,9,10,X)
        s.sphere(heel,(.009,.0067,.009),joint,23)
        for i in (-1,0,1,2):
            aft = i==2
            span = .025*web if web else .014
            w = ((.004*side if aft else i*span+.003*side))
            d = (-.015 if web else -.036*claw) if aft else (.052 if web else .045*claw)*(1-.24*abs(i))
            end = heel+V((w,-.003,d))
            def digit(t):
                return heel.lerp(end,t)+Y*(.0017*sin(3.14*t))
            s.tube(digit,lambda t:scale*(.0038-.0017*t+.00049*cos(16*t)),flesh,23,9,6)
            tip = V((w,0,d)).normalized()*(.005 if web else .010*claw)
            s.tube(lambda t: end+t*tip+Y*(.0026*claw*sin(pi*t)-.003*t),
                   lambda t:scale*.0021*(1-.94*t),V((90,58,43)) if web else INK,24,6,5)
            if web and i in (-1,1):
                def membrane(u,v):
                    edge = end.lerp(heel+V((.003*side,-.003,.052)),u)
                    p = heel.lerp(edge,v*(1-.16*sin(u*pi)))
                    s.vertex(p,Y,flesh*(.94+.14*v),23,u,v)
                s.patch(7,3,membrane)


def rectrices(s, color, length, span, top, fork, count=6):
    for j in range(-count,count):
        t = (j+.5)/count
        s.vane(V((t*.028,.016,-.126)),V((t*span,top-.009*t*t,-length+fork*t*t)),
               V((.004*t,.008,-.002)),.012+span*1.35/count,.0011,V(color(t)),8,j+count,
               tilt=.10*t,asym=.5,taper=.13,cuts=[(1,2),(2,3),(4,9)][s.lod])

def wings(s, arm, primaries, secondaries, back, paint, hand, width, depth, reach, fan=.35, *, mirrors=False, fingers=False, swept=False, deep=False, drake=False):
    """Tracts split across ulna and manus. Each blade has a corresponding
    folded pose, laid obliquely from the carpus over the tertials."""
    rng = s.rng
    for side in (-1,1):
        packed = Skin(s.lod)
        start = len(s.vertices)
        def local(a, b, layer=0):
            x, lead, chord = arm(a)
            return V((side*x,.032+.012*sin(pi*b)+layer+.009*sin(pi*a),lead-chord*b))

        def fold(a,b,layer=0):
            # Angle around the thorax. Scapulars bury the radial edge.
            phi = .48+1.43*a+.14*b
            z = .084-.079*a*a-b*(depth-.041*a)
            taper = 1-.51*max(0,-z/depth)**1.35-.13*max(0,z/.09)**2
            if mirrors or drake:
                # The leading edge disappears into the shoulder in repose.
                taper -= .12*max(0,1-b/.32)**2
            normal = V((side*sin(phi),cos(phi),0))
            p = V((side*width*taper*sin(phi),.010+.072*taper*cos(phi)+.006*a,z))
            if deep:
                # The folded wing of a tit follows the deep, rounded flank,
                # dropping under the scapulars and meeting the rump from above.
                phi += .12*a+.094*b
                normal = V((side*sin(phi),cos(phi),.14-.21*b)).normalized()
                p.x = side*width*taper*sin(phi)
                p.y = .008+.107*taper*cos(phi)+.34*z
            return p+normal*layer,normal
        for packed_pose, obj in ((False,s),(True,packed)):
            def shoulder(u,v):
                # Blunt leading edge of the arm and forearm.
                angle = u*2*pi
                b = (1-cos(angle))*.5
                t = (.007 if packed_pose else .014)*sqrt(max(.02,1-v**4))*sin(angle)
                if packed_pose:
                    p,n = fold(v,b,t)
                    n = (sin(angle)*n+cos(angle)*Z).normalized()
                else:
                    p = local(v,b,t)
                    n = V((.12*side*v,sin(angle),cos(angle)*.32)).normalized()
                obj.vertex(p,n,V(back)*(.90+.10*b),9,u,v)
            obj.patch([4,8,18][s.lod],[7,15,32][s.lod],shoulder)

        def feather(root,tip,bend,wide,kind,i,a,b,level,rest_tip=None,split=0,tilt=.03,asym=.4):
            cuts = None if kind<12 else [(1,1),(2,2),(4,6)][s.lod]
            ink = V(paint(kind,i,a))*rng.uniform(.934,1.04)
            args = dict(kind=kind,seed=i,col=ink,split=split,cuts=cuts,asym=asym,tilt=tilt*side)
            if kind>=12 and (mirrors or drake):
                # The upper tracts overlap across rows. Do not paint deep
                # primary-shaft occlusion underneath the short tips.
                args['base'] = .827
                if kind==15 and i>=12:
                    args['col'] = ink*(.925 if mirrors else .959)
            s.vane(root,tip,bend,wide,wide*.037,**args)
            foot,n = fold(a,b,level*.77)
            if rest_tip is None:
                end,n2 = fold(max(0,a-.092),b+.37,level+.003)
            else:
                end,n2 = rest_tip
            norm = (n+n2).normalized()
            first = len(packed.vertices)
            packed.vane(foot,end,norm*(.007 if kind<12 else .0027),wide*(.79 if kind<12 else .56),wide*.019,normal=norm,**args)
            if kind>=12 and (mirrors or drake):
                # Interlocked coverts share the shoulder's curvature. A
                # normal taken from a short vane alone gives the innermost
                # row an abrupt change of sheen in grazing light.
                for k in range(first,len(packed.vertices)):
                    vert = packed.vertices[k]
                    x,y,z = vert[:3]
                    mantle = V((x/width, (y-.014)/.072, .075+2.55*z)).normalized()
                    light = V(vert[3:6]).lerp(mantle,.81).normalized()
                    packed.vertices[k] = (*vert[:3],*light,*vert[6:])

        for j in range(secondaries):
            u = (j+.5)/secondaries
            a = .04+.67*u
            root = local(a,.32)
            x, z = hand(u)
            end = V((x*side,.019+.009*sin(u*3.1)+rng.uniform(-.002,.002),z))
            f,n = fold(a,1.17,.003)
            f.z -= .028+.034*u
            f.y += .007*u
            feather(root,end,V((-.003*side,.013,.002)),.043,10,j,a,.36,.003,(f,n),tilt=-.066)
        for j,(x,z) in enumerate(primaries):
            u = j/(len(primaries)-1)
            a = .695+.299*u
            root = local(a,.22+.18*(1-u),.001)
            end = V((side*x,.021+.015*u+rng.uniform(-.002,.002),z))
            tip = V((side*((.066-.025*u if mirrors else .054-.036*u)),.026+.014*u,-reach+.106*(1-u)**1.23))
            if deep:
                tip.y = -.063+.024*u
            tilt = -.14+.19*u
            if fingers:
                end.y += .046*u**1.4
                end.z += .011*u*u
                tilt -= .21*u
            if mirrors:
                tip.z += .029*(1-u)
            if swept:
                end.z -= .046*u**2
            feather(root,end,V((.005*side,.011,.015*u)),(.052-.016*u if fingers else .054-.010*u),11,j,a,.36,.003,
                    (tip,V((side*.67,.74,0))),split=rng.choice((0,.856,.73,.952)),tilt=tilt,asym=.5+side*(fan-.5)*u)

        # Greater, median, lesser coverts. Extend the distal rows along the
        # primary rays, and add an independent scapular tract at the root.
        for row, number in enumerate((24,28,34,11)):
            if (not s.lod and row!=0) or (s.lod==1 and row==2):
                continue
            for j in range(number):
                a = (j+.26+.2*rng.random())/number*(.245 if row==3 else 1)
                b = [.42,.23,.088,.073][row]
                layer = [.009,.014,.017,.019][row]
                root = local(a,b,layer)
                if a<.67:
                    x,z = hand(max(0,(a-.04)/.67))
                else:
                    k = max(0,(a-.67)/.33)*(len(primaries)-1)
                    i = min(len(primaries)-2,int(k))
                    x,z = [v+(w-v)*(k-i) for v,w in zip(primaries[i],primaries[i+1])]
                reach_t = [.68,.48,.30,.71][row]+rng.uniform(-.038,.036)
                end = local(a,0).lerp(V((side*x,.032,z)),reach_t)
                end.y = local(a,reach_t).y+layer-.008
                tip,n = fold(min(1,a+.074+.023*sin(j*4.21)),[1.04,.81,.56,.72][row]+rng.uniform(-.041,.039),layer*.76+.003)
                tip.z -= .012*sin(a*3.1)+.017*a*row
                if row==3:
                    tip.x *= .91
                    tip.y -= .012
                if row==3:
                    end.y += .018
                    tip.y += .013
                feather(root,end,V((side*.002,.007,0)),[.032,.027,.022,.023][row],12+row,j,a,b,layer,(tip,n),tilt=-.072)
        # Short marginal coverts curl around the shoulder. Lay their roots
        # inside the mantle, biased toward the neck, with only the free ends
        # breaking through the longer tracts behind them.
        if (mirrors or drake) and s.lod:
            saved = rng.getstate()
            for row in range(4 if s.lod==2 else 2):
                count = (36 if s.lod==2 else 22)-row
                for j in range(count):
                    a = .043+.897*(j+rng.uniform(.06,.92))/count
                    offset = rng.uniform(.038,.087)
                    height = (.0125 if mirrors else .0142)+.00031*row+rng.uniform(-.0012,.00052)
                    reach_t = .63-.118*row+rng.uniform(-.066,.064)
                    b = .031+.041*row
                    tip,n = fold(a,reach_t,height)
                    tip.z -= .028*a
                    end = local(a,.32-.061*row,.016-.002*row)
                    feather(local(a-offset*.49,b*.47,.004),end,V((.001*side,.004,.001)),
                            rng.uniform(.008,.011),15,j+12,a-offset*.49,b*.48,.011,(tip,n),tilt=-.038)
            rng.setstate(saved)
        assert len(packed.vertices)==len(s.vertices)-start
        s.folded.update(enumerate(packed.vertices,start))
