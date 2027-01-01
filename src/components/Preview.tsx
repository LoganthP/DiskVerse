import { ExternalLink, FileQuestion, FolderOpen } from 'lucide-react';
import { useState } from 'react';
import { bytes, fileDateTime } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { absolute, open, preview, reveal, useSnapshot, useStore } from '../lib/store';
import { mediaUrl } from '../lib/transport';
import type { Path } from '../lib/types';
import { Button, Empty, Failed, Modal, Skeleton } from './ui';

/** Shows what is in a file, on this computer only. Loaded when opened, stopped when closed. */
export function Preview({ path }: { path: Path }) {
  const snap = useSnapshot();
  const offline = useStore((s) => s.volumes.length > 0 && snap?.volume && !s.volumes.some((v) => v.id === snap.volume!.id));
  const at = snap ? { snapshot: snap.id, path } : null;
  const info = useQuery('inspect', at);
  const look = useQuery('preview', offline ? null : at);
  const [broken, setBroken] = useState(false);
  const close = () => preview(null);
  const d = look.data;
  const cannot = 'This file type is known, but the content cannot be played here. Open it in its own program instead.';
  return (
    <Modal title={path.at(-1) ?? ''} width={900} onClose={close} footer={<>
      <span className="num mr-auto min-w-0 truncate text-soft" title={absolute(path)}>{info.data && `${bytes(info.data.item.logical)}, modified ${fileDateTime(info.data.item.modified)}`}</span>
      <Button icon={<FolderOpen size={14} />} disabled={!!offline} onClick={() => reveal(path)}>Show in folder</Button>
      <Button icon={<ExternalLink size={14} />} disabled={!!offline} onClick={() => open(path)}>Open</Button>
    </>}>
      <div className="grid min-h-[220px]" data-testid="preview" data-kind={broken ? 'none' : d?.kind}>
        {offline ? <Empty title="The drive is not connected">Connect {snap!.volume!.label} to look inside its files.</Empty>
          : look.error ? <Failed message={look.error} /> : !d ? <Skeleton className="h-[320px]" />
          : broken ? <Empty icon={<FileQuestion size={28} />} title="No preview">{cannot}</Empty>
          : d.kind === 'none' ? <Empty icon={<FileQuestion size={28} />} title="No preview">{d.reason}</Empty>
          : d.kind === 'text' ? <div className="min-w-0"><pre className="scroll selectable max-h-[60vh] rounded-[10px] border border-line p-3 font-mono text-[12px] leading-[1.5] whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{d.text}</pre>{d.truncated && <p className="pt-2 text-dim">The first 256 KB. Open the file to see the rest.</p>}</div>
          : d.kind === 'image' ? <img src={mediaUrl(d.token)} alt={path.at(-1)} onError={() => setBroken(true)} className="m-auto max-h-[62vh] max-w-full rounded-[8px] object-contain" />
          : d.kind === 'audio' ? <audio src={mediaUrl(d.token)} controls preload="metadata" onError={() => setBroken(true)} className="m-auto w-full" />
          : <video src={mediaUrl(d.token)} controls preload="metadata" onError={() => setBroken(true)} className="m-auto max-h-[62vh] max-w-full rounded-[8px]" />}
      </div>
    </Modal>
  );
}
