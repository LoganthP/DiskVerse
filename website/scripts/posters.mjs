// Still pictures for browsers without 3D, the preview card for links, and the icons.
// Needs `npm run dev` on port 5190.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import toIco from 'png-to-ico';
import sharp from 'sharp';

const pub = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public');
const b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const url = 'http://127.0.0.1:5190/DiskVerse/?probe';
const p = await b.newPage({ viewport: { width: 1600, height: 1000 } });
await p.goto(url);
await p.waitForSelector('.stage.live');
await p.addStyleTag({ content: '.nav,.hero-text,.explore-ui,.skip{visibility:hidden!important}.universe{background:#070c1f!important}' });
for (const [name, state] of [['galaxy', 0], ['sunburst', 1], ['treemap', 2]]) {
  // The opening view for the galaxy, the demonstration for the other two.
  await p.evaluate((s) => { const e = document.querySelector('#explore'); scrollTo({ top: s === 0 ? 0 : e.offsetTop + (e.offsetHeight - innerHeight) * (s / 2) * 0.99, behavior: 'instant' }); }, state);
  await p.waitForTimeout(6000);
  await sharp(await p.screenshot()).webp({ quality: 80, effort: 6 }).toFile(path.join(pub, `poster-${name}.webp`));
}
const s = await b.newPage({ viewport: { width: 1200, height: 630 } });
await s.goto(url);
await s.waitForSelector('.stage.live');
await s.addStyleTag({ content: '.nav-end,.nav nav,.cta,.hero .fine,.hero p{display:none!important}.hero h1{font-size:82px!important}.nav{top:26px!important}.brand{font-size:30px!important}.brand svg{width:52px!important;height:52px!important}' });
await s.waitForTimeout(5000);
await sharp(await s.screenshot()).png({ palette: true, quality: 90 }).toFile(path.join(pub, 'social.png'));
await b.close();
const svg = fs.readFileSync(path.join(pub, 'favicon.svg'));
const png = (n) => sharp(svg, { density: 300 }).resize(n).png().toBuffer();
fs.writeFileSync(path.join(pub, 'favicon.ico'), await toIco(await Promise.all([16, 32, 48].map(png))));
fs.writeFileSync(path.join(pub, 'icon-180.png'), await png(180));
