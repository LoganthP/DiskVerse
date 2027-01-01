import AxeBuilder from '@axe-core/playwright';
import { binName, expect, test } from './fixture';

const PAGES = ['Command Center', 'Storage Universe', 'Large Files', 'Duplicate Finder', 'Intelligence', 'Storage Time Machine', 'Smart Cleanup Planner', 'History', 'Settings', 'Compare folders'];

for (const theme of ['dark', 'light'] as const) {
  test(`automatic accessibility checks pass on every page, ${theme}`, async ({ rig, page }) => {
    test.setTimeout(process.platform === 'win32' ? 300_000 : 120_000);
    for (let i = 0; i < 8; i++) rig.file(`Dir ${i}/file ${i}.${['mp4', 'zip', 'jpg', 'pdf'][i % 4]}`, 1 + i, { days: i * 90 });
    rig.file('Dir 1/copy.zip', 5, { seed: 7 });
    rig.file('Dir 2/copy.zip', 5, { seed: 7 });
    await rig.settings({ theme, motion: 'reduced' });
    await rig.scan();
    rig.file('Dir 3/new.bin', 9);
    const id = await rig.scan();
    await rig.duplicates(id);
    await rig.rpc('queueAdd', { snapshot: id, paths: [['Dir 4']], source: 'manual' });
    await rig.open();
    const check = async (where: string) => {
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect.soft(r.violations.map((v) => `${where}: ${v.id} ${v.nodes.slice(0, 3).map((n) => `${n.target} ${n.any[0]?.message ?? ''}`).join(' | ')}`)).toEqual([]);
    };
    for (const p of PAGES) {
      await rig.nav(p);
      await expect(page.locator('.skeleton')).toHaveCount(0);
      await page.waitForTimeout(250);
      await check(p);
    }
    await rig.nav('Storage Universe');
    await page.getByTestId('folder-list').getByRole('row').first().click({ button: 'right' });
    await page.waitForTimeout(500);
    await check('menu');
    await page.getByRole('menuitem', { name: /^Move to/ }).click();
    await expect(page.getByTestId('cleanup-plan')).toBeVisible();
    await page.waitForTimeout(300);
    await check('cleanup dialog');
  });
}

test('the whole cleanup works with the keyboard alone', async ({ rig, page }) => {
  rig.file('Old/a.mkv', 6);
  rig.file('Keep/b.txt', 1);
  await rig.settings();
  await rig.scan();
  await rig.open();
  await page.keyboard.press('Control+2');
  await page.getByTestId('folder-list').getByRole('row').first().focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  const move = dialog.getByRole('button', { name: `Move to ${binName}` });
  await expect(move).toBeEnabled();
  for (let i = 0; i < 12 && !(await move.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(move).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('cleanup-report')).toContainText('1 folder');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('folder-list').getByRole('row')).toHaveCount(1);
});
