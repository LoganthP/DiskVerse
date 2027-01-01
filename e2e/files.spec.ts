import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { binName, expect, test, type Rig } from './fixture';

const inspector = (p: Page) => p.getByTestId('inspector');
const act = (p: Page, name: string | RegExp) => inspector(p).getByTestId('item-actions').getByRole('button', { name, exact: typeof name === 'string' });
const row = (p: Page, name: string) => p.getByTestId('folder-list').locator(`[role=row][title="${name}"], [role=row][title$=" / ${name}"]`).first();
async function universe(rig: Rig) {
  await rig.settings();
  const id = await rig.scan();
  await rig.open();
  await rig.nav('Storage Universe');
  return id;
}

test('a folder goes to review once, can be found there again and is never touched', async ({ rig, page }) => {
  const f = rig.file('Old films/deep/a.mkv', 6);
  rig.file('Old films/b.mkv', 2);
  rig.file('Keep/c.txt', 1);
  const id = await universe(rig);
  await row(page, 'Old films').click();
  // The order people rely on.
  await expect(inspector(page).getByTestId('item-actions').getByRole('button')).toHaveText(['Explore', 'Open', 'Show', 'Copy path', 'Skip', 'Add to review', `Move to ${binName}`]);
  await act(page, 'Add to review').dblclick();
  await expect(page.getByText('“Old films” added to review. Nothing was moved.')).toBeVisible();
  await expect(act(page, 'Already added')).toBeVisible();
  await expect(page.getByTestId('review-count')).toHaveAttribute('data-n', '1');
  const q = await rig.rpc('queue', { snapshot: id });
  expect(q).toHaveLength(1);
  expect(q[0]).toMatchObject({ path: ['Old films'], isDir: true, files: 2, dirs: 1, logical: 8 * 1024 * 1024 });
  await expect(row(page, 'Old films')).toContainText('In review');
  // What lies inside is covered by it.
  await act(page, 'Explore').click();
  await row(page, 'b.mkv').click();
  await act(page, 'Already added').click();
  await expect(page.getByRole('heading', { name: 'Smart Cleanup Planner' })).toBeVisible();
  const entry = page.getByTestId('cleanup-queue').getByRole('row');
  await expect(entry).toHaveAttribute('aria-selected', 'true');
  await expect(entry).toContainText('2 files');
  await expect(inspector(page)).toContainText('Old films');
  await rig.stop();
  await rig.boot();
  await rig.open();
  await expect(page.getByTestId('review-count')).toHaveAttribute('data-n', '1');
  await rig.nav('Smart Cleanup Planner');
  await page.getByRole('button', { name: 'In review (1)' }).click();
  await page.getByRole('button', { name: 'Remove Old films from review' }).click();
  await expect(page.getByTestId('review-count')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('review-count')).toHaveAttribute('data-n', '1');
  expect(fs.existsSync(f)).toBe(true);
});

test('moving a folder explains it, asks first, and everything follows', async ({ rig, page }) => {
  rig.file('Old films/deep/a.mkv', 6);
  rig.file('Old films/b.mkv', 2);
  rig.file('Keep/c.txt', 1);
  await universe(rig);
  await row(page, 'Old films').dblclick();
  await act(page, `Move to ${binName}`).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading').first()).toHaveText(`Move this folder to the ${binName}?`);
  await expect(dialog).toContainText('A folder moves with everything in it. 1 folder with 2 files and 1 subfolder');
  await expect(dialog.locator('[data-state=ready]')).toContainText(path.join(rig.root, 'Old films'));
  // Leaving changes nothing.
  await dialog.getByRole('button', { name: 'Keep it' }).click();
  expect(fs.existsSync(path.join(rig.root, 'Old films/b.mkv'))).toBe(true);
  await act(page, `Move to ${binName}`).click();
  await dialog.getByRole('button', { name: `Move to ${binName}` }).dblclick();
  const report = page.getByTestId('cleanup-report');
  await expect(report).toContainText('1 folder');
  await expect(report).toContainText('2 files in all');
  await expect(report).toContainText('free space does not change yet');
  await dialog.getByRole('button', { name: 'Done' }).click();
  expect(fs.existsSync(path.join(rig.root, 'Old films'))).toBe(false);
  // The open folder is gone, so its parent shows, without the folder.
  await expect(page.getByRole('navigation', { name: 'Folder path' }).getByRole('button')).toHaveCount(1);
  await expect(row(page, 'Keep')).toBeVisible();
  await expect(page.getByTestId('folder-list').getByRole('row')).toHaveCount(1);
  await expect(page.getByText(`2 files moved to the ${binName} since this scan`)).toBeVisible();
  await expect(inspector(page)).toContainText('1.0 MB');
  await rig.nav('History');
  await page.getByRole('button', { name: 'Cleanups' }).click();
  await expect(page.getByTestId('cleanup-log')).toContainText(`1 of 1 item moved to ${binName} with 2 files`);
  expect(await rig.rpc('cleanupHistory')).toHaveLength(1);
});

test('a selection with overlaps is counted once, and a failure stays for review', async ({ rig, page }) => {
  rig.file('A/x.bin', 4);
  rig.file('A/y.bin', 2);
  rig.file('B/z.bin', 3);
  rig.file('C/c.bin', 1);
  await universe(rig);
  await page.getByRole('checkbox', { name: 'Also search subfolders' }).click();
  await page.getByLabel('Find in this folder').fill('a');
  await page.getByLabel('Find in this folder').fill('');
  await row(page, 'A').getByRole('checkbox').click();
  await row(page, 'B').getByRole('checkbox').click();
  const bar = page.getByTestId('bulk-bar');
  await expect(bar).toContainText('2 items selected');
  await expect(bar).toContainText('9.0 MB file size');
  await expect(bar).toContainText('3 files in all');
  await bar.getByRole('button', { name: `Move to ${binName}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: `Move 2 to ${binName}` })).toBeEnabled();
  rig.file('B/late.bin', 1);
  await dialog.getByRole('button', { name: `Move 2 to ${binName}` }).click();
  await expect(dialog.getByRole('heading').first()).toHaveText('Partly done');
  await expect(page.getByTestId('cleanup-report')).toContainText('Its contents changed after you confirmed');
  await expect(page.getByTestId('cleanup-report')).toContainText('waits in your review list');
  await dialog.getByRole('button', { name: 'Open review' }).click();
  await expect(page.getByTestId('cleanup-queue').getByRole('row')).toHaveCount(1);
  await expect(page.getByTestId('cleanup-queue')).toContainText('B');
  expect([fs.existsSync(path.join(rig.root, 'A')), fs.existsSync(path.join(rig.root, 'B/z.bin'))]).toEqual([false, true]);
  // The previous dialog must finish closing before the next review opens.
  await expect(dialog).toHaveCount(0);
  // Now as it is today.
  await page.getByRole('button', { name: `Move 1 to ${binName}` }).click();
  await expect(dialog.locator('[data-state=changed]')).toContainText('Changed since you reviewed it: 1 file then, 2 files now');
  await dialog.getByRole('button', { name: 'Use current version' }).click();
  await dialog.getByRole('button', { name: `Move to ${binName}` }).click();
  await expect(dialog.getByRole('heading').first()).toHaveText(`Moved to ${binName}`);
  expect(fs.existsSync(path.join(rig.root, 'B'))).toBe(false);
});

test('large files: clicks, ticks, menu and bulk actions do not get in each other’s way', async ({ rig, page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const [n, mb] of [['a.iso', 9], ['b.iso', 8], ['c.iso', 7], ['d.iso', 6]] as const) rig.file(`Big/${n}`, mb);
  await rig.settings();
  const id = await rig.scan();
  await rig.open();
  await rig.nav('Large Files');
  const file = (n: string) => page.getByRole('grid', { name: 'Files' }).getByRole('row').filter({ hasText: n });
  // A tick does not open, a click does not tick.
  await file('a.iso').getByRole('checkbox').click();
  await expect(inspector(page)).toHaveCount(0);
  await file('b.iso').click();
  await expect(inspector(page)).toContainText('b.iso');
  await expect(file('b.iso').getByRole('checkbox')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('bulk-bar')).toContainText('1 item selected');
  await file('b.iso').getByRole('checkbox').click();
  await expect(page.getByTestId('bulk-bar')).toContainText('17.0 MB file size');
  await page.getByTestId('bulk-bar').getByRole('button', { name: 'Copy paths' }).click();
  expect((await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/).sort()).toEqual(['a', 'b'].map((n) => path.join(rig.root, `Big/${n}.iso`)));
  // Keyboard: space ticks, the menu key opens the menu, arrows move, Escape returns.
  await file('c.iso').focus();
  await page.keyboard.press(' ');
  await expect(page.getByTestId('bulk-bar')).toContainText('3 items selected');
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitem')).toHaveText(['Show 3 in the file manager', 'Copy 3 paths', 'Add 3 to review', `Move 3 to ${binName}`]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(file('c.iso')).toBeFocused();
  // A row outside the selection has a menu of its own.
  await file('d.iso').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add to review' }).click();
  await expect(file('d.iso')).toContainText('In review');
  await expect(inspector(page)).toContainText('d.iso');
  await page.getByTestId('bulk-bar').getByRole('button', { name: 'Add to review' }).click();
  await expect(page.getByTestId('review-count')).toHaveAttribute('data-n', '4');
  expect(await rig.rpc('queue', { snapshot: id })).toHaveLength(4);
  await page.getByTestId('bulk-bar').getByRole('button', { name: `Move to ${binName}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: `Move 3 to ${binName}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('grid', { name: 'Files' }).getByRole('row')).toHaveCount(1);
  await expect(page.getByTestId('bulk-bar')).toHaveCount(0);
  await expect(page.getByTestId('review-count')).toHaveAttribute('data-n', '1');
  expect(fs.readdirSync(path.join(rig.root, 'Big'))).toEqual(['d.iso']);
});

test('the same menu works on the map, and deep results can be reviewed from there', async ({ rig, page }) => {
  rig.file('Big/a.iso', 9);
  rig.file('Small/b.txt', 1);
  await universe(rig);
  await row(page, 'Big').click({ button: 'right' });
  const items = page.getByRole('menuitem');
  await expect(items).toHaveText(['Explore', 'Open', 'Show in the file manager', 'Copy path', 'Skip in future scans', 'Add to review', `Move to ${binName}`]);
  await items.filter({ hasText: 'Add to review' }).click();
  await expect(page.getByTestId('review-count')).toHaveAttribute('data-n', '1');
  await row(page, 'Big').click({ button: 'right' });
  await expect(items.filter({ hasText: 'Already in review' })).toBeVisible();
  await items.filter({ hasText: `Move to ${binName}` }).click();
  await expect(page.getByRole('dialog')).toContainText('1 folder with 1 file');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(fs.existsSync(path.join(rig.root, 'Big/a.iso'))).toBe(true);
});

test('protected folders say why they stay', async ({ rig, page }) => {
  rig.file('Family/photo.jpg', 2);
  await rig.settings({ protectedPaths: [path.join(rig.root, 'Family')] });
  await rig.scan();
  await rig.open();
  await rig.nav('Storage Universe');
  await row(page, 'Family').click();
  await expect(act(page, `Move to ${binName}`)).toBeDisabled();
  await expect(act(page, 'Add to review')).toBeDisabled();
  await expect(inspector(page)).toContainText('Protected from cleanup. In a folder you protected');
  await page.keyboard.press('Delete');
  await expect(page.getByText(/not added/)).toBeVisible();
});

test('dashboard cards never touch and keep one distance', async ({ rig, page }) => {
  for (let i = 0; i < 12; i++) rig.file(`Dir ${i}/file ${i}.${['mp4', 'zip', 'jpg', 'pdf'][i % 4]}`, 1 + i, { days: i * 90 });
  await rig.settings();
  await rig.scan();
  rig.file('Dir 1/new/grown.bin', 60);
  await rig.scan();
  await rig.open();
  await rig.nav('Intelligence');
  await expect(page.getByTestId('type-chart').getByRole('button').first()).toBeVisible();
  for (const [width, height] of [[1920, 1080], [1600, 900], [1366, 768], [1280, 800], [1080, 680]]) {
    await page.setViewportSize({ width, height });
    if (process.platform === 'linux') {
      // Let fonts, ResizeObserver and the grid settle before checking the final gaps.
      await page.evaluate(async () => {
        await document.fonts.ready;
        let previous = '';
        let stable = 0;
        const deadline = performance.now() + 5000;
        while (stable < 3) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          const cards = [...document.querySelectorAll('.cards > * > * > *')];
          const bounds = JSON.stringify(cards.map(card => card.getBoundingClientRect()));
          stable = cards.length && bounds === previous ? stable + 1 : 0;
          previous = bounds;
          if (performance.now() > deadline) throw new Error('Dashboard geometry did not settle');
        }
      });
    } else {
      await page.waitForTimeout(250);
    }
    const gaps = await page.evaluate(() => {
      const r = [...document.querySelectorAll('.cards > * > * > *')].map((e) => e.getBoundingClientRect());
      const bad: string[] = [];
      const columns = new Map<number, DOMRect[]>();
      for (const a of r) columns.set(Math.round(a.left), [...(columns.get(Math.round(a.left)) ?? []), a]);
      for (const c of columns.values()) c.sort((a, b) => a.top - b.top).forEach((a, i) => { const g = i ? a.top - c[i - 1].bottom : 12; if (g < 11 || g > 13) bad.push(`row gap ${g}`); });
      const xs = [...columns.keys()].sort((a, b) => a - b);
      xs.forEach((x, i) => { const g = i ? x - columns.get(xs[i - 1])![0].right : 12; if (g < 11 || g > 13.5) bad.push(`column gap ${g}`); });
      return { bad, columns: xs.length, cards: r.length };
    });
    expect(gaps.bad, `${width}x${height}`).toEqual([]);
    expect(gaps.cards).toBeGreaterThan(7);
  }
  // One folder grew. It is named once, not again for each parent.
  await expect(page.getByTestId('growth-ranking').getByRole('button')).toHaveCount(1);
});
