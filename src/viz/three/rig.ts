/** Camera state: a point to look at, a direction and a distance. Plain doubles, because deep
 *  folders are millions of times smaller than the drive around them. */
export interface View { x: number; y: number; z: number; theta: number; phi: number; d: number }
const KEYS = ['x', 'y', 'z', 'theta', 'phi', 'd'] as const;

/**
 * A critically damped spring towards a goal. Changing the goal mid-flight keeps the current
 * speed, so every movement can be interrupted without a jump.
 */
export class Rig {
  at: View;
  goal: View;
  private v: View = { x: 0, y: 0, z: 0, theta: 0, phi: 0, d: 0 };
  /** Seconds a movement roughly takes. */
  time = 0.5;
  minD = 0;
  maxD = Infinity;
  minPhi = 0.12;
  maxPhi = 3.0;
  /** The target stays inside this sphere, so the scene cannot be lost. */
  bound = { x: 0, y: 0, z: 0, r: Infinity };
  constructor(v: View) {
    this.at = { ...v };
    this.goal = { ...v };
  }
  fly(goal: Partial<View>, time = 0.62) {
    this.goal = { ...this.goal, ...goal };
    // Turn the short way round.
    this.at.theta += Math.round((this.goal.theta - this.at.theta) / (2 * Math.PI)) * 2 * Math.PI;
    this.time = time;
    this.limit();
  }
  jump(goal: Partial<View> = {}) {
    this.goal = { ...this.goal, ...goal };
    this.limit();
    this.at = { ...this.goal };
    for (const k of KEYS) this.v[k] = 0;
  }
  private limit() {
    const [g, b] = [this.goal, this.bound];
    g.phi = Math.min(this.maxPhi, Math.max(this.minPhi, g.phi));
    g.d = Math.min(this.maxD, Math.max(this.minD, g.d));
    const off = Math.hypot(g.x - b.x, g.y - b.y, g.z - b.z);
    if (off > b.r) for (const k of ['x', 'y', 'z'] as const) g[k] = b[k] + ((g[k] - b[k]) * b.r) / off;
  }
  orbit(dx: number, dy: number) {
    this.fly({ theta: this.goal.theta - dx, phi: this.goal.phi - dy }, 0.16);
  }
  /** Moves the target in the screen plane; one unit is the distance to the target. */
  pan(dx: number, dy: number) {
    const { r, u } = this.axes(this.goal);
    const d = this.goal.d;
    this.fly({ x: this.goal.x - (r[0] * dx - u[0] * dy) * d, y: this.goal.y - (r[1] * dx - u[1] * dy) * d, z: this.goal.z - (r[2] * dx - u[2] * dy) * d }, 0.16);
  }
  /** Zooms while keeping what is under the pointer in place. `sx`, `sy` are in units of distance. */
  zoom(f: number, sx = 0, sy = 0, time = 0.22) {
    const d = Math.min(this.maxD, Math.max(this.minD, this.goal.d * f));
    // Zooming out drifts back to the middle: at the far limit the whole scene is centred again.
    if (f > 1 && this.maxD < Infinity) {
      const t = Math.min(1, Math.max(0, (d - this.goal.d) / Math.max(1e-9, this.maxD - this.goal.d)));
      const b = this.bound;
      return this.fly({ d, x: this.goal.x + (b.x - this.goal.x) * t, y: this.goal.y + (b.y - this.goal.y) * t, z: this.goal.z + (b.z - this.goal.z) * t }, time);
    }
    const k = 1 - d / this.goal.d;
    const { r, u } = this.axes(this.goal);
    const m = this.goal.d * k;
    this.fly({ d, x: this.goal.x + (r[0] * sx + u[0] * sy) * m, y: this.goal.y + (r[1] * sx + u[1] * sy) * m, z: this.goal.z + (r[2] * sx + u[2] * sy) * m }, time);
  }
  /** Re-expresses everything in another coordinate system: new = (old - from) * s + to. */
  remap(from: { x: number; y: number; z: number }, s: number, to: { x: number; y: number; z: number }) {
    for (const v of [this.at, this.goal]) {
      for (const k of ['x', 'y', 'z'] as const) v[k] = (v[k] - from[k]) * s + to[k];
      v.d *= s;
    }
    for (const k of ['x', 'y', 'z', 'd'] as const) this.v[k] *= s;
  }
  /** Direction from the target to the eye, and the screen's right and up. */
  axes(v: View = this.at) {
    const [st, ct, sp, cp] = [Math.sin(v.theta), Math.cos(v.theta), Math.sin(v.phi), Math.cos(v.phi)];
    return { e: [sp * st, cp, sp * ct], r: [ct, 0, -st], u: [-cp * st, sp, -cp * ct] };
  }
  /** Advances by `dt` seconds. False once at rest. */
  step(dt: number): boolean {
    const w = 5.2 / this.time;
    const x = w * Math.min(dt, 0.05);
    const e = Math.exp(-x);
    let moving = false;
    const scale = Math.min(this.at.d, this.goal.d);
    for (const k of KEYS) {
      const off = this.at[k] - this.goal[k];
      const t = (this.v[k] + w * off) * (x / w);
      this.v[k] = (this.v[k] - w * t) * e;
      this.at[k] = this.goal[k] + (off + t) * e;
      const eps = k === 'theta' || k === 'phi' ? 1e-4 : scale * 2e-4;
      if (Math.abs(this.at[k] - this.goal[k]) > eps || Math.abs(this.v[k]) > eps * 8) moving = true;
    }
    if (!moving) this.jump();
    return moving;
  }
}
