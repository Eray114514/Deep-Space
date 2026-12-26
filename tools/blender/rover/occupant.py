"""Adapt the current HALCYON command bucket to a low-profile ground vehicle carriage."""
from form import *
import form
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from halcyon import command_seat as hx
from halcyon.interior import Kit

class HipSurface(hx.Bucket):
    # Derivatives of the bend where the seat pan turns up into the back.
    # Average across the stitching allowance to keep the foam clear of the inner radius.
    def tangent(self,s):
        h=.009
        a=self.at(s-h);b=self.at(s+h)
        return V((0,b[0]-a[0],b[1]-a[1])).normalized()
    def frame(self,s,x,h=.012):
        return super().frame(s,x,h)

class Liner(hx.Pad):
    """Pressure wrinkles fade out between the stitched boxing and the centre of the cushion."""
    def height(self,p,q):
        a,b=self.patch.A,self.patch.B
        d=max(0,self.patch.dist(p,q))
        phase=self.patch.sm*213+self.patch.xlo(self.patch.sm)*39
        inside=min(1,d/.014)
        u=p/a;v=q/b
        fold=0
        for x,y in ((a-abs(p),q),(b-abs(q),p)):
            if x>.112:continue
            f=y+.33*x*sin(phase+43*y)+.0027*sin(phase+107*y)
            w=.49+.51*sin(phase+47*f)
            fold+=w*(.00125*sin(190*f+phase)+.00066*sin(429*f+phase*1.6))*math.exp(-((x-.023)/.035)**2)
        sink=(.0051 if self.lines else .0021)*max(0,1-u*u)*max(0,1-v*v)
        natural=.00082*sin(54*p+17*q+phase)*cos(34*q-phase)
        return super().height(p,q)+inside*(fold+natural-sink-.00077*math.exp(-((d-.0125)/.0025)**2))

class TraverseSeat(hx.Seat):
    # Use the ship's bucket and piping. Resolve the rolled corners and compressed seams for a macro camera.
    def pad(self, key, surf, s0, s1, xlo, xhi, t, name, r=.030, e=.040, wall=.012, flutes=0, across=False,
            lines=None, puff=.010, step=.030, stitch='fabricOrange',welt='rubber',tint=None):
        if name.startswith('hip-bolster'):
            surf=HipSurface(hx.KEYS,n=256)
            s0+=.032
        patch=hx.Patch(surf,s0,s1,xlo,xhi,r)
        half=patch.A if across else patch.B
        if flutes and lines is None:
            n=max(1,int(round(2*half/flutes)))
            lines=[half*(2*i/n-1) for i in range(n+1)]
        pad=Liner(patch,t,e,wall,lines,across,puff)
        def grid(h,channel):
            g=set([0,-h,h])
            for i in (-1,1):
                g.update(i*(h-t) for t in (.0022,.0075,.0151) if t<h)
            if channel and lines:
                for t in lines:
                    g.update({t,t-.006,t+.006})
            n=math.ceil(2*h/.019)
            for i in range(1,n):
                a=h*(2*i/n-1)
                if all(abs(t-a)>.0055 for t in g):g.add(a)
            return [-h]+sorted(t for t in g if abs(t)<=h)+[h]
        xs=grid(patch.A,across);ys=grid(patch.B,not across)
        vv=[];ff=[];w=len(xs)
        for j,q in enumerate(ys):
            for i,p in enumerate(xs):
                a,b=patch.round(p,q)
                point,normal,*_=surf.frame(*patch.sx(a,b))
                wall=i in (0,w-1) or j in (0,len(ys)-1)
                vv.append(point+normal*(-.001 if wall else pad.height(a,b)))
                if i and j:
                    v=j*w+i
                    ff.append((v-w-1,v-w,v,v-1))
        self.mesh(key,vv,ff,name,hint=pad.at(0.,0.),weld=True,sharp=53,tint=tint)
        if name.startswith('hip-bolster'):
            contour=[]
            for j in range(20):
                a,b=patch.round(patch.A*(j/9.5-1),-patch.B)
                centre,normal,*_=surf.frame(*patch.sx(a,b))
                contour.append(centre+normal*.002)
            self.tube('rubber',contour,.0078,6,'Seat | rolled bottom piping')
        if welt:
            loop=[pad.at(c.x,c.y,.0015)[0] for c,_ in pad.contour(.0005,.024)]
            self.tube(welt,loop+[loop[0]],.0033,5,name+'-welt')
        if stitch:self.stitches(pad,stitch,.0125,name+'-stitch',pitch=.013,length=.0085,width=.0016)

    def adjuster(self,at,along,normal,width=.048):
        super().adjuster(at,along,normal,width)
        u=V(along).normalized();n=V(normal).normalized();sd=u.cross(n)
        rot=hx._basis(sd,n,u)
        for s in SIDES:
            self.tube('chrome',[at+n*.007+sd*s*d for d in (.024,.034)],.0037,16,'Tilt pin')
            self.screw(at+n*.007+sd*s*.034,sd*s,.0033)
            self.box('metalDark',(.009,.004,.025),at+n*.006+sd*s*.029,bevel=.001,
                     rot=rot,name='Cam cheek',seg=3)
        for k in range(0):
            self.box('metal',(.001,.001,.005),at+n*.01145+sd*(k-9)*.00225,bevel=.00036,
                     rot=rot,name='Lock knurl')
        self.box('metalDark',(.04,.002,.003),at+n*.008+u*.013,bevel=.00065,
                 rot=rot,name='Keeper')
        for k in (0,1,2):
            self.box('metalDark',(.036,.0012,.0007),at+n*.0101+u*(.0735+.0024*k),
                     bevel=.0003,rot=rot,name='Release tab rib')

    def strap_end(self,at,along,normal,width=.048):
        super().strap_end(at,along,normal,width)
        # Web folds around the broad side of the tab bar and under the stitched return.
        b=V(at);u=V(along).normalized();n=V(normal).normalized()
        pts=[b+u*.012-n*.0016,b+u*.006-n*.0047]
        for j in range(13):
            a=pi*j/12
            pts.append(b-u*.0053*sin(a)-n*.00466*cos(a))
        pts.extend([b+u*.006+n*.0047,b+u*.012+n*.003])
        self.ribbon('fabricOrange',pts,[-n,-n]+[-u*sin(pi*j/12)-n*cos(pi*j/12) for j in range(13)]+[n,n],width-.001,.0011,'Lock bar loop')

    def headrest(self):
        super().headrest()
        # what the posts slide in stands proud of the shell's rim, front and back
        bk = self.bucket
        up = bk.tangent(bk.L)
        aft = -V((0, up.z, -up.y))
        top = V((0, *bk.at(bk.L)[:2]))+aft*.004
        rot = hx._basis(V((1, 0, 0)), up, aft)
        self.box('panelDark', (.176, .070, .046), top-up*.030, bevel=.012, seg=3, rot=rot, name='post-carrier')
        self.box('metalDark', (.150, .006, .034), top+up*.006, bevel=.002, seg=2, rot=rot, name='post-cap')

    # half of what webbing looks like cut across: a bound edge, then woven panels
    WEAVE = [(.0240, .0008), (.0238, .0017), (.0229, .0021), (.0216, .0021), (.0209, .0018), (.0203, .0018),
             (.0126, .0019), (.0121, .0016), (.0116, .0019), (.0041, .00195), (.0036, .0016), (.0031, .00195)]

    def webbing(self, key, pts, nrm, name):
        """A woven belt along (pts, nrm). It twists and it sags, but never bends in its own plane."""
        top = [(-d, h) for d, h in self.WEAVE]+[(d, h) for d, h in reversed(self.WEAVE)]
        ring = top+[(.0236, 0), (0, .0002), (-.0236, 0)]
        vv, ff, m = [], [], len(ring)
        for i, c in enumerate(pts):
            t = (pts[min(i+1, len(pts)-1)]-pts[max(i-1, 0)]).normalized()
            n = (nrm[i]-t*nrm[i].dot(t)).normalized()
            sd = t.cross(n)
            vv += [c+sd*d+n*h for d, h in ring]
            if i:
                a, b = (i-1)*m, i*m
                ff += [(a+j, a+(j+1) % m, b+(j+1) % m, b+j) for j in range(m)]
        ff += [tuple(range(m)), tuple((len(pts)-1)*m+j for j in range(m))]
        self.mesh(key, vv, ff, name, recalc=True, sharp=62)

    def harness(self):
        """Nobody in the seat: the shoulder belts come over the guides, hang down the
        cushion and lie with their tongues on the pan."""
        bk = self.bucket
        ends = bk.ks
        # one bar across the shoulders carries both guides
        up = V((0, .97, .24)).normalized()
        n = V((0, up.z, -up.y))
        self.box('panelDark', (.350, .046, .094), V((0, 1.205, .318))+up*.008-n*.056, bevel=.016, seg=3, rot=hx._basis(V((1, 0, 0)), up, -n), name='guide-yoke')
        for sx in SIDES:
            top = V((sx*.126, 1.205, .318))
            up = V((0, .97, .24)).normalized()
            n = V((0, up.z, -up.y))
            sd = V((1, 0, 0))
            rot = hx._basis(sd, up, -n)
            put = lambda key, size, dx, dy, depth, label, r=.002: self.box(key, size, top+sd*dx+up*dy+n*depth, bevel=r, seg=3, rot=rot, name=label)
            put('panelDark', (.079, .037, .100), 0, .010, -.046, 'guide-housing', .007)
            put('metal', (.071, .027, .007), 0, .009, .005, 'guide-surround', .003)
            put('rubber', (.055, .017, .004), 0, .009, .008, 'guide-slot')
            self.tube('chrome', [top+sd*dx+n*.012+up*.004 for dx in (-.027, .027)], .0040, 16, 'guide-roller')
            for d in SIDES:
                self.screw(top+sd*(d*.031)+n*.009+up*.009, n, .003)
            # over the roller, on to the cushion, across the bend and out along the pan
            pts, nrm = [top+n*.004+up*.012, top+n*.0165+up*.004], [n, n]
            s0, s1 = bk.s_at_y(1.115), ends[5]-.045+.012*sx
            m = 46
            for k in range(m+1):
                t = k/m
                q = s0+(s1-s0)*t
                x = sx*(.125-.023*t)
                P, N, *_ = bk.frame(q, sx*.05)
                over = max(0, 1-abs(q-ends[8]+.01)/.13)
                lift = .0625+.0022*sin(23*t+2*sx)+.030*over*over*(3-2*over)-.004*hx._ss(0, .2, t)*(1-hx._ss(.38, .5, t))
                roll = .13*sx*sin(5.2*t+.7)
                pts.append(V((x, P.y, P.z))+N*lift)
                nrm.append((N+V((roll, 0, 0))).normalized())
            # webbing has a stiffness of its own: evenly laid out, then drawn taut between its folds
            run = [0]
            for a, b in zip(pts, pts[1:]):
                run.append(run[-1]+(b-a).length)
            many, j, P, N = 84, 0, [], []
            for k in range(many+1):
                d = run[-1]*k/many
                while j < len(pts)-2 and run[j+1] < d:
                    j += 1
                f = min(1, (d-run[j])/max(1e-6, run[j+1]-run[j]))
                P.append(pts[j].lerp(pts[j+1], f))
                N.append(nrm[j].lerp(nrm[j+1], f).normalized())
            for _ in range(14):
                P = P[:2]+[(a+b*2+c)/4 for a, b, c in zip(P[1:], P[2:], P[3:])]+P[-1:]
                N = N[:2]+[(a+b*2+c).normalized() for a, b, c in zip(N[1:], N[2:], N[3:])]+N[-1:]
            pts, nrm = P, N
            self.webbing('fabricOrange', pts, nrm, 'shoulder-strap')
            k = 26
            self.adjuster(pts[k]+nrm[k]*.0014, pts[k-1]-pts[k+1], nrm[k])
            e, u, w = pts[-1], (pts[-2]-pts[-1]).normalized(), nrm[-1]
            self.strap_end(e, u, w)
            # the tongue lies flat where the hand will look for it
            r = hx._basis(u.cross(w).normalized(), u, -w) if u.cross(w).x > 0 else hx._basis(-u.cross(w).normalized(), u, w)
            lay = lambda key, size, dy, depth, label, b=.002: self.box(key, size, e+u*dy+w*depth, bevel=b, seg=3, rot=r, name=label)
            for dy in (0, -.017):
                lay('metal', (.060, .0070, .0056), dy, .0016, 'tab-bar')
            for d in SIDES:
                self.box('metal', (.0062, .020, .0056), e+V((d*.0275, 0, 0))+u*-.0085+w*.0016, bevel=.002, seg=3, rot=r, name='tab-cheek')
            lay('metal', (.040, .046, .0034), -.043, .0010, 'tab-tongue', .0014)
            lay('panelDark', (.052, .024, .013), -.024, .0040, 'tab-shroud', .004)
            lay('metalDark', (.020, .010, .0042), -.052, .0010, 'tab-slot', .001)
        for sx in SIDES:                             # retractors between the cradle rail and the console
            x = sx*.284
            self.box('metalDark', (.034, .128, .069), (x, .470, .067), bevel=.008, seg=3, name='lap-reel')
            self.box('rubber', (.027, .012, .055), (x, .534, .067), bevel=.005, seg=3, name='lap-slot')
            self.box('metal', (.007, .023, .036), (x, .549, .067), name='lap-tongue')
            self.box('panelDark', (.032, .041, .058), (x, .578, .067), bevel=.006, seg=3, name='lap-retainer')
            self.box('paintYellow', (.021, .006, .039), (x, .599, .067), bevel=.002, seg=2, name='lap-release')
            for z in (.047, .087):
                self.screw((x+sx*.017, .495, z), V((sx, 0, 0)), .005)

def rail(s):
    x=.20*s
    for z,dx,dy,m in [(.973,.068,.747,'iron'),(.986,.041,.72,'void'),(.991,.026,.64,'edge')]:
        box('Captive seat slide',(x,0,z),(dx,dy,.021),m,.004)
    for t in SIDES:
        box('End block',(x,.342*t,.995),(.066,.06,.037),'ink',.006)
        screw((x,.342*t,1.014),Z,.009)
        for k in range(0): box('Rack tooth',(x,.223*t+.017*k*t,1.002),(.021,.007,.003),'onyx',.001)
    box('Undercut rail head',(x,.004,1.017),(.054,.649,.037),'nickel',.005)
    for t in SIDES:
        box('Anti-rattle shoe',(x,t*.13,1.033),(.073,.094,.024),'rubber',.005)
    box('Bogie equaliser',(x,0,1.088),(.063,.38,.012),'nickel',.002)
    box('Floor doubler',(x,0,.958),(.093,.764,.018),'nickel',.004)

def webbing(seat):
    for s in SIDES:
        # Split lap receiver with an inboard mouth and a guarded release button.
        x=s*.284
        box('Lap catch | bolster',(x,.067,.584),(.038,.062,.032),'iron',.005)
        box('Tongue socket',(x-s*.018,.067,.585),(.004,.042,.016),'void',.002)
        for j in SIDES:
            box('Catch guide',(x-s*.019,.067,.585+j*.008),(.004,.045,.002),'alloy',.0006)
            box('Return spring shroud',(x,.067+j*.025,.601),(.029,.006,.014),'ink',.002)
        for j in range(4):box('Push serration',(x,.063+.005*j,.602),(.014,.0013,.0015),'clay',.0004)
        text3('PRESS',(x,.052,.6022),X,Y,.004,'print',1.04,.00007)
        for j in range(3):box('Lap reel ribs',(x+s*.017,.067,.45+.01*j),(.005,.086,.004),'ink',.001)
        # Webbing reel inspection covers, pivot collars on rear cross-member.
        for x,r,l,m in ((.299,.019,.008,'iron'),(.304,.015,.006,'alloy'),(.307,.011,.004,'ink')):
            disc('Inertia lock',(s*x,.067,.466),X,r,l,m,.0008)
        screw((s*.308,.067,.466),s*X,.005)
        disc('Tie bush',(s*.316,.16,seat.pan_top(.16)-.026),X,.025,.048,'ink',.004)
        ring('Lock bead',(s*.338,.16,seat.pan_top(.16)-.026),X,.023,.002,'brass')
        # Guarded rotary damper control on the through tube.
        z=seat.pan_top(.16)-.026
        for x,r,w,m in ((.312,.051,.035,'ink'),(.335,.046,.023,'nickel'),(.351,.044,.024,'rubber'),(.363,.036,.012,'iron'),(.37,.021,.005,'void')):
            disc('Seat | compression adjuster',(s*x,.16,z),X,r,w,m,.002)
        for j in range(14):
            u=tau*j/14
            box('Knurl',(s*.351,.16+.044*sin(u),z+.044*cos(u)),(.023,.010,.005),'nickel',.0016,(-u,0,0))
        box('Compression indicator',(s*.37,.16,z+.027),(.002,.006,.014),'sun',.0006)
        screw((s*.373,.16,z),s*X,.01,'nickel')
        flank(s,'PULL',.301,.067,.564,.006,'chalk')
        side('Seat control housing',s,.293,[(-.213,.333),(-.193,.303),(.108,.303),(.128,.37),(.099,.398),(-.18,.40)],.033,'ink',.005)
        flank(s,'R I D E    /    H X',.327,-.119,.373,.009,'chalk')
        for j in range(3):
            y=-.149+.066*j
            box('Travel rocker',(s*.331,y,.339),(.021,.048,.024),'nickel',.004,(0,0,.09))
            box('Return notch',(s*.342,y,.34),(.003,.019,.005),'sun' if not j else 'void',.001)
        for y in (-.188,.087):screw((s*.326,y,.365),s*X,.005)

def install():
    keys=dict(panelGrey='iron',metal='alloy',rubber='rubber',decalLight='chalk',
        metalDark='iron',chrome='piston',panelDark='ink',accent='sun',paintYellow='warn',
        fabric='weave',fabricOrange='webbing',cushion='leather',linen='stitch',decal='onyx',
        btnGreen='ice',btnWhite='day',btnAmber='amber')
    with section('20B   /   HX crash seats') as c:
        k=Kit({a:M[b] for a,b in keys.items()},c)
        seat=TraverseSeat(k)
        seat.carriage()
        fixed=k.parts;k.parts=[]
        seat.turntable();seat.pedestal();seat.frame()
        seat.shell_and_pads();seat.headrest();seat.harness();seat.back()
        # The air spring is shorter below the bearing. Preserve belt and buckle geometry.
        for o in fixed+k.parts:
            o.data.transform(Matrix.Translation((0,0,.979)) @ Matrix.Diagonal((-1.04,-1,.87,1)) @ Matrix.Translation((0,-7.78,0)))
            if o.name.startswith('seat-') and o.type=='MESH':
                o.data.update()
        for s in SIDES:
            with group(('Pilot' if s<0 else 'Geologist')+' | HX',(.477*s,-.829,0)) as base:
                for t in SIDES: rail(t)
                cyl('Seat drive | screw',(0,-.339,1.036),(0,.342,1.036),.009,'nickel',.001)
                for d in SIDES:
                    box('Drive pillow block',(0,d*.315,1.004),(.049,.041,.092),'iron',.007)
                    screw((0,d*.315,1.052),Z,.009)
                box('Gear case',(-.034,0,1.058),(.123,.067,.039),'iron',.008)
                disc('Turntable washer',(0,0,1.122),Z,.185,.009,'nickel',.002,48)
                box('Latch gusset',(-.218,0,1.112),(.046,.054,.03),'iron',.004)
                for obj in fixed:link_obj(obj.name,obj.data)
                with group('Access detent',rot=(0,0,rad(-18) if BOARD and s<0 else 0)):
                    for obj in k.parts:link_obj(obj.name,obj.data)
                    with group('Webbing detail',(0,0,.979)) as anchor:
                        anchor.scale=(1.04,1,.87)
                        webbing(seat)
        for o in fixed+k.parts:bpy.data.objects.remove(o,do_unlink=True)

