// How much cloud stands at a point of the sky, for each kind of cloud.
//
// Two things in it are reworked from three-geospatial's clouds.glsl
// (https://github.com/takram-design-engineering/three-geospatial, MIT License,
// Copyright (c) 2024 Shota Matsuda): the rounding of a cloud's top ("rounded")
// and cover setting the threshold its shape has to pass. The weather, the kinds
// of cloud, the scales in metres and the light are this project's.
import { CLOUD_SPECIES } from './cloud-species.js';
import { sampleWeatherAtlas } from './weather-atlas.js';
import { cloudNoiseDistribution } from './cloud-noise.js';

const modes = { sheet: 0, cellular: 1, cauliflower: 2, tower: 3, wispy: 4, lens: 5, veil: 6 };
const peaks = [0.20, 0.24, 0.28, 0.35, 0.22, 0.24, 0.15];
const stretches = [2.5, .65, .45, .2, .12, 1.6, 2.0];
export const PRODUCTION_SHAPE_VERSION = 10;
const clamp = x => Math.max(0, Math.min(1, x));
const smooth = (a,b,x) => { const t=clamp((x-a)/(b-a)); return t*t*(3-2*t); };
export const productionAdvectionScale = species => species.family==='mid'?1.25
  :species.family==='high'?1.65:species.id==='noctilucent'?1.18:1;



export function productionSpeciesParameters() {
  return CLOUD_SPECIES.map(s=>({
    optics:[s.horizontalFeature,s.baseJitter,s.depthJitter,s.extinctionPerKm/1000],
    shape:[modes[s.morphology],s.family==='high'||s.id==='noctilucent'?1:0,
      s.id==='noctilucent'?1:s.id==='fog'?2:0,
      s.baseReference==='lcl'||s.id==='fog' ? typeof s.topAbsolute==='number'?-s.minVerticalFeature:1 : 0],
    structure:[s.minVerticalFeature,productionAdvectionScale(s),0,0],
  }));
}

function noiseSample(texture,p,tile) {
  const { data,width:size }=texture.image;
  const c=p.map(x=>((x/tile%1+1)%1)*size-.5),i=c.map(Math.floor),frac=c.map((v,k)=>v-i[k]);
  const result=[0,0];
  for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++) {
    const index=((((i[2]+z+size)%size)*size+(i[1]+y+size)%size)*size+(i[0]+x+size)%size)*2;
    const w=(x?frac[0]:1-frac[0])*(y?frac[1]:1-frac[1])*(z?frac[2]:1-frac[2]);
    result[0]+=data[index]/255*w; result[1]+=data[index+1]/255*w;
  }
  return result;
}
export function productionAreaBand(texture,direction,spin,index) {
  const {width,height,data}=texture.image,stride=width*height*4;
  const values=sampleWeatherAtlas({width,height,data:data.subarray((16+Math.floor(index/2))*stride,(17+Math.floor(index/2))*stride),scale:1,northFirst:true},direction,spin);
  return index%2===0?values.slice(0,2):values.slice(2,4);
}
function areaWeight(frame,region,noise) {
  const value=noiseSample(noise,frame.map((v,i)=>v+[43.7,11.3,91.9][i]*300000),300000)[0];
  const p=clamp(value)*63,a=Math.floor(p),cdf=cloudNoiseDistribution();
  const selector=cdf[a]*(1-(p-a))+cdf[Math.min(63,a+1)]*(p-a);
  const lower=region[0]<.000001?1:smooth(region[0]-.01,region[0]+.01,selector);
  const upper=region[1]>.999999?0:smooth(region[1]-.01,region[1]+.01,selector);
  return Math.max(0,lower-upper);
}
function familyCoverage(frame,coverage,noise) {
  if(coverage<=0)return 0;
  if(coverage>=1)return 1;
  const value=noiseSample(noise,frame.map((v,i)=>v+[7.9,83.1,17.3][i]*900000),900000)[0];
  const p=clamp(value)*63,a=Math.floor(p),cdf=cloudNoiseDistribution();
  const selector=cdf[a]*(1-(p-a))+cdf[Math.min(63,a+1)]*(p-a);
  return 1-smooth(coverage-.01,coverage+.01,selector);
}
export function productionCondensate(species,band,frame,axis,altitude,noise,region=null) {
  const mode=modes[species.morphology],tile=species.horizontalFeature*6;
  if(band[0]<.00001 || band[3]<.00001 || altitude<band[1]-species.baseJitter*.5
    || altitude>band[2]+(species.baseJitter+species.depthJitter)*.5)
    return {condensate:0,base:band[1],top:band[2]};
  const share=region?areaWeight(frame,region,noise):band[0]/Math.max(band[3],.00001);
  const coverage=region?familyCoverage(frame,clamp(band[3]),noise):smooth(.12,.68,band[3]);
  const amount=coverage*share;
  if(amount<=0)return {condensate:0,base:band[1],top:band[2]};
  const fine=noiseSample(noise,frame.map((v,i)=>v+axis[i]*altitude*.31),tile);
  const base=band[1]+(fine[1]*2-1)*species.baseJitter*.5;
  let depth=Math.max(1,band[2]-band[1]+(fine[0]*2-1)*species.depthJitter*.5);
  if(mode===1)depth=Math.max(species.minVerticalFeature,depth*(.4+.6*smooth(.35,.70,noiseSample(noise,frame,tile)[0])));
  const h=(altitude-base)/depth;
  if(h<=0 || h>=1) return {condensate:0,base,top:base+depth};
  const q=frame.map((v,i)=>v*(mode===4?[.16,1,.48][i]:1)+axis[i]*(altitude-base)*stretches[mode]);
  const n=noiseSample(noise,q,tile);
  let profile=smooth(0,.1,h)*(1-smooth(.36,1,h)),shape;
  if(mode===0 || mode===6) {profile=smooth(0,.14,h)*(1-smooth(.8,1,h));shape=.45+.55*n[0];}
  else if(mode===5) {profile=Math.pow(Math.sin(h*Math.PI),1.2);shape=smooth(.48,.68,n[0])*(.5+.5*n[1]);}
  else if(mode===4) {profile=smooth(0,.15,h)*(1-smooth(.8,1,h));shape=smooth(.48,.69,n[0]+n[1]*.14);}
  else {
    const rounded=1-Math.pow(Math.max(-1,Math.min(1,2*Math.pow(h,.35)-1)),2);
    const envelope=rounded*smooth(0,.08,h),p=clamp(n[0])*63,a=Math.floor(p),cdf=cloudNoiseDistribution();
    const selector=cdf[a]*(1-(p-a))+cdf[Math.min(63,a+1)]*(p-a);
    const emptyTail=mode===1?.10:mode===2?.35:.20;
    const cell=Math.pow(Math.max(0,(selector-emptyTail)/(1-emptyTail)),.65);
    if(cell<=0)return {condensate:0,base,top:base+depth};
    shape=clamp((envelope-(1-cell))/cell);
    profile=smooth(0,.08,h);
    const erosion=noiseSample(noise,q.map((v,i)=>v*3.7+[1.7,5.3,9.1][i]*tile),tile)[1];
    shape=Math.max(0,shape-(1-erosion)*.1*(1-rounded));
  }
  const condensate=amount*shape*profile*peaks[mode];
  return {condensate,base,top:base+depth};
}
export function absoluteProductionBand(species,band,surface) {
  const result=band.slice();
  if(species.baseReference==='lcl'||species.id==='fog') {
    result[1]+=surface;
    result[2]=typeof species.topAbsolute==='number'
      ?Math.max(result[2],result[1]+species.minVerticalFeature):result[2]+surface;
  }
  return result;
}
export function sampleProductionMedium(planet,position,{speciesMask=-1,mediumLayer=0}={}) {
  const material=planet.volCloudMat,texture=planet.cloudSpeciesTex;
  if(!texture || !material) return { density:0,extinctionPerMeter:0,components:[] };
  const radius=Math.hypot(position.x,position.y,position.z),altitude=radius-planet.R;
  const radial={x:position.x/radius,y:position.y/radius,z:position.z/radius};
  const surface=planet.weatherField.surfaceAt(radial);
  if(altitude<surface) return {density:0,extinctionPerMeter:0,components:[]};
  const spin=planet.cloudSpinBase+planet.weatherHours*planet.weatherField.windRadiansPerHour;
  const c=Math.cos(spin),s=Math.sin(spin),d=[c*radial.x-s*radial.z,radial.y,s*radial.x+c*radial.z];
  const off=material.uniforms.uCOff.value.toArray();
  const {width,height,data}=texture.image, stride=width*height*4;
  const components=[];let extinctionPerMeter=0,density=0;
  for(let index=0;index<CLOUD_SPECIES.length;index++) {
    const species=CLOUD_SPECIES[index],layer=species.id==='noctilucent'?1:species.id==='fog'?2:0;
    if(layer!==mediumLayer || (speciesMask>=0 && index!==speciesMask)) continue;
    // Array texture rows are north first, unlike the public weather atlas.
    const band=absoluteProductionBand(species,sampleWeatherAtlas({width,height,data:data.subarray(index*stride,(index+1)*stride),scale:1,northFirst:true},radial,spin),surface);
    if(band[0]<.00001 || band[3]<.00001) continue;
    const phase=(productionAdvectionScale(species)-1)*planet.weatherHours*planet.weatherField.windRadiansPerHour;
    const cc=Math.cos(phase),ss=Math.sin(phase),shifted=[cc*d[0]-ss*d[2],d[1],ss*d[0]+cc*d[2]];
    const axis=[.8*shifted[0]-.48*shifted[1]+.36*shifted[2],
      .6*shifted[0]+.64*shifted[1]-.48*shifted[2],.6*shifted[1]+.8*shifted[2]];
    const frame=axis.map((v,i)=>v*planet.R+off[i]*11000);
    const region=material.uniforms.uSpeciesPartition.value>.5 && layer===0
      ?productionAreaBand(texture,radial,spin,index):null;
    const {condensate,base,top}=productionCondensate(species,band,frame,axis,altitude,material.uniforms.uNoise3.value,region);
    const extinction=condensate*species.extinctionPerKm/1000;
    density=1-(1-density)*(1-condensate);extinctionPerMeter+=extinction;
    if(extinction>0) components.push({speciesId:species.id,density:condensate,extinctionPerMeter:extinction,base,top});
  }
  return {density,extinctionPerMeter,components};
}
