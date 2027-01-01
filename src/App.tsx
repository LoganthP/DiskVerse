import { AnimatePresence, motion } from 'motion/react';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { CleanupDialog } from './components/CleanupDialog';
import { Logo } from './components/Logo';
import { CommandPalette, Shortcuts } from './components/Palette';
import { Preview } from './components/Preview';
import { ReportDialog } from './components/ReportDialog';
import { ScanDialog } from './components/ScanDialog';
import { ActivityBar, Rail, TitleBar, Toasts, VIEWS, WindowControls } from './components/Shell';
import { Button, Empty } from './components/ui';
import { useCalm, useTheme } from './lib/hooks';
import { addToCleanup, go, goBack, goForward, preview, select, setFull, start, startScan, togglePanel, up, useStore, type View } from './lib/store';
import { isDesktop } from './lib/transport';
import { CommandCenter } from './views/CommandCenter';
import { Compare } from './views/Compare';
import { Duplicates } from './views/Duplicates';
import { History } from './views/History';
import { Intelligence } from './views/Intelligence';
import { LargeFiles } from './views/LargeFiles';
import { Onboarding } from './views/Onboarding';
import { Planner } from './views/Planner';
import { Settings } from './views/Settings';
import { TimeMachine } from './views/TimeMachine';
import { Universe } from './views/Universe';

const PAGES: Record<View, () => ReactNode> = {
  command: () => <CommandCenter />, universe: () => <Universe />, large: () => <LargeFiles />, duplicates: () => <Duplicates />, intelligence: () => <Intelligence />,
  timemachine: () => <TimeMachine />, planner: () => <Planner />, history: () => <History />, compare: () => <Compare />, settings: () => <Settings />,
};

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <Empty title="This page stopped working" action={<Button onClick={() => this.setState({ error: null })}>Try again</Button>}>{this.state.error.message}</Empty>;
  }
}

function shortcuts(e: KeyboardEvent) {
  const s = useStore.getState();
  if (!s.ready || !s.settings.onboarded) return;
  const mod = e.ctrlKey || e.metaKey;
  const typing = (e.target as HTMLElement).closest?.('input, select, textarea');
  const done = (f: () => void) => { e.preventDefault(); f(); };
  if (mod && e.key.toLowerCase() === 'k') return done(() => useStore.setState({ dialog: s.dialog === 'palette' ? null : 'palette' }));
  if (s.dialog || s.cleanup || s.compare || s.preview) return;
  const root = s.snapshots.find((x) => x.id === s.current)?.root;
  if (mod && e.key >= '0' && e.key <= '9') return done(() => go(VIEWS[(Number(e.key) + 9) % 10].id));
  if (mod && e.key.toLowerCase() === 'n') return done(() => useStore.setState({ dialog: 'scan' }));
  if (e.key === 'F5') return done(() => root && startScan([root]));
  if (e.altKey && s.view === 'universe') {
    if (e.key === 'ArrowLeft') return done(goBack);
    if (e.key === 'ArrowRight') return done(goForward);
    if (e.key === 'ArrowUp') return done(up);
  }
  if (typing || mod || e.altKey) return;
  if (e.key === '?') return done(() => useStore.setState({ dialog: 'shortcuts' }));
  if (s.view !== 'universe') return;
  if (e.key === 'F11') return done(() => setFull(!s.full));
  if (e.key === 'Backspace') return done(up);
  if (e.key === '[') return done(() => togglePanel('left'));
  if (e.key === ']') return done(() => togglePanel('right'));
  if (e.key === ' ' && s.selected && !(e.target as HTMLElement).closest?.('button')) return done(() => preview(s.selected));
  if (e.key.toLowerCase() === 'f') return done(() => useStore.setState({ focus: !s.focus }));
  // One step at a time: the selection, then full screen, then focus mode.
  if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('[role=menu]')) {
    if (s.marked.length) return done(() => select(null));
    if (s.full) return done(() => setFull(false));
    if (s.focus) return done(() => useStore.setState({ focus: false }));
  }
  if (e.key === 'Delete' && s.marked.length) return done(() => addToCleanup(s.marked, 'manual'));
}

export function App() {
  const { ready, fatal, view, settings, dialog, cleanup, focus, full, preview: shown } = useStore();
  const theme = useTheme();
  const calm = useCalm();
  const [splash, setSplash] = useState(true);
  useEffect(() => {
    start();
    window.addEventListener('keydown', shortcuts);
    // The desktop app is not a web page: no browser menu on empty areas.
    const menu = (e: Event) => isDesktop && !(e.target as HTMLElement).closest('input, .selectable') && e.preventDefault();
    window.addEventListener('contextmenu', menu);
    return () => { window.removeEventListener('keydown', shortcuts); window.removeEventListener('contextmenu', menu); };
  }, []);
  useEffect(() => {
    const el = document.documentElement;
    if (el.dataset.theme !== theme) {
      el.classList.add('theme-fade');
      el.dataset.theme = theme;
      const t = setTimeout(() => el.classList.remove('theme-fade'), 320);
      return () => clearTimeout(t);
    }
  }, [theme]);
  useEffect(() => { document.documentElement.dataset.calm = String(calm); }, [calm]);
  useEffect(() => {
    if (!ready && !fatal) return;
    const t = setTimeout(() => setSplash(false), calm ? 0 : 650);
    return () => clearTimeout(t);
  }, [ready, fatal, calm]);

  return (
    <div className="flex h-full flex-col">
      <div className="ambient" aria-hidden><i /><i /></div>
      {ready && settings.onboarded ? (
        <>
          {!full && <TitleBar />}
          <div className="relative flex min-h-0 flex-1">
            {!focus && !full && <Rail />}
            <main className="flex min-w-0 flex-1 flex-col">
              <ActivityBar />
              <div className="relative min-h-0 flex-1">
                {/* The next page appears at once; waiting for the old one to fade would only add delay. */}
                <motion.div key={view} className="absolute inset-0" initial={calm ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.14 }}>
                  <Boundary>{PAGES[view]()}</Boundary>
                </motion.div>
              </div>
            </main>
          </div>
        </>
      ) : ready ? <><div data-tauri-drag-region className="relative z-20 flex h-[38px] shrink-0"><WindowControls className="ml-auto" /></div><Onboarding /></> : null}
      {fatal && <><div data-tauri-drag-region className="flex h-[38px] shrink-0"><WindowControls className="ml-auto" /></div><Empty title="DiskVerse could not start" action={<Button onClick={() => location.reload()}>Try again</Button>}>{fatal}</Empty></>}
      <AnimatePresence>
        {dialog === 'scan' && <ScanDialog key="scan" />}
        {dialog === 'palette' && <CommandPalette key="palette" />}
        {dialog === 'shortcuts' && <Shortcuts key="keys" />}
        {dialog === 'report' && <ReportDialog key="report" />}
        {shown && <Preview key={shown.join('/')} path={shown} />}
        {cleanup && <CleanupDialog key="cleanup" paths={cleanup} />}
      </AnimatePresence>
      <Toasts />
      <AnimatePresence>
        {splash && !fatal && (
          <motion.div className="fixed inset-0 z-[60] grid place-items-center bg-bg" exit={{ opacity: 0, scale: calm ? 1 : 1.03 }} transition={{ duration: 0.3 }} data-testid="splash">
            <div className="grid justify-items-center gap-4"><Logo size={104} animate /><motion.span className="text-[22px] font-semibold tracking-[-0.02em]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.35 }}>DiskVerse</motion.span></div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
