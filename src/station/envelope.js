import { loadImage } from '../binary-asset.js';
// Physical surface shared by the station exteriors. The geometry owns every
// structural break. These two scans contain no joints, markings or fittings.
import * as THREE from 'three';

export function loadEnvelope(options) {
  return Promise.all([
    loadImage('/assets/station/enamel.jpg', options),
    loadImage('/assets/halcyon/surfacing/finish-grain.jpg', options),
  ]);
}

export function envelopeTextures([finish, grain]) {
  const wrap = (source, mode) => {
    const texture = new THREE.Texture(source);
    texture.wrapS = texture.wrapT = mode;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
  };
  return {
    enamel: wrap(finish, THREE.RepeatWrapping),
    grain: wrap(grain, THREE.MirroredRepeatWrapping),
  };
}

// Decode before interpolation: xy runs 0..1 over a rectangular sheet,
// z is -1 for covers, +1 for covers and long runs, +2 for long runs only.
// Ignore the implicit w=1 of three-component interior tangents.
export const panelVertex = /* glsl */`
  float tag = round(axisW*127.0);
  float corner = max(0.0,abs(tag)-1.0);
  vec3 chart = vec3(fract(corner*0.5)*2.0,floor(corner*0.5),
                    (sign(tag)+step(4.5,tag))*(1.0-step(5.5,abs(tag))));
`;

// Shared GLSL/WGSL arithmetic. uv is measured in metres; never scale it
// according to the host building. Broad weathering uses a continuous field
// in object space so a turn of the hull doesn't reset the paint to a new lot.
export const envelope = /* glsl */`
  vec2 coverageM = max(fwidth(uv),vec2(0.0005));
  float meter = max(coverageM.x,coverageM.y);
  vec2 sheetM = coverageM/max(fwidth(panel.xy),vec2(0.0000001));
  float rectangular = 1.0-step(0.5,abs(abs(panel.z)-1.0));
  vec2 millUV = vec2(localPos.x+0.38*localPos.z,localPos.y-0.71*localPos.z);
  vec3 climate = rolled(millUV*vec2(0.00017,0.00022)+millUV.yx*vec2(0.000071,-0.000047)+vec2(0.37,0.29));
  // Shear the rolling passes along the grain. At kilometre range suppress
  // the repeated short axis even when anisotropic filtering retains it.
  vec3 bloomCoat = rolled(uv*vec2(0.00049,0.0026)+uv.yx*vec2(0.00068,-0.000044)+vec2(0.17,0.48));
  // Two rolling directions with different repeat distances. Blend in broad
  // patches; adjacent runs should not leave a textile pattern on a bare wall.
  vec3 rollerA = rolled(uv*vec2(0.0061,0.037)+vec2(-uv.y,uv.x)*0.0031);
  vec3 rollerB = rolled(uv*vec2(0.013,0.019)+vec2(uv.y,-uv.x)*0.0083);
  vec3 roller = mix(rollerA,rollerB,smoothstep(0.24,0.74,gm.r+0.32*(bloomCoat.b-0.5)));
  // Only the pore scale uses this short repeat. Skew it off the panel
  // axes and let its contribution to gloss vanish with the pore normals.
  vec3 tooth = rolled(uv*vec2(0.49,0.33)+vec2(-uv.y,uv.x)*0.118);
  float passFade = 1.0-smoothstep(0.9,8.0,meter);
  float washFade = 1.0-smoothstep(6.0,45.0,meter);
  float machined = step(0.125,coat.w)*(1.0-step(0.375,coat.w));
  float fine = 1.0-smoothstep(0.027,0.24,meter);
  float pores = 1.0-smoothstep(0.006,0.08,meter);
  float exposureCoat = 0.34*(climate.b-0.51)+0.24*(bloomCoat.b-0.51)*washFade;
  float passMarks = (roller.b-0.51)*passFade;
  float grainTone = ((gs.r-0.5)*0.21+(gm.r-0.5)*0.17)*passFade;
  float hazeCoat = clamp(exposureCoat+passMarks*0.24+grainTone,-0.29,0.23);
  float scoured = smoothstep(0.37,0.84,gf.g+0.46*passMarks)*fine;
  float topcoat = clamp(0.395-0.12*machined+hazeCoat*0.55+passMarks*0.34
                +0.27*(tooth.b-0.51)*pores-0.125*scoured,0.23,0.74);
  vec3 enamelRGB = coat.rgb*mix(vec3(0.81,0.94,1.08),vec3(1.036,1.028,0.94),
                    smoothstep(-0.16,0.19,exposureCoat))*(1.0+hazeCoat);
  vec2 enamelSlope = (climate.rg-vec2(0.506,0.510))*0.095
                   +(bloomCoat.rg-vec2(0.506,0.510))*0.14*washFade
                   +(roller.rg-vec2(0.506,0.510))*0.32*passFade
                   +(tooth.rg-vec2(0.506,0.510))*pores*(0.62+machined*0.41);
  float seam = 0.0;
  // The actual exposed edge weathers even with all optional cuts off.
  vec2 borderM = min(panel.xy,vec2(1.0)-panel.xy)*sheetM;
  float rimDistance = max(0.0,min(borderM.x,borderM.y));
  float rimWear = rectangular*shellPaint*passFade*exp(-rimDistance*1.6);
  float rubbed = rimWear*smoothstep(0.27,0.75,gs.r+0.37*(gf.r-0.5));
  enamelRGB *= 1.0-0.23*rimWear+0.39*rubbed;
  topcoat += 0.13*rimWear-0.24*rubbed;
  scoured = max(scoured,rubbed*fine);
  // Longitudinal expansion seals between banks of sheets. A single cut
  // steps around the joint and ends in a scarf; no lattice of cross cuts.
  // Filter the narrow reveal in its own direction, then the whole run.
  float cuts = seamDetail*shellPaint;
  vec2 runCenter = vec2(0.0);
  vec2 runExtent = vec2(-10.0);
  if (cuts > 0.0 && panel.z > 0.5 && meter < 6.0) {
    float band = floor(uv.y/41.7);
    float stagger = fract(band*0.75487766+0.17);
    float runway = 89.0+stagger*117.0;
    float run = uv.x/runway+stagger*3.1;
    vec2 batch = fract(vec2(floor(run),band)*vec2(0.1031,0.11369)+vec2(0.15,0.59));
    batch += vec2(dot(batch,batch.yx+vec2(19.19)));
    vec2 rollID = fract((batch+batch.yx)*batch);
    float along = (fract(run)-0.5)*runway;
    // At a run boundary pixels on opposite sides evaluate different seals.
    // Leave room for the entire widest cover (8.3 m) and its clearance.
    float reach = min(runway*(0.17+0.28*rollID.y),runway*0.5-10.5);
    float knee = along+(rollID.x-0.5)*reach;
    float rise = 0.73+rollID.y*3.32;
    float lineM = uv.y-41.7*band-7.5-20.0*rollID.x-clamp(knee,0.0,rise);
    float incline = step(0.0,knee)*(1.0-step(rise,knee));
    float blur = max(0.004,(coverageM.y+incline*coverageM.x)*0.54);
    float amount = cuts*(1.0-smoothstep(1.25,6.0,meter))
                 *(1.0-smoothstep(reach-3.0,reach,abs(along)))*smoothstep(0.08,0.32,rollID.y);
    float jointM = abs(lineM);
    runCenter = vec2(along,lineM+clamp(knee,0.0,rise)-0.5*rise);
    runExtent = vec2(reach,rise*0.5);
    float cutM = mix(0.038,0.117,rollID.x);
    float bed = amount*(1.0-smoothstep(cutM-blur,cutM+blur,jointM))*min(1.0,cutM/blur);
    float ridge = amount*(1.0-smoothstep(0.057-blur,0.071+blur,abs(jointM-cutM-0.063)))*min(1.0,0.07/blur);
    float flangeM = 0.32+0.67*rollID.y;
    float overlap = amount*(1.0-smoothstep(flangeM-blur,flangeM+blur,abs(lineM+flangeM)))*min(1.0,flangeM/blur);
    float feather = exp(-jointM*(0.54+roller.b))*amount;
    enamelRGB *= 1.0-0.72*bed-0.22*overlap-feather*(0.04+0.17*gs.r);
    enamelSlope -= vec2(-incline,1.0)*sign(lineM)*ridge*0.47;
    topcoat = mix(topcoat,0.66,bed)-0.11*overlap;
    scoured = max(scoured,ridge*smoothstep(0.32,0.72,gs.r+0.21*passMarks));
    seam = bed;
  }
  // Flush service covers. End each cut inside its run. A short diagonal
  // return catches the light on the leading corner. Sample the floor a few
  // millimetres below the lip; the gap occludes it at raking incidence.
  if (cuts > 0.0 && rectangular > 0.5 && meter < 0.64) {
    float rowID = floor(uv.y/6.7);
    float shiftID = fract(rowID*0.618034);
    vec2 pitchM = vec2(11.9+shiftID*4.7,6.7);
    vec2 work = (uv+vec2(shiftID*14.1,0.0))/pitchM;
    vec2 seedM = fract(floor(work)*vec2(0.1031,0.11369));
    seedM += vec2(dot(seedM,seedM.yx+vec2(19.19)));
    vec2 lotM = fract((seedM+seedM.yx)*seedM);
    vec2 centerM = (fract(work)-vec2(0.5))*pitchM;
    vec2 halfM = vec2(0.47+3.68*lotM.x,0.39+1.86*lotM.y);
    centerM += vec2((lotM.y-0.5)*2.7,(lotM.x-0.5)*1.86);
    // Test the whole cover against the real edges and the stepped seal.
    vec2 marginM = sheetM*0.5-abs((panel.xy-vec2(0.5))*sheetM-centerM)-halfM;
    vec2 clearM = abs(runCenter-centerM)-runExtent-halfM;
    float fits = smoothstep(0.28,1.15,min(marginM.x,marginM.y))*smoothstep(0.6,1.8,max(clearM.x,clearM.y));
    vec2 edgesM = abs(centerM)-halfM;
    float cornerM = (abs(centerM.x+centerM.y)-halfM.x-halfM.y+0.16+0.55*lotM.y)*0.707107;
    float straightM = max(edgesM.x,edgesM.y);
    float edgeM = max(straightM,cornerM);
    float verticalM = step(edgesM.y,edgesM.x);
    vec2 acrossM = mix(sign(centerM)*vec2(verticalM,1.0-verticalM),vec2(sign(centerM.x)*0.707107),step(straightM,cornerM));
    float aaM = max(0.0025,0.52*dot(abs(acrossM),coverageM));
    float gapM = mix(0.011,0.026,lotM.y);
    float strengthM = cuts*fits*(1.0-smoothstep(0.09,0.64,meter))
                    *smoothstep(0.38,0.59,fract(lotM.x+lotM.y))*(1.0-seam);
    float offsetM = clamp(dot(v,tangentU*acrossM.x+cross(n,tangentU)*acrossM.y)
                     *0.012/max(0.17,dot(n,v)),-gapM,gapM);
    float cavityM = 1.0-smoothstep(gapM-aaM,gapM+aaM,abs(edgeM-offsetM));
    float lipM = 1.0-smoothstep(0.014-aaM,0.024+aaM,abs(abs(edgeM)-gapM-0.020));
    float seal = strengthM*cavityM*min(1.0,gapM/aaM);
    seam = max(seam,seal);
    enamelSlope -= acrossM*sign(edgeM)*lipM*min(1.0,0.021/aaM)*strengthM*0.62;
    float returnM = strengthM*(1.0-smoothstep(-aaM,aaM,edgeM));
    float trace = strengthM*exp(-abs(edgeM)*5.5)*(0.25+roller.b);
    // Two recessed quarter-turn sockets sit on the uncut corners.
    vec2 socket = abs(centerM)-halfM+vec2(0.165,0.154);
    float radiusM = length(socket);
    float socketAA = max(0.002,meter*0.52);
    float seat = strengthM*(1.0-step(0.0,centerM.x*centerM.y))*min(1.0,0.035/socketAA);
    float sink = seat*(1.0-smoothstep(0.038-socketAA,0.038+socketAA,radiusM));
    float key = seat*(1.0-smoothstep(0.022-socketAA,0.022+socketAA,radiusM));
    enamelSlope += sign(centerM)*socket*((sink-key)*10.0);
    enamelRGB *= (1.0-0.76*seal-0.155*trace-0.81*sink+0.58*key)*(1.0+returnM*(lotM.y-0.5)*0.137);
    topcoat += 0.13*seal+returnM*(lotM.x-0.6)*0.15;
    scoured = max(scoured,max(key,lipM*min(1.0,0.024/aaM)*strengthM*gs.r));
  }
  enamelRGB = mix(enamelRGB,vec3(0.32,0.338,0.35),scoured*0.54);
  topcoat = clamp(topcoat,0.2,0.86);
`;
