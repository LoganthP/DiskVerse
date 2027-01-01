// Pictures of the Windows installer: src-tauri/installer/{sidebar,header}.bmp. Needs `npm run dev`.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(here, '../../src-tauri/installer');
const b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined });
const p = await b.newPage({ deviceScaleFactor: 4 });
await p.goto('http://127.0.0.1:5190/DiskVerse/', { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
/** 24-bit BMP, the only kind NSIS reads. */
async function bmp(file, html, w, h) {
  await p.setViewportSize({ width: w, height: h });
  await p.evaluate((x) => { document.body.innerHTML = x; document.querySelectorAll('.skip').forEach((e) => e.remove()); }, `${document0}<div style="position:fixed;inset:0;overflow:hidden">${html}</div>`);
  await p.waitForTimeout(800);
  const rgb = await sharp(await p.screenshot()).resize(w, h, { kernel: 'lanczos3' }).removeAlpha().raw().toBuffer();
  const row = Math.ceil((w * 3) / 4) * 4;
  const o = Buffer.alloc(54 + row * h);
  o.write('BM'); o.writeUInt32LE(o.length, 2); o.writeUInt32LE(54, 10); o.writeUInt32LE(40, 14); o.writeInt32LE(w, 18); o.writeInt32LE(h, 22); o.writeUInt16LE(1, 26); o.writeUInt16LE(24, 28); o.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((h - 1 - y) * w + x) * 3; const d = 54 + y * row + x * 3; o[d] = rgb[s + 2]; o[d + 1] = rgb[s + 1]; o[d + 2] = rgb[s]; }
  fs.writeFileSync(path.join(out, file), o);
}
const document0 = fs.readFileSync(path.resolve(here, '../src/sections/icons.html'), 'utf8');
await bmp('sidebar.bmp', `<div style="position:absolute;inset:0;background:radial-gradient(90% 60% at 60% 75%,#1b2f78,transparent),#070c1f"></div>
  <div style="position:absolute;left:0;right:0;bottom:-6px;height:232px;background:url(/DiskVerse/poster-galaxy.webp) 92% 50%/auto 112%"></div>
  <svg style="position:absolute;left:15px;top:17px;width:30px;height:30px"><use href="#logo"/></svg>
  <b style="position:absolute;left:52px;top:18px;font:720 18px/28px 'Mona Sans';font-stretch:110%;color:#edf2ff">DiskVerse</b>
  <span style="position:absolute;left:16px;top:60px;width:138px;font:500 12.5px/17px 'Mona Sans';color:#b9c5e6">Every gigabyte has a story. Explore yours.</span>`, 164, 314);
await bmp('header.bmp', `<div style="position:absolute;inset:0;background:#fff"></div><svg style="position:absolute;right:14px;top:9px;width:39px;height:39px"><g style="filter:none"><circle cx="19.5" cy="19.5" r="19.5" fill="#0a1128"/></g></svg><svg style="position:absolute;right:16px;top:11px;width:35px;height:35px"><use href="#logo"/></svg>`, 150, 57);
await b.close();
