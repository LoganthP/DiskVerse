/** Mirrors crates/core/src/api.rs. The end-to-end suite exercises every command against it. */

export type Path = string[];
export type Metric = 'allocated' | 'logical';
export type SortKey = 'size' | 'name' | 'type' | 'modified';
export type Category =
  | 'documents' | 'images' | 'videos' | 'audio' | 'archives' | 'applications' | 'development' | 'system' | 'other';
export type Level = 'normal' | 'caution' | 'protected';

export interface Volume {
  id: string; label: string; mount: string; fs: string;
  kind: 'fixed' | 'removable' | 'network' | 'optical' | 'unknown';
  external: boolean; total: number; used: number; available: number; isSystem: boolean;
  /** Whether deleted files can be restored on this drive. Not part of stored scans. */
  bin?: { available: boolean; reason: string | null; maxFile: number | null };
}

export interface Settings {
  onboarded: boolean; theme: 'system' | 'dark' | 'light'; reduceMotion: boolean;
  units: 'binary' | 'decimal'; metric: Metric; view3d: 'auto' | 'on' | 'off'; saver3d: boolean; crossVolumes: boolean;
  scanThreads: number; hashThreads: number;
  excludedPaths: string[]; excludedNames: string[];
  dupMinSize: number; dupExcludedExtensions: string[]; dupSkipProtected: boolean;
  dupKeep: 'oldest' | 'newest' | 'shortestPath';
  protectedPaths: string[]; tempPaths: string[]; cleanupExcludedExtensions: string[];
  cleanupMinSize: number; cleanupMinAgeDays: number; largeFileSize: number; oldFileDays: number;
  confirmTyped: boolean; reconcileHours: number; notifyScan: boolean; notifyDuplicates: boolean;
}

export interface CatStat { logical: number; allocated: number; files: number }
export interface HotFolder { path: Path; ownLogical: number; ownAllocated: number; files: number }
export interface DupStats {
  considered: number; candidates: number; changed: number; unreadable: number; cloudSkipped: number;
  hardlinksSkipped: number; groups: number; files: number; reclaimable: number; bytesRead: number; elapsedMs: number;
}
export interface Snapshot {
  id: number; lineage: string; root: string; volume: Volume | null;
  status: 'complete' | 'partial' | 'cancelled' | 'interrupted' | 'failed';
  started: number; finished: number | null; durationMs: number; logical: number; allocated: number;
  hardlinkShared: number; files: number; dirs: number; links: number; unread: number; osUsed: number | null;
  cats: CatStat[]; largest: { name: string; logical: number; allocated: number; files: number }[]; hot: HotFolder[];
  /** What the scan measured. The fields above leave out what was moved to the Recycle Bin since. */
  scanned: { logical: number; allocated: number; files: number; dirs: number; cats: CatStat[] };
  issueCounts: Record<string, number>; stale: number; error: string | null; duplicates: DupStats | null;
}

export interface ScanState {
  active: boolean; paused: boolean; root: string; queue: string[];
  progress: {
    files: number; dirs: number; logical: number; allocated: number; issues: number; queued: number;
    current: string; elapsedMs: number;
  };
  expectedItems: number | null; volumeUsed: number | null;
}
export interface DupState {
  active: boolean; paused: boolean; snapshot: number;
  progress: { stage: 'grouping' | 'sampling' | 'hashing' | 'verifying'; done: number; total: number; candidates: number } | null;
}

export interface Item {
  path: Path; name: string; isDir: boolean; logical: number; allocated: number; modified: number; created: number;
  attrs: number; cat: Category; files: number; dirs: number; unread: number;
}
export interface TreeNode {
  name: string; isDir: boolean; logical: number; allocated: number; files: number; cat: Category; attrs: number;
  modified: number; children?: TreeNode[]; rest?: { count: number; logical: number; allocated: number };
}
export interface FilePage {
  items: Item[]; matched: number; matchedLogical: number; matchedAllocated: number;
  /** False while only the larger files were examined. */
  complete: boolean;
}
export interface Dates { trust: 'reliable' | 'carriedOver' | 'unreliable'; since: number }

export interface Inspection {
  item: Item; location: string; liveState: 'same' | 'changed' | 'missing' | 'unknown' | 'offline';
  live: { accessed: number; modified: number; logical: number; allocated: number; links: number } | null;
  level: Level; levelReason: string | null; dates: Dates; managed: { name: string; advice: string } | null;
  /** In the cleanup review: itself, inside a folder that is, or not at all. */
  queued: 'self' | 'parent' | null;
  children?: { files: number; folders: number }; cats?: CatStat[]; largest?: Item[];
  duplicate?: { state: 'notChecked' | 'unique' | 'verified'; group?: number; others?: string[] };
}

export interface DupFile { path: Path; allocated: number; modified: number; trashed: boolean; level: Level; levelReason: string | null; managed: string | null }
export interface DupGroup { id: number; size: number; hash: string; files: DupFile[]; keep: number; keepReason: string; reclaimable: number }
export interface DupResult {
  run: { id: number; finished: number; scope: Path; options: { minSize: number }; stats: DupStats };
  groups: DupGroup[];
}

export interface Insight {
  id: string; kind: 'size' | 'growth' | 'duplicates' | 'age' | 'limits'; title: string; detail: string; bytes: number;
  share: number | null; view: 'universe' | 'large' | 'planner' | 'duplicates' | 'timemachine' | 'history';
  path: Path | null; evidence: Item[];
}

export interface FileChange {
  path: Path; from: Path | null; cat: Category; beforeLogical: number; afterLogical: number;
  beforeAllocated: number; afterAllocated: number; modified: number;
}
export interface FolderChange {
  path: Path; state: 'changed' | 'added' | 'removed' | 'unknown';
  beforeLogical: number; afterLogical: number; beforeAllocated: number; afterAllocated: number;
}
export interface Tally { count: number; logical: number; allocated: number }
export interface Diff {
  before: Snapshot; after: Snapshot; downloads: { path: Path; before: number; after: number } | null;
  diff: {
    added: Tally; removed: Tally; modified: Tally; moved: Tally; unknown: Tally; dirsAdded: number; dirsRemoved: number;
    addedFiles: FileChange[]; removedFiles: FileChange[]; modifiedFiles: FileChange[]; movedFiles: FileChange[];
    unknownPlaces: FolderChange[]; newFolders: FolderChange[]; removedFolders: FolderChange[];
    /** Growing folders that do not contain each other. */
    distinct: FolderChange[];
    growing: FolderChange[]; shrinking: FolderChange[];
    cats: { cat: Category; before: CatStat; after: CatStat }[]; driver: FolderChange | null; movesChecked: boolean;
  };
}
export interface LevelChange extends Item {
  state: 'same' | 'changed' | 'added' | 'removed' | 'unknown';
  beforeLogical: number; beforeAllocated: number; afterLogical: number; afterAllocated: number;
}

export type ReasonKind = 'duplicate' | 'large' | 'old' | 'archive' | 'media' | 'repeatedDownload' | 'temporary';
export interface Candidate extends Item {
  reasons: { kind: ReasonKind; text: string }[]; confirmed: boolean; group: number | null; keep: Path | null;
  level: Level; levelReason: string | null; queued: boolean;
  dates: Dates; duplicate: 'redundant' | 'kept' | 'unique' | 'notChecked';
  score: { total: number; size: number; evidence: number; age: number; caution: number };
}
export interface Planner {
  confirmed: Tally; review: Tally; byKind: Partial<Record<ReasonKind, Tally>>; impact: Partial<Record<ReasonKind, Tally>>;
  candidates: Candidate[]; totalCandidates: number; protectedSkipped: number; managedSkipped: Tally; managed: Managed[]; undated: number; duplicatesChecked: boolean; heavyFolders: HotFolder[];
}
export interface Managed extends Omit<Tally, 'count'> { path: Path; name: string; advice: string; files: number }
export interface Bin { label: string; count: number; logical: number; allocated: number }
export interface Analytics {
  threshold: number; covered: Bin; ages: Bin[]; undated: Bin; carriedOver: number; sizes: Bin[]; extensions: Bin[];
  duplicatePlaces: { path: Path; copies: number; allocated: number }[];
}
export interface FolderComparison {
  same: number; filesA: number; filesB: number; oneScan: boolean; different: number; onlyA: Tally; onlyB: Tally; largestOnlyA: FileChange[]; largestOnlyB: FileChange[];
  duplicatesChecked: boolean; sharedGroups: number; sharedBytes: number;
}
export interface Performance {
  memory: number | null; cpu: number | null; debugBuild: boolean;
  calls: { name: string; count: number; medianMs: number; p95Ms: number; maxMs: number }[];
  scan: { root: string; durationMs: number; files: number; dirs: number; filesPerSecond: number; dirsPerSecond: number } | null;
  cleanup: { files: number; durationMs: number } | null;
}
export interface QueueItem {
  path: Path; isDir: boolean; files: number; dirs: number; logical: number; allocated: number; modified: number; cat: Category; source: string; added: number;
  level: Level; levelReason: string | null;
}
export interface CleanupPlanItem {
  path: Path; isDir: boolean; files: number; dirs: number; links: number; freed: number; location: string; logical: number; allocated: number; modified: number;
  state: 'ready' | 'changed' | 'missing' | 'protected' | 'lastCopy' | 'unavailable' | 'locked' | 'noBin';
  note: string | null; level: Level; shared: boolean; duplicate: boolean;
}
export interface CleanupPlan {
  token: string; snapshotId: number; root: string; items: CleanupPlanItem[]; inside: number; files: number; folders: number; ready: number; blocked: number;
  logical: number; allocated: number; caution: number; destination: string; freeNow: number | null;
  volume: Volume | null; binNote: string | null;
  bin: { available: boolean; reason: 'removable' | 'network' | 'optical' | 'readOnly' | 'turnedOff' | 'noAccess' | null; maxFile: number | null };
}
export interface CleanupItem { path: Path; isDir: boolean; files: number; dirs: number; logical: number; allocated: number; moved: boolean; error: string | null }
export interface CleanupReport {
  opId: number; snapshotId: number; moved: number; failed: number; files: number; folders: number; logical: number; allocated: number;
  items: CleanupItem[]; freeBefore: number | null; freeAfter: number | null; destination: string;
}
export interface Measure { items: number; inside: number; folders: number; files: number; logical: number; allocated: number }
export interface CleanupOp {
  id: number; snapshotId: number | null; root: string; started: number; finished: number | null;
  status: 'running' | 'done' | 'partial' | 'failed' | 'interrupted';
  selected: number; moved: number; failed: number; files: number; logical: number; allocated: number;
  freeBefore: number | null; freeAfter: number | null;
}
export interface Monitor {
  path: string; added: number; changes: number; lastChange: number | null; lastReconcile: number | null; problem: string | null;
}
export interface Issue { kind: string; path: string; message: string }
export interface Activity { at: number; kind: string; message: string; snapshot: number | null }
export interface Bootstrap {
  version: string; platform: string; settings: Settings; defaults: Settings; snapshots: Snapshot[];
  scan: ScanState; duplicates: DupState; trash: string; separator: string;
}
export interface FileFilter {
  minSize?: number; maxSize?: number; name?: string; extensions?: string[]; categories?: Category[];
  modifiedBefore?: number; includeDirs?: boolean;
}

export interface Ages {
  threshold: number; undated: Tally; carriedOver: Tally;
  /** `month` counts from January 1970. Bytes by category follow CATS. */
  months: { month: number; total: Tally; allocated: number[]; logical: number[] }[];
}
export type AgeSpan = { kind: 'months'; from: number; to: number } | { kind: 'undated' };
export interface AgedItem extends Item { since: number; trust: Dates['trust'] }
export type FilePreview = { kind: 'text'; text: string; truncated: boolean } | { kind: 'image' | 'audio' | 'video'; token: string } | { kind: 'none'; reason: string };
export interface Located { snapshot: number; root: string; path: Path; isDir: boolean; found: boolean; label: string | null; started: number }
/** `other` is the scan that `b` belongs to, if it is another one. */
export interface Pair { snapshot: number; a: Path; b: Path; other?: number }

type At = { snapshot: number; path: Path };
/** Command name -> [arguments, result]. */
export interface Commands {
  bootstrap: [void, Bootstrap];
  volumes: [void, Volume[]];
  setSettings: [{ settings: Settings }, Settings];
  checkPath: [{ path: string }, string];
  scanStart: [{ paths: string[] }, null];
  scanPause: [{ paused: boolean }, ScanState];
  scanCancel: [void, null];
  scanState: [void, ScanState];
  snapshots: [void, Snapshot[]];
  snapshotDelete: [{ id: number }, null];
  snapshotExport: [{ id: number; target: string }, { rows: number }];
  issues: [{ id: number; kind?: string }, Issue[]];
  children: [At & { sort: SortKey; desc: boolean; metric: Metric; filter?: string; cats?: Category[]; offset?: number; limit: number }, { items: Item[]; total: number }];
  tree: [At & { depth: number; maxNodes: number; metric: Metric; cats?: Category[] }, TreeNode];
  exists: [{ snapshot: number; paths: Path[] }, boolean[]];
  inspect: [At, Inspection];
  files: [At & { filter: FileFilter; sort: SortKey; desc: boolean; metric: Metric; limit: number; channel?: string; quick?: boolean }, FilePage];
  open: [At, null];
  reveal: [At, null];
  revealAll: [{ snapshot: number; paths: Path[] }, null];
  exclude: [At, Settings];
  duplicatesStart: [At & { options: { minSize: number; excludedExtensions: string[]; skipProtected: boolean } }, null];
  duplicatesCancel: [void, null];
  duplicatesPause: [{ paused: boolean }, DupState];
  duplicatesState: [void, DupState];
  duplicates: [{ snapshot: number }, DupResult | null];
  insights: [{ snapshot: number }, Insight[]];
  analytics: [{ snapshot: number }, Analytics];
  compareFolders: [Pair, FolderComparison];
  compareLevel: [Pair & { path: Path }, LevelChange[]];
  ages: [At & { cats: Category[] }, Ages];
  ageFiles: [At & { cats: Category[]; span: AgeSpan; metric: Metric; limit: number }, { items: AgedItem[]; total: Tally }];
  preview: [At, FilePreview];
  locate: [{ path: string }, Located[]];
  report: [{ snapshot: number; target: string }, { bytes: number }];
  performance: [void, Performance];
  diff: [{ before: number; after: number }, Diff];
  diffLevel: [{ before: number; after: number; path: Path }, LevelChange[]];
  planner: [{ snapshot: number }, Planner];
  queueAdd: [{ snapshot: number; paths: Path[]; source: string }, { added: number; refused: { path: Path; reason: string }[] }];
  queueRemove: [{ snapshot: number; paths: Path[] }, null];
  queueReview: [At, null];
  queue: [{ snapshot: number }, QueueItem[]];
  measure: [{ snapshot: number; paths: Path[] }, Measure];
  cleanupCancel: [void, null];
  cleanupPrepare: [{ snapshot: number; paths: Path[] }, CleanupPlan];
  cleanupExecute: [{ token: string; acknowledgeCaution: boolean }, CleanupReport];
  cleanupHistory: [void, CleanupOp[]];
  cleanupItems: [{ op: number }, CleanupItem[]];
  monitors: [void, Monitor[]];
  monitorAdd: [{ path: string }, Monitor[]];
  monitorRemove: [{ path: string }, Monitor[]];
  activity: [void, Activity[]];
  storage: [void, { database: number; location: string; healthy: boolean }];
  eraseHistory: [void, null];
}

export type EngineEvent =
  | { type: 'scan'; data: ScanState }
  | { type: 'scanFinished'; data: { snapshot: number | null; root: string; status: string; message: string; remaining: number } }
  | { type: 'duplicates'; data: DupState }
  | { type: 'duplicatesFinished'; data: { snapshot: number; status: string; message: string } }
  | { type: 'cleanup'; data: { done: number; total: number } }
  | { type: 'cleanupFinished'; data: CleanupReport }
  | { type: 'volumes'; data: Volume[] }
  | { type: 'changed'; data: string };

/** Persisted attribute bits, see crates/platform/src/lib.rs. */
export const ATTR = {
  hidden: 1, system: 2, readonly: 4, sparse: 8, compressed: 16, cloud: 32, encrypted: 64, hardlink: 128,
  lossy: 256, unread: 512, excluded: 1024, otherVolume: 2048, partial: 4096, link: 8192, estimated: 16384,
} as const;
