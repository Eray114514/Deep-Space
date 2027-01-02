// Absolute-time forecasts, in weather hours, blended in potential space. The two existing atlas
// textures commit together; every renderer/gameplay consumer sees those bytes.
import {skyHoursAt} from '../world-clock.js';
import {PRODUCTION_PARAMETER_LAYERS,packProductionAcceleration,encodeCandidateEmptyRuns} from './production-bands.js';

// Half a million numbers at a time: a plain loop, with nothing looked up or
// called for each of them.
function mixFrames(out,first,second,mix,held,blend,length=out.length) {
  const share=1-mix,rest=1-blend;
  if(held)for(let i=0;i<length;i++)out[i]=held[i]*rest+(first[i]*share+second[i]*mix)*blend;
  else for(let i=0;i<length;i++)out[i]=first[i]*share+second[i]*mix;
}

export class PlanetWeatherStream {
  constructor(planet) {
    this.planet=planet; this.frames=new Map(); this.pending=new Set();
    this.desired=[];this.inFlight=null;this.failedHours=new Set();this.workerFailed=false;this.losses=0;this.askAgainAt=0;
    this.forecastRequests=new Map();
    this.generations=new WeakMap();this.generation=0;
    this.publicationOwner={};
    this.token=0; this.disposed=false; this.error=null; this.lastUpdate=this.jumpedAt=-Infinity;
    this.target=null;this.published=false;this.held=null;this.blended=0;this.blendAt=-Infinity;
    const angularSpeed=Math.abs(planet.weatherField.windRadiansPerHour);
    this.frameHours=.5/2**Math.max(0,Math.ceil(Math.log2(angularSpeed*.5/.05)));
    this.startWorker();
  }
  get forecastSteps() {
    let steps=2;for(const requested of this.forecastRequests.values())steps=Math.max(steps,requested);
    return steps;
  }
  retainForecast(owner,steps=3) {
    if(!owner||!['object','function'].includes(typeof owner)||![2,3].includes(steps))throw Error('Invalid weather forecast lease');
    if(this.disposed)return false;
    this.forecastRequests.set(owner,steps);return true;
  }
  releaseForecast(owner) {return this.forecastRequests.delete(owner);}
  startWorker() {
    let worker;this.workerFailed=false;
    try {
      worker=new Worker(new URL('./planet-weather-worker.js',import.meta.url),{type:'module'});
      this.worker=worker;
      worker.onmessage=({data}) => {
        if(this.disposed || this.workerFailed || worker!==this.worker)return;
        // The unchanged worker reports init failures before any frame token
        // exists. Treat that protocol response as a failed worker, not a job.
        if(data.error&&data.token===undefined&&data.hours===undefined){this.failWorker(data.error);return;}
        if(data.token!==this.token)return;
        if(!data.error)this.losses=0;
        const active=this.inFlight?.hours===data.hours&&this.inFlight.token===data.token;
        // Existing-hour replacement is a real revision transaction, but must
        // never release a different request's slot or accept an old token.
        if(!active&&!this.frames.has(data.hours))return;
        if(active){this.pending.delete(data.hours);this.inFlight=null;}
        if(data.error) {
          if(!active)return;
          this.error=data.error;this.failedHours.add(data.hours);
          this.advance(this.planet.weatherHours,true);return;
        }
        const a=Math.floor(this.planet.weatherHours/this.frameHours)*this.frameHours;
        if((data.hours>=a-this.frameHours&&data.hours<=a+this.frameHours*3)||this.aimedAt(data.hours))this.frames.set(data.hours,data);
        this.failedHours.delete(data.hours);if(!this.failedHours.size)this.error=null;
        this.advance(this.planet.weatherHours,true);
      };
      worker.onerror=e => {if(!this.disposed&&!this.workerFailed&&worker===this.worker)this.failWorker(e.message);};
      worker.postMessage({type:'init',descriptor:this.planet.weatherField.streamDescriptor});
    } catch(error) {
      this.worker=worker;this.failWorker(String(error));
    }
  }
  failWorker(error) {
    this.error=error;this.workerFailed=true;this.pending.clear();this.inFlight=null;
    // The next one is asked for at once, and the ones after it ever more seldom: without a
    // connection every frame would ask for the script again.
    this.askAgainAt=this.losses++?performance.now()+Math.min(30000,250*2**this.losses):0;
    this.worker?.terminate();
  }
  dispatch() {
    if(this.disposed||this.workerFailed||this.inFlight)return;
    const hours=this.desired.find(hours=>!this.frames.has(hours)&&!this.failedHours.has(hours));
    if(hours===undefined)return;
    const token=++this.token;this.inFlight={hours,token};this.pending.add(hours);
    try {
      this.worker.postMessage({type:'frame',token,hours,
        stellarDirections:this.planet.stellarDirectionsAt?.(skyHoursAt(hours)),
        width:this.planet.cloudAtlasWidth,surfaceRange:this.planet.weatherField.surfaceRangeMeters,
        frameHours:this.frameHours,includeBands:Boolean(this.planet.cloudSpeciesTex)});
    } catch(error) {this.failWorker(String(error));}
  }
  // A fast-forward outruns the worker, and every forecast it finishes is
  // already behind the clock. Name the destination so its pair is built
  // first and the published weather can travel there during the skip.
  aim(hours) {this.target=Number.isFinite(hours)?hours:null;}
  aimedAt(hours) {
    if(this.target==null)return false;
    const start=Math.floor(this.target/this.frameHours)*this.frameHours;
    return hours>=start&&hours<=start+this.frameHours*2;
  }
  revisionAt(hours) {
    const frame=this.frames.get(hours);
    if(!frame)return null;
    if(!this.generations.has(frame))this.generations.set(frame,++this.generation);
    return this.generations.get(frame);
  }
  update(hours,force=false) {
    if(this.disposed)return;
    // Only an external tick retries failed jobs/workers. Error completions
    // can drain the remaining desired hours without creating a retry spin.
    this.failedHours.clear();
    if(this.workerFailed&&performance.now()>=this.askAgainAt)this.startWorker();
    return this.advance(hours,force);
  }
  advance(hours,force=false) {
    if(this.disposed) return;
    const FRAME_HOURS=this.frameHours;
    const a=Math.floor(hours/FRAME_HOURS)*FRAME_HOURS,b=a+FRAME_HOURS;
    // Forecast ahead of the normal clock; a jump drops obsolete queued jobs.
    const ta=this.target==null?null:Math.floor(this.target/FRAME_HOURS)*FRAME_HOURS;
    const aimed=ta!==null && Math.abs(ta-a)>FRAME_HOURS;
    if(this.anchor!==a) {
      const distant=!aimed && this.anchor!==undefined && Math.abs(a-this.anchor)>FRAME_HOURS*3;
      // One jump retires the worker with its job. A clock that jumps every frame,
      // as in a skip over a world of fast winds, would start hundreds of them and
      // finish no forecast: there the job runs out, and the next is the newest hour.
      const now=performance.now(),runs=distant&&now-this.jumpedAt<2000;if(distant)this.jumpedAt=now;
      if(distant && !runs && this.pending.size) {
        this.dispose();
        const next=this.planet.weatherStream=new PlanetWeatherStream(this.planet);
        // Cloud atlases live on the planet, but the committed wind buffer
        // belongs to the stream. Carry it across before snapshotting.
        next.windData=this.windData;
        next.published=this.published;next.target=this.target;next.jumpedAt=now;
        next.update(hours,true); return;
      }
      this.anchor=a;
      for(const h of this.frames.keys()) if((h<a-FRAME_HOURS || h>b+FRAME_HOURS*2) && !this.aimedAt(h)) this.frames.delete(h);
    }
    // These are upload deduplication witnesses, not owners of expired or
    // replaced raw forecasts. Replacement can happen within the same anchor.
    // Keep published texture/atlas bytes intact while a new pair loads.
    for(const key of ['committedFirst','committedSecond','boundsFirst','boundsSecond']) {
      const frame=this[key];if(frame&&this.frames.get(frame.hours)!==frame)this[key]=null;
    }
    // Keep the desired set on the main thread. At most one frame has entered
    // the worker FIFO; a completion re-evaluates this absolute-time bracket.
    this.desired=Array.from({length:this.forecastSteps+1},(_,index)=>a+index*FRAME_HOURS);
    if(aimed)this.desired.unshift(ta,ta+FRAME_HOURS);
    this.dispatch();
    let first=this.frames.get(a),second=this.frames.get(b);
    this.ready=Boolean(first&&second);
    // The published bytes ride the deck while their bracket is missing.
    // Swapping in the next pair whole would redraw every cloud in a frame.
    // Carry the held weather towards the pair that is ready instead: along
    // the skip when its destination is known, over a moment afterwards
    // when it is not.
    const now=performance.now();
    let blend=1,mix=(hours-a)/FRAME_HOURS;
    if(!this.ready) {
      const tf=aimed&&this.frames.get(ta),ts=aimed&&this.frames.get(ta+FRAME_HOURS);
      if(!this.published||!tf||!ts){this.held||=this.published?this.snapshot():null;return;}
      this.held||=this.snapshot();
      this.travelFrom??=hours;
      if(now-this.blendAt<70)return;
      const travel=Math.min(1,Math.max(0,(hours-this.travelFrom)/Math.max(1e-6,this.target-this.travelFrom)));
      blend=this.blended=Math.max(this.blended,travel*travel*(3-2*travel));
      first=tf;second=ts;mix=(this.target-ta)/FRAME_HOURS;
    } else if(this.held) {
      this.settleFrom??=now;
      const settle=Math.min(1,(now-this.settleFrom)/1200);
      blend=this.blended+(1-this.blended)*settle*settle*(3-2*settle);
      if(blend<1&&now-this.blendAt<70)return;
      if(blend>=1){this.held=null;this.blended=0;this.travelFrom=this.settleFrom=undefined;}
      force=true;
    }
    this.blendAt=now;
    const held=blend<1?this.held:null;
    // A prefetched third frame must not re-upload an unchanged active pair.
    // Worker completion forces a ready pair to commit immediately, but does
    // not make identical absolute-time bytes a new rendering transaction.
    if(!held && this.ready && hours===this.lastUpdate && first===this.committedFirst && second===this.committedSecond)return;
    if(!held && !force && Math.abs(hours-this.lastUpdate)<1/300) return;
    this.lastUpdate=hours;
    const p=this.planet;
    // Commit the micro-density phase with the same absolute-time transaction.
    // Read-only probes and CPU consumers need not wait for a render-loop tick
    // to receive the new family advection phase.
    if(p.volCloudMat?.uniforms.uCloudAdvectionPhase)
      p.volCloudMat.uniforms.uCloudAdvectionPhase.value=hours*p.weatherField.windRadiansPerHour;
    this.windData ||= new Float32Array(first.wind.length);
    mixFrames(this.windData,first.wind,second.wind,mix,held?.wind,blend);
    p.weatherField.bindWind({width:first.width,height:first.height,data:this.windData,scale:1,hours});
    const bandData=p.cloudSpeciesTex?.image.data;
    if(bandData) {
      const length=p.cloudSpeciesTex.image.width*p.cloudSpeciesTex.image.height*4*PRODUCTION_PARAMETER_LAYERS;
      mixFrames(bandData,first.bands,second.bands,mix,held?.bands,blend,length);
      p.cloudSpeciesTex.needsUpdate=true;
      p.cloudSpeciesTex.userData.hours=hours;
    }
    if(p.cloudBoundsTex && (held || this.boundsAnchor!==a || this.boundsFirst!==first || this.boundsSecond!==second)) {
      this.boundsAnchor=a;
      this.boundsFirst=held?null:first;this.boundsSecond=held?null:second;
      const data=p.cloudBoundsTex.image.data;
      // A blend holds cloud from both ends. Enclose the held range too.
      for(let i=0;i<data.length;i++) data[i]=i%2===0
        ? Math.min(first.bounds[i],second.bounds[i],held?held.bounds[i]:Infinity)
        : Math.max(first.bounds[i],second.bounds[i],held?held.bounds[i]:-Infinity);
      p.cloudBoundsTex.needsUpdate=true;
      const candidates=p.cloudCandidatesTex?.image.data;
      if(candidates) {
        for(let i=0;i<candidates.length;i++)candidates[i]=first.candidates[i]|second.candidates[i]|(held?held.candidates[i]:0);
        p.cloudCandidatesTex.needsUpdate=true;
        const nearTex=p.volCloudMat?.uniforms?.uNearBandCandidates?.value;
        if(nearTex?.userData?.rawCandidates===p.cloudCandidatesTex && nearTex.image.data.length===candidates.length) {
          nearTex.image.data.set(candidates);
          encodeCandidateEmptyRuns(nearTex.image.data);
          nearTex.needsUpdate=true;
          nearTex.userData.rawVersion=p.cloudCandidatesTex.version;
        }
      }
      if(bandData)packProductionAcceleration(bandData,p.cloudSpeciesTex.image.width,
        p.cloudSpeciesTex.image.height,data,candidates);
    }
    for(const [texture,key] of [[p.cloudShadowTex,'low'],[p.cloudWeatherHiTex,'high']]) {
      const atlas=texture.userData.weatherAtlas;
      // The planet allocates both sides as float32 before the first upload.
      // Only the values change during publication, so GPU views stay valid.
      mixFrames(atlas.data,first[key],second[key],mix,held?.[key],blend);
      // The GPU's north-first texture and CPU's south-first atlas share values.
      for(let y=0;y<atlas.height;y++) texture.image.data.set(
        atlas.data.subarray(y*atlas.width*4,(y+1)*atlas.width*4),
        (atlas.height-1-y)*atlas.width*4);
      atlas.hours=hours; texture.needsUpdate=true;
    }
    p.weatherField.bindAtlases(p.cloudShadowTex.userData.weatherAtlas,p.cloudWeatherHiTex.userData.weatherAtlas);
    this.published=true;
    if(held)return;
    if(first!==this.committedFirst||second!==this.committedSecond) {
      // Temporal consumers keep identities, never references to worker arrays.
      p.cloudWeatherPublication={owner:this.publicationOwner,first:this.revisionAt(a),second:this.revisionAt(b)};
    }
    this.committedFirst=first;this.committedSecond=second;
    this.revision=`${p.weatherField.namespace}:${a}:${b}`;
  }
  snapshot() {
    const p=this.planet,copy=data=>data?data.slice():null;
    return {wind:copy(this.windData)||new Float32Array(0),bands:copy(p.cloudSpeciesTex?.image.data),
      bounds:copy(p.cloudBoundsTex?.image.data),candidates:copy(p.cloudCandidatesTex?.image.data),
      low:copy(p.cloudShadowTex.userData.weatherAtlas.data),high:copy(p.cloudWeatherHiTex.userData.weatherAtlas.data)};
  }
  dispose() {
    if(this.disposed) return;this.disposed=true;this.ready=false;this.worker?.terminate();this.frames.clear();this.pending.clear();
    this.desired=[];this.inFlight=null;this.failedHours.clear();
    this.forecastRequests.clear();
    this.committedFirst=null;this.committedSecond=null;
    this.boundsFirst=null;this.boundsSecond=null;
  }
}
