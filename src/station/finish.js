import * as THREE from 'three';
import { windowTexture, signs } from './surfaces.js';
import { envelope, envelopeTextures, panelVertex } from './envelope.js';
import { worldMaterialPort } from '../webgpu/registry.js';
import { LIT_TWICE, takenOver } from './far-lamps.js';

// The two backends share the same arithmetic. Only local declarations,
// texture sampling and built-in vector type names differ here.
const shading = /* glsl */`
  vec3 scuff = grain(uv*vec2(0.141,0.079)+vec2(uv.y,-uv.x)*0.024);
  vec3 oxide = grain(uv.yx*vec2(0.0061,-0.014)+uv*.0015);
  vec3 patina = grain(uv*vec2(0.00068,0.00133)+vec2(uv.y,-uv.x)*0.00037);
  vec3 polish = grain(uv*vec2(.516,.284)+vec2(-uv.y,uv.x)*.062);
  vec3 streaks = grain(uv*vec2(.103,.016)+patina.rr*.008);
  // Coordinates from a rotating per-vertex tangent collapse on curved
  // housings. Project in the rigid hall frame instead. Weight per pixel.
  if (coat.w < -11.5 && coat.w > -12.5 && length(eye)<85.0) {
    vec3 an = abs((toHall*vec4(normalize(norm),0.0)).xyz);
    vec3 weight3 = an*an*an*an;
    weight3 /= max(.001,weight3.x+weight3.y+weight3.z);
    vec3 chart = localPos*vec3(.69,.86,.72);
    float mip = max(0.0,log2(max(.01,length(eye)*.54)));
    vec3 grain3 = satin(chart.yz,mip)*weight3.x+satin(chart.zx,mip)*weight3.y+satin(chart.xy,mip)*weight3.z;
    float localFade = 1.0-smoothstep(53.0,85.0,length(eye));
    polish = mix(polish,grain3,localFade);
    scuff = mix(scuff,grain3.brg,localFade);
    streaks = mix(streaks,grain3.gbr,localFade);
    oxide = mix(oxide,vec3(.50),localFade);
    patina = mix(patina,vec3(.50),localFade);
  }
  float heightRows = 1.0+step(11.5,coat.w)-step(15.5,coat.w);
  vec2 labelUV = vec2(uv.x,1.0-(max(0.0,round(coat.w)-4.0)+heightRows*(1.0-uv.y))/16.0);
  vec3 legend = lettering(labelUV).rgb;
  vec3 n = normalize(norm);
  vec3 v = normalize(eye);
  vec3 gm = oxide;
  vec3 gs = streaks;
  vec3 gf = polish;
  // Work-light spill occupies the material channel on A01/B01.
  float pierSkin = step(21.5,-coat.w);
  float shellPaint = step(-.01,coat.w)*(1.0-step(.125,coat.w))+pierSkin;
  ${envelope}
  // Yards of one age: over tens of kilometres some stretches have bleached in
  // the sun and others were plated again. Too wide to tell from near by.
  if (afar > 0.0) {
    float yard = afar*.13*(sin(localPos.x*.00067+2.3*sin(localPos.z*.00029+.8))+sin(localPos.z*.00083+1.9*sin(localPos.y*.00037+localPos.x*.00021)));
    enamelRGB *= (1.0+.95*yard)*vec3(1.0+.16*yard,1.0,1.0-.16*yard);
  }
  float incidence = max(0.0,dot(n,sun));
  float facing = clamp(dot(n,v),0.0,1.0);
  // The illuminated rooms sit behind the glazed facade. Keep the two
  // projections apart at oblique angles. Mip-filter the interior and
  // fade the frame relief before the floor pitch becomes subpixel.
  vec2 pane = uv/vec2(4.2,4.8);
  vec2 footprintGlass = max(fwidth(pane),vec2(.001));
  vec2 offsetGlass = vec2(dot(v,tangentU),dot(v,cross(n,tangentU)))*(.056/max(.31,facing));
  vec2 officePlan = floorPlan(uv/vec2(12288.0,6144.0)).rg;
  float fresnel = pow(1.0-facing,4.0);
  vec3 h = normalize(v+sun);
  vec3 albedo = coat.rgb;
  vec3 glow = vec3(0.0);
  float buildup = clamp((patina.r-.5)*.1+(oxide.r-.5)*.17+(scuff.r-.5)*.33, -0.29,0.23);
  float skin = shellPaint;
  float orbital = smoothstep(1.0,12.0,max(footprintGlass.x,footprintGlass.y));
  // Estimate the footprint in metres along the face. The narrow returns
  // of the trusses catch the full sun even when nearly edge-on.
  vec3 span = fwidth(localPos);
  float unresolved = smoothstep(35.0,185.0,max(span.x,max(span.y,span.z)));
  float glancing = unresolved*(1.0-smoothstep(.08,.52,facing));
  float wear = clamp(.93+buildup*.69,0.13,1.18);
  vec2 slope = (scuff.rb-vec2(.5))*.088+(oxide.br-vec2(.5))*.051+(polish.rb-vec2(.5))*.074;
  float turned = machined;
  slope = mix(slope*(1.0-.72*orbital),enamelSlope,skin+turned);
  vec2 collectorUV = uv*vec2(.03125,.0625);
  float stripe = (uv.x+uv.y)*.46;
  float stripeFilter = smoothstep(.08,.65,fwidth(stripe));
  vec2 footprintPV = clamp(fwidth(collectorUV),vec2(.001),vec2(1.0));
  vec3 plane = normalize(n + tangentU*slope.x + cross(n,tangentU)*slope.y);
  float joint = max(0.16,1.0-length(slope)*1.34);
  float sheen = 0.26+0.74*joint;
  float gloss = max(.01,0.16+0.18*(1.0-wear)+buildup*.41);
  float burnish = clamp(scuff.g*0.45+oxide.g*0.27+patina.g*0.24,0.0,1.0);
  float eclipse = 1.0-smoothstep(.035,1.31,flux.g);
  float emitter = max(0.0,-coat.w);
  float apron = max(0.0,-coat.w-22.0);
  if(coat.w < -21.5) {
    glow = enamelRGB * vec3(1.0,0.83,0.65) * apron;
    float toolMarks = 1.0-smoothstep(28.0,215.0,length(eye));
    float abrasion = toolMarks*(.31*(polish.r-.5)+.28*(scuff.r-.5)+.17*(streaks.r-.5));
    albedo = enamelRGB*wear*(1.0+abrasion);
    gloss = (.067+.38*(1.0-topcoat)*(1.0-topcoat)+.24*scoured)*(1.0-.82*seam);
    burnish = 1.0-topcoat;
    glow *= 1.0+abrasion;
    // Reflected strip lighting on the recessed service gallery. Fall
    // off across the jamb depth rather than washing the outside wall.
    float jamb = smoothstep(44.0,46.0,abs(localPos.x))*(1.0-smoothstep(49.0,51.0,abs(localPos.x)))
      *smoothstep(3.0,6.0,localPos.z)*(1.0-smoothstep(23.0,26.0,localPos.z));
    float walkway = exp(-abs(localPos.y-1.6)*.53);
    vec3 rackNormal = (toHall*vec4(plane,0.0)).xyz;
    glow += albedo*vec3(.69,.82,.96)*jamb*(.15+.81*walkway+.29*max(0.0,rackNormal.y));
  } else if (emitter>0.5) {
    if (emitter>9.0) {
      emitter = 0.14+9.0*pow(max(0.0,cos(phase)),44.0);
    }
    glow = albedo*emitter*0.39*(1.0-farLit*${takenOver('length(eye)')});
    albedo *= 0.12;
  } else if (coat.w<0.5) {
    albedo = enamelRGB*(.92-.28*turned);
    float polishCoat = 1.0-topcoat;
    gloss = (.05+.44*polishCoat*polishCoat+.33*turned+.21*scoured)*(1.0-.75*seam);
    burnish = polishCoat;
  } else if (coat.w<1.5) {
    // Rooms merge into suites and suites into districts as they recede. A
    // lit cell stays about three pixels wide, so the city keeps its grain
    // at any range and does not shimmer.
    float extent = 3.0*max(footprintGlass.x,footprintGlass.y);
    float merge = max(0.0,log2(extent));
    float group = exp2(floor(merge));
    vec2 suite = (pane-offsetGlass)/(64.0*group);
    float mipGlass = max(0.0,log2(5.333*extent/group));
    float glazing = mix(roomsAt(suite,mipGlass),roomsAt(suite*.5,max(0.0,mipGlass-1.0)),smoothstep(.15,.85,fract(merge)));
    vec2 insetGlass = abs(fract(pane)-vec2(.5));
    vec2 revealGlass = vec2(1.0)-smoothstep(vec2(.417,.364)-footprintGlass*.5,vec2(.455,.4)+footprintGlass*.5,insetGlass);
    float transom = (1.0-revealGlass.x*revealGlass.y)*(1.0-smoothstep(.047,.45,max(footprintGlass.x,footprintGlass.y)));
    float warm = clamp(.07+.86*step(.08,albedo.r)+3.6*(officePlan.r-.83),0.0,1.0);
    vec3 light = mix(vec3(.66,1.08,1.41),vec3(1.94,1.19,.57),warm);
    float office = smoothstep(.715,.88,officePlan.r+.48*(patina.r-.5));
    float distant = smoothstep(3500.0,48000.0,length(eye));
    // Glazing groups share a recessed header and the occasional deeper
    // service floor. Integrate their edges over the pixel footprint.
    vec2 gridGlass = abs(fract(pane/vec2(8.0,6.0)+vec2(.5))-vec2(.5))*vec2(8.0,6.0);
    vec2 aaGlass = max(footprintGlass*.55,vec2(.024));
    vec2 frameGlass = (vec2(1.0)-smoothstep(vec2(.20,.47)-aaGlass,vec2(.20,.47)+aaGlass,gridGlass))
      *(vec2(1.0)-smoothstep(vec2(.30),vec2(1.3),footprintGlass));
    float header = max(frameGlass.x,frameGlass.y);
    // Offices already integrate the illuminated area of a floor in
    // the glazing mip chain. Preserve it in eclipse when a window is
    // subpixel. Vary district occupancy at a much coarser scale, without
    // drawing the grid of individual mullions a second time at distance.
    float rooms = smoothstep(.49,.85,officePlan.r+.17*(patina.r-.5));
    // Sealed domes give way to sunlight at a distance. The open decks
    // between the armoured shells are lit as public space and hold up.
    float city = step(1.2,coat.w);
    float exposure = mix(1.0-.76*distant*(1.0-city),1.16+distant*(.95+rooms*.77),eclipse);
    glow = light*(glazing*(.29+1.38*office)*exposure*(1.0+1.6*city)+city*(.012+.05*officePlan.g))
      *(1.0-transom)*(1.0-.96*header);
    albedo = mix(vec3(.007,.017,.024),vec3(.047,.06,.073)*wear,transom);
    albedo = mix(albedo,vec3(.065,.081,.099)*wear,header);
    gloss = (.29+.24*fresnel-.23*transom)*(1.0-.79*header);
  } else if (coat.w<2.5) {
    // Glazing on the collectors has narrow silver busbars. Filter out
    // the grid before the cell pitch drops below a couple of pixels.
    vec2 grid = abs(fract(collectorUV+vec2(.5))-vec2(.5));
    vec2 bar = (vec2(1.0)-smoothstep(vec2(.0),footprintPV+vec2(.021),grid))
               *min(vec2(1.0),vec2(.035)/footprintPV);
    float jointPV = max(bar.x,bar.y)*(1.0-smoothstep(.15,.55,max(footprintPV.x,footprintPV.y)));
    albedo *= (.66+.52*oxide.r)*wear;
    albedo += vec3(.12,.15,.17)*jointPV;
    gloss = .42+.21*patina.r-.23*jointPV;
  } else if (coat.w<3.5) {
    albedo *= wear*(0.04+0.96*mix(step(.47,fract(stripe)),.53,stripeFilter));
  } else {
    plane = n;
    joint = 1.0;
    gloss = 0.016;
    albedo = legend*legend;
    glow = albedo*0.26;
  }
  float sky = clamp(0.43-0.57*dot(n,up),0.0,1.0);
  // Roll off the solar glint on matte pressure shells. A kilometre-wide
  // facet should not flash like the turned metal of a docking fixture.
  float lobeScale = (1.0-.48*orbital*step(0.0,coat.w))*(1.0-.54*glancing);
  float spec = pow(max(0.0,dot(plane,h)),(152.0-57.0*burnish)*(1.0-.54*skin)*lobeScale)*gloss*4.85*lobeScale;
  // Subpixel struts contribute a broad highlight, not the peak of an
  // isolated polished face. Keep the near-field metal response unchanged.
  spec /= 1.0+skin*(.78+spec*4.6)+unresolved*(.28+spec*1.65);
  float rim = pow(max(0.0,dot(plane,h)),18.0)*0.041;
  vec3 mirror = reflect(-v,plane);
  float disc = smoothstep(0.51,0.85,dot(mirror,-up));
  vec3 planet = vec3(0.155,0.206,0.270)*(0.12+sky*0.93)*bounce;
  vec3 reflected = vec3(0.236,0.359,0.481)*(0.02+0.9*fresnel)*gloss*bounce*(0.27+disc*2.15);
  float diffuse = max(dot(plane,sun),0.0)*min(1.0,incidence*10.0);
  vec3 direct = flux*vec3(1.09,1.046,0.957)*(albedo*(diffuse*joint)+vec3((spec+rim)*sheen*min(1.0,incidence*5.0)));
  vec3 decks = flux*(.075*afar*aroundLit);
  // A lit window is far less than a pixel here. After dark they are what tells
  // of the port, as the lamps of a town do.
  float lamps = 1.0+afar*mix(2.6,.4,clamp(flux.g*2.0,0.0,1.0));
  vec3 radiance = direct*visibility + albedo*(planet*(1.0+.15*afar)+decks+vec3(0.012,0.014,0.019)) + reflected*sheen + glow*lamps;
  // At night the windows and dock lamps are the remaining broad
  // reflectors. Keep the fill directional and modulated by baked
  // occlusion. No extra light on the interior or on the solar arrays.
  if ((coat.w >= 0.0 && coat.w < 1.5) || (coat.w > -22.5 && coat.w < -21.5)) {
    float hullSky = clamp(.5-.5*dot(plane,up),0.0,1.0);
    // The planet subtends a finite disc. Above it the polished metal
    // sees dark space. Matte paint receives mostly indirect diffuse light.
    float lobe = dot(mirror,-up);
    float limb = smoothstep(.27,.57,lobe)*(1.0-smoothstep(.65,.97,lobe)*.61);
    float alloy = clamp(turned+.44*burnish+.22*(1.0-skin),0.0,1.0);
    float horizon = smoothstep(-.05,.48,dot(plane,sun));
    float cavities = smoothstep(.007,.16,max(coat.r,max(coat.g,coat.b)));
    // Broad reflection from the planetary limb on exposed metal. Use
    // baked visibility so recesses stay dark as the viewing angle moves.
    float exposedMetal = orbital*cavities*step(0.0,coat.w)*(1.0-step(.5,coat.w));
    radiance += vec3(.068,.081,.099)*exposedMetal*limb*joint*bounce
      *(.32+.68*fresnel)*(.54+.46*alloy);
    vec3 fill = mix(vec3(.022,.023,.027),vec3(.105,.118,.139),hullSky);
    float contrast = (.50+.50*cavities)*(.84+.34*horizon);
    vec3 shine = mix(vec3(.11,.127,.153),vec3(.19,.178,.152),burnish);
    vec3 environment = shine*(.19+.81*fresnel)*gloss*limb*alloy*contrast;
    radiance += eclipse*(joint*(albedo*fill*contrast+environment)
      -reflected*sheen*(.84-.35*alloy)-direct*visibility*(.34+.42*skin));
  }
  // Roll off unresolved highlights together to preserve the colour of
  // the metal. Leave broad sunlit faces and resolved markings alone.
  float peak = max(radiance.r,max(radiance.g,radiance.b));
  float excess = max(0.0,peak-.10);
  radiance *= 1.0-(.78*glancing+.17*unresolved)*excess/(.28+excess);
  float rangeFog = smoothstep(3400.0,104000.0,length(eye));
  radiance += vec3(.0045,.0067,.0105)*bounce*rangeFog;
  if (coat.w > 15.5) {
    // Ink and reflective tape share the cargo's baked irradiance. Unlike
    // the dispatch screens these should disappear into a shaded recess.
    radiance = coat.rgb*legend*legend*1.63+vec3(.025,.027,.028)*fresnel;
  } else if (coat.w > 11.5) {
    vec3 glassRay = (toHall*vec4(reflect(-v,n),0.0)).xyz;
    float canopy = exp(-abs(glassRay.y-.64)*11.0)*smoothstep(.0,.57,-glassRay.z);
    float bezel = min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y)*.55);
    radiance = legend*legend*(.72+.28*facing)*smoothstep(.0,.017,bezel);
    radiance += vec3(.085,.123,.155)*(.025+fresnel+canopy*.47);
  }
  if (coat.w < -16.5 && coat.w > -17.5) {
    radiance = coat.rgb*(.091+warning*(1.4+3.1*facing*facing));
  }
  if (coat.w < -15.5 && coat.w > -16.5) {
    float q = abs(localPos.x);
    float liftWash = (q-18.0)*.083;
    float lamp = exp(-liftWash*liftWash-(21.0-localPos.y)*.083);
    float beam = exp(-abs(q-1.6)*.18)+exp(-abs(q-44.0)*.21);
    float spill = exp(-abs(abs(localPos.y)-20.1)*.52)+exp(-abs(localPos.y)*1.6);
    vec3 wash = vec3(.104,.158,.207)*(.25+lamp*3.15)+vec3(.29,.127,.045)*(beam+spill*.76);
    float lampX = q-6.34-8.38*clamp(round((q-6.34)/8.38),0.0,4.0);
    vec3 delta = vec3(lampX,localPos.y,-2.83-localPos.z);
    float pool = warning/(1.0+dot(delta,delta)*2.8);
    radiance = coat.rgb*(wash*1.95+vec3(.042)+vec3(3.0,.76,.08)*pool)*joint*wear;
    // The form of a ram or turned bearing should read in the bay even
    // when the sun is behind it. Resolve the deck and ceiling in its bevel.
    vec3 lockNormal = (toHall*vec4(plane,0.0)).xyz;
    vec3 lockRay = (toHall*vec4(mirror,0.0)).xyz;
    float grazing = smoothstep(.16,.92,lockRay.y);
    float overhead = smoothstep(.4,.99,lockRay.y);
    float reflectedDeck = smoothstep(.49,.98,-lockRay.y);
    float satinWear = .31*(polish.r-.5)+.27*(scuff.r-.5)+.17*(streaks.r-.5);
    float steel = smoothstep(.035,.31,coat.g);
    radiance *= (.86+.48*max(0.0,lockNormal.y)+.22*abs(lockNormal.x))*(1.0+satinWear);
    radiance += vec3(.15,.193,.236)*(grazing*.33+overhead*.78+reflectedDeck*.41)
      *(.15+steel)*(.31+gloss+fresnel)*joint;
    radiance += vec3(.08,.14,.18)*lamp*burnish*sheen;
  }
  // Baked area lights and a physical aperture: project each receiver onto
  // the door plane along the true sun direction. The wing shadow follows
  // the parked craft until lift-off. Deck lights remain live throughout.
  if (coat.w < -11.5 && coat.w > -14.5) {
    float depth = -localPos.z;
    vec2 strike = localPos.xy+gateLight.xy*(depth/max(.002,gateLight.z));
    float opening = 1.0-smoothstep(-.23,.23,abs(strike.x)-flightDeck.x*50.5);
    float reveal = min(22.0-abs(strike.y),min(48.0-abs(strike.x),64.0-abs(strike.y)-abs(strike.x)));
    float shaft = smoothstep(.015,.064,gateLight.z)*smoothstep(0.0,.03,flightDeck.x)
                *opening*smoothstep(-.24,.24,reveal);
    float abrasion = clamp((polish.r-.5)*.49+(scuff.r-.50)*.54+.63*buildup,-.43,.34);
    float grit = clamp(.52+.54*wear+abrasion,.31,1.31);
    if (coat.w > -12.5) {
      float paintMix = 1.0-smoothstep(27.0,68.0,length(eye));
      grit = mix(grit,clamp(.918+.82*abrasion,.53,1.22),paintMix);
      joint = mix(joint,.94,paintMix);
    }
    float scratches = clamp(.59*polish.g+.67*scuff.g+.63*streaks.g,.0,1.0);
    radiance = coat.rgb*grit*mix(.54,1.0,joint);
    float metal = smoothstep(-11.72,-11.66,coat.w);
    float enamel = smoothstep(-11.96,-11.90,coat.w)*(1.0-metal);
    float matte = smoothstep(12.04,12.10,-coat.w)*(1.0-step(12.46,-coat.w));
    float shine = (1.0-.87*matte)*(1.0+.83*metal+.47*enamel);
    radiance += vec3(.062,.075,.082)*scratches*(.12+fresnel)*shine;
    if (matte>.5 && length(eye)<25.0) {
      // Warp and weft follow the vertical drape over the load. Filter out
      // the fine layer before its pitch becomes subpixel.
      float lod = max(0.0,log2(max(.01,length(eye)*2.8)));
      vec2 thread = vec2(localPos.x+localPos.z,localPos.y-localPos.z*.19);
      float fibre = satin(thread*vec2(4.6,.59),lod).r-.5;
      float twill = satin(thread.yx*vec2(4.9,1.5),lod).r-.5;
      float wood = step(12.30,-coat.w);
      float cloth = step(12.18,-coat.w)-wood;
      float nap = .31*fibre+cloth*(.47*fibre+.65*twill)+wood*(1.46*twill+.23*fibre);
      float dirt = (1.0-smoothstep(-21.92,-21.45,localPos.y+fibre*.19))*(.5+twill);
      float amount = 1.0-smoothstep(12.0,25.0,length(eye));
      radiance *= 1.0+amount*clamp(nap-.46*dirt,-.56,.54);
      radiance += vec3(.057,.048,.036)*amount*dirt*(.42+.26*wood);
      radiance += vec3(.043,.047,.051)*cloth*amount*fresnel*(1.0+nap);
    }
    // Analytic reflections of the two recessed ceiling banks in the
    // warehouse. Intersect the reflected view in station space, so highlights
    // travel across rolled edges and die away on the undersides of equipment.
    if (depth>181.0 && coat.w > -12.5) {
      vec3 ray = (toHall*vec4(reflect(-v,normalize(n*.82+plane*.18)),0.0)).xyz;
      float reach = max(.01,-13.225-localPos.y)/max(ray.y,.04);
      vec2 hit = localPos.xz+ray.xz*reach;
      float offX = min(abs(abs(hit.x)-3.74),abs(abs(hit.x)-10.87));
      float offY = hit.y+193.0+6.0*clamp(round((-hit.y-193.0)/6.0),0.0,3.0);
      float endY = max(abs(offY)-2.1,0.0);
      float spread = .24+reach*(.037+.069*scratches)*(1.0-.56*metal+.83*matte);
      float line = exp(-(offX*offX+endY*endY)/(spread*spread));
      float energy = smoothstep(.052,.37,ray.y)*(.053+.37*fresnel)*joint/(.89+spread*spread*.37);
      radiance += vec3(.89,.94,1.0)*line*energy*shine;
      // Broad reflection of the dark lower racks and brighter ceiling in
      // unpainted collars, hubs and the rolled edges of cases.
      float ceiling = smoothstep(-.15,.52,ray.y);
      float rack = 1.0-smoothstep(.04,.18,abs(ray.y-.035));
      float clearcoat = clamp(.64+polish.r*.67-1.42*polish.g,.1,1.0);
      radiance *= 1.0-metal*(.46-.31*ceiling);
      radiance += vec3(.035,.044,.055)*metal*ceiling*(.43+scratches)*joint;
      radiance += vec3(.041,.033,.021)*(metal+.33*enamel)*rack*joint;
      radiance += vec3(.057,.067,.078)*(ceiling+.12)*enamel*clearcoat*(.32+fresnel);
      radiance += vec3(.10,.091,.073)*polish.g*enamel;
    }
    radiance += flux*shaft*(coat.rgb*2.4+vec3(.11))*(diffuse+.44*spec);
    radiance += vec3(.044,.075,.12)*flightDeck.x*exp(-depth*.074)*(.17+.75*joint)*(.17+sky);
    if (coat.w < -12.5 && coat.w > -13.5) {
      // Reflect the ceiling fixtures in the abraded anti-slip paint.
      // tangentU is -X on the deck and the bitangent follows the launch axis.
      float store = smoothstep(182.0,187.0,depth);
      vec2 viewRay = vec2(-dot(v,tangentU),dot(v,cross(n,tangentU)));
      vec2 pos = localPos.xz;
      vec2 ceilingPoint = pos-viewRay*mix(52.184,8.775,store)/max(.015,facing);
      float x = abs(pos.x);
      float sideLane = abs(x-mix(29.4,4.35,store));
      float oil = exp(-sideLane*sideLane*.22)*.45+.32*smoothstep(23.0,49.0,x);
      float tread = abs(abs(x-6.15)-.34);
      float nose = abs(x-.22);
      float trail = exp(-tread*tread*24.0-abs(depth-103.7)*.095);
      trail += exp(-nose*nose*15.0-abs(depth-86.4)*.123);
      trail += exp(-abs(sideLane-1.18)*5.8)*.63;
      float stain = clamp(trail*(.59+abrasion+streaks.b*.5)+oil,.0,.91);
      radiance *= (.88-.6*stain+abrasion*.54)*vec3(.94,.965,1.0);
      // Scuffs are breaks in lane paint. Sample the existing scratched
      // metal scan on two scales to avoid visible polygonal "chips".
      float paint = smoothstep(.011,.086,coat.r-coat.b*.75)*smoothstep(-21.997,-21.993,localPos.y);
      float chip = smoothstep(.049,.27,polish.g+.56*scuff.g+.1*(streaks.r-.5));
      radiance *= 1.0-.71*paint*chip;
      float period = mix(24.16,6.0,store);
      float row = clamp(round((-ceilingPoint.y-mix(22.9,193.0,store))/period),0.0,mix(6.0,3.0,store));
      float longitudinal = ceilingPoint.y+mix(22.9,193.0,store)+period*row;
      float across = abs(ceilingPoint.x)-mix(15.9,3.74,store);
      float edge = abs(ceilingPoint.x)-mix(39.9,10.87,store);
      float strip = min(abs(across),abs(edge));
      float smear = mix(1.0,.24,store)*(1.43+3.46*fresnel+2.8*scratches+2.0*abs(abrasion));
      float longEdge = max(.0,abs(longitudinal)-mix(8.9,2.1,store));
      float lobe = exp(-(.83*strip*strip+.33*longEdge*longEdge)/(smear*smear));
      float broken = clamp(.61+abrasion*1.43+.75*scratches-.62*stain,.04,1.19);
      float intense = mix(1.0,.52,step(1.9,abs(row-3.0))*(1.0-store));
      float glossFloor = (.13+.43*fresnel)*broken*joint*joint;
      radiance += vec3(.77,.91,1.0)*glossFloor*lobe*intense;
      // Blue spill through the pressure lock is strongest at grazing angles.
      radiance += vec3(.074,.115,.16)*flightDeck.x*exp(-depth*.016)*glossFloor*3.0;
      vec2 footprint = vec2(localPos.x,localPos.z-flightDeck.y);
      float weight = exp(-flightDeck.z*.115);
      vec2 uvDeck = footprint/64.0+vec2(.5);
      float blur = .22+flightDeck.z*.215;
      float hull = pad(uvDeck,blur).r;
      float keyShade = pad(uvDeck-vec2(.557,.36)*(flightDeck.z/64.0),blur).g;
      float fillShade = pad(uvDeck-vec2(-.44,.47)*(flightDeck.z/64.0),blur).b;
      vec2 tyre = vec2(abs(footprint.x)-6.15,footprint.y+9.7);
      float gear = min(dot(tyre,tyre),dot(footprint-vec2(0.0,7.6),footprint-vec2(0.0,7.6)));
      float occlusion = .33*hull+.41*keyShade+.19*fillShade;
      radiance *= (1.0-weight*occlusion)*(1.0-.88*weight*exp(-gear*.65));
      float pool = abs(localPos.x)-18.6;
      float poolZ = abs(depth-94.0)-29.4;
      float halo = 1.0/(1.0+pool*pool*2.0+poolZ*poolZ*.5);
      radiance += vec3(.28,.29,.24)*halo;
      radiance += vec3(.054,.086,.117)*pow(fresnel,.75)*burnish;
      // Same four lanes as tools/blender/tianque/freight.py. Clamp to
      // the empty border within each lane, including across the centreline.
      float lane = step(0.0,pos.x);
      vec2 aisleUV = vec2(clamp((x-5.0)*24.0,.5,255.5)+256.0*lane,
        clamp((217.0-depth)*24.0,.5,767.5));
      vec2 apronUV = vec2(clamp((157.0-depth)*6.0,.5,511.5),
        768.0+128.0*lane+clamp((x-33.0)*6.0,.5,127.5));
      radiance *= 1.0-cargoShadow(mix(apronUV,aisleUV,step(180.0,depth))/vec2(512.0,1024.0));
    }
    if (coat.w < -13.5) {
      float lens = 1.0-smoothstep(-21.99,-21.96,localPos.y);
      radiance=coat.rgb*2.4*(1.0-lens*(.14+.66*scratches+.22*(polish.r-.5)));
    }
  }
`;

// Kilometres off a pixel holds whole streets of the port. What is left there of
// soot black and chalk is the grey and the white that a camera would see beside
// sunlit cloud; near by every plate keeps the paint it was given.
const farPaint = /* glsl */`
  float afar = smoothstep(11.0,15.5,log2(max(1.0,length(eye))));
  if (afar > 0.0 && (abs(kind) < 0.5 || kind < -21.5)) {
    float paintWas = dot(coat.rgb,vec3(.2126,.7152,.0722));
    float paintNow = exp2(mix(log2(paintWas+.004),log2(.32),.45*afar))*(1.0+.12*afar);
    vec3 paintFar = coat.rgb*min(1.0,paintNow/max(paintWas,.0001))+vec3(1.0,.985,1.02)*max(0.0,paintNow-paintWas);
    coat = vec4(paintFar*mix(vec3(1.0),vec3(1.025,.985,.995),afar),coat.w);
  }
`;

const layout = [['sun','vec3f'],['flux','vec3f'],['up','vec3f'],['phase','f32'],['bounce','f32'],
  ['lightView','mat4x4f'],['farTile','vec4f'],['nearTile','vec4f'],['flightDeck','vec3f'],['gateLight','vec3f'],
  ['warning','f32'],['layerCoverage','f32'],['shadowWeight','f32'],['shellWeight','f32'],['toHall','mat4x4f'],['midTile','vec4f'],
  ['seamDetail','f32']];

// Separable biweight PCF. Smoothly admit an outer ring of taps only
// on oblique receivers. Reuse the central comparisons in both kernels.
function shadowTaps(outer) {
  const sums=[];
  const weight=(axis,i)=>i===-2 ? 'rim'+axis+'.x' : i===3 ? 'rim'+axis+'.y' : 'w'+axis+'['+(i+1)+']';
  for (let y=-2;y<=3;y++) {
    const row=[];
    for (let x=-2;x<=3;x++) {
      if ((x===-2 || x===3 || y===-2 || y===3)!==outer) continue;
      const offset='vec2('+x+'.0,'+y+'.0)';
      row.push(weight('x',x)+'*sunlight(lo+'+offset+'/tile.w,level,tile.w,z+dot(dz,'+offset+'-st))');
    }
    if (row.length) sums.push(weight('y',y)+'*('+row.join('+')+')');
  }
  return sums.join('+\n    ');
}

const sampleTile = /* glsl */`
  vec4 tile = mix(nearTile,midTile,step(0.5,level));
  tile = mix(tile,farTile,step(1.5,level));
  float texel = 2.0*tile.z/tile.w;
  vec3 faceNormal = normalize(lightNorm);
  vec3 receiver = lightPos + faceNormal*texel*(.49+.45*(1.0-abs(faceNormal.z)));
  vec2 p = (receiver.xy-tile.xy)/texel + vec2(tile.w*0.5-0.5);
  vec2 st = fract(p);
  vec2 lo = (floor(p)+vec2(0.5))/tile.w;
  float z = 0.5-(receiver.z+0.23*texel)*0.00001;
  // Compare each tap against the receiver plane at that texel.
  vec2 dz = faceNormal.xy*(texel*.00001/max(.045,faceNormal.z));
  vec4 dx = vec4(-1.0,0.0,1.0,2.0)-vec4(st.x);
  vec4 dy = vec4(-1.0,0.0,1.0,2.0)-vec4(st.y);
  float radius = 2.0+softness;
  float falloff = 1.0/(radius*radius);
  vec4 wx = vec4(1.0)-falloff*dx*dx;
  vec4 wy = vec4(1.0)-falloff*dy*dy;
  float sumX = dot(wx,wx);
  float sumY = dot(wy,wy);
  wx *= wx;
  wy *= wy;
  float total = ${shadowTaps(false)};
  if (softness>0.0) {
    vec2 edgeX = vec2(-2.0,3.0)-vec2(st.x);
    vec2 edgeY = vec2(-2.0,3.0)-vec2(st.y);
    vec2 rimx = max(vec2(0.0),vec2(1.0)-falloff*edgeX*edgeX);
    vec2 rimy = max(vec2(0.0),vec2(1.0)-falloff*edgeY*edgeY);
    sumX += dot(rimx,rimx);
    sumY += dot(rimy,rimy);
    rimx *= rimx;
    rimy *= rimy;
    total += ${shadowTaps(true)};
  }
  return total/(sumX*sumY);
`;
// The sun is half a degree wide. The edge of a shadow that falls from one ring
// on another, twenty kilometres on, is two hundred metres soft; cut sharp it
// belongs to a model on a table. First look for what stands far off toward the
// sun, then open the filter by its distance. Relief close by stays crisp, and a
// place with nothing far off before the sun (-1) keeps the shadow it has. Also
// tells whether the space in front of the surface is in the sun: walls turned
// away from it get their light from the decks about them.
const disc = (count,radius) => Array.from({length:count},(_,i)=>{
  const r=radius*Math.sqrt((i+.5)/count), a=i*2.399963;
  return 'vec2('+(r*Math.cos(a)).toFixed(4)+','+(r*Math.sin(a)).toFixed(4)+')';
});
const REACH=11, SEARCH=10, STANDS_OFF=400, SUN=.0056;   // texels, metres, half the width of the pair of suns
const wideSun = /* glsl */`
  vec4 tile = mix(midTile,farTile,step(1.5,level));
  float texel = 2.0*tile.z/tile.w;
  vec3 faceNormal = normalize(lightNorm);
  vec3 receiver = lightPos + faceNormal*texel*(.49+.45*(1.0-abs(faceNormal.z)));
  vec2 at = (receiver.xy-tile.xy)/(2.0*tile.z)+vec2(.5);
  float z = 0.5-(receiver.z+0.23*texel)*0.00001;
  vec2 dz = faceNormal.xy*(texel*.00001/max(.12,abs(faceNormal.z)));
  vec3 open = lightPos + faceNormal*190.0;
  vec2 openAt = (open.xy-tile.xy)/(2.0*tile.z)+vec2(.5);
  float openZ = 0.5-open.z*0.00001;
  float around = 0.0;
  ${[[-2.5,-1],[1,-2.5],[2.5,1],[-1,2.5]].map(([x,y])=>`around += .25*step(openZ,sunDepth(openAt+vec2(${x.toFixed(1)},${y.toFixed(1)})/tile.w,level));`).join('\n  ')}
  if (faceNormal.z <= 0.0) { return vec2(-1.0,around); }
  float gap = 0.0;
  float distant = 0.0;
  float found = 0.0;
  float light = 0.0;
  ${disc(SEARCH,REACH).map(o=>`gap = z+dot(dz,${o})-sunDepth(at+${o}/tile.w,level);
  light = step(${(STANDS_OFF*1e-5).toFixed(5)},gap);
  distant += light*gap;
  found += light;`).join('\n  ')}
  if (found < 0.5) { return vec2(-1.0,around); }
  if (found > ${SEARCH-.5}) { return vec2(0.0,around); }
  float relief = 0.0;
  ${[-1,0,1].flatMap(y=>[-1,0,1].map(x=>[x,y])).map(([x,y])=>`gap = z+dot(dz,vec2(${x}.0,${y}.0))-sunDepth(at+vec2(${x}.0,${y}.0)/tile.w,level);
  relief += (1.0-step(0.0,gap)+step(${(STANDS_OFF*1e-5).toFixed(5)},gap))*${((2-Math.abs(x))*(2-Math.abs(y))/16).toFixed(4)};`).join('\n  ')}
  float spread = clamp(distant/found*100000.0*${SUN}/texel,1.0,${REACH}.0);
  light = 0.0;
  ${disc(16,1).map(o=>`light += 1.0-step(${(STANDS_OFF*1e-5).toFixed(5)},z+dot(dz,${o})*spread-sunDepth(at+${o}*spread/tile.w,level));`).join('\n  ')}
  return vec2(light*.0625*relief,around);
`;
const shadowFilter = /* glsl */`
  float visibility = 1.0;
  if (shellWeight > 0.0 && lightNorm.z > 0.0) {
    visibility = mix(1.0,filterSun(lightPos,lightNorm,1.0,0.0),shellWeight);
    if (farTile.w > 0.0) {
      visibility = mix(visibility,filterSun(lightPos,lightNorm,2.0,0.0),shadowWeight);
    }
  } else if (farTile.w > 0.0 && lightNorm.z > 0.0) {
    float face = abs(dot(normalize(norm),normalize(eye)));
    float oblique = min(face,lightNorm.z);
    float soften = 1.0-smoothstep(.21,.67,oblique);
    vec2 fine = abs(lightPos.xy-nearTile.xy)/nearTile.z;
    vec2 city = abs(lightPos.xy-midTile.xy)/midTile.z;
    float first = smoothstep(0.76,0.98,max(fine.x,fine.y));
    float second = smoothstep(0.76,0.98,max(city.x,city.y));
    if (first < 1.0) { visibility = filterSun(lightPos,lightNorm,0.0,soften); }
    if (first > 0.0 && second < 1.0) {
      visibility = mix(visibility,filterSun(lightPos,lightNorm,1.0,0.0),first);
    }
    if (second > 0.0) {
      visibility = mix(visibility,filterSun(lightPos,lightNorm,2.0,0.0),second);
    }
    visibility = mix(1.0,visibility,shadowWeight);
  }
  float aroundLit = 1.0;
  if (afar > 0.0 && farTile.w+shellWeight > 0.0) {
    float level = 1.0+step(.5,farTile.w);
    float share = mix(shellWeight,shadowWeight,level-1.0);
    vec2 wide = wideSun(lightPos,lightNorm,level);
    if (wide.x >= 0.0) { visibility = mix(visibility,mix(1.0,wide.x,share),afar); }
    aroundLit = mix(1.0,wide.y,share);
  }
`;

const mathWGSL = code => code.replace(/\b(float|vec[234]) (\w+) =/g,'var $2 =').replace(/\b(vec[234])\(/g,'$1f(');
const wgsl = /* wgsl */`
struct Finish {
  ${layout.map(([key,t]) => key+': '+t+',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: Finish;
@group(2) @binding(1) var hull: texture_2d<f32>;
@group(2) @binding(2) var hullSampler: sampler;
@group(2) @binding(3) var signs: texture_2d<f32>;
@group(2) @binding(4) var signsSampler: sampler;
@group(2) @binding(5) var farSun: texture_depth_2d;
@group(2) @binding(6) var nearSun: texture_depth_2d;
@group(2) @binding(12) var midSun: texture_depth_2d;
@group(2) @binding(7) var finishTex: texture_2d<f32>;
@group(2) @binding(8) var finishSampler: sampler;
@group(2) @binding(9) var shadeTex: texture_2d<f32>;
@group(2) @binding(10) var shadeSampler: sampler;
@group(2) @binding(11) var freightShade: texture_2d<f32>;
@group(2) @binding(13) var enamelTex: texture_2d<f32>;
fn rolled(st:vec2f) -> vec3f { return textureSample(enamelTex,hullSampler,st).rgb; }
fn cargoShadow(st:vec2f) -> f32 { return textureSampleLevel(freightShade,shadeSampler,st,0.0).r; }
fn pad(st:vec2f,lod:f32) -> vec3f { return textureSampleLevel(shadeTex,shadeSampler,st,lod).rgb; }
fn grain(st:vec2f) -> vec3f { return textureSample(finishTex,finishSampler,st).rgb; }
fn satin(st:vec2f,lod:f32) -> vec3f { return textureSampleLevel(finishTex,finishSampler,st,lod).rgb; }
fn sunlight(uv: vec2f,edge: f32,res: f32,z: f32) -> f32 {
  let pixel = vec2i(uv*res);
  if (edge < 0.5) { return step(z,textureLoad(nearSun,pixel,0)); }
  if (edge < 1.5) { return step(z,textureLoad(midSun,pixel,0)); }
  return step(z,textureLoad(farSun,pixel,0));
}
fn sunDepth(uv: vec2f,edge: f32) -> f32 {
  if (edge < 1.5) { return textureLoad(midSun,vec2i(clamp(uv,vec2f(0.0),vec2f(.99999))*U.midTile.w),0); }
  return textureLoad(farSun,vec2i(clamp(uv,vec2f(0.0),vec2f(.99999))*U.farTile.w),0);
}
fn wideSun(lightPos: vec3f,lightNorm: vec3f,level: f32) -> vec2f {
  let midTile = U.midTile;
  let farTile = U.farTile;
  ${mathWGSL(wideSun)}
}
fn filterSun(lightPos: vec3f,lightNorm: vec3f,level: f32,softness: f32) -> f32 {
  let nearTile = U.nearTile;
  let midTile = U.midTile;
  let farTile = U.farTile;
  ${mathWGSL(sampleTile)}
}
fn floorPlan(uv: vec2f) -> vec4f { return textureSample(hull,hullSampler,uv); }
fn roomsAt(uv:vec2f,lod:f32) -> f32 { return textureSampleLevel(hull,hullSampler,uv,lod).a; }
fn lettering(uv: vec2f) -> vec4f { return textureSample(signs,signsSampler,uv); }
struct Out {
  @builtin(position) position: vec4f,
  @location(0) eye: vec3f,
  @location(1) norm: vec3f,
  @location(2) uv: vec2f,
  @location(3) coat: vec4f,
  @location(4) lightPos: vec3f,
  @location(5) lightNorm: vec3f,
  @location(6) tangentU: vec3f,
  @location(7) localPos: vec3f,
  @location(8) @interpolate(flat) coverage: f32,
  @location(9) panel: vec3f,
  @location(10) @interpolate(flat) kind: f32,
}
fn placed(pos:vec3f,n:vec3f,uv:vec2f,coat:vec4f,tangent:vec4f) -> Out {
  var out: Out;
  out.position = frame.projectionMatrix * (object.modelViewMatrix*vec4f(pos,1.0));
  out.eye = frame.cameraPosition - (object.modelMatrix*vec4f(pos,1.0)).xyz;
  out.norm = (object.modelMatrix*vec4f(n,0.0)).xyz;
  out.uv = uv;
  out.localPos = pos;
  out.coverage = U.layerCoverage;
  out.coat = coat;
  out.kind = coat.w;
  out.lightPos = (U.lightView * object.modelMatrix * vec4f(pos,1.0)).xyz;
  out.lightNorm = (U.lightView * vec4f(out.norm,0.0)).xyz;
  out.tangentU = (object.modelMatrix*vec4f(tangent.xyz,0.0)).xyz;
  let axisW = tangent.w;
  ${mathWGSL(panelVertex)}
  out.panel = chart;
  return out;
}
@vertex fn vs(@location(0) pos: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
              @location(3) coat: vec4f, @location(4) tangent: vec4f) -> Out {
  return placed(pos,n,uv,coat,tangent);
}
@vertex fn district(@location(0) pos: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
                    @location(3) coat: vec4f, @location(4) tangent: vec4f,
                    @location(5) mx:vec4f,@location(6) my:vec4f,@location(7) mz:vec4f,@location(8) mt:vec4f) -> Out {
  let m=mat3x3f(mx.xyz,my.xyz,mz.xyz);
  let factors=vec3f(dot(mx.xyz,mx.xyz),dot(my.xyz,my.xyz),dot(mz.xyz,mz.xyz));
  // Charts start on a whole pane, so floors keep their windows.
  let shift=select(floor(mt.xz/vec2f(4.2,4.8)),floor(my.w*vec2f(977.0,353.0)),my.w>0.0)*vec2f(4.2,4.8);
  let st=select(uv*vec2f(length(m*tangent.xyz),length(m*cross(n,tangent.xyz)))+shift,uv,coat.w>3.5);
  var paint=coat;
  if (coat.w<-21.5 || abs(coat.w)<.5) {
    let warm=.13*smoothstep(.4,.9,mx.w);
    paint=vec4f(coat.rgb*(1.0+mx.w)*vec3f(1.0+warm,1.0,1.0-warm),coat.w-select(0.0,mz.w,coat.w<-21.5));
  }
  var out = placed(m*pos+mt.xyz,normalize(m*(n/factors)),st,paint,vec4f(normalize(m*tangent.xyz),tangent.w));
  out.coverage *= mt.w;
  return out;
}
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let eye = i.eye;
  let norm = i.norm;
  let uv = i.uv;
  // Work light is stored below the material number. A sample past the edge of
  // a sheet must not extrapolate it into some other material.
  // (far-lamps.js: a lamp that has a point of light far off is numbered lower still)
  let farLit = step(i.kind,-${LIT_TWICE}.0);
  let kind = i.kind+${LIT_TWICE}.0*farLit;
  var coat = vec4f(i.coat.rgb,select(i.coat.w+${LIT_TWICE}.0*farLit,clamp(i.coat.w,-28.0,-22.0),kind < -21.5));
  let sun = U.sun;
  let flux = U.flux;
  let phase = U.phase;
  let warning = U.warning;
  let shadowWeight = U.shadowWeight;
  let shellWeight = U.shellWeight;
  let toHall = U.toHall;
  let up = U.up;
  let bounce = U.bounce;
  let lightPos = i.lightPos;
  let lightNorm = i.lightNorm;
  let farTile = U.farTile;
  let nearTile = U.nearTile;
  let midTile = U.midTile;
  let tangentU = i.tangentU;
  let localPos = i.localPos;
  let flightDeck = U.flightDeck;
  let gateLight = U.gateLight;
  let seamDetail = U.seamDetail;
  let panel = i.panel;
  ${mathWGSL(farPaint)}
  ${mathWGSL(shadowFilter)}
  ${mathWGSL(shading)}
  return vec4f(radiance,i.coverage);
}`;

const vary = 'varying vec3 eye, norm, lightPos, lightNorm, tangentU, localPos, panel; varying vec2 st; varying vec4 vCoat; flat varying float number;';
const port = worldMaterialPort((material) => {
  material.userData.wgslWorld = {
    code: wgsl, layout, uniforms: material.uniforms, instanceVertex:'district',
    attributes: [['position'],['normal'],['uv'],['aCoat'],['aAxis','vec4f']],
    textures: [{binding: 1, uniform: 'hull', sampler: {binding: 2}},
      {binding: 3, uniform: 'signs', sampler: {binding: 4}},
      {binding: 5, uniform: 'farSun', sampleType: 'depth'},
      {binding: 6, uniform: 'nearSun', sampleType: 'depth'},
      {binding: 7, uniform: 'finishTex', sampler: {binding: 8}},
      {binding: 9, uniform: 'shadeTex', sampler: {binding: 10}},
      {binding: 11, uniform: 'freightShade'},
      {binding: 12, uniform: 'midSun', sampleType: 'depth'},
      {binding: 13, uniform: 'enamelTex'}],
    // At spawn this mesh surrounds the eye. A deferred first draw would
    // show the parked ship suspended in front of the planet for one frame.
    phase: 'opaque', castShadow: false, firstDrawRequired:true,
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
  };
  return material;
}, { bindingScope: 'pass' });

// Share the shell's lighting, shadow bindings and textures. Only the
// coverage of the secondary structure differs during orbital approach.
export function trimFinish(shell) {
  const trim = port(new THREE.ShaderMaterial({
    name: 'Tianque / orbital fittings',
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.One, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: { ...shell.uniforms, layerCoverage: { value: 1 } },
    vertexShader: shell.vertexShader, fragmentShader: shell.fragmentShader,
  }));
  // Blend over the shell, still writing opaque depth and motion for the
  // foremost fitting. Noise-based coverage sparkles under optical zoom.
  trim.userData.wgslWorld.state.blend = 'alpha';
  shell.addEventListener('dispose', () => trim.dispose());
  return trim;
}

export function stationFinish(plan,images) {
  const hull = windowTexture(), markings = signs(plan);
  const { enamel, grain } = envelopeTextures(images);
  const shadow = new THREE.TextureLoader().load('/assets/station/pad-shadow.png');
  shadow.flipY = false;
  const freight=new THREE.DataTexture(new Uint8Array(512*1024),512,1024,THREE.RedFormat);
  freight.minFilter=freight.magFilter=THREE.LinearFilter;
  freight.needsUpdate=true;
  const mat = new THREE.ShaderMaterial({
    name: 'Tianque / orbital cladding',
    uniforms: {
      hull: { value: hull }, signs: { value: markings }, finishTex: { value: grain }, sun: { value: new THREE.Vector3() },
      enamelTex: { value: enamel }, seamDetail: { value: 1 },
      up: { value: new THREE.Vector3() }, flux: { value: new THREE.Vector3() },
      flightDeck: { value: new THREE.Vector3() }, gateLight:{ value:new THREE.Vector3() }, shadeTex:{value:shadow},
      freightShade:{ value:freight },
      bounce: { value: 1 }, phase: { value: 0 },
      layerCoverage: { value: 1 }, shadowWeight: { value: 1 }, shellWeight: { value: 0 },
      warning: { value: 0 }, toHall: { value: new THREE.Matrix4() },
      lightView: { value: new THREE.Matrix4() },
      farTile: { value: new THREE.Vector4(0,0,0,0) }, nearTile: { value: new THREE.Vector4() },
      midTile: { value: new THREE.Vector4() },
      farSun: { value: null }, nearSun: { value: null }, midSun: { value: null },
    },
    vertexShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 aCoat;
      attribute vec4 aAxis;
      uniform mat4 lightView;
      uniform float layerCoverage;
      varying float coverage;
      ${vary}
      void main() {
        vec3 p=position, n=normal, t=aAxis.xyz;
        float axisW = aAxis.w;
        ${panelVertex}
        panel = chart;
        st=uv;
        localPos=position;
        coverage=layerCoverage;
        vec4 coat=aCoat;
        #ifdef USE_INSTANCING
          coverage*=instanceMatrix[3].w;
          mat3 m=mat3(instanceMatrix);
          p=m*position+instanceMatrix[3].xyz;
          localPos=p;
          n=normalize(m*(normal/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]))));
          t=normalize(m*aAxis.xyz);
          float ident=instanceMatrix[1].w, shade=instanceMatrix[0].w;
          vec2 shift=(ident>0.0 ? floor(ident*vec2(977.0,353.0)) : floor(instanceMatrix[3].xz/vec2(4.2,4.8)))*vec2(4.2,4.8);
          if (aCoat.w<3.5) st=uv*vec2(length(m*aAxis.xyz),length(m*cross(normal,aAxis.xyz)))+shift;
          if (aCoat.w<-21.5 || abs(aCoat.w)<.5) {
            float warm=.13*smoothstep(.4,.9,shade);
            coat.rgb*=(1.0+shade)*vec3(1.0+warm,1.0,1.0-warm);
            if (aCoat.w<-21.5) coat.w-=instanceMatrix[2].w;
          }
        #endif
        vCoat=coat;
        number=coat.w;
        eye = cameraPosition - (modelMatrix*vec4(p,1.0)).xyz;
        norm = mat3(modelMatrix)*n;
        lightPos = (lightView*modelMatrix*vec4(p,1.0)).xyz;
        lightNorm = mat3(lightView)*norm;
        tangentU = mat3(modelMatrix)*t;
        gl_Position = projectionMatrix*(modelViewMatrix*vec4(p,1.0));
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D hull, signs, finishTex, shadeTex, freightShade, enamelTex;
      vec3 rolled(vec2 st) { return texture2D(enamelTex,st).rgb; }
      float cargoShadow(vec2 st) { return textureLod(freightShade,st,0.0).r; }
      vec3 pad(vec2 st,float lod) { return textureLod(shadeTex,st,lod).rgb; }
      vec3 grain(vec2 st) { return texture2D(finishTex,st).rgb; }
      vec3 satin(vec2 st,float lod) { return textureLod(finishTex,st,lod).rgb; }
      uniform highp sampler2D farSun, nearSun, midSun;
      uniform vec4 farTile, nearTile, midTile;
      uniform vec3 sun, flux, up, flightDeck, gateLight;
      uniform float phase, bounce, warning, shadowWeight, shellWeight, seamDetail;
      uniform mat4 toHall;
      varying float coverage;
      ${vary}
      vec4 floorPlan(vec2 p) { return texture2D(hull,p); }
      float roomsAt(vec2 p,float lod) { return textureLod(hull,p,lod).a; }
      vec4 lettering(vec2 p) { return texture2D(signs,p); }
      float sunlight(vec2 p,float edge,float res,float z) {
        return step(z,edge<0.5 ? texture2D(nearSun,p).r : edge<1.5 ? texture2D(midSun,p).r : texture2D(farSun,p).r);
      }
      float sunDepth(vec2 p,float edge) { return edge<1.5 ? texture2D(midSun,p).r : texture2D(farSun,p).r; }
      vec2 wideSun(vec3 lightPos, vec3 lightNorm, float level) {
        ${wideSun}
      }
      float filterSun(vec3 lightPos, vec3 lightNorm, float level, float softness) {
        ${sampleTile}
      }
      void main() {
        #include <logdepthbuf_fragment>
        vec2 uv = st;
        float farLit = step(number,-${LIT_TWICE}.0), kind = number+${LIT_TWICE}.0*farLit;
        vec4 coat = vec4(vCoat.rgb,kind<-21.5 ? clamp(vCoat.w,-28.0,-22.0) : vCoat.w+${LIT_TWICE}.0*farLit);
        ${farPaint}
        ${shadowFilter}
        ${shading}
        gl_FragColor = vec4(radiance,coverage);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  mat.addEventListener('dispose', () => {
    hull.dispose(); markings.dispose(); grain.dispose(); shadow.dispose(); freight.dispose(); enamel.dispose();
  });
  return port(mat);
}
