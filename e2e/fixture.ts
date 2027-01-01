import { test as base, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const binName = process.platform === 'win32' ? 'Recycle Bin' : 'Trash';
const MB = 1024 * 1024;
const exe = path.resolve('target/release', process.platform === 'win32' ? 'diskverse-bridge.exe' : 'diskverse-bridge');

export class Rig {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'dv-e2e-')));
  root = path.join(this.dir, 'Home');
  port = 0;
  proc?: ChildProcess;
  constructor(public page: Page) {
    fs.mkdirSync(this.root);
  }
  /** Real bytes on disk. `seed` makes files with equal content. */
  file(rel: string, mb: number, o: { seed?: number; days?: number } = {}) {
    const f = path.join(this.root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const b = Buffer.alloc(Math.round(mb * MB), o.seed ?? 1);
    if (o.seed === undefined) b.write(rel + Math.random());
    fs.writeFileSync(f, b);
    if (o.days) fs.utimesSync(f, Date.now() / 1000 - o.days * 86400, Date.now() / 1000 - o.days * 86400);
    return f;
  }
  async boot() {
    this.port = await new Promise<number>((r) => {
      const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => r(port)); });
    });
    const home = path.join(this.dir, 'user');
    this.proc = spawn(exe, [path.join(this.dir, 'data'), path.resolve('dist'), String(this.port)], { env: { ...process.env, HOME: home, XDG_DATA_HOME: path.join(home, 'share'), DV_BRIDGE_NO_BIN: path.join(this.dir, 'no-bin') } });
    await new Promise<void>((r, x) => { this.proc!.stdout!.once('data', () => r()); this.proc!.once('exit', () => x(new Error('bridge stopped'))); });
  }
  async stop() {
    if (!this.proc) return;
    const gone = new Promise((r) => this.proc!.once('exit', r));
    this.proc.kill();
    await gone;
    this.proc = undefined;
  }
  /** While this file exists the engine sees a drive without a Recycle Bin, like a USB stick. */
  noBin(on: boolean) {
    const f = path.join(this.dir, 'no-bin');
    if (on) fs.writeFileSync(f, ''); else fs.rmSync(f, { force: true });
  }
  async open() {
    await this.page.goto(`http://127.0.0.1:${this.port}`);
    await expect(this.page.getByTestId('splash')).toBeHidden({ timeout: 45_000 });
  }
  async rpc(cmd: string, args: unknown = null) {
    const r = await fetch(`http://127.0.0.1:${this.port}/rpc`, { method: 'POST', body: JSON.stringify({ cmd, args }) });
    const v = await r.json();
    if (!r.ok) throw new Error(`${cmd}: ${v.message}`);
    return v;
  }
  async settings(change: object = {}) {
    const { settings } = await this.rpc('bootstrap');
    await this.rpc('setSettings', { settings: { ...settings, onboarded: true, cleanupMinSize: MB, largeFileSize: 5 * MB, view3d: 'off', ...change } });
  }
  async idle() {
    await expect.poll(async () => (await this.rpc('scanState')).active || (await this.rpc('duplicatesState')).active).toBe(false);
  }
  async scan(): Promise<number> {
    await this.rpc('scanStart', { paths: [this.root] });
    await this.idle();
    return (await this.rpc('snapshots'))[0].id;
  }
  async duplicates(snapshot: number) {
    await this.rpc('duplicatesStart', { snapshot, path: [], options: { minSize: 1, excludedExtensions: [], skipProtected: true } });
    await this.idle();
  }
  nav(name: string) {
    return this.page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click();
  }
}

export const test = base.extend<{ rig: Rig }>({
  rig: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const rig = new Rig(page);
    await rig.boot();
    await use(rig);
    await rig.stop();
    fs.rmSync(rig.dir, { recursive: true, force: true });
    expect(errors, 'no script errors').toEqual([]);
  },
});
export { expect };
