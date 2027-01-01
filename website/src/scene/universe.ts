import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, ExtrudeGeometry, Group, InstancedBufferAttribute, InstancedBufferGeometry,
  LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, OneFactor, PerspectiveCamera, Points, PointsMaterial, Scene, ShaderMaterial, Shape as Outline, SphereGeometry, Vector3, WebGLRenderer,
} from 'three';
import { files, folders, random } from '../lib/data';
import { arcs, galaxy, RING, sunburst, treemap, type V3 } from './layout';

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (from: number, to: number, rate: number, dt: number) => mix(from, to, 1 - Math.exp(-rate * dt));

const VERTEX = /* glsl */ `
attribute vec3 p0, p1, p2, s0, s1, s2, tint;
attribute float turn, folder, lag;
uniform float uS, uTime, uCalm;
uniform float uHover, uFolder;
varying vec3 vN, vV, vTint;
varying float vLit, vDim, vDepth;
void main() {
  float i = float(gl_InstanceID);
  float k = min(floor(uS), 1.0);
  // Every file leaves a little later than the one before.
  float t = clamp(((uS - k) - lag * 0.45) / 0.55, 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t);
  float w0 = k < 0.5 ? 1.0 - t : 0.0;
  float w1 = k < 0.5 ? t : 1.0 - t;
  float w2 = k < 0.5 ? 0.0 : t;
  vec3 at = p0 * w0 + p1 * w1 + p2 * w2;
  at.y += sin(3.14159 * t) * (0.25 + lag * 0.9);
  at.y += sin(uTime * 0.6 + lag * 40.0) * 0.018 * w0 * uCalm;
  vec3 size = s0 * w0 + s1 * w1 + s2 * w2;
  float round = smoothstep(0.35, 1.0, w0);
  vec3 ball = normalize(position) * 0.5;
  vec3 local = mix(position, ball, round);
  vec3 n = normalize(mix(normal, normalize(position), round));
  float mine = step(abs(i - uHover), 0.5);
  local *= size * (1.0 + mine * 0.12 * round);
  float a = turn * w1;
  mat2 r = mat2(cos(a), -sin(a), sin(a), cos(a));
  local.xz = r * local.xz;
  n.xz = r * n.xz;
  vec4 world = modelMatrix * vec4(at + local, 1.0);
  vec4 view = viewMatrix * world;
  vN = normalize(mat3(modelMatrix) * n);
  vV = normalize(cameraPosition - world.xyz);
  vTint = tint;
  vLit = mine;
  vDim = uFolder < -0.5 ? 0.0 : step(0.5, abs(folder - uFolder));
  vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}`;
const FRAGMENT = /* glsl */ `
precision highp float;
varying vec3 vN, vV, vTint;
varying float vLit, vDim, vDepth;
uniform vec3 uBack;
uniform float uFog;
void main() {
  vec3 n = normalize(vN);
  float key = max(dot(n, normalize(vec3(0.45, 0.8, 0.5))), 0.0);
  float back = max(dot(n, normalize(vec3(-0.7, -0.15, -0.5))), 0.0);
  float rim = pow(1.0 - max(dot(n, vV), 0.0), 3.0);
  vec3 c = vTint * (0.30 + key * 0.85) + vec3(0.22, 0.30, 0.85) * back * 0.35 + vec3(0.35, 0.85, 1.0) * rim * 0.30;
  c += vTint * vLit * 0.55 + vLit * 0.12;
  c = mix(c, uBack * 1.9 + vTint * 0.05, vDim * 0.86);
  c = mix(c, uBack, clamp((vDepth - uFog) / 9.0, 0.0, 0.8));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;
const HALO = /* glsl */ `
varying vec3 vN, vV;
uniform vec3 uTint; uniform float uA;
void main() { float f = pow(1.0 - abs(dot(normalize(vN), vV)), 2.4); gl_FragColor = vec4(uTint * (f + 0.05) * uA, 0.0); }`;

export interface Look { yaw: number; pitch: number; far: number; target: V3; shift: number; drop: number }
export interface Options { host: HTMLElement; canvas: HTMLCanvasElement; calm: boolean; onHover: (file: number | null, x: number, y: number) => void; onPick: (folder: number | null) => void }

/** The sample drive in three dimensions. One set of spheres and boxes takes three shapes, all moved by the graphics card. */
export class Universe {
  /** 0 galaxy, 1 sunburst, 2 treemap, and everything in between. */
  state = 0;
  private shown = 0;
  /** 0 is the opening view with text beside it, 1 the demonstration. */
  stage = 0;
  folder: number | null = null;
  calm: boolean;
  zoom = 1;
  private shapes = [galaxy(), sunburst(), treemap()];
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(36, 1, 0.1, 60);
  private files: Mesh;
  private mat: ShaderMaterial;
  private sky = new Group();
  private rings: Mesh[] = [];
  private arcs: Mesh[] = [];
  private halos: Mesh[] = [];
  private lines: LineSegments;
  private dust: Points;
  private now: Look = { yaw: 0.5, pitch: 0.3, far: 11, target: [0, 0, 0], shift: 0, drop: 0 };
  private drag = { yaw: 0, pitch: 0 };
  private tilt = { x: 0, y: 0 };
  private spin = 0;
  private held: { id: number; x: number; y: number; moved: boolean } | null = null;
  private raf = 0;
  private last = 0;
  private awake = false;
  private off: (() => void)[] = [];
  onFrame: () => void = () => {};

  constructor(private o: Options) {
    this.calm = o.calm;
    this.renderer = new WebGLRenderer({ canvas: o.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0, 0);
    const g = new InstancedBufferGeometry();
    const cube = new BoxGeometry(1, 1, 1, 7, 7, 7);
    g.index = cube.index;
    g.setAttribute('position', cube.getAttribute('position'));
    g.setAttribute('normal', cube.getAttribute('normal'));
    g.instanceCount = files.length;
    const put = (name: string, a: Float32Array, n: number) => g.setAttribute(name, new InstancedBufferAttribute(a, n));
    this.shapes.forEach((s, i) => { put(`p${i}`, s.at, 3); put(`s${i}`, s.size, 3); });
    put('turn', this.shapes[1].turn, 1);
    const r = random(3);
    const tint = new Float32Array(files.length * 3);
    const c = new Color();
    files.forEach((f, i) => { c.set(folders[f.folder].color).offsetHSL((r() - 0.5) * 0.035, 0, (r() - 0.5) * 0.13).toArray(tint, i * 3); });
    put('tint', tint, 3);
    put('folder', Float32Array.from(files, (f) => f.folder), 1);
    put('lag', Float32Array.from(files, (f) => clamp(f.folder / folders.length * 0.7 + r() * 0.3)), 1);
    const back = new Color('#070c1f');
    this.mat = new ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { uS: { value: 0 }, uTime: { value: 0 }, uCalm: { value: 1 }, uHover: { value: -1 }, uFolder: { value: -1 }, uBack: { value: back }, uFog: { value: 9 } } });
    this.files = new Mesh(g, this.mat);
    this.files.frustumCulled = false;
    this.scene.add(this.files, this.sky);

    // Folder shells, and threads from the centre to each folder.
    const ball = new SphereGeometry(1, 40, 28);
    const line: number[] = [];
    this.shapes[0].folders.forEach((f, i) => {
      const halo = new Mesh(ball, new ShaderMaterial({
        vertexShader: 'varying vec3 vN, vV; void main(){ vec4 w = modelMatrix*vec4(position,1.); vN = normalize(mat3(modelMatrix)*normal); vV = normalize(cameraPosition-w.xyz); gl_Position = projectionMatrix*viewMatrix*w; }',
        fragmentShader: HALO, uniforms: { uTint: { value: new Color(folders[i].color) }, uA: { value: 0.5 } }, transparent: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, depthWrite: false,
      }));
      halo.position.set(...f.at);
      halo.scale.setScalar(f.r * 1.12);
      this.halos.push(halo);
      this.sky.add(halo);
      const a = new Vector3(0, 0, 0);
      const b = new Vector3(...f.at);
      const bow = b.clone().multiplyScalar(0.5).add(new Vector3(-b.z, 0.6, b.x).multiplyScalar(0.18));
      let p = a;
      for (let k = 1; k <= 18; k++) {
        const t = k / 18;
        const q = a.clone().multiplyScalar((1 - t) ** 2).add(bow.clone().multiplyScalar(2 * t * (1 - t))).add(b.clone().multiplyScalar(t * t));
        line.push(...p.toArray(), ...q.toArray());
        p = q;
      }
    });
    const lg = new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(line), 3));
    this.lines = new LineSegments(lg, new LineBasicMaterial({ color: '#7aa2ff', transparent: true, opacity: 0.35, depthWrite: false }));
    this.sky.add(this.lines);

    // Rings around the sphere: arcs in proportion to the folders. They become the inner ring of the sunburst.
    const ring = arcs();
    const arc = (from: number, to: number, r0: number, r1: number, h: number) => {
      const s = new Outline();
      s.absarc(0, 0, r1, from, to, false);
      s.absarc(0, 0, r0, to, from, true);
      return new ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 48 }).rotateX(Math.PI / 2).translate(0, h, 0);
    };
    ring.forEach((a, i) => {
      const m = new Mesh(arc(a.from + 0.012, a.to - 0.012, RING.inner, RING.folder, 0.12), new MeshBasicMaterial({ color: new Color(folders[i].color).multiplyScalar(0.62), transparent: true, side: DoubleSide }));
      this.arcs.push(m);
      this.scene.add(m);
      for (const [r0, w, tiltX, tiltZ, a0] of [[3.95, 0.045, 0.34, 0.1, 0.9], [4.35, 0.016, 0.34, 0.1, 0.5]] as const) {
        const o = new Mesh(arc(a.from + 0.03, a.to - 0.03, r0, r0 + w, 0.008), new MeshBasicMaterial({ color: folders[i].color, transparent: true, opacity: a0, side: DoubleSide, depthWrite: false }));
        o.rotation.set(tiltX, 0, tiltZ);
        o.userData.a = a0;
        this.rings.push(o);
        this.sky.add(o);
      }
    });

    const d = new Float32Array(700 * 3);
    for (let i = 0; i < 700; i++) { const q = 5 + r() * 9; const y = r() * 2 - 1; const a = r() * 6.283; const e = Math.sqrt(1 - y * y); d.set([Math.cos(a) * e * q, y * q * 0.7, Math.sin(a) * e * q], i * 3); }
    this.dust = new Points(new BufferGeometry().setAttribute('position', new BufferAttribute(d, 3)), new PointsMaterial({ color: '#9fc2ff', size: 1.7, sizeAttenuation: false, transparent: true, opacity: 0.55, depthWrite: false }));
    this.scene.add(this.dust);
    this.listen();
    this.resize();
    this.now = this.want();
  }

  private listen() {
    const c = this.o.canvas;
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, k: K, f: (e: HTMLElementEventMap[K]) => void) => { t.addEventListener(k, f as EventListener, { passive: true }); this.off.push(() => t.removeEventListener(k, f as EventListener)); };
    on(c, 'pointerdown', (e) => { this.held = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; });
    on(window, 'pointermove' as 'pointermove', (e) => {
      this.tilt = { x: e.clientX / innerWidth - 0.5, y: e.clientY / innerHeight - 0.5 };
      if (this.held) {
        const [dx, dy] = [e.clientX - this.held.x, e.clientY - this.held.y];
        if (!this.held.moved && Math.hypot(dx, dy) < 5) return;
        if (!this.held.moved) { this.held.moved = true; c.setPointerCapture(this.held.id); }
        this.drag.yaw -= dx * 0.006;
        this.drag.pitch = clamp(this.drag.pitch + dy * 0.004, -0.7, 0.7);
        this.held.x = e.clientX; this.held.y = e.clientY;
        this.hover(null, 0, 0);
      } else if (e.target === c && e.pointerType !== 'touch') {
        const b = c.getBoundingClientRect();
        this.hover(this.at(e.clientX - b.left, e.clientY - b.top), e.clientX, e.clientY);
      } else this.hover(null, 0, 0);
      this.wake();
    });
    on(c, 'pointerup', (e) => {
      if (this.held && !this.held.moved && this.stage > 0.5) {
        const b = c.getBoundingClientRect();
        const f = this.at(e.clientX - b.left, e.clientY - b.top);
        this.o.onPick(f === null ? null : files[f].folder === this.folder ? null : files[f].folder);
      }
      this.held = null;
    });
    on(c, 'pointercancel', () => { this.held = null; });
    on(c, 'pointerleave', () => this.hover(null, 0, 0));
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.o.host);
    this.off.push(() => ro.disconnect());
  }

  private over: number | null = null;
  private hover(f: number | null, x: number, y: number) {
    if (this.stage < 0.5) f = null;
    if (f === null && this.over === null) return;
    this.over = f;
    this.mat.uniforms.uHover.value = f ?? -1;
    this.o.canvas.style.cursor = f === null ? '' : 'pointer';
    this.o.onHover(f, x, y);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.o.host;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, w > 1600 ? 1.5 : 1.75));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.wake();
  }

  /** The view for the current state, before the visitor turns it. */
  private want(): Look {
    const wide = this.camera.aspect > 1.15;
    const s = this.shown;
    const [a, b] = s <= 1 ? [0, 1] : [1, 2];
    const t = smooth(s - a);
    const fit = wide ? 1 : Math.max(1, 0.93 / Math.max(0.42, this.camera.aspect));
    const base = [{ pitch: 0.26, far: 12.9 }, { pitch: 0.9, far: 11.4 }, { pitch: 1.2, far: 13.2 }];
    const look: Look = { yaw: mix([0, 0, 0][a], 0, t), pitch: mix(base[a].pitch, base[b].pitch, t), far: mix(base[a].far, base[b].far, t) * fit * this.zoom, target: [0, 0, 0], shift: 0, drop: 0 };
    if (this.folder !== null) {
      const [p, q] = [this.shapes[a].folders[this.folder], this.shapes[b].folders[this.folder]];
      look.target = p.at.map((v, k) => mix(v, q.at[k], t)) as V3;
      look.far = (2.1 + mix(p.r, q.r, t) * 3.1) * Math.sqrt(fit) * this.zoom;
    }
    // Beside the headline on a wide window, above it on a narrow one.
    const open = 1 - smooth(clamp(this.stage));
    look.shift = wide ? open * 0.23 + (1 - open) * (this.folder === null ? 0.025 - 0.05 * clamp(s - 1) : 0) : 0;
    look.drop = (1 - open) * (wide ? 0.055 : 0.08) - open * (wide ? 0 : 0.21);
    look.far *= 1 + open * (wide ? 0 : 0.06);
    return look;
  }

  wake() { if (!this.awake) return; if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame); } }
  run(on: boolean) { this.awake = on; if (on) this.wake(); else { cancelAnimationFrame(this.raf); this.raf = 0; } }

  private frame = (time: number) => {
    this.raf = 0;
    const dt = clamp((time - this.last) / 1000, 0, 0.05);
    this.last = time;
    const quick = this.calm ? 1e9 : 1;
    this.shown = this.calm ? this.state : ease(this.shown, this.state, 7, dt);
    if (Math.abs(this.shown - this.state) < 0.0005) this.shown = this.state;
    const turning = !this.calm && !this.held && this.folder === null;
    if (turning) this.spin += dt * 0.07 * (1 - clamp(this.shown - 1)) * (this.stage > 0.5 ? 0.6 : 1);
    // The treemap has an upright position; what was turned before unwinds.
    const upright = clamp(this.shown - 1);
    const w = this.want();
    const n = this.now;
    const rate = 5 * quick;
    n.pitch = ease(n.pitch, w.pitch, rate, dt);
    n.far = ease(n.far, w.far, rate, dt);
    n.shift = ease(n.shift, w.shift, rate, dt);
    n.drop = ease(n.drop, w.drop, rate, dt);
    for (let k = 0; k < 3; k++) n.target[k] = ease(n.target[k], w.target[k], rate, dt);
    if (this.stage < 0.3) this.drag.pitch = ease(this.drag.pitch, 0, 3, dt);
    let yaw = 0.55 + this.spin + this.drag.yaw;
    if (upright > 0) { const full = Math.round(yaw / (Math.PI * 2)) * Math.PI * 2; yaw = mix(yaw, full + clamp(this.drag.yaw, -0.5, 0.5), smooth(upright)); }
    n.yaw = this.calm || this.held ? yaw : ease(n.yaw, yaw, 9, dt);
    const lean = this.calm ? 0 : 1;
    const pitch = clamp(n.pitch + this.drag.pitch + this.tilt.y * 0.12 * lean, -0.35, 1.5);
    const y = n.yaw + this.tilt.x * 0.22 * lean;
    const [tx, ty, tz] = n.target;
    this.camera.position.set(tx + Math.sin(y) * Math.cos(pitch) * n.far, ty + Math.sin(pitch) * n.far, tz + Math.cos(y) * Math.cos(pitch) * n.far);
    this.camera.lookAt(tx, ty, tz);
    const { clientWidth: cw, clientHeight: ch } = this.o.host;
    this.camera.setViewOffset(cw, ch, -n.shift * cw, -n.drop * ch, cw, ch);

    const u = this.mat.uniforms;
    u.uS.value = this.shown;
    u.uTime.value = time / 1000;
    u.uCalm.value = this.calm ? 0 : 1;
    u.uFolder.value = this.folder ?? -1;
    u.uFog.value = n.far - 1.5;
    const g = clamp(1 - this.shown * 2.2);
    this.sky.visible = g > 0.01;
    this.halos.forEach((h, i) => { (h.material as ShaderMaterial).uniforms.uA.value = 0.5 * g * (this.folder === null || this.folder === i ? 1 : 0.12); });
    (this.lines.material as LineBasicMaterial).opacity = 0.32 * g;
    this.rings.forEach((m, i) => { (m.material as MeshBasicMaterial).opacity = m.userData.a * g; m.rotation.y = this.calm ? 0 : (time / 1000) * (i % 2 ? -0.03 : 0.045); });
    const s1 = clamp(1 - Math.abs(this.shown - 1) * 1.8);
    this.arcs.forEach((m, i) => { m.visible = s1 > 0.01; (m.material as MeshBasicMaterial).opacity = s1 * (this.folder === null || this.folder === i ? 1 : 0.15); m.scale.setScalar(0.6 + 0.4 * smooth(s1)); });
    if (!this.calm) this.dust.rotation.y = time / 90000;
    this.renderer.render(this.scene, this.camera);
    this.onFrame();
    const still = this.calm && this.shown === this.state;
    if (this.awake && !still) this.raf = requestAnimationFrame(this.frame);
  };

  /** Centre of a file in the shape shown, without the small delays of the flight. */
  private where(i: number): { at: Vector3; size: V3; turn: number } {
    const k = Math.min(1, Math.floor(this.shown));
    const t = smooth(clamp(this.shown - k));
    const [a, b] = [this.shapes[k], this.shapes[k + 1]];
    const m = (x: Float32Array, y: Float32Array, n: number) => mix(x[i * 3 + n], y[i * 3 + n], t);
    return { at: new Vector3(m(a.at, b.at, 0), m(a.at, b.at, 1), m(a.at, b.at, 2)), size: [m(a.size, b.size, 0), m(a.size, b.size, 1), m(a.size, b.size, 2)], turn: mix(a.turn[i], b.turn[i], t) };
  }

  /** The file under a point of the canvas. */
  private at(x: number, y: number): number | null {
    const { clientWidth: w, clientHeight: h } = this.o.host;
    const from = this.camera.position;
    const dir = new Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5).unproject(this.camera).sub(from).normalize();
    let best: number | null = null;
    let near = Infinity;
    const balls = this.shown < 0.3;
    for (let i = 0; i < files.length; i++) {
      const f = this.where(i);
      const o = from.clone().sub(f.at);
      let hit: number;
      if (balls) {
        const r = Math.max(f.size[0] / 2, 0.045);
        const b = o.dot(dir);
        const q = b * b - o.lengthSq() + r * r;
        if (q < 0) continue;
        hit = -b - Math.sqrt(q);
      } else {
        const [c, s] = [Math.cos(f.turn), Math.sin(f.turn)];
        // The inverse of the turn in the vertex shader.
        const back = (v: Vector3) => [v.x * c - v.z * s, v.y, v.x * s + v.z * c];
        const [p, d] = [back(o), back(dir)];
        let [lo, hi] = [-Infinity, Infinity];
        for (let k = 0; k < 3; k++) { const [u, v] = [(-f.size[k] / 2 - p[k]) / d[k], (f.size[k] / 2 - p[k]) / d[k]]; lo = Math.max(lo, Math.min(u, v)); hi = Math.min(hi, Math.max(u, v)); }
        if (hi < lo || hi < 0) continue;
        hit = lo;
      }
      if (hit > 0 && hit < near) { near = hit; best = i; }
    }
    return best;
  }

  /** Where the name of each folder belongs on the canvas. */
  labels(): { x: number; y: number; on: boolean }[] {
    const { clientWidth: w, clientHeight: h } = this.o.host;
    const k = Math.min(1, Math.floor(this.shown));
    const t = smooth(clamp(this.shown - k));
    return folders.map((_, i) => {
      const [a, b] = [this.shapes[k].folders[i], this.shapes[k + 1].folders[i]];
      const lift = (1 - clamp(this.shown)) * a.r * 1.15;
      const p = new Vector3(mix(a.at[0], b.at[0], t), mix(a.at[1], b.at[1], t) + lift, mix(a.at[2], b.at[2], t));
      const far = p.distanceTo(this.camera.position);
      p.project(this.camera);
      return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, on: p.z < 1 && (this.shown > 0.5 || far < this.now.far + 1.2) };
    });
  }
}
