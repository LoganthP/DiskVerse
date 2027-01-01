import { $ } from '../lib/dom';

const [C, T, I, V, O] = ['#3fdcec', '#22c3a6', '#5f7dff', '#8f7bff', '#ff9f55'];
const dot = (x: number, y: number, r: number, c: string, k = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" class="${k}"/>`;
const box = (x: number, y: number, w: number, h: number, c: string, k = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${c}" class="${k}"/>`;
const ring = (r: number, c: string, dash: string, w = 6, k = 's') => `<circle cx="32" cy="32" r="${r}" fill="none" stroke="${c}" stroke-width="${w}" stroke-dasharray="${dash}" class="${k}"/>`;
const LIST: [name: string, text: string, to: string, pic: string][] = [
  ['Interactive Storage Universe', 'One scan, three shapes, with a folder list and details that follow along.', '#explore', ring(25, I, '60 98', 3) + ring(25, O, '30 128', 3) + dot(32, 32, 11, C, 'm') + dot(50, 20, 4, V)],
  ['Treemap Explorer', 'The whole drive as tiles. Colour by kind, size or age.', '#explore', box(8, 8, 28, 48, I) + box(39, 8, 17, 27, C, 'm') + box(39, 38, 17, 18, T)],
  ['3D Sunburst', 'Nested folders as rings you can turn, tilt and open.', '#explore', ring(12, V, '22 54') + ring(12, C, '40 36') + ring(22, O, '48 91') + ring(22, T, '20 119')],
  ['3D Storage Galaxy', 'Folder clusters in space. Focus one and return to exactly where you were.', '#explore', dot(26, 34, 14, I, 'm') + dot(46, 20, 7, O) + dot(48, 46, 5, T) + dot(14, 14, 4, V)],
  ['Large File Discovery', 'The largest files first, from an index that answers at once.', '#space', box(8, 12, 48, 9, C, 'm') + box(8, 27, 34, 9, I) + box(8, 42, 20, 9, V)],
  ['Content-Verified Duplicates', 'Size, sample, hash, then every byte.', '#duplicates', box(10, 10, 28, 34, I) + box(26, 20, 28, 34, C, 'm')],
  ['Storage Intelligence', 'Findings in plain sentences, each with its evidence.', '#space', dot(32, 27, 15, O, 'm') + box(26, 44, 12, 4, O) + box(28, 50, 8, 4, O)],
  ['Storage Time Machine', 'Every scan stays. Compare any two of them.', '#time', ring(23, I, '100 45', 5) + `<path d="M32 18v14l10 7" fill="none" stroke="${C}" stroke-width="5" stroke-linecap="round" class="m"/>`],
  ['Smart Cleanup Planner', 'A scored list with reasons, and a review list that waits for you.', '#cleanup', box(10, 10, 44, 12, I) + box(10, 26, 44, 12, I) + box(10, 42, 44, 12, T, 'm')],
  ['Folder Deep Exploration', 'Open any folder to its last file, search below it, preview without opening.', '#explore', box(8, 8, 48, 48, '#22306a') + box(16, 16, 32, 32, I) + box(24, 24, 16, 16, C, 'm')],
  ['Multi-Drive Analysis', 'Internal, external and network drives, each remembered by its identity.', '#screens', box(8, 10, 22, 44, I) + box(34, 22, 22, 32, V) + dot(19, 46, 3, C, 'm') + dot(45, 46, 3, C, 'm')],
  ['Historical Comparison', 'What grew, shrank, arrived or left, and by how much.', '#time', box(8, 40, 10, 16, I) + box(22, 32, 10, 24, I) + box(36, 24, 10, 32, V) + box(50, 10, 8, 46, O, 'm')],
  ['Safe File Management', 'Single files, selections or whole folders, always through the Recycle Bin.', '#cleanup', `<path d="M32 8 12 16v14c0 14 8 22 20 27 12-5 20-13 20-27V16z" fill="${T}"/><path d="m23 32 7 7 12-14" fill="none" stroke="#04241d" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" class="m"/>`],
];

export function features() {
  $('#index').innerHTML = LIST.map(([name, text, to, pic]) => `<a href="${to}"><svg class="pic" viewBox="0 0 64 64" aria-hidden="true">${pic}</svg><h3>${name}</h3><p>${text}</p><svg class="go" aria-hidden="true"><use href="#i-arrow"/></svg></a>`).join('');
}
