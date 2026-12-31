import { Group } from 'three';
import { oceanSeconds } from '../ocean-clock.js';
import { V, ramp } from './field.js';
import { Night } from './night.js';
import { Optics } from './optics.js';
import { Air } from './air.js';
import { Birds } from './birds.js';
import { Migration } from './migration.js';
import { Insects } from './insects.js';

const features = {
  birds: ['gull','swallow','eagle','mallard','tit','goose'],
  insects: ['dragonfly','butterfly','gnats','fireflies'],
  air: ['seeds','leaves','snow','sand'],
  sky: ['rainbow','halo','glory','aurora','meteor'],
};

export function lifeOptions(value) {
  // Keep the two small birds available for explicit close-up studies.
  // Windblown sand can still cross visible grass at mixed-biome edges.
  const request = new Set(value == null
    ? ['gull','eagle','mallard','goose','insects','seeds','leaves','sky'] : value.split(',').map(key=>key.trim()));
  const chosen = new Set();
  for (const [group,keys] of Object.entries(features)) {
    const all = request.has('all') || request.has(group);
    for (const key of keys) {
      if (!all && !request.has(key)) continue;
      chosen.add(group);
      chosen.add(key);
    }
  }
  return chosen;
}

export class PlanetLife {
  constructor(scene, value) {
    this.root = new Group();
    this.root.name = 'planet-life';
    this.enabled = lifeOptions(value);
    this.layers = {};
    this.sighted = { birds: [], geese: [] };      // where each that is drawn is from the eye, three numbers to one (for the surveyor's camera)
    if (this.enabled.has('goose')) this.layers.goose = new Migration(this.root);
    if (features.birds.some(key=>key!=='goose' && this.enabled.has(key))) this.layers.birds = new Birds(this.root,this.enabled);
    if (this.enabled.has('insects')) this.layers.insects = new Insects(this.root,this.enabled);
    if (this.enabled.has('air')) this.layers.air = new Air(this.root,this.enabled);
    if (this.enabled.has('aurora') || this.enabled.has('meteor')) this.night = new Night(this.root);
    if (['rainbow','halo','glory'].some(x=>this.enabled.has(x))) this.optics = new Optics(scene);
    if (Object.keys(this.layers).length || this.night || this.optics) scene.add(this.root);
    this.eye = new V();
    this.up = new V();
    this.ship = new V();
    this.look = new V();
    this.offset = new V();
    this.wind = new V();
    this.probeCenter = new V();
  }

  sees(pos, margin) {
    return pos.dot(this.look)+margin>=this.cosLimit*pos.length();
  }

  update(p, height, weather, hours, nav, camera, ship, speed, walking, observer = false, running = false, clouds = null, treesNear = null, capture = null, plants = null) {
    this.plants = plants;
    this.capture = capture;
    this.root.visible = false;
    this.sighted.birds.length = this.sighted.geese.length = 0;
    this.night?.hide();
    if (!p || !weather || !(p.atmoDensity > 0.02) || p.isGasGiant || !this.enabled.size) return;
    this.p = p;
    this.clouds = clouds;
    this.treesNear = treesNear;
    this.t = oceanSeconds(hours);
    this.dt = this.previousBody === p ? this.t - this.previous : Infinity;
    this.previous = this.t;
    this.previousBody = p;
    this.weather = weather;
    this.height = height;
    this.speed = speed;
    this.walking = walking;
    this.observer = observer;
    this.running = running;
    this.focal = Math.tan(camera.fov*Math.PI/360)/0.67;
    camera.getWorldPosition(this.root.position);
    this.root.quaternion.copy(p.frameOrientation);
    p.worldOffsetToLocal(camera.getWorldDirection(this.look), this.look);
    this.cosLimit = 1/Math.sqrt(1+(this.focal*0.67)**2*(1+camera.aspect**2));
    p.worldPositionToLocal(nav, this.eye);
    this.eye.add(p.worldOffsetToLocal(this.root.position, this.offset));
    this.up.copy(this.eye).normalize();
    // A landing or teleport invalidates several independent spatial
    // lattices. Start them on different frames, nearest cells first.
    if (this.probePlanet!==p || this.probeCenter.distanceToSquared(this.eye)>160*160) {
      this.probePlanet = p;
      this.probeAge = 0;
    }
    this.probeCenter.copy(this.eye);
    this.probeAge++;
    this.sun = this.up.dot(p.sunDirLocal);
    this.day = ramp(-0.09, 0.12, this.sun);
    this.calm = 1 - ramp(0.08, 0.52, Math.max(weather.storm || 0, weather.precipitation || 0));
    this.biotic = (p.type === 'lush' || p.type === 'ocean') && p.liquid === 'water';
    this.wind.copy(weather.wind || this.wind.set(0, 0, 0));
    p.worldOffsetToLocal(this.offset.subVectors(ship.position, this.root.position), this.ship);
    this.hasShip = ship.visible;
    this.root.visible = true;
    this.optics?.update(this);
    this.night?.update(this);
    for (const name in this.layers) {
      const layer = this.layers[name];
      if (this.enabled.has(name)) layer.update(this);
      else layer.hide();
    }
  }
}
