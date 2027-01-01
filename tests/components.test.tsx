import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Check2, Modal, Segmented, Switch } from '../src/components/ui';
import { goBack, goForward, navigate, select, showInUniverse, up, useStore } from '../src/lib/store';

beforeEach(() => useStore.setState({ path: [], back: [], forward: [], selected: null, marked: [], recent: [], view: 'command', settings: { metric: 'allocated' } as never }));
afterEach(cleanup);
const s = () => useStore.getState();

it('back, forward and parent navigation keep their context', () => {
  navigate(['a']);
  navigate(['a', 'b']);
  up();
  expect(s().path).toEqual(['a']);
  goBack();
  expect(s().path).toEqual(['a', 'b']);
  goBack();
  goBack();
  expect(s().path).toEqual([]);
  goForward();
  expect(s().path).toEqual(['a']);
  navigate(['c']);
  expect(s().forward).toEqual([]);
  navigate(['c']);
  expect(s().back.at(-1)).toEqual(['a']);
});

it('selection toggles with multi-select and resets on navigation', () => {
  select(['x']);
  select(['y'], true);
  expect(s().marked).toEqual([['x'], ['y']]);
  select(['x'], true);
  expect(s().marked).toEqual([['y']]);
  navigate(['z']);
  expect(s().marked).toEqual([]);
});

it('showing a file opens its folder with the file selected', () => {
  showInUniverse(['a', 'f.txt'], false);
  expect([s().view, s().path, s().selected]).toEqual(['universe', ['a'], ['a', 'f.txt']]);
});

it('controls are operable and announce their state', async () => {
  const u = userEvent.setup();
  const [on, seg, sw] = [vi.fn(), vi.fn(), vi.fn()];
  render(<><Check2 on="mixed" onChange={on} label="All" /><Segmented label="Mode" value="a" onChange={seg} options={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} /><Switch on={false} onChange={sw} label="Calm" /></>);
  expect(screen.getByRole('checkbox', { name: 'All' }).getAttribute('aria-checked')).toBe('mixed');
  await u.click(screen.getByRole('checkbox'));
  await u.click(screen.getByRole('button', { name: 'B' }));
  await u.click(screen.getByRole('switch', { name: 'Calm' }));
  expect([on.mock.calls.length, seg.mock.calls[0][0], sw.mock.calls[0][0]]).toEqual([1, 'b', true]);
});

it('dialogs trap focus and close with Escape', async () => {
  const u = userEvent.setup();
  const close = vi.fn();
  render(<Modal title="Sure?" onClose={close} footer={<button type="button">Move</button>}><input aria-label="Word" /></Modal>);
  expect(document.activeElement).toBe(screen.getByLabelText('Word'));
  await u.tab();
  await u.tab();
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  await u.keyboard('{Escape}');
  expect(close).toHaveBeenCalled();
});
