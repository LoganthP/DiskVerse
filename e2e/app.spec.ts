import fs from 'node:fs';
import path from 'node:path';
import { binName, expect, test } from './fixture';

test('first start explains, asks, and scans only what was chosen', async ({ rig, page }) => {
  rig.file('Videos/a.mp4', 3);
  await rig.open();
  await expect(page.getByTestId('onboarding')).toContainText('Understand every gigabyte');
  await page.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('onboarding')).toContainText('Nothing is uploaded');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Start scan' })).toBeDisabled();
  expect(await rig.rpc('snapshots')).toEqual([]);
  await page.getByLabel('Folder path').fill(path.join(rig.root, 'definitely', 'not', 'here'));
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('does not exist');
  await page.getByLabel('Folder path').fill(rig.root);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Start scan' }).click();
  await expect(page.getByRole('heading', { name: 'Command Center' })).toBeVisible();
  await expect(page.getByLabel('Current scan')).toContainText('3.0 MB on disk');
  await expect(page.getByTestId('drive').first()).toContainText('used');
});

test('every section opens and nothing is a dead end', async ({ rig, page }) => {
  rig.file('Docs/a.pdf', 1);
  await rig.settings();
  await rig.open();
  const names = ['Command Center', 'Storage Universe', 'Large Files', 'Duplicate Finder', 'Intelligence', 'Storage Time Machine', 'Smart Cleanup Planner', 'History', 'Settings', 'Compare folders'];
  for (const n of names.slice(1, 8)) {
    await rig.nav(n);
    await expect(page.getByText('Nothing scanned yet')).toBeVisible();
  }
  await rig.scan();
  for (const [i, n] of names.entries()) {
    await page.keyboard.press(`Control+${(i + 1) % 10}`);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: n })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('This page stopped working')).toBeHidden();
    await expect(page.getByText('This could not be loaded')).toBeHidden();
  }
  await rig.nav('Settings');
  for (const t of ['Scanning', 'Duplicates', 'Cleanup', 'Monitoring', 'Privacy', 'Performance', 'About', 'General']) {
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: t }).click();
    await expect(page.getByRole('region', { name: t, exact: true })).not.toBeEmpty();
  }
});

test('map, list, breadcrumbs and inspector stay in step', async ({ rig, page }) => {
  rig.file('Videos/2026/trip.mp4', 6);
  rig.file('Videos/2026/clip.mp4', 2);
  rig.file('Music/song.flac', 2);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Storage Universe');
  const map = page.getByTestId('map-surface');
  const inspector = page.getByTestId('inspector');
  const crumbs = page.getByRole('navigation', { name: 'Folder path' });
  await expect(inspector).toContainText('10.0 MB');

  await expect(page.getByTestId('storage-map')).not.toHaveAttribute('data-cells', '0');
  await page.waitForTimeout(300);
  // The tooltip under the largest area is the largest file.
  const box = (await map.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await expect(page.getByTestId('map-tooltip')).toContainText('trip.mp4');
  await expect(page.getByTestId('map-tooltip')).toContainText('6.0 MB, 60% of this folder');
  // Clicking a file selects it everywhere.
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await expect(inspector.getByRole('heading', { name: 'trip.mp4' })).toBeVisible();
  // Clicking it again lets go; the open folder never changed.
  await page.waitForTimeout(550);
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await expect(inspector.getByRole('heading', { name: 'Home' })).toBeVisible();
  // A click on a folder's header selects the folder, a double click opens it.
  await page.waitForTimeout(550);
  await page.mouse.click(box.x + 60, box.y + 9);
  await expect(inspector.getByRole('heading', { name: '2026' })).toBeVisible();
  await expect(page.getByTestId('folder-list')).toContainText('Music');
  await page.waitForTimeout(550);
  await page.mouse.dblclick(box.x + 60, box.y + 9);
  // Videos holds nothing but 2026, so both are drawn and opened as one.
  await expect(crumbs).toContainText('Videos/2026');
  await expect(inspector.getByRole('heading', { name: '2026' })).toBeVisible();
  await expect(page.getByTestId('folder-list')).toContainText('trip.mp4');

  for (const mode of ['Sunburst', 'Galaxy', 'Treemap']) {
    await page.getByRole('button', { name: mode }).click();
    await expect(page.getByTestId('storage-map')).toHaveAttribute('data-mode', mode.toLowerCase());
    await expect(crumbs).toContainText('Videos');
  }
  // Keyboard: select, enter, leave.
  await crumbs.getByRole('button', { name: 'Home' }).click();
  await page.waitForTimeout(450);
  await map.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(crumbs).toContainText('2026');
  await page.keyboard.press('Backspace');
  await expect(crumbs).not.toContainText('2026');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(crumbs).toContainText('2026');
  await crumbs.getByRole('button', { name: 'Home' }).click();
  await expect(inspector).toContainText('10.0 MB');

  // Sunburst navigates the same hierarchy: its first ring starts with the largest folder.
  await page.getByRole('button', { name: 'Sunburst' }).click();
  const r = Math.min(box.width, box.height) / 2 - 8;
  await page.waitForTimeout(500);
  await page.mouse.dblclick(box.x + box.width / 2 + r * 0.4, box.y + box.height / 2);
  await expect(crumbs).toContainText('Videos/2026');
  await expect(page.getByTestId('folder-list')).toContainText('trip.mp4');
  // Wait for the new folder to render before the 380 ms ring transition.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.waitForTimeout(800);
  await map.dblclick();
  await expect(crumbs).not.toContainText('2026');
  await crumbs.getByRole('button', { name: 'Home' }).click();

  // A file that disappears is flagged against the live filesystem.
  fs.rmSync(path.join(rig.root, 'Music/song.flac'));
  await page.getByTestId('folder-list').getByText('Music').dblclick();
  await page.getByTestId('folder-list').getByText('song.flac').click();
  await expect(inspector).toContainText('No longer at this location');
});

test('command palette finds files and compares folders side by side', async ({ rig, page }) => {
  rig.file('Work/deep/er/quarterly-report.pdf', 1);
  rig.file('Play/game.zip', 2);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search files, folders and actions' }).fill('quarterly');
  await page.getByRole('option', { name: /quarterly-report/ }).click();
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'quarterly-report.pdf' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Folder path' })).toContainText('er');
  await page.getByRole('navigation', { name: 'Folder path' }).getByRole('button', { name: 'Home' }).click();
  await page.getByRole('checkbox', { name: 'Select Work' }).click();
  await page.getByRole('checkbox', { name: 'Select Play' }).click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(page.getByTestId('comparison')).toContainText('Only in Work');
  await expect(page.getByTestId('comparison')).toContainText('Largest files only in Play');
  await rig.nav('Storage Universe');
  await page.keyboard.press('f');
  await expect(page.getByTestId('inspector')).toBeHidden();
});

test('large files filter and sort real results', async ({ rig, page }) => {
  rig.file('a/film.mp4', 9);
  rig.file('a/disc.iso', 6);
  rig.file('b/notes.txt', 1);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Large Files');
  const rows = page.getByRole('grid', { name: 'Files' }).getByRole('row');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('film.mp4');
  await page.getByLabel('Which files').selectOption('custom');
  await page.getByLabel('Minimum size in megabytes').fill('5');
  await expect(rows).toHaveCount(2);
  await page.getByLabel('Extensions').fill('iso');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('disc.iso');
  await page.getByLabel('Extensions').fill('');
  await page.getByLabel('Category').selectOption('videos');
  await expect(rows.first()).toContainText('film.mp4');
});

test('duplicates: search, review, trash, history and restart', async ({ rig, page }) => {
  const kept = rig.file('Photos/a.jpg', 4, { seed: 7, days: 30 });
  const extra = rig.file('Backup/a copy.jpg', 4, { seed: 7, days: 5 });
  rig.file('Photos/other.jpg', 4);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('Duplicate Finder');
  await expect(page.getByText('Not searched yet')).toBeVisible();
  await page.getByRole('button', { name: 'Find duplicates' }).click();
  await expect(page.getByTestId('dup-detail')).toContainText('verified byte for byte');
  await expect(page.getByTestId('dup-detail')).toContainText('Suggested to keep: oldest copy');
  // One copy always stays: with the extra selected, the other cannot be.
  await page.getByRole('checkbox', { name: /Select extra copies/ }).click();
  await expect(page.getByTestId('dup-detail').getByRole('checkbox', { name: 'Select Photos/a.jpg' })).toBeDisabled();
  await page.getByRole('button', { name: 'Review 1 now' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Verified duplicate, another copy stays');
  expect(fs.existsSync(extra)).toBe(true);
  await dialog.getByRole('button', { name: /^Move to/ }).click();
  await expect(page.getByTestId('cleanup-report')).toContainText('1 file');
  await expect(page.getByTestId('cleanup-report')).toContainText('until you empty it');
  // Checked on disk, not in the interface.
  expect(fs.existsSync(extra)).toBe(false);
  expect(fs.existsSync(kept)).toBe(true);
  if (process.platform === 'linux') {
    const find = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(path.join(d, e.name)) : [e.name]));
    expect(find(path.join(rig.dir, 'user'))).toContain('a copy.jpg');
  }
  await page.getByRole('button', { name: 'Done' }).click();
  await rig.stop();
  await rig.boot();
  await rig.open();
  await rig.nav('History');
  await page.getByRole('button', { name: 'Cleanups' }).click();
  await expect(page.getByTestId('cleanup-log')).toContainText('1 of 1 item moved');
  await rig.nav('Storage Universe');
  await expect(page.getByText(`1 file moved to the ${binName} since this scan`)).toBeVisible();
});

test('planner explains, queues, blocks changed files and respects protection', async ({ rig, page }) => {
  const film = rig.file('Videos/film.mp4', 8, { days: 800 });
  rig.file('Family/photos.zip', 60);
  await rig.settings({ protectedPaths: [path.join(rig.root, 'Family')] });
  await rig.scan();
  await rig.open();
  await rig.nav('Smart Cleanup Planner');
  await expect(page.getByTestId('planner-totals')).toContainText('Protected files that matched');
  const list = page.getByRole('grid', { name: 'Cleanup candidates' });
  await expect(list.getByRole('row')).toHaveCount(1);
  await expect(list).toContainText('Large file: 8.0 MB');
  await list.getByText('film.mp4').click();
  // The file arrived on this disk just now, so its old date must not make it look unused.
  await expect(page.getByLabel('Why this file', { exact: true })).toContainText('Only since it arrived here');
  await expect(page.getByLabel('Why this file', { exact: true })).toContainText('0/20');
  // Candidate -> its place on the map -> back
  await page.getByRole('button', { name: 'Show on map' }).click();
  await expect(page.getByTestId('inspector').getByRole('heading', { name: 'film.mp4' })).toBeVisible();
  await page.getByTestId('inspector').getByRole('button', { name: 'Add to review' }).click();
  await rig.nav('Smart Cleanup Planner');
  await page.getByRole('button', { name: 'In review (1)' }).click();
  fs.appendFileSync(film, 'new work');
  await page.getByRole('button', { name: /^Move 1 to/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Changed since you reviewed it');
  await expect(dialog.getByRole('button', { name: /^Move 0/ })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Use current version' }).click();
  await expect(dialog.getByRole('button', { name: `Move to ${binName}` })).toBeEnabled();
  await dialog.getByRole('button', { name: /^Keep (it|everything)/ }).click();
  expect(fs.existsSync(film)).toBe(true);
});

test('time machine shows what changed and opens it in the map', async ({ rig, page }) => {
  rig.file('Projects/app/old.bin', 5);
  rig.file('Stable/x.bin', 5);
  await rig.settings();
  await rig.scan();
  rig.file('Projects/app/build.bin', 10);
  fs.rmSync(path.join(rig.root, 'Projects/app/old.bin'));
  await rig.scan();
  await rig.open();
  await rig.nav('Storage Time Machine');
  const sum = page.getByTestId('diff-summary');
  await expect(sum).toContainText('+5.0 MB');
  await expect(sum).toContainText('10.0 MB to 15.0 MB');
  await expect(page.getByTestId('growth-map').getByRole('button', { name: /Stable No change/ })).toBeVisible();
  await page.getByTestId('growth-map').getByRole('button', { name: /Projects \+5\.0 MB/ }).click();
  await expect(page.getByTestId('growth-map').getByRole('button', { name: /app \+5\.0 MB/ })).toBeVisible();
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Files' })).toContainText('build.bin');
  await page.getByRole('button', { name: 'Answers' }).click();
  await expect(page.getByRole('region', { name: 'Answers' })).toContainText('Most of it is in Projects / app');
  await page.getByRole('button', { name: 'Folders', exact: true }).click();
  await page.getByRole('list', { name: 'Folders' }).getByRole('button', { name: /Projects \/ app/ }).click();
  await expect(page.getByTestId('change-panel')).toContainText('+5.0 MB');
  await page.getByRole('button', { name: 'Show on the map' }).click();
  await expect(page.getByRole('navigation', { name: 'Folder path' })).toContainText('app');
  // A removed file opens in the older scan, where it still exists.
  await rig.nav('Storage Time Machine');
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await page.getByRole('button', { name: 'Removed', exact: true }).click();
  await page.getByRole('list', { name: 'Files' }).getByRole('button', { name: /old\.bin/ }).click();
  await expect(page.getByTestId('change-panel')).toContainText('Removed');
  await page.getByRole('button', { name: 'Show in the older scan' }).click();
  await expect(page.getByTestId('inspector')).toContainText('No longer at this location');
});

test('history: details, export and confirmed deletion', async ({ rig, page }) => {
  rig.file('a/b.txt', 0.1);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await rig.nav('History');
  await expect(page.getByTestId('scan-detail')).toContainText('Nothing was skipped');
  await page.getByRole('button', { name: 'Export' }).click();
  const out = path.join(rig.dir, 'scan.csv');
  await page.getByLabel('Export path').fill(out);
  await page.getByRole('dialog').getByRole('button', { name: 'Export' }).click();
  await expect(page.getByText('2 entries exported')).toBeVisible();
  expect(fs.readFileSync(out, 'utf8')).toContain('"a/b.txt",file,Documents');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Keep scan' }).click();
  expect(await rig.rpc('snapshots')).toHaveLength(1);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete scan' }).click();
  await expect(page.getByText('Nothing scanned yet')).toBeVisible();
});

test('settings persist and hostile file names stay text', async ({ rig, page }) => {
  const hostile = process.platform === 'win32' ? '&lt;img src=x onerror=alert(1)&gt;.txt' : '<img src=x onerror=alert(1)>.txt';
  rig.file(hostile, 1);
  await rig.settings();
  await rig.scan();
  let dialogs = 0;
  page.on('dialog', (d) => { dialogs++; d.dismiss(); });
  await rig.open();
  await rig.nav('Storage Universe');
  await expect(page.getByTestId('folder-list')).toContainText(hostile);
  expect(await page.locator('img').count()).toBe(0);
  await rig.nav('Settings');
  await page.getByRole('button', { name: 'Light' }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: 'Scanning' }).click();
  await page.getByLabel('Path to skip').fill('relative');
  await page.getByRole('region', { name: 'Exclusions' }).getByRole('button', { name: 'Add' }).first().click();
  await expect(page.getByRole('alert')).toContainText('is not a full path');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(dialogs).toBe(0);
});

test('the interface answers during a long scan', async ({ rig, page }) => {
  for (let i = 0; i < 12_000; i++) {
    const d = path.join(rig.root, `d${i % 300}`, `e${i % 7}`);
    if (i < 2100) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, `f${i}`), 'x');
  }
  await rig.settings({ scanThreads: 1 });
  await rig.open();
  await rig.rpc('scanStart', { paths: Array(1).fill(rig.root) });
  const t = Date.now();
  await rig.nav('Settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  expect(Date.now() - t).toBeLessThan(1500);
  await rig.idle();
  expect((await rig.rpc('snapshots'))[0].files).toBe(12_000);
});
