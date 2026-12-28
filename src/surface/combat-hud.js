// The sights on foot, and what the suit has taken: a thin arc under them for
// the shield, a red crescent beside it on the side the blow came from. All of
// it is drawn straight on the picture with a dark edge, no plates. What the
// gun has left is src/walk-hud.js.

const STYLE_ID = 'nms-combat-hud-style';

const CSS = `
#nms-combat-hud {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 14;
  transition: opacity 0.16s ease;
}
#nms-combat-hud.hidden {
  opacity: 0;
  visibility: hidden;
}
body.hero-active #nms-combat-hud,
body.travel-cinematic #nms-combat-hud,
body.hide-hud #nms-combat-hud,
body.starmap-open #nms-combat-hud,
body.route-choice-active #nms-combat-hud {
  opacity: 0 !important;
  visibility: hidden !important;
}
.nms-sights {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 260px;
  height: 260px;
  margin: -130px;
  overflow: visible;
  fill: none;
  stroke-linecap: butt;
}
.nms-sights .u { stroke: rgba(0, 8, 12, .42); stroke-width: 3.6; }
.nms-sights .l { stroke: #f6fcfe; stroke-width: 1.7; }
.nms-sights [data-ring] { stroke-dasharray: 17 8; stroke-dashoffset: 8.5; }
.nms-sights [data-hit] { opacity: 0; stroke-linecap: round; }
.nms-suit, .nms-dmg { stroke-linecap: round; }
.nms-suit { opacity: 0; transition: opacity .7s ease; }
.nms-suit.is-on { opacity: 1; transition-duration: .12s; }
.nms-suit path { vector-effect: non-scaling-stroke; }
.nms-suit .u { stroke: rgba(0, 8, 12, .4); stroke-width: 5; }
.nms-suit .rest { stroke: rgba(214, 230, 234, .34); stroke-width: 2; }
.nms-suit .left { stroke: #b4e6ef; stroke-width: 2.8; transition: stroke .2s ease; }
.nms-suit.is-low .left { stroke: #ff8a63; }
.nms-suit.is-jets .left { stroke: #ffd9a0; }
.nms-suit.is-jets.is-low .left { stroke: #ff8a63; }
.nms-dmg { fill: #ff4b33; stroke: rgba(20, 2, 0, .34); stroke-width: 2; paint-order: stroke; }
.nms-dmg-vignette {
  position: fixed;
  inset: 0;
  background: radial-gradient(90% 90% at 50% 50%, transparent 52%, rgba(190, 34, 18, .36) 100%);
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  #nms-combat-hud, .nms-suit { transition: none; }
}
`;

const f = v => v.toFixed(2);
/** A point `r` out from the middle, `deg` clockwise from straight up. */
const at = (r, deg) => `${f(r * Math.sin(deg * Math.PI / 180))} ${f(-r * Math.cos(deg * Math.PI / 180))}`;
const RADIUS = 62, HALF = 48;
const shieldArc = share => {
  const half = Math.max(.6, HALF * share);
  return `M${at(RADIUS, 180 - half)}A${RADIUS} ${RADIUS} 0 0 1 ${at(RADIUS, 180 + half)}`;
};
// What the jets have left stands to the right of it, and runs down like a gauge.
const jetArc = share => {
  const low = 90 + 27, high = low - Math.max(.8, 54 * share);
  return `M${at(RADIUS, high)}A${RADIUS} ${RADIUS} 0 0 1 ${at(RADIUS, low)}`;
};
// Straight up, drawn to a point at both ends; turned to where the blow came from.
const CRESCENT = (() => {
  const edge = side => Array.from({ length: 25 }, (_, i) => {
    const u = i / 12 - 1;
    return at(RADIUS + 17 + side * 5.6 * Math.max(0, 1 - u * u) ** 1.1, u * 30);
  });
  return `M${edge(1).join('L')}L${edge(0).reverse().join('L')}Z`;
})();
const TICK = { top: 'M0 -8V0', bottom: 'M0 0V8', left: 'M-8 0H0', right: 'M0 0H8' };
const WAY = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
const twice = (tag, attrs) => `<${tag} class="u" ${attrs}/><${tag} class="l" ${attrs}/>`;

export class CombatHud {
  constructor() {
    this.hitTimer = 0;
    this.hitDuration = 0.14;
    this.hitKind = 'normal';
    this.damageArcs = [];
    this.vignette = 0;
    this.shield = 1;
    this.shieldHoldT = 0;
    this.domReady = false;
    if (typeof document !== 'undefined') this._mount();
  }

  /** The suit has been hit a moment ago or is not whole yet. */
  get hurt() { return this.shieldHoldT > 0; }

  _mount() {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    document.getElementById('nms-combat-hud')?.remove();
    const root = document.createElement('div');
    root.id = 'nms-combat-hud';
    root.className = 'hidden';
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = `
      <div class="nms-dmg-vignette" data-vignette></div>
      <svg class="nms-sights" viewBox="-130 -130 260 260">
        <g data-crosshair>
          <circle r="2.9" fill="rgba(0,8,12,.42)"/><circle r="1.6" fill="#f3fafc"/>
          <g data-ticks>${Object.entries(TICK).map(([side, d]) => `<g data-tick="${side}">${twice('path', `d="${d}"`)}</g>`).join('')}</g>
          <g data-ring>${twice('circle', 'r="30" pathLength="100"')}</g>
        </g>
        <g data-hit><path d="M-10-10L-4-4M10-10L4-4M-10 10L-4 4M10 10L4 4" stroke="rgba(0,8,12,.42)" stroke-width="3.8"/>
          <path data-hit-line d="M-10-10L-4-4M10-10L4-4M-10 10L-4 4M10 10L4 4" stroke="#f6fcfe" stroke-width="1.8"/></g>
        <g data-suit-scale>
          <g class="nms-suit" data-suit><path class="u" d="${shieldArc(1)}"/><path class="rest" d="${shieldArc(1)}"/><path class="left" data-suit-left d="${shieldArc(1)}"/></g>
          <g class="nms-suit is-jets" data-jets><path class="u" d="${jetArc(1)}"/><path class="rest" d="${jetArc(1)}"/><path class="left" data-jets-left d="${jetArc(1)}"/></g>
          <g data-blows></g>
        </g>
      </svg>`;
    document.body.appendChild(root);
    this.root = root;
    const el = name => root.querySelector(`[data-${name}]`);
    this.els = {
      vignette: el('vignette'), crosshair: el('crosshair'), ticks: el('ticks'), ring: el('ring'), rings: [...el('ring').children],
      hit: el('hit'), hitLine: el('hit-line'), suitScale: el('suit-scale'), suit: el('suit'), suitLeft: el('suit-left'), jets: el('jets'), jetsLeft: el('jets-left'), blows: el('blows'),
      tick: Object.fromEntries(Object.keys(TICK).map(side => [side, root.querySelector(`[data-tick=${side}]`)])),
    };
    this.domReady = true;
  }

  triggerHit({ weakpoint = false, killed = false } = {}) {
    this.hitKind = killed ? 'kill' : weakpoint ? 'weak' : 'normal';
    this.hitDuration = killed ? 0.24 : 0.14;
    this.hitTimer = this.hitDuration;
    if (!this.domReady) return;
    this.els.hitLine.setAttribute('stroke', killed ? '#ff5a36' : weakpoint ? '#ffb84d' : '#f6fcfe');
    this.els.hitLine.setAttribute('stroke-width', killed ? '2.4' : weakpoint ? '2.1' : '1.8');
  }

  triggerDamage(relAngleRad = 0, amount01 = 0.35) {
    this.vignette = Math.min(1, this.vignette + 0.25 + amount01 * 0.65);
    this.shieldHoldT = 3.2;
    if (!this.domReady) return;
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('class', 'nms-dmg');
    el.setAttribute('d', CRESCENT);
    el.setAttribute('transform', `rotate(${(relAngleRad * 180 / Math.PI).toFixed(1)})`);
    this.els.blows.appendChild(el);
    this.damageArcs.push({ el, life: 1.1, max: 1.1 });
    while (this.damageArcs.length > 6) this.damageArcs.shift().el.remove();
  }

  update(dt, {
    active = false,
    paused = false,
    holstered = false,
    reloading = false,
    ads = 0,
    spread = 0.015,
    isShotgun = false,
    shield = 1,
    jets = 1,
  } = {}) {
    if (!this.domReady) return;

    const show = active && !paused;
    this.root.classList.toggle('hidden', !show);
    if (!show) return;

    // Away while the gun's own sight is up, a magazine is changed or no gun is out.
    this.cross ??= 0;
    const wanted = holstered || reloading ? 0 : Math.max(0, 1 - ads * 2.4);
    this.cross += (wanted - this.cross) * Math.min(1, dt * 16);
    this.els.crosshair.style.opacity = this.cross.toFixed(3);
    const gapPx = Math.max(5, Math.min(54, 4 + Math.tan(Math.max(0.002, spread)) * 560));
    const ring = Math.max(13, gapPx * 1.05);
    this.els.ring.style.display = isShotgun ? '' : 'none';
    this.els.ticks.style.display = isShotgun ? 'none' : '';
    if (isShotgun) for (const circle of this.els.rings) circle.setAttribute('r', ring.toFixed(1));
    else for (const [side, [x, y]] of Object.entries(WAY)) this.els.tick[side].setAttribute('transform', `translate(${(x * gapPx).toFixed(1)} ${(y * gapPx).toFixed(1)})`);
    // Clear of the sights however wide they stand.
    this.els.suitScale.setAttribute('transform', `scale(${Math.max(1, ((isShotgun ? ring : gapPx + 8) + 10) / RADIUS).toFixed(3)})`);

    if (this.hitTimer > 0) {
      this.hitTimer = Math.max(0, this.hitTimer - dt);
      const u = this.hitTimer / Math.max(0.01, this.hitDuration);
      const scale = this.hitKind === 'kill' ? 1.25 - u * 0.2 : 1.05 - u * 0.15;
      this.els.hit.style.opacity = Math.min(1, u * 1.5).toFixed(3);
      this.els.hit.setAttribute('transform', `scale(${scale.toFixed(3)})`);
    } else {
      this.els.hit.style.opacity = '0';
    }

    for (let i = this.damageArcs.length - 1; i >= 0; i--) {
      const arc = this.damageArcs[i];
      arc.life -= dt;
      if (arc.life <= 0) {
        arc.el.remove();
        this.damageArcs.splice(i, 1);
      } else {
        arc.el.style.opacity = Math.min(1, arc.life / arc.max * 1.6).toFixed(3);
      }
    }

    this.vignette = Math.max(0, this.vignette - dt * 1.8);
    this.els.vignette.style.opacity = this.vignette.toFixed(3);

    // The shield is only there while it is short of whole, and just after.
    this.shield = Math.max(0, Math.min(1, shield));
    if (this.shield < 0.995) this.shieldHoldT = 1.6;
    else this.shieldHoldT = Math.max(0, this.shieldHoldT - dt);
    this.els.suit.classList.toggle('is-on', this.shieldHoldT > 0);
    this.els.suit.classList.toggle('is-low', this.shield < 0.35);
    this.jetsHoldT = jets < 0.995 ? 1.1 : Math.max(0, (this.jetsHoldT ?? 0) - dt);
    this.els.jets.classList.toggle('is-on', this.jetsHoldT > 0);
    this.els.jets.classList.toggle('is-low', jets < 0.22);
    const fuel = Math.round(jets * 200) / 200;
    if (this.fuel !== fuel) { this.fuel = fuel; this.els.jetsLeft.setAttribute('d', jetArc(fuel)); this.els.jetsLeft.style.opacity = fuel > 0 ? '1' : '0'; }
    const left = Math.round(this.shield * 200) / 200;
    if (this.drawn !== left) {
      this.drawn = left;
      this.els.suitLeft.setAttribute('d', shieldArc(left));
      this.els.suitLeft.style.opacity = left > 0 ? '1' : '0';
    }
  }

  dispose() {
    if (this.root) this.root.remove();
    this.domReady = false;
  }
}
