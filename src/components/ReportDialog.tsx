import { FileSpreadsheet, FileText } from 'lucide-react';
import { useState } from 'react';
import { bytes, dateTime, rootName } from '../lib/format';
import { attempt, toast, useSnapshot, useStore } from '../lib/store';
import { call, isDesktop, pickSave } from '../lib/transport';
import { SavePath } from '../views/common';
import { Button, Modal } from './ui';

/** Everything measured in one scan, as a file to keep, print or send. */
export function ReportDialog() {
  const snap = useSnapshot();
  const [ask, setAsk] = useState<'pdf' | 'csv' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const close = () => useStore.setState({ dialog: null });
  if (!snap) return null;
  const name = (k: string) => `diskverse-report-${rootName(snap.root).replace(/[^\w-]+/g, '') || 'scan'}-${new Date(snap.started).toISOString().slice(0, 10)}.${k}`;
  const save = async (k: string, target: string | null) => {
    if (!target) return;
    setBusy(k);
    const r = await attempt(() => call('report', { snapshot: snap.id, target }));
    setBusy(null);
    if (r) {
      close();
      toast('ok', `Report saved to ${target} (${bytes(r.bytes)})`);
    }
  };
  const start = async (k: 'pdf' | 'csv') => (isDesktop ? save(k, (await attempt(() => pickSave(name(k), [{ name: k === 'pdf' ? 'PDF document' : 'Spreadsheet (CSV)', extensions: [k] }]))) ?? null) : setAsk(k));
  if (ask) return <SavePath title="Export report" name={name(ask)} hint={`Full path, ending in .${ask}`} onClose={() => setAsk(null)} onSave={(t) => { setAsk(null); save(ask, t); }} />;
  return (
    <Modal title="Export a storage report" width={520} onClose={close}>
      <p className="text-soft">Covers the scan of {snap.root} from {dateTime(snap.started)}: accounting, categories, largest folders and files, growth since the scan before, verified duplicates, file ages and cleanup candidates. The file is saved on this computer only.</p>
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        {([['pdf', 'PDF', 'To read and print', FileText], ['csv', 'CSV', 'Every figure in exact bytes', FileSpreadsheet]] as const).map(([k, t, d, Icon]) => (
          <Button key={k} busy={busy === k} disabled={!!busy} className="!h-auto !justify-start !gap-3 !px-3.5 !py-3" icon={<Icon size={20} className="text-soft" />} aria-label={`Export as ${t}`} onClick={() => start(k)}>
            <span className="text-left"><span className="block font-semibold">{t}</span><span className="block font-normal text-soft">{d}</span></span>
          </Button>
        ))}
      </div>
    </Modal>
  );
}
