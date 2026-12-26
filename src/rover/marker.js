// Where the machine is to be set down, drawn in light on the ground itself: its
// outline as it will stand, a post at each corner, and which way it will face.
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';

const HALF = [2.05, 3.65], ROUND = .9, POST = 1.15, WIDE = .055;
const GOOD = [.55, .92, 1.0], BAD = [1.0, .42, .12];

function outline() {
  const [w, l] = HALF, out = [];
  for (const [cx, cz, a0] of [[w - ROUND, -l + ROUND, -Math.PI / 2], [w - ROUND, l - ROUND, 0], [-w + ROUND, l - ROUND, Math.PI / 2], [-w + ROUND, -l + ROUND, Math.PI]]) {
    for (let i = 0; i <= 6; i++) { const a = a0 + i / 6 * Math.PI / 2; out.push([cx + Math.cos(a) * ROUND, cz + Math.sin(a) * ROUND]); }
  }
  // even steps, so that it lies on the ground and the light runs along it
  const line = [], step = .28;
  for (let i = 0; i < out.length; i++) {
    const a = out[i], b = out[(i + 1) % out.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) line.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return line;
}

export class Marker {
  constructor(scene) { this.scene = scene; this.amount = 0; this.tint = [...GOOD]; }

  #build() {
    const at = [], look = [], index = [];                 // look: across (-1..1), along (metres), height share, which part
    this.feet = [];
    const strip = (points, closed, width, part) => {
      let along = 0;
      const n = points.length;
      for (let i = 0; i < n + (closed ? 1 : 0); i++) {
        const p = points[i % n], a = points[(i + n - 1) % n], b = points[(i + 1) % n], open = !closed && (i === 0 || i === n - 1);
        const tx = open ? (i ? p[0] - a[0] : b[0] - p[0]) : b[0] - a[0], tz = open ? (i ? p[1] - a[1] : b[1] - p[1]) : b[1] - a[1], l = Math.hypot(tx, tz) || 1;
        if (i) { const q = points[i - 1]; along += Math.hypot(p[0] - q[0], p[1] - q[1]); }
        for (const s of [-1, 1]) { this.feet.push([p[0] - tz / l * s * width, p[1] + tx / l * s * width, 0]); at.push(0, 0, 0); look.push(s, along, 0, part); }
        if (i) { const k = at.length / 3 - 4; index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
      }
    };
    strip(outline(), true, WIDE, 0);
    for (const s of [-1, 1]) strip([[s * 1.35, .1 - 1.2], [s * .68, -.55 - 1.2], [0, -1.2 - 1.2]], false, WIDE, 1);
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) for (const turn of [0, 1]) {
      const px = x * (HALF[0] - .26), pz = z * (HALF[1] - .26), k = at.length / 3;
      for (const up of [0, 1]) for (const s of [-1, 1]) { this.feet.push([px + (turn ? 0 : s * WIDE), pz + (turn ? s * WIDE : 0), up * POST]); at.push(0, 0, 0); look.push(s, 0, up, 2); }
      index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.at = new THREE.BufferAttribute(new Float32Array(at), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aLook', new THREE.BufferAttribute(new Float32Array(look), 4));
    g.setIndex(index);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 9);
    this.uniforms = { uTint: { value: new THREE.Vector4() }, uBeat: { value: new THREE.Vector4() } };
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute vec4 aLook; varying vec4 v; void main() { v = aLook; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec4 uTint, uBeat; varying vec4 v; void main() {
        float a = (1.0 - v.x * v.x); if (v.w > 1.5) a *= pow(1.0 - v.z, 1.6) * 1.3; else a *= 0.55 + 0.9 * exp(-6.0 * fract(uBeat.y - v.y / 6.0)) * step(v.w, 0.5) + 0.35 * step(0.5, v.w);
        gl_FragColor = vec4(uTint.rgb * a * uTint.a, 1.0); }` });
    material.name = 'rover-marker';
    webgpuPort('rover-marker')?.(material);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'rover-marker';
    this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.renderOrder = 31; this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  /** Lies it on the ground of `patch`, whose middle and -Z it marks. */
  lay(patch) {
    if (!this.mesh) this.#build();
    this.feet.forEach(([x, z, up], i) => this.at.setXYZ(i, x, patch.height(x, z) + .07 + up, z));
    this.at.needsUpdate = true;
  }

  update(dt, shown, good) {
    this.amount += ((shown ? 1 : 0) - this.amount) * (1 - Math.exp(-dt * (shown ? 9 : 4)));
    if (!this.mesh) return;
    this.mesh.visible = this.amount > .01;
    if (!this.mesh.visible) return;
    const aim = good ? GOOD : BAD;
    for (let i = 0; i < 3; i++) this.tint[i] += (aim[i] - this.tint[i]) * (1 - Math.exp(-dt * 12));
    this.uniforms.uTint.value.set(...this.tint, this.amount * (this.gain ?? 1.6));
    this.uniforms.uBeat.value.y = (this.uniforms.uBeat.value.y + dt * (good ? .55 : 0)) % 1000;
  }
}
