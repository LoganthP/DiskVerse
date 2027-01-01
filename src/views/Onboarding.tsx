import { Eye, HardDrive, Lock, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { Logo } from '../components/Logo';
import { LocationPicker } from '../components/ScanDialog';
import { Button, Segmented } from '../components/ui';
import { useCalm } from '../lib/hooks';
import { go, saveSettings, startScan, useStore } from '../lib/store';

export function Onboarding() {
  const [step, setStep] = useState(0);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const theme = useStore((s) => s.settings.theme);
  const calm = useCalm();
  const finish = async (scan: boolean) => {
    setBusy(true);
    if (scan && !(await startScan(chosen))) return setBusy(false);
    await saveSettings({ onboarded: true });
    go('command');
  };
  const fact = (icon: React.ReactNode, title: string, text: string) => <li className="flex gap-3.5"><span className="mt-0.5 text-soft">{icon}</span><div><h3 className="font-semibold">{title}</h3><p className="text-soft">{text}</p></div></li>;
  const steps = [
    <div key="0" className="grid gap-6">
      <div className="grid gap-4"><Logo size={92} animate /><h1 className="text-[34px] leading-[1.08] font-semibold tracking-[-0.03em]">Understand every gigabyte</h1>
        <p className="max-w-[46ch] text-[15px] text-soft">DiskVerse reads the names and sizes on your drives and turns them into a map you can walk through, folder by folder.</p></div>
      <div className="flex items-center gap-4"><span className="text-soft">Theme</span><Segmented label="Theme" value={theme} onChange={(t) => saveSettings({ theme: t })} options={[{ id: 'system', label: 'Match system' }, { id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }]} /></div>
    </div>,
    <div key="1" className="grid gap-5"><h1 className="text-[26px] font-semibold tracking-[-0.025em]">What a scan does</h1>
      <ul className="grid gap-4">
        {fact(<Eye size={19} />, 'Reads names, sizes and dates', 'File contents are opened only when you search for duplicates, and only to compare them.')}
        {fact(<Lock size={19} />, 'Keeps everything here', 'Results are stored in a private database on this computer. Nothing is uploaded and there is no telemetry.')}
        {fact(<ShieldCheck size={19} />, 'Works without administrator rights', 'Places your account cannot open are listed as unreadable instead of being shown as empty.')}
        {fact(<HardDrive size={19} />, 'Changes nothing on its own', 'Files move to the trash only after you review and confirm each cleanup.')}
      </ul></div>,
    <div key="2" className="grid gap-4"><div><h1 className="text-[26px] font-semibold tracking-[-0.025em]">Where should DiskVerse look first?</h1><p className="mt-1 text-soft">Nothing is selected for you. You can add more places later.</p></div>
      <div className="scroll max-h-[330px] pr-1"><LocationPicker chosen={chosen} onChange={setChosen} /></div></div>,
  ];
  return (
    <main className="grid flex-1 place-items-center p-8" data-testid="onboarding">
      <div className="flex min-h-[460px] w-full max-w-[600px] flex-col justify-between gap-8">
        <AnimatePresence mode="wait"><motion.div key={step} initial={calm ? false : { opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: calm ? 0 : -18 }} transition={{ duration: 0.2 }}>{steps[step]}</motion.div></AnimatePresence>
        <div className="flex items-center gap-2">
          <span className="mr-auto text-dim">Step {step + 1} of 3</span>
          {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
          {step < 2 ? <Button kind="solid" onClick={() => setStep(step + 1)}>Continue</Button> : <>
            <Button disabled={busy} onClick={() => finish(false)}>Skip for now</Button>
            <Button kind="solid" busy={busy} disabled={!chosen.length} onClick={() => finish(true)}>Start scan</Button></>}
        </div>
      </div>
    </main>
  );
}
