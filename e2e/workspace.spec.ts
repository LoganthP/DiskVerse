import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { binName, expect, test } from './fixture';

/** A small valid picture. */
function png(w: number, h: number): Buffer {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const raw = Buffer.alloc(h * (w * 3 + 1), 200);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('a drive without a Recycle Bin is explained before anything is attempted', async ({ rig, page }) => {
  const films = ['a', 'b', 'c', 'd'].map((n) => rig.file(`Films/${n}.mkv`, 6));
  await rig.settings();
  await rig.scan();
  rig.noBin(true);
  await rig.open();
  await rig.nav('Smart Cleanup Planner');
  await expect(page.getByText(/will not move files from it/)).toBeVisible();
  await page.getByRole('checkbox', { name: 'Select all shown' }).click();
  await page.getByRole('button', { name: 'Review 4 now' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading').first()).toContainText('This drive has no');
  await expect(dialog).toContainText('gone for good');
  await expect(dialog.locator('[data-state=noBin]')).toHaveCount(4);
  // There is no button that could fail or delete.
  await expect(dialog.getByRole('button', { name: /^Move/ })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /Delete/i })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Show them in the file manager' })).toBeVisible();
  await dialog.getByRole('button', { name: /^Keep (it|everything)/ }).click();
  expect(films.every((f) => fs.existsSync(f))).toBe(true);
  expect(await rig.rpc('cleanupHistory')).toEqual([]);
});

test('a cleanup reports each file, counts honestly and runs once', async ({ rig, page }) => {
  const [a, b] = [rig.file('Films/a.mkv', 6), rig.file('Films/b.mkv', 7)];
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Smart Cleanup Planner');
  await page.getByRole('checkbox', { name: 'Select all shown' }).click();
  await page.getByRole('button', { name: 'Review 2 now' }).click();
  const dialog = page.getByRole('dialog');
  const move = dialog.getByRole('button', { name: /^Move 2/ });
  await expect(move).toBeEnabled();
  // One file changes after the review was shown.
  fs.appendFileSync(b, 'still being written');
  await move.dblclick();
  const report = page.getByTestId('cleanup-report');
  await expect(report).toContainText('Changed after you confirmed');
  await expect(report).toContainText('1 file6.0 MB');
  await expect(report).toContainText('DiskVerse never does');
  await expect(dialog.getByRole('heading').first()).toContainText('Partly done');
  expect([fs.existsSync(a), fs.existsSync(b)]).toEqual([false, true]);
  await dialog.getByRole('button', { name: 'Check the rest again' }).click();
  await expect(dialog.locator('[data-state=changed]')).toHaveCount(1);
  await dialog.getByRole('button', { name: /^Keep (it|everything)/ }).click();
  expect(await rig.rpc('cleanupHistory')).toHaveLength(1);
});

test('another scan never inherits a selection, and coming back returns to the place', async ({ rig, page }) => {
  rig.file('Films/deep/a.mkv', 6);
  rig.file('Music/b.flac', 3);
  await rig.settings();
  const first = await rig.scan();
  await rig.rpc('scanStart', { paths: [path.join(rig.root, 'Music')] });
  await rig.idle();
  const second = (await rig.rpc('snapshots'))[0].id;
  await rig.open();
  const scan = page.getByLabel('Scan shown');
  await scan.selectOption(String(first));
  await rig.nav('Storage Universe');
  const list = page.getByTestId('folder-list');
  await list.getByText('Films').dblclick();
  await expect(list).toContainText('a.mkv').catch(() => list.getByText('deep').dblclick());
  await list.getByRole('row').first().click();
  await expect(page.getByTestId('crumb-selected')).toBeVisible();
  await scan.selectOption(String(second));
  await expect(list).toContainText('b.flac');
  await expect(page.getByTestId('crumb-selected')).toBeHidden();
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'Music' })).toBeVisible();
  await scan.selectOption(String(first));
  await expect(page.getByRole('navigation', { name: 'Folder path' })).toContainText('Films');
  await expect(page.getByTestId('crumb-selected')).toBeHidden();
});

test('a new scan keeps what still exists and leaves what is gone', async ({ rig, page }) => {
  const gone = rig.file('Films/2025/a.mkv', 6);
  rig.file('Films/b.mkv', 3);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Storage Universe');
  const list = page.getByTestId('folder-list');
  await list.getByText('Films').dblclick();
  await list.getByText('2025').dblclick();
  await list.getByText('a.mkv').click();
  fs.rmSync(path.dirname(gone), { recursive: true });
  await rig.scan();
  // The folder is gone, so the nearest one that exists is open, with nothing selected.
  await expect(list).toContainText('b.mkv');
  await expect(page.getByTestId('crumb-selected')).toBeHidden();
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'Films' })).toBeVisible();
  await expect(page.getByText('This could not be loaded')).toBeHidden();
});

test('an unplugged drive stays explorable and offers nothing that cannot work', async ({ rig, page }) => {
  rig.file('Films/a.mkv', 6);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Storage Universe');
  await page.getByTestId('folder-list').getByText('Films').dblclick();
  await page.getByTestId('folder-list').getByText('a.mkv').click();
  const away = `${rig.root}-away`;
  fs.renameSync(rig.root, away);
  await rig.rpc('eraseHistory').catch(() => {});
  fs.renameSync(away, rig.root);
  await rig.scan();
  fs.renameSync(rig.root, away);
  await page.reload();
  await expect(page.getByTestId('splash')).toBeHidden();
  await rig.nav('Storage Universe');
  await page.getByTestId('folder-list').getByText('Films').dblclick();
  await page.getByTestId('folder-list').getByText('a.mkv').click();
  const inspector = page.getByTestId('inspector');
  await expect(inspector).toContainText('drive is not connected');
  await expect(inspector).toContainText('6.0 MB');
  for (const n of ['Open', 'Show', 'Preview', 'Add to review', `Move to ${binName}`]) await expect(inspector.getByRole('button', { name: n, exact: true })).toBeDisabled();
  fs.renameSync(away, rig.root);
});

test('a pasted path opens its scan and highlights the file', async ({ rig, page }) => {
  const f = rig.file('Work/2026/report.pdf', 2);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search files, folders and actions' }).fill(f);
  await page.locator('[role=dialog] [role=option]').filter({ hasText: 'report.pdf' }).click();
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'report.pdf' })).toBeVisible();
  await expect(page.getByTestId('crumb-selected')).toContainText('report.pdf');
  await expect(page.getByTestId('folder-list').getByRole('row', { selected: true })).toContainText('report.pdf');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search files, folders and actions' }).fill(path.join(rig.dir, 'outside-scan'));
  await expect(page.getByText('No scan covers this path')).toBeVisible();
});

test('previews show pictures and text, and web pages only as text', async ({ rig, page }) => {
  fs.writeFileSync(path.join(rig.root, 'photo.png'), png(40, 30));
  fs.writeFileSync(path.join(rig.root, 'page.html'), '<h1 id=evil>hi</h1><script>window.bad=1</script>');
  fs.writeFileSync(path.join(rig.root, 'tool.bin'), Buffer.from([0, 1, 2, 3, 0, 0]));
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Storage Universe');
  const list = page.getByTestId('folder-list');
  await list.getByText('photo.png').dblclick();
  const box = page.getByTestId('preview');
  await expect(box).toHaveAttribute('data-kind', 'image');
  await expect.poll(() => box.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(40);
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  // Escape closed the preview only; the file is still selected and Space opens it again.
  await expect(page.getByTestId('crumb-selected')).toContainText('photo.png');
  await list.getByText('page.html').click();
  await page.getByTestId('inspector').getByRole('button', { name: 'Preview' }).click();
  await expect(box).toHaveAttribute('data-kind', 'text');
  await expect(box.locator('pre')).toContainText('<script>window.bad=1</script>');
  expect(await page.evaluate(() => (window as unknown as { bad?: number }).bad)).toBeUndefined();
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  await list.getByText('tool.bin').dblclick();
  await expect(box).toContainText('no preview for this kind');
});

test('two folders are compared level by level', async ({ rig, page }) => {
  for (const s of ['Old', 'New']) { rig.file(`${s}/same/x.bin`, 2, { seed: 4, days: 3 }); rig.file(`${s}/diff/y.bin`, s === 'Old' ? 1 : 3); }
  rig.file('Old/only.bin', 1);
  const t = Date.now() / 1000 - 5e5;
  for (const s of ['Old', 'New']) fs.utimesSync(path.join(rig.root, s, 'same/x.bin'), t, t);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Compare folders');
  for (const [k, n] of [['a', 'Old'], ['b', 'New']]) {
    await page.getByTestId(`side-${k}`).getByRole('button').click();
    await page.getByRole('dialog').getByRole('button', { name: n }).filter({ hasText: 'MB' }).last().click();
    await page.getByRole('dialog').getByRole('button', { name: `Use ${n}` }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  const rows = page.getByRole('grid', { name: 'Entries in both folders' });
  await expect(rows.locator('[data-state=same]')).toContainText('same');
  await expect(rows.locator('[data-state=changed]')).toContainText('+2.0 MB');
  await expect(rows.locator('[data-state=removed]')).toContainText('only.bin');
  // Both sides open together.
  await rows.locator('[data-state=changed]').dblclick();
  await expect(rows.getByRole('row')).toHaveCount(1);
  await expect(rows).toContainText('y.bin');
  await expect(page.getByRole('navigation', { name: 'Folder in both sides' })).toContainText('diff');
  await rows.getByRole('row').dblclick();
  await expect(page.getByTestId('crumb-selected')).toContainText('y.bin');
});

test('the age chart leads to the files behind each column', async ({ rig, page }) => {
  rig.file('Films/new.mkv', 6);
  rig.file('Films/placeholder.mkv', 3, { days: 20_000 });
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Intelligence');
  await page.getByRole('button', { name: 'Age of files' }).click();
  const age = page.getByTestId('age-explorer');
  await age.locator('button[data-files="1"]').click();
  await expect(page.getByTestId('age-files')).toContainText('new.mkv');
  await expect(page.getByTestId('age-files')).not.toContainText('placeholder');
  await age.getByRole('button', { name: '1 file without a reliable date' }).click();
  await expect(page.getByTestId('age-files')).toContainText('placeholder.mkv');
  await page.getByLabel('Category').selectOption('audio');
  await expect(age).toContainText('No dated files');
});

test('cards are as tall as their content, and the map gets the rest', async ({ rig, page }) => {
  rig.file('Films/a.mkv', 9);
  rig.file('Music/b.flac', 6);
  await rig.settings();
  await rig.scan();
  for (const [width, height] of [[1920, 1080], [1536, 816], [1366, 768], [1080, 680]]) {
    await page.setViewportSize({ width, height });
    await rig.open();
    const spare = (id: string) => page.getByTestId(id).evaluate((e) => {
      const end = Math.max(...[...e.querySelectorAll<HTMLElement>('*')].filter((x) => !x.children.length && x.getBoundingClientRect().height > 0).map((x) => x.getBoundingClientRect().bottom));
      return e.getBoundingClientRect().bottom - end;
    });
    for (const id of ['center-folders', 'center-kinds', 'center-since']) expect(await spare(id), `${id} at ${width}`).toBeLessThan(30);
    const map = (await page.getByTestId('center-map').boundingBox())!;
    // At least 180 pixels of the map are visible without scrolling, more on larger windows.
    expect(Math.min(height, map.y + map.height) - map.y, `map at ${width}`).toBeGreaterThan(Math.min(180, height * 0.25));
    await rig.nav('Smart Cleanup Planner');
    await expect(page.getByTestId('evidence')).toContainText('a.mkv');
    expect(await spare('candidates'), `candidates at ${width}`).toBeLessThan(30);
    await rig.nav('History');
    expect(await spare('scan-list'), `history at ${width}`).toBeLessThan(30);
  }
});

test('panels can be hidden, stay hidden, and give their room to the map', async ({ rig, page }) => {
  rig.file('Films/a.mkv', 6);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Storage Universe');
  const width = async () => (await page.getByTestId('storage-map').boundingBox())!.width;
  const full = await width();
  await page.getByRole('button', { name: 'Folder list' }).click();
  await expect(page.getByTestId('folder-list')).toBeHidden();
  await page.keyboard.press(']');
  await expect(page.getByTestId('inspector')).toBeHidden();
  await expect.poll(width).toBeGreaterThan(full + 500);
  await page.reload();
  await expect(page.getByTestId('splash')).toBeHidden();
  await rig.nav('Storage Universe');
  await expect(page.getByTestId('storage-map')).toBeVisible();
  await expect(page.getByTestId('folder-list')).toBeHidden();
  // Without the details panel the selection is described on the map.
  await page.getByTestId('map-surface').focus();
  // Right after a start the map may still be measuring itself.
  await expect(async () => {
    await page.keyboard.press('Home');
    await expect(page.getByTestId('selected-summary')).toContainText('Films', { timeout: 500 });
  }).toPass();
  await page.getByRole('button', { name: 'Details panel' }).click();
  await expect(page.getByTestId('inspector')).toContainText('Films');
});
