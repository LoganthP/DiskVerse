// Takes the pictures on the website from the real app: interface, engine and files on disk.
//   npm run build && cargo build --release -p diskverse-bridge     (in the folder above)
//   node scripts/shots.mjs                                          (here)
// The folders are made for this and removed afterwards. They need about 25 GB for a moment.
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

const WIN = process.platform === 'win32';
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const repo = path.resolve(here, '../..');
const out = path.resolve(here, '../public/shots');
const base = process.env.SHOTS_DIR ?? (WIN ? 'C:\\Demo' : path.join(os.homedir(), 'Demo'));
const [HOME, DISK] = [path.join(base, 'Laptop'), path.join(base, 'External')];
const MB = 1048576;
if (fs.existsSync(base)) throw new Error(`${base} exists. Remove it or set SHOTS_DIR.`);

/** A file that really occupies its size, without writing every byte. */
function file(f, mb, days = 1, seed) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const n = Math.round(mb * MB);
  if (n > 4 * MB && !WIN) execFileSync('fallocate', ['-l', String(n), f]);
  else { const h = fs.openSync(f, 'w'); fs.ftruncateSync(h, n); if (!WIN) fs.writeSync(h, Buffer.alloc(n, 1)); fs.closeSync(h); }
  const h = fs.openSync(f, 'r+');
  fs.writeSync(h, seed ?? f, 0);
  fs.closeSync(h);
  const t = Date.now() / 1000 - days * 86400;
  fs.utimesSync(f, t, t);
}
const H = (p, ...a) => file(path.join(HOME, p), ...a);
const D = (p, ...a) => file(path.join(DISK, p), ...a);
['Goa trip', 'Convocation', 'Drone test', 'Hampi weekend', 'Interview', 'Lecture 04'].forEach((n, i) => H(`Videos/${i % 2 ? '2025' : '2026'}/${n}.mp4`, [1480, 1120, 760, 640, 410, 380][i], 20 + i * 130, n));
for (let i = 0; i < 130; i++) H(`Pictures/${['Camera', 'Screenshots', 'Wallpapers', 'Hampi'][i % 4]}/IMG_${2100 + i}.jpg`, 6 + ((i * 7) % 23), i * 7);
for (let i = 0; i < 44; i++) H(`Music/${['Indie', 'Classical', 'Podcasts', 'Live'][i % 4]}/Track ${i + 1}.flac`, 24 + (i % 9) * 4, 300 + i * 11);
for (let i = 0; i < 70; i++) H(`Documents/${['Papers', 'Notes', 'Resumes', 'Slides'][i % 4]}/${['Survey', 'Draft', 'Report', 'Summary'][i % 4]} ${i + 1}.pdf`, 1 + (i % 11), i * 12);
for (const p of ['IconMorph', 'NotchFlow', 'website']) for (let i = 0; i < 260; i++) H(`Projects/${p}/node_modules/package-${i % 37}/lib/file-${i}.js`, 0.05 + (i % 9) / 10, 40);
H('Projects/NotchFlow/target/release/app.pdb', 520, 3); H('Projects/models/model weights.bin', 1350, 9); H('Projects/IconMorph/design.psd', 310, 60);
H('Downloads/ubuntu-26.04.iso', 1900, 200); H('Downloads/Goa trip (1).mp4', 1480, 18, 'Goa trip'); H('Downloads/course material.zip', 620, 420); H('Downloads/setup.exe', 140, 90); H('Downloads/dataset.zip', 450, 30);
H('Backups/Old laptop.zip', 2100, 1130); H('Backups/Phone/Goa trip.mp4', 1480, 18, 'Goa trip'); H('Backups/Photos 2022.zip', 880, 900); H('Backups/Phone/Drone test.mp4', 760, 280, 'Drone test');
H('Games/world.pak', 1250, 70); H('Games/textures.pak', 840, 70); H('Games/audio bank.pak', 430, 70); H('Virtual machines/Ubuntu.vhdx', 1700, 15);
for (const [n, m] of [['Concert', 1300], ['Wedding', 1700], ['Documentary', 920]]) D(`Films/${n}.mkv`, m, 300);
for (let i = 0; i < 40; i++) D(`Photos/Archive/IMG_${i}.jpg`, 7 + (i % 12), 700 + i);
for (const p of ['IconMorph', 'website']) for (let i = 0; i < 180; i++) D(`Projects/${p}/node_modules/package-${i % 37}/lib/file-${i}.js`, 0.05 + (i % 9) / 10, 40);
D('Projects/IconMorph/design.psd', 290, 80); D('Projects/old-site/site.zip', 210, 800);

const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const user = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-shots-'));
const engine = spawn(path.join(repo, 'target/release', WIN ? 'diskverse-bridge.exe' : 'diskverse-bridge'), [path.join(user, 'data'), path.join(repo, 'dist'), String(port)], { env: { ...process.env, ...(WIN ? {} : { HOME: user, XDG_DATA_HOME: path.join(user, 'share') }) } });
await new Promise((r, x) => { engine.stdout.once('data', r); engine.once('exit', () => x(new Error('the engine stopped'))); });
const rpc = async (cmd, args = null) => { const r = await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', body: JSON.stringify({ cmd, args }) }); const v = await r.json(); if (!r.ok) throw new Error(`${cmd}: ${v.message}`); return v; };
const scan = async (p) => { await rpc('scanStart', { paths: [p] }); for (;;) { await new Promise((r) => setTimeout(r, 150)); if (!(await rpc('scanState')).active) return (await rpc('snapshots'))[0].id; } };
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const { settings } = await rpc('bootstrap');
  await rpc('setSettings', { settings: { ...settings, onboarded: true, theme: 'dark', view3d: 'on', oldFileDays: 365 } });
  await scan(HOME);
  const disk = await scan(DISK);
  fs.rmSync(path.join(HOME, 'Projects/NotchFlow/target'), { recursive: true }); fs.rmSync(path.join(HOME, 'Downloads/setup.exe'));
  H('Videos/2026/Screen recording.mp4', 990, 0); H('Projects/models/dataset.bin', 720, 0);
  const now = await scan(HOME);
  await rpc('duplicatesStart', { snapshot: now, path: [], options: { minSize: 100 * MB, excludedExtensions: [], skipProtected: true } });
  for (;;) { await new Promise((r) => setTimeout(r, 400)); if (!(await rpc('duplicatesState')).active) break; }

  const page = await browser.newPage({ viewport: { width: 1360, height: 850 }, deviceScaleFactor: 1.4 });
  page.setDefaultTimeout(15000);
  // A build machine on Linux lists many small system mounts. Only its main drive is of interest.
  if (!WIN) await page.route('**/rpc', async (r) => { if (JSON.parse(r.request().postData()).cmd !== 'volumes') return r.continue(); const a = await r.fetch(); await r.fulfill({ json: (await a.json()).filter((v) => v.mount === '/') }); });
  await page.goto(`http://127.0.0.1:${port}`);
  await page.waitForTimeout(2200);
  fs.mkdirSync(out, { recursive: true });
  const shot = async (name, wait = 700) => { await page.waitForTimeout(wait); await page.mouse.move(2, 400); await page.waitForTimeout(250); const i = sharp(await page.screenshot()).resize(name.startsWith('step') ? 1440 : 1800); await i.webp({ quality: 82, effort: 6 }).toFile(path.join(out, `${name}.webp`)); console.log(name); };
  const nav = (n) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: n }).click();
  const show = (id) => page.getByLabel('Scan shown').selectOption(String(id));
  const view = (n) => page.getByRole('button', { name: n, exact: true }).click();
  const row = (n) => page.getByTestId('folder-list').locator(`[role=row][title="${n}"]`);
  await show(now);
  await nav('Command Center'); await shot('center', 1200);
  await nav('Storage Universe'); await row('Videos').click(); await shot('universe', 900); await shot('step-3', 0);
  await page.keyboard.press('Escape');
  await view('Sunburst'); await shot('sunburst', 4000);
  await view('Galaxy'); await shot('galaxy', 4500);
  await view('Treemap');
  await nav('Large Files'); const l = page.getByRole('grid', { name: 'Files' }).getByRole('row'); await l.nth(1).getByRole('checkbox').click(); await l.nth(3).getByRole('checkbox').click(); await l.nth(3).click({ position: { x: 300, y: 16 } }); await shot('large', 900);
  await nav('Duplicate Finder'); await shot('duplicates', 900);
  await nav('Intelligence'); await shot('intelligence', 1500);
  await nav('Storage Time Machine'); await shot('time', 1500);
  await nav('Smart Cleanup Planner'); await shot('planner', 1200);
  await page.getByRole('grid', { name: 'Cleanup candidates' }).getByRole('checkbox').nth(0).click();
  await page.getByRole('grid', { name: 'Cleanup candidates' }).getByRole('checkbox').nth(1).click();
  await page.getByRole('button', { name: /^Review 2 now/ }).click(); await page.getByTestId('cleanup-plan').waitFor(); await shot('step-4', 700); await page.keyboard.press('Escape');
  await nav('Compare folders');
  for (const [side, id] of [['a', now], ['b', disk]]) {
    await page.getByTestId(`side-${side}`).getByRole('button').click();
    const d = page.getByRole('dialog');
    await d.getByRole('combobox').selectOption(String(id)); await page.waitForTimeout(300);
    await d.getByRole('button', { name: 'Projects' }).last().click(); await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Use Projects' }).click(); await page.waitForTimeout(400);
  }
  await shot('compare', 1400);
  await nav('History'); await shot('step-2', 900);
  await nav('Command Center'); await page.getByRole('button', { name: 'Scan', exact: true }).click(); await shot('step-1', 900);
} finally {
  await browser.close();
  engine.kill();
  await new Promise((r) => setTimeout(r, 500));
  for (const d of [base, user]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
}
