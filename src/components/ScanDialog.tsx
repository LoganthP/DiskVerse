import { FolderPlus, HardDrive, Network, Usb, X } from 'lucide-react';
import { useState } from 'react';
import { bytes, percent } from '../lib/format';
import { attempt, refreshVolumes, startScan, useStore } from '../lib/store';
import { call, isDesktop, pickFolders } from '../lib/transport';
import type { Volume } from '../lib/types';
import { Button, Check2, Meter, Modal } from './ui';

export const VolumeIcon = ({ v, size = 18 }: { v: Volume; size?: number }) =>
  v.kind === 'network' ? <Network size={size} /> : v.external ? <Usb size={size} /> : <HardDrive size={size} />;

export const volumeKind = (v: Volume) =>
  v.kind === 'network' ? 'Network' : v.kind === 'optical' ? 'Disc' : v.kind === 'removable' ? 'Removable' : v.external ? 'External' : v.isSystem ? 'System' : 'Internal';

/** Shared by onboarding and the scan dialog. */
export function LocationPicker({ chosen, onChange }: { chosen: string[]; onChange: (p: string[]) => void }) {
  const volumes = useStore((s) => s.volumes);
  const [typed, setTyped] = useState('');
  const toggle = (p: string) => onChange(chosen.includes(p) ? chosen.filter((x) => x !== p) : [...chosen, p]);
  const add = (l: string[]) => onChange([...new Set([...chosen, ...l])]);
  const submit = async () => {
    const p = await attempt(() => call('checkPath', { path: typed }));
    if (p) {
      add([p]);
      setTyped('');
    }
  };
  const folders = chosen.filter((c) => !volumes.some((v) => v.mount === c));
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        {volumes.map((v) => (
          <div key={v.id} className="row cursor-pointer gap-3 border border-line px-3 py-2.5" style={{ borderRadius: 10 }} onClick={() => toggle(v.mount)}>
            <Check2 on={chosen.includes(v.mount)} onChange={() => toggle(v.mount)} label={`Scan ${v.label} (${v.mount})`} />
            <span className="text-soft"><VolumeIcon v={v} /></span>
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-3">
                <span className="truncate font-medium">{v.label} <span className="font-normal text-dim">{v.mount}</span></span>
                <span className="num shrink-0 text-soft">{bytes(v.used)} of {bytes(v.total)}</span>
              </div>
              <div className="mt-1.5"><Meter value={v.used / v.total} label={`${v.label}: ${percent(v.used, v.total)} used`} /></div>
            </div>
          </div>
        ))}
      </div>
      {folders.map((f) => (
        <div key={f} className="flex items-center gap-2 rounded-[8px] bg-hover px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate" title={f}>{f}</span>
          <button type="button" aria-label={`Remove ${f}`} onClick={() => toggle(f)}><X size={14} /></button>
        </div>
      ))}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {isDesktop && <Button icon={<FolderPlus size={14} />} onClick={async () => add((await attempt(pickFolders)) ?? [])}>Choose folders</Button>}
        <input className="field flex-1" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type a folder path" aria-label="Folder path" />
        <Button type="submit" disabled={!typed.trim()}>Add</Button>
      </form>
    </div>
  );
}

export function ScanDialog() {
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const close = () => useStore.setState({ dialog: null });
  useState(() => void refreshVolumes());
  return (
    <Modal
      title="Scan storage" onClose={close}
      footer={<>
        <span className="mr-auto text-dim">Reads names and sizes only. File contents stay untouched.</span>
        <Button onClick={close}>Close</Button>
        <Button kind="solid" busy={busy} disabled={!chosen.length} onClick={async () => { setBusy(true); await startScan(chosen); setBusy(false); }}>
          {chosen.length > 1 ? `Scan ${chosen.length} locations` : 'Start scan'}
        </Button>
      </>}
    >
      <p className="mb-3 text-soft">Choose drives or folders. Each location gets its own snapshot, so you can compare it over time.</p>
      <LocationPicker chosen={chosen} onChange={setChosen} />
    </Modal>
  );
}
