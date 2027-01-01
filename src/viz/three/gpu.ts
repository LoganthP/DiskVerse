import {
  BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry,
  LineBasicMaterial, LineSegments, Mesh, ShaderMaterial, type Object3D,
} from 'three';

/** Colours are display values already; the shaders pass them through without conversion. */
const LIGHT = 'vec3 L = normalize(vec3(-.45, .8, .62));';

const solidMaterial = () => new ShaderMaterial({
  uniforms: { bg: { value: new Color() } },
  vertexShader: `attribute vec4 iPos; attribute vec4 iCol; varying vec3 vN; varying vec3 vV; varying vec4 vC;
    void main() { vC = iCol; vN = normalize(mat3(viewMatrix) * position); vec4 p = viewMatrix * vec4(iPos.xyz + position * iPos.w, 1.); vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
  fragmentShader: `uniform vec3 bg; varying vec3 vN; varying vec3 vV; varying vec4 vC;
    void main() { vec3 n = normalize(vN); vec3 v = normalize(vV); ${LIGHT}
      float d = dot(n, L) * .5 + .5; float s = pow(max(dot(n, normalize(L + v)), 0.), 42.); float rim = pow(1. - max(dot(n, v), 0.), 3.);
      vec3 c = vC.rgb * (.36 + .74 * d * d) + s * .16 + vC.rgb * rim * .28;
      gl_FragColor = vec4(mix(bg, c, vC.a), 1.); }`,
});
/** A shell that is clear in the middle and glows at its edge. `a` above 1 draws a selection halo. */
const shellMaterial = () => new ShaderMaterial({
  transparent: true, depthWrite: false,
  vertexShader: `attribute vec4 iPos; attribute vec4 iCol; varying float vF; varying vec4 vC;
    void main() { vC = iCol; vec3 n = normalize(mat3(viewMatrix) * position); vec4 p = viewMatrix * vec4(iPos.xyz + position * iPos.w, 1.); vF = 1. - abs(dot(n, normalize(-p.xyz))); gl_Position = projectionMatrix * p; }`,
  fragmentShader: `varying float vF; varying vec4 vC;
    void main() { bool halo = vC.a > 1.; float w = fwidth(vF); float a = halo ? smoothstep(.8 - w, .97, vF) * (vC.a - 1.) : (.03 + .58 * pow(vF, 3.)) * vC.a; gl_FragColor = vec4(vC.rgb * a, a); }`,
  premultipliedAlpha: true,
});
/** Bends a unit block into a ring segment. */
const arcMaterial = () => new ShaderMaterial({
  uniforms: { bg: { value: new Color() }, ink: { value: new Color() } }, side: DoubleSide,
  vertexShader: `attribute vec3 face; attribute vec4 iA; attribute vec4 iB; attribute vec4 iC; varying vec3 vN; varying vec3 vV; varying vec4 vC; varying vec3 vE; varying vec2 vS; varying float vM;
    void main() { float a = mix(iA.x, iA.y, position.x); float r = mix(iA.z, iA.w, position.z); vec3 o = vec3(sin(a), 0., -cos(a)); vec3 t = vec3(cos(a), 0., sin(a));
      vec3 w = o * r; w.y = mix(iB.x, iB.y, position.y); vC = iC; vE = vec3(position.x, position.z, face.y); vS = vec2((iA.y - iA.x) * r, iA.w - iA.z); vM = iB.z;
      // The mesh itself is moved so that the camera target is the origin: its matrix must take part.
      vN = normalize(mat3(modelViewMatrix) * (o * face.x + vec3(0., 1., 0.) * face.y + t * face.z)); vec4 p = modelViewMatrix * vec4(w, 1.); vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
  fragmentShader: `uniform vec3 bg; uniform vec3 ink; varying vec3 vN; varying vec3 vV; varying vec4 vC; varying vec3 vE; varying vec2 vS; varying float vM;
    void main() { vec3 n = normalize(vN); vec3 v = normalize(vV); if (dot(n, v) < 0.) n = -n; ${LIGHT}
      float d = dot(n, L) * .5 + .5; float s = pow(max(dot(n, normalize(L + v)), 0.), 30.);
      vec3 c = vC.rgb * (.34 + .74 * d) + s * .06;
      if (vE.z > .5) { vec2 e = min(vec2(vE.x, vE.y), 1. - vec2(vE.x, vE.y)) * vS; float m = min(e.x, e.y); float w = max(fwidth(m), 1e-4);
        c *= mix(1.16, 1., smoothstep(w * .6, w * 2., m)); if (vM > .5) c = mix(ink, c, smoothstep(w * 2.2, w * 3.2, m)); }
      else c *= .82;
      gl_FragColor = vec4(mix(bg, c, vC.a), 1.); }`,
});

/** One shape drawn many times. Buffers are reused; only the filled part is sent to the GPU. */
export class Batch {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private attrs: InstancedBufferAttribute[];
  n = 0;
  constructor(shape: BufferGeometry, material: ShaderMaterial, names: string[], readonly max: number) {
    const g = new InstancedBufferGeometry();
    g.index = shape.index;
    for (const [k, v] of Object.entries(shape.attributes)) g.setAttribute(k, v);
    this.attrs = names.map((name) => {
      const a = new InstancedBufferAttribute(new Float32Array(max * 4), 4);
      a.setUsage(DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    });
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
  }
  clear() {
    this.n = 0;
  }
  push(...v: number[]) {
    if (this.n >= this.max) return;
    this.attrs.forEach((a, i) => a.array.set(v.slice(i * 4, i * 4 + 4), this.n * 4));
    this.n++;
  }
  flush() {
    this.mesh.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * 4);
      a.needsUpdate = this.n > 0;
    }
  }
}

function block(cuts: number): BufferGeometry {
  const [pos, face, index]: [number[], number[], number[]] = [[], [], []];
  // Each face is a strip along the angle: [y, z] of its two edges and its normal (out, up, along).
  const strips: [number, number, number, number, number, number, number][] = [[1, 0, 1, 1, 0, 1, 0], [1, 1, 0, 1, 1, 0, 0], [1, 0, 0, 0, -1, 0, 0]];
  for (const [y0, z0, y1, z1, a, b, c] of strips) {
    const from = pos.length / 3;
    for (let i = 0; i <= cuts; i++) {
      pos.push(i / cuts, y0, z0, i / cuts, y1, z1);
      face.push(a, b, c, a, b, c);
      if (i < cuts) index.push(from + i * 2, from + i * 2 + 1, from + i * 2 + 2, from + i * 2 + 1, from + i * 2 + 3, from + i * 2 + 2);
    }
  }
  for (const x of [0, 1]) {
    const from = pos.length / 3;
    pos.push(x, 0, 0, x, 1, 0, x, 1, 1, x, 0, 1);
    for (let i = 0; i < 4; i++) face.push(0, 0, x ? 1 : -1);
    index.push(from, from + 1, from + 2, from, from + 2, from + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('face', new Float32BufferAttribute(face, 3));
  g.setIndex(index);
  return g;
}

const ball = (detail: number) => {
  const g = new IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  return g;
};

/** Everything that lives on the GPU, shared by both views and freed together. */
export class Gpu {
  solid = solidMaterial();
  shell = shellMaterial();
  arc = arcMaterial();
  line = new LineBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false });
  /** Detail levels from fine to coarse. */
  balls = [ball(14), ball(4), ball(1)].map((g) => new Batch(g, this.solid, ['iPos', 'iCol'], 4000));
  shells = [ball(30), ball(10), ball(3)].map((g) => new Batch(g, this.shell, ['iPos', 'iCol'], 3000));
  arcs = [block(96), block(20), block(4)].map((g) => new Batch(g, this.arc, ['iA', 'iB', 'iC'], 3000));
  links = new LineSegments(new BufferGeometry(), this.line);
  private linkPos = new Float32BufferAttribute(new Float32Array(400 * 6), 3);
  constructor() {
    this.linkPos.setUsage(DynamicDrawUsage);
    this.links.geometry.setAttribute('position', this.linkPos);
    this.links.frustumCulled = false;
    this.shells.forEach((s) => { s.mesh.renderOrder = 2; });
    this.links.renderOrder = 1;
  }
  objects(): Object3D[] {
    return [...this.balls, ...this.arcs, ...this.shells].map((b) => b.mesh as Object3D).concat(this.links);
  }
  colors(bg: string, ink: string) {
    // Raw display values: no colour-space conversion.
    const put = (c: Color, hex: string) => c.setRGB(...([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]));
    put(this.solid.uniforms.bg.value, bg);
    put(this.arc.uniforms.bg.value, bg);
    put(this.arc.uniforms.ink.value, ink);
    put(this.line.color, ink);
  }
  clear() {
    for (const b of [...this.balls, ...this.shells, ...this.arcs]) b.clear();
  }
  flush(links: number[]) {
    for (const b of [...this.balls, ...this.shells, ...this.arcs]) b.flush();
    const n = Math.min(links.length, 400 * 6);
    this.linkPos.array.set(n === links.length ? links : links.slice(0, n));
    this.linkPos.needsUpdate = true;
    this.links.geometry.setDrawRange(0, n / 3);
    this.links.visible = n > 0;
  }
  dispose() {
    for (const b of [...this.balls, ...this.shells, ...this.arcs]) b.mesh.geometry.dispose();
    this.links.geometry.dispose();
    for (const m of [this.solid, this.shell, this.arc, this.line]) m.dispose();
  }
}
