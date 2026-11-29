"""Serviceable hull panels laid out directly on the compound mould line."""
import math
from mathutils import Vector
from . import expedition as h, prims


class Skin:
    def __init__(self, quad):
        self.a,self.b,self.c,self.d=quad
        self.n=(self.b-self.a).cross(self.d-self.a).normalized()
        self.width=((self.b-self.a).length+(self.c-self.d).length)*.5
        self.length=((self.d-self.a).length+(self.c-self.b).length)*.5
        self.crown=min(.095,.030*min(self.width,self.length))

    def point(self,u,v,offset):
        return (self.a.lerp(self.b,u).lerp(self.d.lerp(self.c,u),v)
                + self.n*(offset+self.crown*math.sin(math.pi*u)*math.sin(math.pi*v)))

    def plate(self,name,coords,offset,mat,depth=.022):
        # Every fastening and stencil uses the same pressed surface, including
        # across a long lid. A single planar n-gon bridges above a crowned skin.
        mid=sum((Vector(uv) for uv in coords),Vector((0,0)))/len(coords)
        uv=[Vector(pt) for pt in coords]
        if (uv[1]-uv[0]).cross(uv[-1]-uv[0])<0:
            uv.reverse()
        verts=[self.point(*mid,offset)]
        faces=[]
        count=len(uv)
        for row in range(1,5):
            start=len(verts)
            verts.extend(self.point(*mid.lerp(pt,row/4),offset) for pt in uv)
            for i in range(count):
                j=(i+1)%count
                if row==1: faces.append((0,start+i,start+j))
                else: faces.append((start-count+i,start+i,start+j,start-count+j))
        rim=len(verts)-count
        verts.extend(self.point(*pt,offset-depth) for pt in uv)
        for i in range(count):
            j=(i+1)%count
            faces.append((rim+j,rim+i,rim+count+i,rim+count+j))
        obj=h.mesh(name,verts,faces,mat)
        for poly in obj.data.polygons[:-count]:poly.use_smooth=True
        return obj

    def frame(self,name,u0,u1,v0,v1,offset,mat,cut=.1):
        du,dv=cut/self.width,cut/self.length
        outline=[(u0+du,v0),(u1-du,v0),(u1,v0+dv),(u1,v1-dv),
                 (u1-du,v1),(u0+du,v1),(u0,v1-dv),(u0,v0+dv)]
        return self.plate(name,outline,offset,mat)

    def fastener(self,u,v,offset,r=.039):
        # Recessed seat, machined annulus and quarter-turn slot in one turned profile.
        p=self.point(u,v,offset)
        right=(self.b-self.a).normalized()
        up=self.n.cross(right).normalized()
        right=up.cross(self.n)
        verts=[];faces=[]
        for rad,z in [(r*1.26,-.003),(r*1.24,.005),(r*.87,.006),(r*.79,-.001),(r*.69,.004)]:
            verts.extend(p+self.n*z+(right*math.cos(a*math.tau/16)+up*math.sin(a*math.tau/16))*rad for a in range(16))
        for row in range(4):
            for a in range(16):
                b=(a+1)%16
                faces.append((16*row+a,16*row+b,16*(row+1)+b,16*(row+1)+a))
        faces.append(tuple(range(64,80)))
        h.mesh('Captive panel fastener',verts,faces,h.grey)
        half=r*.48
        h.panel('Quarter turn drive',[p+right*i+up*j+self.n*.005 for i,j in
                [(-half,-.005),(half,-.005),(half,.005),(-half,.005)]],h.black,.002,0)

    def stencil(self,body,u,v,offset,size,mat,longitudinal=False):
        lift = offset + .008
        p=self.point(u,v,lift)
        right=((self.d-self.a) if longitudinal else (self.b-self.a)).normalized()
        up=self.n.cross(right).normalized()
        right=up.cross(self.n)
        def local(v): return Vector((v.x,v.z,-v.y))
        du=(self.point(u+.0001,v,lift)-p)*10000
        dv=(self.point(u,v+.0001,lift)-p)*10000
        aa,ab,bb=du.dot(du),du.dot(dv),dv.dot(dv)
        det=aa*bb-ab*ab
        def project(x,y):
            # Conversion from the exterior drafting frame to ship space
            # reflects one axis. Preserve the reading direction of glyphs.
            tangent=-right*x+up*y
            a,b=tangent.dot(du),tangent.dot(dv)
            return local(self.point(u+(a*bb-b*ab)/det,v+(b*aa-a*ab)/det,lift))
        o=prims.text('Service stencil',h.scene.collection,body,size,project,mat,
                     outward=local(self.n),bold=size*.052)
        o['section']=h.group

    def rcs_quad(self,u0,u1,v0,v1,offset,nozzles=((.32,.36),(.68,.36),(.50,.68))):
        """Recessed reaction-control thruster pod conforming to the local skin."""
        self.frame('RCS thermal bezel',u0,u1,v0,v1,offset+.018,h.grey,.065)
        self.frame('RCS ablation plate',u0+.035,u1-.035,v0+.035,v1-.035,offset+.030,h.dark,.048)
        self.frame('RCS cavity',u0+.075,u1-.075,v0+.075,v1-.075,offset+.036,h.black,.032)
        for nu,nv in nozzles:
            u=u0+(u1-u0)*nu
            v=v0+(v1-v0)*nv
            p=self.point(u,v,offset+.038)
            h.drum('RCS nozzle outer',p+self.n*.022,.058,.055,h.bronze,self.n)
            h.drum('RCS nozzle throat',p+self.n*.038,.034,.040,h.black,self.n)
        for fu in (u0+.06,u1-.06):
            for fv in (v0+.08,v1-.08):
                self.fastener(fu,fv,offset+.034,.019)

    def pitot(self,u,v,offset,side):
        """Machined pitot / AOA probe with aerodynamic fairing base."""
        p=self.point(u,v,offset)
        fwd=Vector((0,-1,0))
        h.drum('Pitot flange',p+self.n*.016,.056,.032,h.grey,self.n)
        mast=p+self.n*.125
        h.bar('Pitot mast',p+self.n*.015,mast,.032,.075,h.dark)
        h.drum('Pitot tube',mast+fwd*.22,.015,.46,h.pale,fwd)
        h.drum('Pitot collar',mast+fwd*.04,.024,.09,h.bronze,fwd)


def install():
    for side in (-1,1):
        h.group='Port' if side<0 else 'Starboard'
        def hull_skin(i,j):
            a,b=(h.section(st,side) for st in h.stations[i:i+2])
            quad=[a[j],a[j+1],b[j+1],b[j]]
            return Skin(quad if side>0 else quad[::-1])
        # Independent nose access covers and their quick-release pawls.
        for i in (1,2):
            panel=hull_skin(i,0)
            if side>0 and i==1:
                # The nose radome covers a dielectric bay; its centre has no latch.
                panel.frame('Dielectric seal',.09,.91,.08,.91,.043,h.dark,.080)
                panel.frame('Weather radar window',.105,.895,.089,.90,.055,h.navy,.070)
                panel.stencil('RF  /  KEEP CLEAR',.50,.49,.058,.076,h.pale)
                continue
            panel.frame('Foredeck access seam',.10,.85,.10,.89,.045,h.black,.092)
            panel.frame('Formed avionics lid',.112,.838,.107,.883,.065,h.ivory,.084)
            for u in (.17,.77):
                for v in (.18,.80):
                    panel.fastener(u,v,.071,.032)
            panel.frame('Pull handle recess',.30,.62,.66,.73,.082,h.dark,.026)
            panel.frame('Flush pull handle',.33,.59,.685,.714,.089,h.grey,.009)
            if i==2:
                panel.stencil('AVIONICS',.50,.30,.068,.082,h.dark)
        # The forward quarter panel carries the hull number and a conductive
        # strike strip. It follows the mould line all the way to the glazing.
        cheek=hull_skin(2,1)
        cheek.plate('Ceramic number field',[(.08,.07),(.79,.07),(.90,.24),(.90,.91),(.22,.91),(.08,.72)],
                    .079,h.navy,.009)
        cheek.stencil('HX-2291',.50,.48,.082,.16,h.pale,True)
        cheek.frame('Inspection index',.74,.81,.66,.86,.099,h.ochre,.009)
        # Forward RCS thruster pods (evenly spaced inline triad) and machined pitot/AOA probes.
        nose_side=hull_skin(1,2)
        nose_side.rcs_quad(.18,.82,.26,.76,.050,nozzles=((.50,.22),(.50,.50),(.50,.78)))
        nose_side.pitot(.52,.16,.048,side)
        nose_mid=hull_skin(2,2)
        nose_mid.frame('Static port plate',.24,.72,.20,.44,.048,h.grey,.038)
        for sv in (.27,.37):
            nose_mid.fastener(.48,sv,.056,.020)
        nose_mid.stencil('STATIC',.48,.56,.050,.052,h.pale)
        # Fasteners and flush handles on dorsal access covers so they read as serviceable hatches.
        for hi in (6,9,10):
            d_hat=hull_skin(hi,1)
            for fu in (.24,.74):
                for fv in (.18,.82):
                    d_hat.fastener(fu,fv,.061,.024)
            d_hat.frame('Dorsal pull recess',.40,.58,.44,.52,.066,h.dark,.018)
            d_hat.frame('Dorsal pull bar',.42,.56,.465,.495,.072,h.grey,.006)
        # Aft outboard RCS thruster quads on each engine nacelle shoulder.
        a_rcs,b_rcs=(h.pod_ring(side,*st) for st in h.pod[6:8])
        q_rcs=[a_rcs[1],a_rcs[2],b_rcs[2],b_rcs[1]]
        rcs_skin=Skin(q_rcs if side>0 else q_rcs[::-1])
        rcs_skin.rcs_quad(.18,.82,.22,.78,.055,nozzles=((.30,.32),(.70,.32),(.30,.68),(.70,.68)))
        # UHF blade antenna & dorsal tie-down pad on the port/starboard spine shoulders.
        spine_skin=hull_skin(7,0)
        if side<0:
            p_ant=spine_skin.point(.42,.48,.052)
            h.drum('Blade antenna base',p_ant+spine_skin.n*.02,.09,.04,h.grey,spine_skin.n)
            h.bar('UHF blade antenna',p_ant+spine_skin.n*.03,p_ant+spine_skin.n*.34+Vector((0,.12,0)),.028,.14,h.navy)
        else:
            p_ant=spine_skin.point(.58,.52,.052)
            h.drum('Comms mast base',p_ant+spine_skin.n*.02,.075,.04,h.grey,spine_skin.n)
            h.bar('VHF blade antenna',p_ant+spine_skin.n*.03,p_ant+spine_skin.n*.26+Vector((0,.08,0)),.024,.11,h.ivory)
        for i in (3,4):
            for j in (0,1,2):
                pane=hull_skin(i,j)
                # One tight removable retainer seated flush on the pane boundary; no floating offset gap.
                u=.984
                h.patch('Glazing clamp extrusion',[pane.a,pane.b,pane.c,pane.d],u-.028,u+.016,
                        .006,.994,h.grey,.048)
                for v in (.09,.35,.63,.89):
                    pane.fastener(u-.006,v,.053,.017)
                if i==3:
                    v0,v1=(.005,.032) if side>0 else (.968,.995)
                    h.patch('Windscreen end retainer',[pane.a,pane.b,pane.c,pane.d],
                            .010,.990,v0,v1,h.dark,.056)
        # An umbilical station breaks up the flank at human eye level. The
        # opposite side carries a dry equipment hatch, sharing its frame.
        wall=hull_skin(10,3)
        wall.frame('Service flange',.12,.88,.13,.86,.114,h.dark,.103)
        wall.frame('Gasketed removable liner',.155,.845,.15,.84,.132,h.grey,.091)
        wall.frame('Recess interior',.19,.81,.17,.82,.149,h.black,.078)
        for u in (.17,.83):
            for v in (.22,.73):
                wall.fastener(u,v,.144,.027)
        if side<0:
            right=(wall.b-wall.a).normalized()
            for v,r in [(.32,.15),(.55,.113)]:
                p=wall.point(.48,v,.160)
                h.drum('Coupler boss',p+wall.n*.037,r,.080,h.grey,wall.n)
                h.drum('Protective plug',p+wall.n*.087,r*.79,.06,h.navy,wall.n)
                h.bar('Cap grip',p+wall.n*.130-right*r*.58,p+wall.n*.130+right*r*.58,.039,.029,h.bronze)
            wall.stencil('UMBILICAL',.49,.71,.178,.064,h.pale)
        else:
            for v in (.27,.41,.55,.69):
                wall.frame('Rack extraction slot',.31,.70,v,v+.047,.162,h.grey,.013)
        # The shoulder radiator lives between the lift fan and the exhaust duct.
        # High-density 2x18 fine thermal blades + twin coolant header rails for 36m-class aerospace scale.
        a,b=(h.pod_ring(side,*st) for st in h.pod[5:7])
        quad=[a[0],a[1],b[1],b[0]]
        top=Skin(quad if side>0 else quad[::-1])
        top.frame('Radiator coaming',.05,.95,.05,.95,.072,h.dark,.10)
        top.frame('Heat exchange matrix',.085,.915,.08,.92,.092,h.black,.070)
        for bank in (0,1):
            start=.105+bank*.405
            for j in range(18):
                v=start+j*.0205
                top.plate('Sloped heat exchanger blade',[(.17,v),(.83,v),(.83,v+.012),(.17,v+.012)],
                          .118,h.bronze if j%5==0 else h.grey,.026)
                pts=[top.point(.17,v+.004,.140),top.point(.83,v+.004,.140),
                     top.point(.83,v+.014,.116),top.point(.17,v+.014,.116)]
                h.panel('Folded radiator lip',pts,h.grey,.010,.002)
        for u in (.132,.868):
            top.frame('Radiator side rail',u-.020,u+.020,.088,.912,.142,h.navy,.012)
            for v in (.12,.36,.62,.88): top.fastener(u,v,.158,.019)
        # Central divider manifold bar between the two radiator banks.
        top.frame('Radiator centre header',.14,.86,.485,.515,.138,h.grey,.010)
        for fu in (.24,.50,.76): top.fastener(fu,.50,.150,.017)
        # Fine human-scale formation strip & recessed micro-louver vent on nacelle outboard shoulder.
        ob_quad=[a[1],a[2],b[2],b[1]]
        ob_skin=Skin(ob_quad if side>0 else ob_quad[::-1])
        ob_skin.frame('Nacelle bleed recess',.20,.48,.16,.84,.062,h.black,.035)
        for lv in range(12):
            vv=.20+lv*.052
            ob_skin.frame('Nacelle bleed louver',.23,.45,vv,vv+.024,.074,h.grey,.006)
        ob_skin.frame('Nacelle marker strip',.81,.85,.28,.72,.068,h.cold,.006)
        # Notched wing skins are separated at their actual rib lines. A short
        # anti-slip service path leads from the outboard fan to the inboard bay.
        ribs=[h.wing_station(row,side) for row in h.rib]
        for span in (2,3):
            first,last=ribs[span:span+2]
            for chord in (1,2):
                quad=[first[chord],last[chord],last[chord+1],first[chord+1]]
                skin=Skin(quad if side>0 else quad[::-1])
                # A joggled seam changes direction at the spar, instead of a printed tile grid.
                uv=[(.10,.07),(.82,.07),(.94,.20),(.94,.81),(.76,.81),(.66,.91),(.10,.91)]
                skin.plate('Wing inspection cover joint',uv,.066,h.dark)
                skin.plate('Wing inspection cover',[(.50+(u-.50)*.982,.49+(v-.49)*.983) for u,v in uv],
                           .077,h.pale if span==2 and chord==2 else h.ivory)
                for u,v in ((.17,.15),(.85,.24),(.17,.82),(.72,.72)):
                    skin.fastener(u,v,.081,.027)
                if span==2 and chord==1:
                    skin.frame('Abrasive service tread',.22,.57,.16,.80,.098,h.dark,.052)
                    for j in range(7):
                        v=.21+j*.084
                        skin.frame('Grip strip',.24,.55,v,v+.025,.106,h.grey,.008)
                elif span==3 and chord==2:
                    skin.stencil('NO STEP',.43,.38,.080,.130,h.dark)

    # Port survey blister sits on the solid pressure bay, ahead of the hab glazing.
    # Its removable optical face and surrounding flange share the hull's crowned skin.
    side=-1
    a,b=(h.section(st,side) for st in h.stations[6:8])
    skin=Skin([b[2],b[3],a[3],a[2]])
    outline=[(.10,.10),(.70,.10),(.90,.26),(.90,.80),(.64,.94),(.20,.94),(.10,.80)]
    h.group='Port'
    skin.plate('Survey aperture pressure flange',outline,.096,h.grey,.075)
    outer=[skin.point(u,v,.106) for u,v in outline]
    inner=[skin.point(.50+(u-.50)*.76,.52+(v-.52)*.83,.225) for u,v in outline]
    for i in range(len(inner)):
        j=(i+1)%len(inner)
        h.panel('Survey head bevel',[outer[i],outer[j],inner[j],inner[i]],h.navy,.028,.012)
    h.panel('Removable optical bench cover',inner,h.dark,.035,.015)
    optical=h.material('Survey optics',(.042,.120,.145),.66,.095)
    for v,r in ((.35,.162),(.66,.114)):
        p=skin.point(.49,v,.237)
        h.drum('Optical collimator',p+skin.n*.032,r,.084,h.grey,skin.n)
        h.drum('Lens seal',p+skin.n*.078,r*.84,.020,h.black,skin.n)
        h.drum('Coated optical flat',p+skin.n*.089,r*.70,.013,optical,skin.n)
    for u,v in ((.17,.20),(.81,.29),(.82,.74),(.22,.85)):
        skin.fastener(u,v,.105,.034)
    for side in (-1,1):
        h.group='Port' if side<0 else 'Starboard'
        ribs=[h.wing_station(row,side) for row in h.rib]
        a,b=ribs[3:5]
        q=[a[1],b[1],b[2],a[2]]
        skin=Skin(q if side>0 else q[::-1])
        # Fired survey-fleet stripe inset into the outermost inspection skin.
        skin.plate('Fleet colour band',[(.10,.16),(.45,.16),(.61,.81),(.26,.81)],.098,h.navy,.010)
        skin.plate('Fleet pinstripe',[(.472,.16),(.49,.16),(.65,.81),(.632,.81)],.104,h.ochre,.009)
        skin.stencil('07',.33,.43,.101,.24,h.pale)
    h.group='Hull'
