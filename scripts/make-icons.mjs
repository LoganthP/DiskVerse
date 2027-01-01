// Renders every brand asset from the one mark in src/lib/brand.js.
// Needs `rsvg-convert` (librsvg) and the Tauri CLI. Run: npm run icons
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { ARCS, arcPaths, CELLS } from '../src/lib/brand.js';

const mark = (cells, extra = '') =>
  arcPaths().map((a) => `<path d="${a.d}" fill="none" stroke="${a.color}" stroke-width="9" stroke-linecap="round"/>`).join('') +
  CELLS.map((c) => `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="3" fill="${cells}"/>`).join('') + extra;
const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="0.4" y2="1">
<stop stop-color="#23374a"/><stop offset="1" stop-color="#0c151f"/></linearGradient></defs>
<rect x="2" y="2" width="96" height="96" rx="22" fill="url(#g)"/><rect x="2.5" y="2.5" width="95" height="95" rx="21.5" fill="none" stroke="#fff" stroke-opacity=".12"/>
<g transform="translate(50 50) scale(.86) translate(-50 -50)">${mark('#e3eef6')}</g></svg>`;

mkdirSync('public', { recursive: true });
mkdirSync('src-tauri/icons', { recursive: true });
mkdirSync('src-tauri/installer', { recursive: true });
writeFileSync('public/favicon.svg', tile);
const png = (svg, w, out) => {
  writeFileSync('/tmp/dv.svg', svg);
  execFileSync('rsvg-convert', ['-w', String(w), '/tmp/dv.svg', '-o', out]);
};
png(tile, 1024, 'src-tauri/icons/source.png');
execFileSync('npx', ['tauri', 'icon', 'src-tauri/icons/source.png', '-o', 'src-tauri/icons'], { stdio: 'ignore' });
for (const d of ['android', 'ios']) rmSync(`src-tauri/icons/${d}`, { recursive: true, force: true });

// Installer artwork. NSIS wants 24-bit BMP: 164x314 for the sidebar, 150x57 for the header.
const field = (w, h, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#0e1721"/>${inner}</svg>`;
const word = (x, y, s) => `<text x="${x}" y="${y}" font-family="Geist, DejaVu Sans, sans-serif" font-weight="600" font-size="${s}" fill="#eaf1f6">DiskVerse</text>`;
const side = field(164, 314,
  `<g transform="translate(-46 150) scale(2.3)" opacity=".95">${mark('#e3eef6')}</g>
   <g transform="translate(16 18) scale(.3)">${mark('#e3eef6')}</g>${word(52, 39, 16)}
   <text x="16" y="72" font-family="Geist, DejaVu Sans, sans-serif" font-size="9.5" fill="#b0c1cf">Understand every gigabyte.</text>`);
const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 57"><rect width="150" height="57" fill="#fff"/>
<g transform="translate(100 8) scale(.41)">${mark('#0e1721')}</g></svg>`;
for (const [svg, w, name] of [[side, 164, 'sidebar'], [head, 150, 'header']]) {
  png(svg, w, `/tmp/${name}.png`);
  execFileSync('convert', [`/tmp/${name}.png`, '-alpha', 'off', '-type', 'TrueColor', `BMP3:src-tauri/installer/${name}.bmp`]);
}
console.log(`icons written (${ARCS.length} arcs, ${CELLS.length} cells)`);
