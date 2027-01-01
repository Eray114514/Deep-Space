import { DRIVE } from './flight-drive.js';
import { estimateCourse } from './flight-guidance.js';
import { canClimb, paceText } from './world-course.js';
import { HudCaptions } from './hud-captions.js';
import { formatPrompt, keyText } from './key-glyphs.js';
import { etaText, voyagePhase } from './voyage-nav.js';
import { onLanguageChange, t } from './i18n/index.js';
import { localName } from './i18n/names.js';

const LIGHT_SPEED = 299792458;

const NO_MARK = { x: 0, y: -1e4 };
const GIANT_LAYERS = ['haze', 'cloud', 'storm', 'deep', 'core'];

function rangeText(metres) {
  return metres < 1000 ? Math.ceil(metres) + ' m'
    : (metres / 1000).toFixed(metres < 10000 ? 1 : 0) + ' km';
}

function courseLabel(ctl, exitDistance, speed) {
  const c = ctl.course;
  const target = (ctl.targetSpeed / 1000).toFixed(ctl.targetSpeed < 100000 ? 1 : 0);
  const speedText = (speed / 1000).toFixed(speed < 100000 ? 1 : 0);
  const status = ctl.reentry ? t('flight.reentry') : c.reason || (ctl.fast ? t('flight.fast') : t('flight.cruise'));
  const { world } = ctl;
  if (world) {
    // How fast and how high is on the ring already, and with the program the mark she makes for stands here.
    if (ctl.program) return '';
    return !ctl.reentry && canClimb(world) && speed > .9 * world.pace ? status + '\n' + t('flight.higher', { pace: paceText(world.pace) }) : status;
  }
  const first = status + '  ·  ' + speedText + ' / ' + target + ' km/s  ·  ' + t('flight.stopping', { range: rangeText(ctl.stopDistance) });
  let event = c.solidName, distance = c.solid;
  if (c.entry > 0 && c.entry < distance) {
    event = localName(c.giantName) + '  ·  ' + t('flight.cloudTops');
    distance = c.entry;
  } else if (exitDistance != null && exitDistance < distance) {
    event = t('flight.clearingClouds');
    distance = exitDistance;
  }
  if (c.ring < distance) {
    event = t('flight.ringCrossing');
    distance = c.ring;
  }
  // Among the summits her height is the figure to go by.
  if (!(distance > 0 && distance < Infinity)) return first;
  const seconds = Math.ceil(estimateCourse(c, distance, ctl.fieldSpeed, ctl.nav.vel.length(),
    ctl.requestedSpeed, ctl.fieldTime));
  const eta = seconds > 3600 ? (seconds / 3600).toFixed(1) + ' h'
    : seconds > 120 ? Math.ceil(seconds / 60) + ' min' : seconds + ' s';
  return first + '\n' + event + '  ·  ' + rangeText(distance) + '  /  ' + eta;
}

function exitEstimate(distance, speed, ctl) {
  const km = distance >= 10000 ? Math.round(distance / 1000) : (distance / 1000).toFixed(1);
  let time = distance / speed;
  // Project the known G acceleration ramp along the current chord. Keep
  // manual, reversing and coasting estimates tied to actual velocity.
  if (ctl.cruise && ctl.fieldSpeed > 0 && speed < DRIVE.cruiseLimit) {
    const ramp = (DRIVE.cruiseLimit - speed) / DRIVE.fieldAccel;
    const run = .5 * (speed + DRIVE.cruiseLimit) * ramp;
    time = distance <= run
      ? 2 * distance / (speed + Math.sqrt(speed * speed + 2 * DRIVE.fieldAccel * distance))
      : ramp + (distance - run) / DRIVE.cruiseLimit;
    // The first 2.8 s ease in with smoothstep. Integrate the remaining
    // shortfall against full acceleration for a long crossing.
    const u = Math.min(1, (ctl.fieldTime ?? 2.8) / 2.8);
    if (time > 2.8) time += 2.8 * (.5 - u + u ** 3 - .5 * u ** 4);
  }
  const seconds = Math.ceil(time);
  const eta = seconds >= 3600 ? (seconds / 3600).toFixed(1) + ' h'
    : seconds > 120 ? Math.ceil(seconds / 60) + ' min' : seconds + ' s';
  return '  ·  ' + t('flight.clearingClouds') + ' ' + km + ' km  /  ' + eta;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const REDUCED_MOTION = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const HUD_HIDDEN_CLASSES = ['hero-active', 'ui-walk', 'ui-shipwalk', 'ui-skydive', 'ui-cinematic-landing', 'travel-cinematic', 'hide-hud', 'starmap-open', 'route-choice-active', 'wrist-up', 'farshore-open'];

export class ShipHUD {
  constructor({ externalTick = false } = {}) {
    this.externalTick = externalTick;
    this.stage = document.getElementById('ship-hud-stage');
    this.svg = document.getElementById('ship-hud-svg');
    this.speedValue = document.getElementById('speed-value');
    this.pulseFuel = document.getElementById('pulse-fuel');
    this.pulseLabel = document.getElementById('ship-hud-pulse-label');
    this.boostLabel = document.querySelector('#ship-hud-boost span:last-child');

    this.speed = 0;
    this.speedLimit = 1;
    this.pulse = 0;
    this.pulseFuelValue = 140;
    this.pulseFuelMax = 140;
    this.pulseInfinite = false;
    this.pulseRecharging = false;
    this.boost = 0;
    this.cockpitView = false;
    this.rmbHeld = false;
    this.drive = document.getElementById('flight-drive');
    this.mark = { ...NO_MARK };          // where the mark of where she is bound is, from the middle of the screen
    this.track = document.getElementById('flight-track');
    this.course = document.getElementById('giant-course');
    this.driveSay = document.getElementById('ship-hud-drive-say');
    this.driveNote = document.getElementById('ship-hud-drive-note');
    this.driveLabel = document.getElementById('ship-hud-drive');
    this.driveCall = null;
    this.driveLevel = this.driveNews = 0;
    this.scale = 1;
    this.lastWidth = 0;
    this.lastHeight = 0;
    this.centerX = 800;
    this.centerY = 500;

    this.buildCockpitGeometry();
    this.captions = new HudCaptions();
    this.bindInput();
    this.resize();
    document.fonts?.ready.then(() => this.layoutControlLabels());
    onLanguageChange(() => requestAnimationFrame(() => this.layoutControlLabels()));
    window.shipHUD = Object.freeze({
      getControlLayout: () => ({ ...this.controlLayout }),
      getTelemetry: () => ({
        speed: this.speed,
        speedLimit: this.speedLimit,
        speedRatio: clamp(this.speed / this.speedLimit),
        speedPointerY: Number(this.speedPointer.getAttribute('y1')),
        speedTopY: this.yTop,
        speedBottomY: this.yBottom,
      }),
      refreshLayout: () => this.resize(),
    });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(document.documentElement);
    this.lastFrame = performance.now();
    this.bootStart = -Infinity;
    this.hudVisible = false;
    this.visibilityObserver = new MutationObserver(() => this.syncVisibility());
    this.visibilityObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    this.syncVisibility();
    if (this.externalTick) {
      this.tick(this.lastFrame);
    } else {
      this.frame = requestAnimationFrame((time) => this.tick(time));
    }
  }

  svgElement(name, attrs, parent = this.svg) {
    const element = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    parent.appendChild(element);
    return element;
  }

  // Static line art: a dark halo underlay keeps it legible over bright cloud,
  // and pathLength=1 lets the boot sequence draw it on with one dash offset.
  staticStroke(name, attrs, delay = 0, parent = this.svg) {
    const draw = { pathLength: 1, 'stroke-dasharray': 1, style: `--d:${delay}ms` };
    this.svgElement(name, {
      ...attrs, ...draw, class: 'hud-draw hud-halo', opacity: 1,
      stroke: 'rgba(0, 8, 12, .5)', 'stroke-width': (Number(attrs['stroke-width']) || 1) + 3,
    }, parent);
    return this.svgElement(name, { ...attrs, ...draw, class: 'hud-draw' }, parent);
  }

  point(radius, angle) {
    const radians = angle * Math.PI / 180;
    return [this.centerX + radius * Math.cos(radians), this.centerY - radius * Math.sin(radians)];
  }

  arc(radius, startAngle, endAngle) {
    const [x1, y1] = this.point(radius, startAngle);
    const [x2, y2] = this.point(radius, endAngle);
    return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${radius} ${radius} 0 0 ${endAngle > startAngle ? 0 : 1} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }

  buildCockpitGeometry() {
    const centerX = this.centerX;
    const centerY = this.centerY;
    const innerRadius = 270;
    const outerRadius = 302;
    const leftOuterRadius = 354;
    const rightOuterRadius = outerRadius + 30;
    const random = (index) => {
      const value = Math.sin(index * 12.9898) * 43758.5453;
      return value - Math.floor(value);
    };
    this.innerRadius = innerRadius;

    // Leave the chase-view deck and shoulders clear below the flight director.
    // The cockpit replaces this instrument with its own director pip.
    const endAngle = 30;
    for (const end of [-endAngle, 180 + endAngle]) {
      this.staticStroke('path', {
        d: this.arc(innerRadius, 90, end), fill: 'none', stroke: '#8fcad6',
        'stroke-width': 1.6, opacity: .9,
      }, 0);
    }
    // Fine bearing scale just inside the ring: 5 degree minor, 30 degree major.
    let ticks = '';
    for (let angle = -endAngle; angle <= 180 + endAngle; angle += 5) {
      const major = angle % 30 === 0;
      const [x1, y1] = this.point(innerRadius - 3, angle);
      const [x2, y2] = this.point(innerRadius - (major ? 13 : 7), angle);
      ticks += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }
    this.staticStroke('path', { d: ticks, fill: 'none', stroke: '#9fd4df', 'stroke-width': 1.1, opacity: .42 }, 120);
    [
      [outerRadius, 64, 116, '#8a949a', 2.4, .95],
      [outerRadius, 133, 162, '#ece8d4', 2.4, 1],
      [outerRadius, 18, 47, '#ece8d4', 2.4, 1],
    ].forEach(([radius, from, to, color, width, opacity], index) => this.staticStroke('path', {
      d: this.arc(radius, from, to), fill: 'none', stroke: color,
      'stroke-width': width, opacity, 'stroke-linecap': 'butt',
    }, 60 + index * 70));

    // The crown is the gauge of the cruise drive: it closes from both ends to
    // the top as the ship climbs clear, and again as the drive charges.
    this.crown = [[116, 90], [64, 90]].map(([from, to]) => this.svgElement('path', {
      d: this.arc(outerRadius, from, to), pathLength: 1, 'stroke-dasharray': '0 2', fill: 'none', class: 'hud-crown',
    }));

    const topAngle = -5;
    const bottomAngle = 20;
    const yTop = centerY + outerRadius * Math.sin(topAngle * Math.PI / 180);
    const yBottom = centerY + outerRadius * Math.sin(bottomAngle * Math.PI / 180);
    this.staticStroke('path', {
      d: this.arc(outerRadius, 162.8, 180 + topAngle - 1), fill: 'none', stroke: '#6a7a80',
      'stroke-width': 2.2, opacity: .82, 'stroke-linecap': 'butt',
    }, 200);
    this.staticStroke('path', {
      d: this.arc(outerRadius, -topAngle + 1, 17.2), fill: 'none', stroke: '#6a7a80',
      'stroke-width': 2.2, opacity: .82, 'stroke-linecap': 'butt',
    }, 200);
    this.staticStroke('path', {
      d: `M ${centerX - 70} ${centerY + 14} H ${centerX - 44} L ${centerX - 34} ${centerY + 2}
          M ${centerX + 70} ${centerY + 14} H ${centerX + 44} L ${centerX + 34} ${centerY + 2}`,
      fill: 'none', stroke: '#ece8d4', 'stroke-width': 2, opacity: .84,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    }, 340);
    this.staticStroke('path', {
      d: `M ${centerX - 20} ${centerY} H ${centerX - 12} M ${centerX + 12} ${centerY} H ${centerX + 20}`,
      fill: 'none', stroke: '#8fcad6', 'stroke-width': 2.4, opacity: .9,
      'stroke-linecap': 'round',
    }, 380);
    this.svgElement('circle', {
      cx: centerX, cy: centerY, r: 2.8, fill: '#a6dbe5', opacity: .98, class: 'hud-pop', style: '--d:420ms',
    });

    const director = this.svgElement('g', { class: 'flight-director-pip', transform: `translate(${centerX} ${centerY})` });
    this.staticStroke('path', {
      d: 'M-32 0h14l6 6h5 M32 0H18l-6 6H7 M-2 0h4',
      fill: 'none', stroke: '#d5e9e8', 'stroke-width': 1.8,
    }, 0, director);
    this.staticStroke('path', {
      d: 'M-130 -9v18l6 -3 M130 -9v18l-6 -3',
      fill: 'none', stroke: '#97d4df', 'stroke-width': 1.5,
    }, 100, director);

    const rowCount = 20;
    this.rows = [];
    for (let index = 0; index < rowCount; index++) {
      const y = yTop + (yBottom - yTop) * index / (rowCount - 1);
      const deltaY = y - centerY;
      this.rows.push({
        y,
        leftInner: centerX - Math.sqrt(outerRadius * outerRadius - deltaY * deltaY),
        leftOuter: centerX - Math.sqrt(leftOuterRadius * leftOuterRadius - deltaY * deltaY),
        rightInner: centerX + Math.sqrt(outerRadius * outerRadius - deltaY * deltaY),
        rightOuter: centerX + Math.sqrt(rightOuterRadius * rightOuterRadius - deltaY * deltaY),
      });
    }
    this.meterGap = 8.5;
    this.engineFills = [];
    this.engineSeeds = [];
    for (let index = 0; index < rowCount; index++) {
      const row = this.rows[index];
      const x0 = row.leftOuter;
      const x1 = row.leftInner - this.meterGap;
      const rowDelay = `--d:${180 + (rowCount - 1 - index) * 18}ms`;
      this.svgElement('rect', {
        x: x0, y: row.y - 1.55, width: Math.max(1, x1 - x0), height: 3.1,
        fill: '#2c373c', opacity: .82, class: 'hud-pop', style: rowDelay,
      });
      this.engineFills.push(this.svgElement('rect', {
        x: x1 - 8, y: row.y - 1.65, width: 8, height: 3.3,
        fill: '#8fcfda', opacity: .94, class: 'hud-pop', style: rowDelay,
      }));
      this.engineSeeds.push({
        speed: 3.4 + random(index + 40) * 3,
        phase: random(index + 80) * Math.PI * 2,
        jitter: (random(index + 1) - .5) * .07,
      });
    }
    this.fuelMain = [];
    this.fuelRim = [];
    this.rows.forEach((row, index) => {
      const rowDelay = `--d:${200 + (rowCount - 1 - index) * 18}ms`;
      this.fuelMain.push(this.svgElement('rect', {
        x: row.rightInner + this.meterGap, y: row.y - 1.65,
        width: 12.5, height: 3.3, fill: '#82c7d2', class: 'hud-pop', style: rowDelay,
      }));
      this.fuelRim.push(this.svgElement('rect', {
        x: row.rightInner + this.meterGap + 16.5, y: row.y - 1.65,
        width: 4, height: 3.3, fill: '#a0dce4', class: 'hud-pop', style: rowDelay,
      }));
    });
    this.staticStroke('path', {
      d: this.arc(outerRadius, 180 + topAngle - .35, 180 + bottomAngle + .55),
      fill: 'none', stroke: '#7b878c', 'stroke-width': 3.4, opacity: .96, 'stroke-linecap': 'butt',
    }, 140);
    this.staticStroke('path', {
      d: this.arc(outerRadius, -bottomAngle - .55, -topAngle + .35),
      fill: 'none', stroke: '#7b878c', 'stroke-width': 3.4, opacity: .96, 'stroke-linecap': 'butt',
    }, 140);
    // Scale marks on the outside of both meters: quarters of the travel.
    let scale = '';
    for (let step = 0; step <= 4; step++) {
      const y = yBottom - (yBottom - yTop) * step / 4;
      const deltaY = y - centerY;
      const left = centerX - Math.sqrt(leftOuterRadius * leftOuterRadius - deltaY * deltaY);
      const right = centerX + Math.sqrt(rightOuterRadius * rightOuterRadius - deltaY * deltaY);
      const length = step % 2 ? 6 : 11;
      scale += `M${(left - 4).toFixed(1)} ${y.toFixed(1)}h${-length}M${(right + 4).toFixed(1)} ${y.toFixed(1)}h${length}`;
    }
    this.staticStroke('path', { d: scale, fill: 'none', stroke: '#9fd4df', 'stroke-width': 1.4, opacity: .6 }, 240);
    this.speedPointer = this.svgElement('line', { stroke: '#ece8d4', 'stroke-width': 3.2, 'stroke-linecap': 'round', class: 'hud-pop', style: '--d:560ms' });
    this.fuelPointer = this.svgElement('line', { stroke: '#ece8d4', 'stroke-width': 3.2, 'stroke-linecap': 'round', class: 'hud-pop', style: '--d:600ms' });

    this.yTop = yTop;
    this.yBottom = yBottom;
    this.outerRadius = outerRadius;
  }

  bindInput() {
    window.addEventListener('pointerdown', (event) => {
      if (event.button === 0) document.getElementById('ship-hud-key-lmb')?.classList.add('is-on');
      if (event.button === 2) {
        this.rmbHeld = true;
        document.getElementById('ship-hud-key-rmb')?.classList.add('is-on');
      }
    }, { capture: true });
    window.addEventListener('pointerup', (event) => {
      if (event.button === 0) document.getElementById('ship-hud-key-lmb')?.classList.remove('is-on');
      if (event.button === 2) {
        this.rmbHeld = false;
        document.getElementById('ship-hud-key-rmb')?.classList.remove('is-on');
      }
    }, { capture: true });
    window.addEventListener('blur', () => {
      this.rmbHeld = false;
      document.getElementById('ship-hud-key-lmb')?.classList.remove('is-on');
      document.getElementById('ship-hud-key-rmb')?.classList.remove('is-on');
    });
  }

  // The stage hides through body state classes owned by main.js / ui.js. The
  // HUD watches them so every return to the cockpit replays the boot and every
  // exit collapses the modules instead of blinking out.
  syncVisibility() {
    const body = document.body.classList;
    const visible = !HUD_HIDDEN_CLASSES.some((name) => body.contains(name));
    if (visible === this.hudVisible) return;
    this.hudVisible = this.captions.visible = visible;
    this.captions.host?.classList.toggle('is-hidden', !visible);
    clearTimeout(this.bootTimer);
    if (visible) {
      this.stage.classList.remove('hud-off', 'hud-boot');
      void this.stage.offsetWidth;
      this.stage.classList.add('hud-boot');
      this.bootStart = performance.now();
      this.bootTimer = setTimeout(() => this.stage.classList.remove('hud-boot'), 1500);
    } else {
      this.stage.classList.remove('hud-boot');
      this.stage.classList.add('hud-off');
    }
  }

  // 0 -> 1 over the boot; readouts count up from zero while it runs.
  bootProgress(now) {
    if (REDUCED_MOTION?.matches) return 1;
    const t = clamp((now - this.bootStart - 300) / 700);
    return t * t * (3 - 2 * t);
  }

  setTelemetry({
    speed = 0,
    speedLimit = 1,
    boost = 0,
    pulse = 0,
    pulseFuel = 140,
    pulseFuelMax = 140,
    pulseInfinite = false,
    pulseRecharging = false,
  } = {}) {
    this.speed = Math.max(0, Number(speed) || 0);
    this.speedLimit = Math.max(1, Number(speedLimit) || 1);
    this.boost = clamp(Number(boost) || 0);
    this.pulse = clamp(Number(pulse) || 0);
    this.pulseFuelValue = Math.max(0, Number(pulseFuel) || 0);
    this.pulseFuelMax = Math.max(1, Number(pulseFuelMax) || 1);
    this.pulseInfinite = !!pulseInfinite;
    this.pulseRecharging = !!pulseRecharging;
    const light = this.speed >= .1 * LIGHT_SPEED;
    const km = !light && this.speed >= 10000;
    const speedText = light ? (this.speed / LIGHT_SPEED).toFixed(2) : km ? (this.speed / 1000).toFixed(this.speed < 100000 ? 1 : 0) : this.speed.toFixed(0);
    this.speedValue.classList.toggle('is-kms', km);
    this.speedValue.classList.toggle('is-light', light);
    if (this.speedValue.textContent !== speedText) this.speedValue.textContent = speedText;
    const fuelText = this.pulseInfinite
      ? '∞'
      : String(Math.ceil(this.pulseFuelValue));
    if (this.pulseFuel.textContent !== fuelText) this.pulseFuel.textContent = fuelText;
    document.getElementById('ship-hud-key-rmb')?.classList.toggle('is-on',
      this.cockpitView ? this.rmbHeld : this.boost > .12 && this.boostHeld !== false);
    document.getElementById('ship-hud-key-space')?.classList.toggle('is-on', this.pulse > .12);
    this.stage?.classList.toggle('is-boosting', !this.cockpitView && this.boost > .12);
    this.stage?.classList.toggle('is-pulsing', this.pulse > .12);
    this.stage?.classList.toggle('is-recharging', this.pulseRecharging && !this.pulseInfinite && this.pulseFuelValue < this.pulseFuelMax - .5);
  }

  // Project the shortest escape direction into the actual camera, including
  // free look. At the centre every chord is equally short. Never steer.
  setGiantCourse(air, radial, guide) {
    const row = this.course;
    if (!row) return;
    row.hidden = !air || !GIANT_LAYERS.includes(air.layer);
    if (row.hidden) return;
    const label = row.children[0], arrow = row.children[1], exit = row.children[2];
    // Within half a kilometre the nearest and farthest exits differ by
    // less than one displayed kilometre. Avoid a 180° flip at zero radius.
    const centre = radial.lengthSq() < 500 * 500;
    const trend = centre ? t('flight.centre') : air.radialSpeed < -1 ? t('flight.sinking') : air.radialSpeed > 1 ? t('flight.rising') : '';
    const medium = t('giantLayer.' + air.layer) + (trend ? '  ·  ' + trend : '');
    if (label.textContent !== medium) label.textContent = medium;
    const z = radial.z / Math.max(1, radial.length());
    const show = guide && air.cloudHeight < 0;
    arrow.hidden = !show || centre || Math.abs(z) > .998;
    if (!arrow.hidden) arrow.style.transform = 'rotate(' + Math.atan2(radial.x, radial.y).toFixed(3) + 'rad)';
    const side = centre ? t('side.any') : z > .998 ? t('side.dueAstern') : z < -.998 ? t('side.dueAhead')
      : z > .02 ? t('side.astern') : t('side.ahead');
    const depth = -air.cloudHeight;
    const range = depth < 1000 ? Math.ceil(depth) + ' m' : Math.round(depth / 1000) + ' km';
    const target = show ? t('flight.nearestExit', { side, range }) : '';
    if (exit.textContent !== target) exit.textContent = target;
  }

  // The reticle is the nose. The green pip is the velocity direction in
  // camera space, independent of attitude, free-look and optical zoom.
  setFlightPath(active, v, camera, ctl, hazard, exitDistance = null) {
    const speed = active ? ctl.voyage?.between ? ctl.voyage.shown : v.length() : 0;
    // The boost key lights for the player's own boost, not for the drive
    // burning on its own in high-speed cruise.
    this.boostHeld = !!(ctl.thrustMask?.() & 64);
    const voyage = active && ctl.voyage;
    // From outside the corner of the screen has the words for a voyage.
    const visible = active && (voyage ? !this.captions.live : speed > .1 || ctl.cruise);
    this.drive.hidden = !visible;
    this.track.style.display = speed > .5 && !voyage ? 'block' : 'none';
    if (!visible) return;
    if (voyage) {
      const label = voyagePhase(voyage) + '  ·  ' + localName(voyage.goal.label)
        + (voyage.phase === 'drop' ? '' : '\n' + t(voyage.flying ? 'drive.remaining' : 'drive.flightTime', { eta: etaText(voyage.remaining) })
          + (voyage.between ? '' : '  ·  ' + t(voyage.flying ? 'drive.keyExit' : 'drive.keyCancel', { key: keyText('KeyG') })));
      if (this.drive.textContent !== label) this.drive.textContent = label;
      this.drive.classList.remove('is-braking', 'is-warning', 'is-yielding');
      return;
    }
    const stop = ctl.stopDistance;
    const distance = stop < 1000 ? Math.round(stop) + ' m' : (stop / 1000).toFixed(1) + ' km';
    const mode = ctl.braking ? t('drive.braking') : ctl.cruise
      ? (ctl.charge < 1 ? t('drive.spooling', { percent: Math.floor(100 * ctl.charge) })
        : ctl.fieldSpeed === 0 && ctl.fieldTime > 1 && !ctl.world ? t('drive.mainEngine')
        : ctl.reentry ? t('flight.reentry') : ctl.approach ? t('drive.orbitalApproach') : t('flight.cruise'))
      : ctl.fieldSpeed > 0 ? t('drive.leavingCruise')
      : ctl.boostLevel > .01 ? t('drive.boost') : ctl.throttleInput < -.01 ? t('drive.reverse')
      : ctl.throttleInput > .01 ? t('drive.thrust') : Math.abs(ctl.strafeInput) > .01 ? t('drive.strafe')
      : Math.abs(ctl.liftInput) > .01 ? t('drive.lift') : ctl.atmosphereFactor > .01 ? t('drive.glide') : t('drive.coast');
    // Estimate to the receiving cloud deck along the current chord.
    // A stationary ship has no ETA, even while charging the drive.
    const info = exitDistance !== null && speed > .5 && !(ctl.braking && exitDistance > stop)
      ? exitEstimate(exitDistance, speed, ctl)
      : ctl.atmosphereFactor > .01 || speed < 3 ? ''
      : '  ·  ' + (ctl.braking ? ctl.stopTime.toFixed(1) + ' s' : t('drive.keyBrake', { key: keyText('KeyX') })) + '  ' + distance;
    const label = ctl.cruise && ctl.course && !hazard
      ? ctl.charge < 1 ? mode + '  ·  ' + t('drive.setSpeed', { speed: ((ctl.world ? Math.min(ctl.setSpeed, ctl.world.pace) : ctl.setSpeed) / 1000).toFixed(1) })
        : courseLabel(ctl, exitDistance, speed)
      : (hazard ? t('drive.obstructed') + '  ·  ' : '') + mode
      + (ctl.cruise && ctl.approach && !ctl.reentry && ctl.atmoHeight ? '  ·  ' + t('drive.nearAir') : '') + info;
    // Her own program works the stick: what it is doing with it is no news. And a mark that comes down on
    // these words has the place.
    const words = ctl.program && !hazard && !ctl.braking && !ctl.reentry ? '' : label, { x, y } = this.mark ?? NO_MARK;
    if (this.drive.textContent !== words) this.drive.textContent = words;
    this.drive.classList.toggle('is-yielding', !hazard && y > 6 * this.scale && y < 100 * this.scale && x > -280 && x < 140);
    this.drive.classList.toggle('is-braking', ctl.braking);
    this.drive.classList.toggle('is-warning', hazard);
    if (speed <= .5) return;
    const radial = Math.hypot(v.x, v.y);
    const focal = camera.projectionMatrix.elements[5] * this.viewHeight / (2 * this.scale);
    const offset = v.z < 0 ? radial * focal / -v.z : Infinity;
    const angle = radial < speed * .001 ? Math.PI / 2 : Math.atan2(-v.y, v.x);
    const d = Math.min(308, offset);
    this.track.classList.toggle('off-axis', offset > d);
    this.track.style.transform = 'translate(' + (d * Math.cos(angle)) + 'px,' + (d * Math.sin(angle))
      + 'px) rotate(' + (offset > d ? angle : 0) + 'rad)';
  }

  /** `call` from DriveTeller (drive-call.js), or null while the drive key does nothing. */
  setDriveCall(call) {
    const { driveCall: old, stage, driveLabel, driveNote } = this;
    if (!driveLabel) return;
    this.driveCall = call;
    if (call?.tone !== old?.tone) {
      driveLabel.classList.toggle('is-out', !call);
      if (call) stage.dataset.drive = call.tone; else delete stage.dataset.drive;
      document.getElementById('ship-hud-key-g').classList.toggle('is-on', call?.tone === 'charge' || call?.tone === 'on');
      this.nameBoost();
      stage.classList.remove('drive-news');
    }
    const note = call?.note, said = note ? Object.values(note).join(' ') : '';
    if (driveNote.dataset.said !== said) {
      driveNote.dataset.said = said;
      driveNote.classList.toggle('is-up', !!note);
      // What is leaving keeps its words while it fades.
      if (note) driveNote.firstElementChild.innerHTML = formatPrompt(note.key) + (note.text ? `<span>${note.text}</span>` : '')
        + (note.value ? `<b>${note.value}</b><small>${note.unit}</small>` : '');
    }
    if (!call) return;
    if (this.driveSay.textContent !== call.say) this.driveSay.textContent = call.say;
    if (call.news !== this.driveNews) {
      this.driveNews = call.news;
      stage.classList.remove('drive-news');
      void stage.offsetWidth;
      stage.classList.add('drive-news');
    }
  }

  /** The key glyphs changed. */
  redrawDrive() { if (this.driveNote) this.driveNote.dataset.said = ''; }

  // The boost key does something else on the flight deck, and at cruise.
  nameBoost() {
    if (!this.boostLabel) return;
    // (over a world it asks for all that her height allows)
    const key = this.cockpitView ? 'hud.lookAround' : this.driveCall?.tone !== 'on' ? 'hud.boost' : this.driveCall.over ? 'hud.full' : 'hud.fast';
    if (this.boostLabel.dataset.i18n === key) return;
    this.boostLabel.dataset.i18n = key;
    this.boostLabel.textContent = t(key);
  }

  setCockpitView(active) {
    const leaving = this.cockpitView && !active;
    this.cockpitView = !!active;
    this.stage?.classList.toggle('on-flight-deck', this.cockpitView);
    this.nameBoost();
    if (leaving) this.layoutControlLabels();
  }

  controlKeyBox(labelId, keyId) {
    const label = document.getElementById(labelId);
    const key = document.getElementById(keyId);
    if (!label || !key || key.offsetWidth <= 0 || key.offsetHeight <= 0) return null;
    const stageRect = this.stage.getBoundingClientRect();
    const labelRect = label.getBoundingClientRect();
    const keyRect = key.getBoundingClientRect();
    const stageScale = stageRect.width / 1600 || 1;
    return {
      label,
      key,
      left: (keyRect.left - stageRect.left) / stageScale,
      top: (keyRect.top - stageRect.top) / stageScale,
      width: keyRect.width / stageScale,
      height: keyRect.height / stageScale,
      relativeLeft: (keyRect.left - labelRect.left) / stageScale,
      relativeTop: (keyRect.top - labelRect.top) / stageScale,
    };
  }

  circleClearance(box) {
    const nearestX = clamp(this.centerX, box.left, box.left + box.width);
    const nearestY = clamp(this.centerY, box.top, box.top + box.height);
    return Math.hypot(nearestX - this.centerX, nearestY - this.centerY) - this.innerRadius;
  }

  keyCenterRadiusForClearance(angle, width, height, clearance) {
    const radians = angle * Math.PI / 180;
    let low = this.innerRadius;
    let high = this.innerRadius + 120;
    for (let iteration = 0; iteration < 24; iteration++) {
      const radius = (low + high) / 2;
      const centerX = this.centerX + radius * Math.cos(radians);
      const centerY = this.centerY - radius * Math.sin(radians);
      const box = {
        left: centerX - width / 2,
        top: centerY - height / 2,
        width,
        height,
      };
      if (this.circleClearance(box) < clearance) low = radius;
      else high = radius;
    }
    return (low + high) / 2;
  }

  placeControlKey(labelId, keyId, angle, clearance) {
    const box = this.controlKeyBox(labelId, keyId);
    if (!box) return null;
    const radius = this.keyCenterRadiusForClearance(angle, box.width, box.height, clearance);
    const [keyCenterX, keyCenterY] = this.point(radius, angle);
    box.label.style.right = 'auto';
    box.label.style.left = `${(keyCenterX - box.relativeLeft - box.width / 2).toFixed(2)}px`;
    box.label.style.top = `${(keyCenterY - box.relativeTop - box.height / 2).toFixed(2)}px`;
    const placed = this.controlKeyBox(labelId, keyId);
    return placed ? {
      angle,
      radius,
      clearance: this.circleClearance(placed),
      centerX: placed.left + placed.width / 2,
      centerY: placed.top + placed.height / 2,
    } : null;
  }

  layoutControlLabels() {
    const clearance = 9.3; // between a key cap and the inner ring
    // The top gaps span 116°–133° and 47°–64°. Their exact mid-angles keep
    // each key cap visually locked between the grey crown and cream side arc.
    const lmb = this.placeControlKey('ship-hud-gun', 'ship-hud-key-lmb', 124.5, clearance);
    const rmb = this.placeControlKey('ship-hud-boost', 'ship-hud-key-rmb', 55.5, clearance);
    this.controlLayout = {
      lmbClearance: lmb?.clearance ?? null,
      rmbClearance: rmb?.clearance ?? null,
      lmbAngle: lmb?.angle ?? null,
      rmbAngle: rmb?.angle ?? null,
    };
  }

  resize() {
    const viewport = window.visualViewport;
    const width = viewport ? viewport.width : document.documentElement.clientWidth;
    const height = viewport ? viewport.height : document.documentElement.clientHeight;
    const offsetX = viewport ? viewport.offsetLeft : 0;
    const offsetY = viewport ? viewport.offsetTop : 0;
    const safeX = Math.max(4, Math.min(18, width * .012));
    const safeY = Math.max(4, Math.min(14, height * .014));
    this.viewHeight = height;
    this.scale = Math.max(.05, Math.min((width - safeX * 2) / 1600, (height - safeY * 2) / 1000));
    const x = offsetX + (width - 1600 * this.scale) / 2;
    const y = offsetY + (height - 1000 * this.scale) / 2;
    this.stage.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${this.scale})`;
    document.documentElement.style.setProperty('--ship-hud-scale', this.scale.toFixed(4));
    this.layoutControlLabels();
    this.lastWidth = width;
    this.lastHeight = height;
  }

  tick(now) {
    const passed = Math.max(0, now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const time = now / 1000;
    // Hidden (any HUD_HIDDEN_CLASSES state): skip the per-frame SVG rewrite.
    if (!this.hudVisible) {
      if (!this.externalTick) this.frame = requestAnimationFrame((frameTime) => this.tick(frameTime));
      return;
    }

    const boot = this.bootProgress(now);
    const wanted = this.driveCall?.level ?? 0;
    this.driveLevel += (wanted - this.driveLevel) * (1 - Math.exp(-9 * passed));
    if (Math.abs(wanted - this.driveLevel) < .002) this.driveLevel = wanted;
    const closed = (this.driveLevel * boot).toFixed(3);
    if (this.crownClosed !== closed) {
      this.crownClosed = closed;
      for (const half of this.crown) half.setAttribute('stroke-dasharray', closed + ' 2');
      this.stage.style.setProperty('--drive', closed);
    }
    const speedRatio = clamp(this.speed / this.speedLimit) * boot;
    for (let index = 0; index < this.rows.length; index++) {
      const row = this.rows[index];
      const seed = this.engineSeeds[index];
      const x0 = row.leftOuter;
      const x1 = row.leftInner - this.meterGap;
      const totalWidth = Math.max(1, x1 - x0);
      const vertical = index / (this.rows.length - 1);
      const profile = .93 - .34 * vertical + seed.jitter;
      const ripple = (.025 + .025 * speedRatio) * Math.sin(time * seed.speed + seed.phase)
        + .012 * Math.sin(time * seed.speed * 1.67 + seed.phase * 1.7);
      const fillRatio = clamp(.06 + speedRatio * (profile - .06) + ripple, .08, .97);
      const fillWidth = totalWidth * fillRatio;
      const fill = this.engineFills[index];
      fill.setAttribute('x', x1 - fillWidth);
      fill.setAttribute('width', fillWidth);
      fill.setAttribute('opacity', .7 + .28 * speedRatio);
    }

    const fuelLevel = this.pulseInfinite ? 1 : clamp(this.pulseFuelValue / this.pulseFuelMax);
    const lowFuel = fuelLevel < .3;
    const fuelRatio = fuelLevel * boot;
    const filledRows = Math.round(fuelRatio * this.rows.length);
    for (let index = 0; index < this.rows.length; index++) {
      const filled = index >= this.rows.length - filledRows;
      const color = filled ? (lowFuel ? '#e2483d' : '#82c7d2') : '#445158';
      const rimColor = filled ? (lowFuel ? '#ef655b' : '#a9dfe6') : '#59666b';
      this.fuelMain[index].setAttribute('fill', color);
      this.fuelMain[index].setAttribute('opacity', filled ? .96 : .66);
      this.fuelRim[index].setAttribute('fill', rimColor);
      this.fuelRim[index].setAttribute('opacity', filled ? .96 : .66);
    }
    this.pulseLabel.classList.toggle('is-low', lowFuel);
    document.getElementById('ship-hud-pulse')?.classList.toggle('is-low', lowFuel);

    const speedY = this.yBottom - speedRatio * (this.yBottom - this.yTop);
    const speedDelta = speedY - this.centerY;
    const leftInner = this.centerX - Math.sqrt(this.outerRadius * this.outerRadius - speedDelta * speedDelta);
    this.speedPointer.setAttribute('x1', leftInner - 43);
    this.speedPointer.setAttribute('y1', speedY);
    this.speedPointer.setAttribute('x2', leftInner - 5);
    this.speedPointer.setAttribute('y2', speedY);

    const fuelY = this.yBottom - fuelRatio * (this.yBottom - this.yTop);
    const fuelDelta = fuelY - this.centerY;
    const rightInner = this.centerX + Math.sqrt(this.outerRadius * this.outerRadius - fuelDelta * fuelDelta);
    this.fuelPointer.setAttribute('x1', rightInner + 5);
    this.fuelPointer.setAttribute('y1', fuelY);
    this.fuelPointer.setAttribute('x2', rightInner + 37);
    this.fuelPointer.setAttribute('y2', fuelY);
    this.fuelPointer.setAttribute('stroke', lowFuel ? '#e2483d' : '#ece8d4');
    if (!this.externalTick) {
      this.frame = requestAnimationFrame((frameTime) => this.tick(frameTime));
    }
  }
}
