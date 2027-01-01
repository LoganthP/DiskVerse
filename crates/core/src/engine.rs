//! Ties the modules together, owns background jobs and answers [`Request`]s.

use crate::{
    ages, analytics,
    api::*,
    classify, cleanup,
    db::Db,
    duplicates, export, index, insights, managed,
    metrics::Metrics,
    model::*,
    monitor::{self, Monitors},
    planner, platform,
    platform::{attr, Volume},
    preview,
    query::{Cache, Item, Snap, SortKey},
    report,
    safety::{Level, Policy},
    scanner::{self, Control, HotFolder},
    settings::Settings,
    timemachine, util, view, Error, Result,
};
use parking_lot::{Mutex, RwLock};
use rusqlite::{params, OptionalExtension, Row};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering::*},
        Arc, Weak,
    },
    thread,
    time::Duration,
};

type Sink = Box<dyn Fn(Event) + Send + Sync>;

pub struct Engine {
    db: Db,
    cache: Cache,
    data_dir: PathBuf,
    settings: RwLock<Settings>,
    sink: Sink,
    scan: Mutex<ScanJob>,
    dup: Mutex<DupJob>,
    plans: Mutex<HashMap<String, cleanup::Plan>>,
    cleaning: Mutex<()>,
    /// The checks of the newest cleanup plan. A newer plan or closing the dialog stops them.
    checking: Mutex<Arc<Control>>,
    channels: Mutex<HashMap<String, Arc<AtomicU64>>>,
    monitors: Monitors,
    tokens: AtomicU64,
    metrics: Metrics,
    answers: Mutex<Answers>,
    probe: RwLock<Box<cleanup::BinProbe>>,
    media: Mutex<VecDeque<(String, PathBuf)>>,
    me: Weak<Engine>,
}

/// Recent answers to expensive questions. `epoch` guards against storing one that was computed
/// while the data behind it changed.
#[derive(Default)]
struct Answers {
    epoch: u64,
    kept: VecDeque<(String, Arc<Value>)>,
}

#[derive(Default)]
struct ScanJob {
    state: ScanState,
    queue: VecDeque<PathBuf>,
    ctl: Arc<Control>,
}

impl ScanJob {
    fn take_next(&mut self) -> Option<(PathBuf, Arc<Control>)> {
        let root = self.queue.pop_front();
        self.ctl = Arc::default();
        self.state = ScanState::default();
        let root = root?;
        self.state.active = true;
        self.state.root = root.to_string_lossy().into_owned();
        self.state.queue = self.queue.iter().map(|p| p.to_string_lossy().into_owned()).collect();
        Some((root, self.ctl.clone()))
    }
}

#[derive(Default)]
struct DupJob {
    state: DupState,
    ctl: Arc<Control>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    pub id: i64,
    /// Snapshots with the same lineage describe the same place on the same volume.
    pub lineage: String,
    pub root: String,
    pub volume: Value,
    /// complete, partial, cancelled, interrupted, failed, running
    pub status: String,
    pub started: i64,
    pub finished: Option<i64>,
    pub duration_ms: u64,
    pub logical: u64,
    pub allocated: u64,
    pub hardlink_shared: u64,
    pub files: u64,
    pub dirs: u64,
    pub links: u64,
    pub unread: u64,
    pub os_used: Option<u64>,
    pub cats: Vec<CatStat>,
    pub largest: Vec<Item2>,
    pub hot: Vec<HotFolder>,
    pub issue_counts: BTreeMap<String, u64>,
    /// Files DiskVerse moved to the trash since this scan.
    pub stale: u64,
    pub error: Option<String>,
    pub duplicates: Option<duplicates::Stats>,
    #[serde(skip)]
    hash: Option<Hash>,
    /// The tree without what a cleanup moved since. Equal to `hash` until then.
    #[serde(skip)]
    view: Option<Hash>,
    /// What the scan itself measured. The fields above leave out what was moved since.
    pub scanned: Scanned,
}

impl SnapshotInfo {
    /// With the totals of the scan itself, for comparing scans.
    fn into_scanned(mut self) -> Self {
        let s = self.scanned.clone();
        (self.logical, self.allocated, self.files, self.dirs, self.cats) =
            (s.logical, s.allocated, s.files, s.dirs, s.cats);
        self
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Scanned {
    pub logical: u64,
    pub allocated: u64,
    pub files: u64,
    pub dirs: u64,
    pub cats: Vec<CatStat>,
}

/// A largest-folder row as persisted with the snapshot.
#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item2 {
    pub name: String,
    pub logical: u64,
    pub allocated: u64,
    pub files: u64,
}

const COLS: &str = "id,lineage,root,volume,status,started,finished,duration_ms,logical,allocated,hardlink_shared,files,
    dirs,links,unread,os_used,cats,largest,issue_counts,stale,error,root_hash,
    (SELECT stats FROM dup_runs d WHERE d.snapshot_id=snapshots.id AND d.status='done' ORDER BY d.id DESC LIMIT 1),
    view_hash,view";

fn snapshot_row(r: &Row) -> rusqlite::Result<SnapshotInfo> {
    let s = |i: usize| r.get::<_, String>(i);
    let largest: Value = serde_json::from_str(&s(17)?).unwrap_or_default();
    let cats: Vec<CatStat> = serde_json::from_str(&s(16)?).unwrap_or_default();
    let scanned =
        Scanned { logical: r.get(8)?, allocated: r.get(9)?, files: r.get(11)?, dirs: r.get(12)?, cats: cats.clone() };
    let mut i = SnapshotInfo {
        id: r.get(0)?,
        lineage: r.get(1)?,
        root: r.get(2)?,
        volume: serde_json::from_str(&s(3)?).unwrap_or_default(),
        status: r.get(4)?,
        started: r.get(5)?,
        finished: r.get(6)?,
        duration_ms: r.get(7)?,
        logical: r.get(8)?,
        allocated: r.get(9)?,
        hardlink_shared: r.get(10)?,
        files: r.get(11)?,
        dirs: r.get(12)?,
        links: r.get(13)?,
        unread: r.get(14)?,
        os_used: r.get(15)?,
        cats,
        largest: serde_json::from_value(largest["top"].clone()).unwrap_or_default(),
        hot: serde_json::from_value(largest["hot"].clone()).unwrap_or_default(),
        issue_counts: serde_json::from_str(&s(18)?).unwrap_or_default(),
        stale: r.get(19)?,
        error: r.get(20)?,
        hash: r.get(21)?,
        duplicates: r.get::<_, Option<String>>(22)?.and_then(|x| serde_json::from_str(&x).ok()),
        view: r.get::<_, Option<Hash>>(23)?.or(r.get(21)?),
        scanned,
    };
    if let Some(t) = r.get::<_, Option<String>>(24)?.and_then(|x| serde_json::from_str::<view::Totals>(&x).ok()) {
        (i.logical, i.allocated, i.files, i.dirs) = (t.logical, t.allocated, t.files, t.dirs);
        (i.cats, i.hardlink_shared) = (t.cats.to_vec(), t.hardlink_shared);
        (i.largest, i.hot) = (t.top, t.hot);
    }
    Ok(i)
}

/// The largest folders directly below the root.
pub fn top_folders(block: &DirBlock) -> Vec<Item2> {
    let mut top: Vec<&Entry> = block.entries.iter().filter(|e| e.dir.is_some()).collect();
    top.sort_by_key(|e| std::cmp::Reverse(e.allocated));
    let row = |e: &Entry| Item2 {
        name: e.name.clone(),
        logical: e.logical,
        allocated: e.allocated,
        files: e.dir.as_ref().map_or(0, |d| d.files),
    };
    top.into_iter().take(12).map(row).collect()
}

fn to_json<T: Serialize>(v: T) -> Result<Value> {
    serde_json::to_value(v).map_err(|e| Error::Corrupt(e.to_string()))
}

/// Same place on the same volume, independent of drive letter or mount point.
fn lineage(volume: Option<&Volume>, root: &Path) -> String {
    let (id, rel) = match volume {
        Some(v) => (v.id.as_str(), root.strip_prefix(&v.mount).unwrap_or(root)),
        None => ("unknown", root),
    };
    let key = format!("{id}|{}", util::fold(&rel.to_string_lossy().replace('\\', "/")));
    util::hex(&blake3::hash(key.as_bytes()).as_bytes()[..10])
}

impl Engine {
    pub fn open(data_dir: &Path, sink: impl Fn(Event) + Send + Sync + 'static) -> Result<Arc<Engine>> {
        std::fs::create_dir_all(data_dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(data_dir, std::fs::Permissions::from_mode(0o700))?;
        }
        let db = Db::open(&data_dir.join("diskverse.db"))?;
        let settings = db.get_kv::<Settings>("settings")?.unwrap_or_default();
        // Jobs that were running when the app last stopped did not finish.
        let interrupted = {
            let c = db.write();
            let n = c.execute(
                "UPDATE snapshots SET status='interrupted',finished=started,
                 error='DiskVerse closed before this scan finished' WHERE status='running'",
                [],
            )?;
            c.execute(
                "DELETE FROM file_index WHERE snapshot_id IN (SELECT id FROM snapshots WHERE status='interrupted')",
                [],
            )?;
            c.execute("UPDATE dup_runs SET status='interrupted' WHERE status='running'", [])?;
            c.execute("UPDATE cleanup_ops SET status='interrupted' WHERE status='running'", [])?;
            n
        };
        let engine = Arc::new_cyclic(|me| Engine {
            db,
            cache: Cache::default(),
            data_dir: data_dir.into(),
            settings: RwLock::new(settings),
            sink: Box::new(sink),
            scan: Mutex::default(),
            dup: Mutex::default(),
            plans: Mutex::default(),
            cleaning: Mutex::default(),
            checking: Mutex::default(),
            channels: Mutex::default(),
            monitors: Monitors::default(),
            tokens: AtomicU64::new(util::now_ms() as u64),
            metrics: Metrics::default(),
            answers: Mutex::default(),
            media: Mutex::default(),
            probe: RwLock::new(Box::new(platform::bin)),
            me: me.clone(),
        });
        if interrupted > 0 {
            engine.db.collect_garbage()?;
        }
        // A cleanup that was cut off still moved some items.
        view::apply(&engine.db, &engine.cache)?;
        engine.monitors.start_all(&engine.db, data_dir)?;
        let weak = Arc::downgrade(&engine);
        thread::Builder::new().name("dv-reconcile".into()).spawn(move || loop {
            thread::sleep(Duration::from_secs(60));
            let Some(e) = weak.upgrade() else { return };
            e.reconcile();
        })?;
        let weak = Arc::downgrade(&engine);
        thread::Builder::new().name("dv-drives".into()).spawn(move || {
            let mut last = platform::mount_signature();
            loop {
                thread::sleep(Duration::from_secs(2));
                let now = platform::mount_signature();
                let Some(e) = weak.upgrade() else { return };
                if now != last {
                    last = now;
                    e.emit(Event::Volumes(e.volumes()));
                }
            }
        })?;
        Ok(engine)
    }

    fn reconcile(&self) {
        if self.scan.lock().state.active {
            let _ = self.monitors.flush(&self.db);
            return;
        }
        let hours = self.settings.read().reconcile_hours;
        for p in self.monitors.due(&self.db, hours).unwrap_or_default() {
            // Mark first: an unavailable folder must not be retried every minute.
            let _ = self.monitors.reconciled(&self.db, &monitor::platform_key(&p));
            if let Err(e) = self.start_scan(&[p.to_string_lossy().into_owned()]) {
                tracing::warn!(code = e.code(), "reconciliation scan did not start");
            }
        }
    }

    /// Replaces the check for a Recycle Bin. For tests: no USB stick can be plugged into them.
    pub fn set_bin_probe(&self, probe: impl Fn(&Volume) -> platform::Bin + Send + Sync + 'static) {
        *self.probe.write() = Box::new(probe);
    }

    fn volumes(&self) -> Vec<crate::api::Drive> {
        let probe = self.probe.read();
        platform::volumes().into_iter().map(|v| Drive { bin: probe(&v), volume: v }).collect()
    }

    /// A drive letter can belong to a different stick today. Nothing may act on files through a
    /// scan of another drive, even when paths happen to match.
    fn attached(&self, i: &SnapshotInfo) -> Result<()> {
        let root = Path::new(&i.root);
        let label = i.volume["label"].as_str().unwrap_or("The drive");
        let gone = || {
            Err(Error::NotFound(format!(
                "{label} ({}) is not connected. Its scan is still here, but its files cannot be reached.",
                i.root
            )))
        };
        if !root.exists() {
            return gone();
        }
        let Some(id) = i.volume["id"].as_str() else { return Ok(()) };
        match platform::volume_for(root) {
            // The empty folder a drive leaves behind belongs to the drive around it.
            Some(v) if v.id != id && Some(v.mount.as_str()) != i.volume["mount"].as_str() => gone(),
            Some(v) if v.id != id => Err(Error::Refused(format!(
                "{} now belongs to another drive, {}. This scan is of {label}.",
                i.root, v.label
            ))),
            _ => Ok(()),
        }
    }

    fn emit(&self, e: Event) {
        (self.sink)(e)
    }

    pub fn settings(&self) -> Settings {
        self.settings.read().clone()
    }

    pub fn is_busy(&self) -> bool {
        self.scan.lock().state.active || self.dup.lock().state.active || self.cleaning.try_lock().is_none()
    }

    fn policy(&self) -> Policy {
        Policy::new(&self.settings.read(), &self.data_dir)
    }

    fn info(&self, id: i64) -> Result<SnapshotInfo> {
        self.db
            .read()?
            .query_row(&format!("SELECT {COLS} FROM snapshots WHERE id=?1"), [id], snapshot_row)
            .optional()?
            .ok_or_else(|| Error::NotFound("That scan is no longer in your history.".into()))
    }

    pub fn snap(&self, id: i64) -> Result<Snap<'_>> {
        let i = self.info(id)?;
        self.snap_of(&i)
    }

    fn snap_of(&self, i: &SnapshotInfo) -> Result<Snap<'_>> {
        self.tree_of(i, i.view, i.logical, i.allocated)
    }

    /// The scan exactly as it was recorded, for comparing scans with each other.
    fn recorded(&self, i: &SnapshotInfo) -> Result<Snap<'_>> {
        self.tree_of(i, i.hash, i.scanned.logical, i.scanned.allocated)
    }

    fn tree_of(&self, i: &SnapshotInfo, hash: Option<Hash>, logical: u64, allocated: u64) -> Result<Snap<'_>> {
        let hash = hash.ok_or_else(|| Error::Invalid("That scan did not finish, so it has no contents.".into()))?;
        Ok(Snap {
            db: &self.db,
            cache: &self.cache,
            id: i.id,
            root: i.root.clone(),
            hash,
            logical,
            allocated,
            finished: i.finished.unwrap_or(i.started),
        })
    }

    pub fn snapshots(&self) -> Result<Vec<SnapshotInfo>> {
        let c = self.db.read()?;
        let mut st =
            c.prepare(&format!("SELECT {COLS} FROM snapshots WHERE status<>'running' ORDER BY started DESC, id DESC"))?;
        let v = st.query_map([], snapshot_row)?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }

    fn previous(&self, i: &SnapshotInfo) -> Result<Option<SnapshotInfo>> {
        Ok(self
            .db
            .read()?
            .query_row(
                &format!(
                    "SELECT {COLS} FROM snapshots WHERE lineage=?1 AND id<?2 AND root_hash IS NOT NULL ORDER BY id DESC LIMIT 1"
                ),
                params![i.lineage, i.id],
                snapshot_row,
            )
            .optional()?)
    }

    // ---- Scanning -----------------------------------------------------------------------------

    fn resolve_root(&self, path: &str) -> Result<PathBuf> {
        let p = Path::new(path.trim());
        if !p.is_absolute() {
            return Err(Error::Invalid(format!("“{path}” is not a full path.")));
        }
        let real = p.canonicalize().map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => Error::NotFound(format!("“{path}” does not exist or is not connected.")),
            _ => Error::Invalid(format!("“{path}” cannot be opened: {}", scanner::describe(&e).1)),
        })?;
        if !real.is_dir() {
            return Err(Error::Invalid(format!("“{path}” is a file. Choose a folder or drive.")));
        }
        Ok(platform::simplify(&real))
    }

    pub fn start_scan(&self, paths: &[String]) -> Result<()> {
        let mut roots: Vec<PathBuf> = paths.iter().map(|p| self.resolve_root(p)).collect::<Result<_>>()?;
        if roots.is_empty() {
            return Err(Error::Invalid("Choose at least one folder or drive.".into()));
        }
        // A folder inside another selected folder is already covered by it.
        roots.sort();
        roots.dedup();
        let all = roots.clone();
        roots.retain(|r| !all.iter().any(|o| o != r && util::is_within(r, o)));
        let mut job = self.scan.lock();
        for r in roots {
            if !job.queue.contains(&r) && !(job.state.active && Path::new(&job.state.root) == r) {
                job.queue.push_back(r);
            }
        }
        if job.state.active {
            job.state.queue = job.queue.iter().map(|p| p.to_string_lossy().into_owned()).collect();
            return Ok(());
        }
        let me = self.me.upgrade().ok_or_else(|| Error::Busy("DiskVerse is closing.".into()))?;
        let Some(first) = job.take_next() else { return Ok(()) };
        drop(job);
        thread::Builder::new().name("dv-scan".into()).spawn(move || me.scan_loop(first))?;
        Ok(())
    }

    fn scan_loop(&self, first: (PathBuf, Arc<Control>)) {
        let mut next = Some(first);
        while let Some((root, ctl)) = next {
            let r = self.scan_one(&root, &ctl);
            // The following job is claimed, or the engine goes idle, in one step and before the
            // event goes out. A listener can therefore start or cancel work immediately.
            let remaining = {
                let mut job = self.scan.lock();
                let waiting = job.queue.len();
                next = job.take_next();
                waiting
            };
            let root = root.to_string_lossy().into_owned();
            let ev = match r {
                Ok((id, status)) => {
                    let _ = self.monitors.reconciled(&self.db, &root);
                    let message = match status {
                        "complete" => "Scan complete".to_string(),
                        _ => "Scan finished, but some locations could not be read".to_string(),
                    };
                    let _ = self.db.log("scan", &format!("Scanned {root}"), Some(id));
                    ScanFinished { snapshot: Some(id), root, status: status.into(), message, remaining }
                }
                Err(e) => {
                    let status = if matches!(e, Error::Cancelled) { "cancelled" } else { "failed" };
                    ScanFinished { snapshot: None, root, status: status.into(), message: e.to_string(), remaining }
                }
            };
            self.emit(Event::ScanFinished(ev));
        }
    }

    fn scan_one(&self, root: &Path, ctl: &Control) -> Result<(i64, &'static str)> {
        let settings = self.settings();
        let volume = platform::volume_for(root);
        let lin = lineage(volume.as_ref(), root);
        let whole = volume.as_ref().is_some_and(|v| Path::new(&v.mount) == root);
        let id = {
            let c = self.db.write();
            c.execute(
                "INSERT INTO snapshots(lineage,root,volume,status,started,os_used) VALUES (?1,?2,?3,'running',?4,?5)",
                params![
                    lin,
                    root.to_string_lossy(),
                    to_json(&volume)?.to_string(),
                    util::now_ms(),
                    volume.as_ref().map(|v| v.used)
                ],
            )?;
            c.last_insert_rowid()
        };
        let info = self.info(id)?;
        {
            let mut job = self.scan.lock();
            job.state.expected_items = self.previous(&info)?.map(|p| p.files + p.dirs);
            job.state.volume_used = volume.as_ref().filter(|_| whole).map(|v| v.used);
        }
        let fs = volume.as_ref().map_or("", |v| v.fs.as_str());
        let r = scanner::scan(root, fs, &settings, ctl, &self.db, Some(id), |p| {
            let mut job = self.scan.lock();
            job.state.progress = p;
            job.state.paused = ctl.is_paused();
            let st = job.state.clone();
            drop(job);
            self.emit(Event::Scan(st));
        });
        match r.and_then(|o| self.record(id, root, o)) {
            Ok(status) => Ok((id, status)),
            Err(e) => {
                let status = if matches!(e, Error::Cancelled) { "cancelled" } else { "failed" };
                self.db.write().execute(
                    "UPDATE snapshots SET status=?2,finished=?3,error=?4 WHERE id=?1",
                    params![id, status, util::now_ms(), e.to_string()],
                )?;
                self.db.write().execute("DELETE FROM file_index WHERE snapshot_id=?1", [id])?;
                // Blocks written so far belong to no snapshot.
                self.db.collect_garbage()?;
                Err(e)
            }
        }
    }

    fn record(&self, id: i64, root: &Path, o: scanner::Outcome) -> Result<&'static str> {
        if o.root_lost {
            let gone = platform::stat(root).is_err();
            return Err(Error::Invalid(if gone {
                "The drive or folder became unavailable during the scan. No snapshot was saved.".into()
            } else {
                o.issues
                    .first()
                    .map_or("This location could not be read.".into(), |i| format!("{}: {}", i.path, i.message))
            }));
        }
        let hash = o.root.hash.expect("checked by root_lost");
        let block = Db::load_block(&*self.db.read()?, &hash)?;
        let top = top_folders(&block);
        let status = if o.root.unread == 0 { "complete" } else { "partial" };
        // One transaction: a snapshot is either fully recorded or not at all.
        let mut c = self.db.write();
        let tx = c.transaction()?;
        {
            let mut st = tx.prepare("INSERT INTO issues(snapshot_id,kind,path,message) VALUES (?1,?2,?3,?4)")?;
            for i in &o.issues {
                st.execute(params![id, i.kind, i.path, i.message])?;
            }
            tx.execute(
                "UPDATE snapshots SET status=?2,finished=?3,duration_ms=?4,root_hash=?5,logical=?6,allocated=?7,
                 hardlink_shared=?8,files=?9,dirs=?10,links=?11,unread=?12,cats=?13,largest=?14,issue_counts=?15,indexed=1 WHERE id=?1",
                params![
                    id,
                    status,
                    util::now_ms(),
                    o.elapsed_ms,
                    &hash[..],
                    o.logical,
                    o.allocated,
                    o.hardlink_shared,
                    o.root.files,
                    o.root.dirs,
                    o.links,
                    o.root.unread,
                    to_json(o.cats)?.to_string(),
                    json!({ "top": top, "hot": o.hot }).to_string(),
                    to_json(&o.issue_counts)?.to_string()
                ],
            )?;
        }
        tx.commit()?;
        drop(c);
        index::trim(&self.db)?;
        // Items moved while this scan was running may still be in it.
        view::apply(&self.db, &self.cache)?;
        self.forget();
        Ok(status)
    }

    // ---- Duplicates ---------------------------------------------------------------------------

    fn start_duplicates(&self, id: i64, scope: Segments, o: duplicates::Options) -> Result<()> {
        let i = self.info(id)?;
        self.attached(&i)?;
        self.snap_of(&i)?.dir_hash(&scope)?;
        let mut job = self.dup.lock();
        if job.state.active {
            return Err(Error::Busy("A duplicate search is already running.".into()));
        }
        job.ctl = Arc::default();
        job.state = DupState { active: true, snapshot: id, ..Default::default() };
        let ctl = job.ctl.clone();
        drop(job);
        let me = self.me.upgrade().ok_or_else(|| Error::Busy("DiskVerse is closing.".into()))?;
        thread::Builder::new().name("dv-duplicates".into()).spawn(move || {
            let r = me.run_duplicates(id, &scope, &o, &ctl);
            me.forget();
            me.dup.lock().state = DupState::default();
            let (status, message) = match r {
                Ok(s) if s.groups == 0 => ("done", "No duplicates found".to_string()),
                Ok(s) => {
                    let b = util::bytes(s.reclaimable, me.settings().binary());
                    let m = format!("{} duplicate groups verified, {b} potentially reclaimable", s.groups);
                    let _ = me.db.log("duplicates", &m, Some(id));
                    ("done", m)
                }
                Err(Error::Cancelled) => ("cancelled", "Duplicate search cancelled".into()),
                Err(e) => ("failed", e.to_string()),
            };
            me.emit(Event::DuplicatesFinished(DupFinished { snapshot: id, status: status.into(), message }));
        })?;
        Ok(())
    }

    fn run_duplicates(
        &self,
        id: i64,
        scope: &[String],
        o: &duplicates::Options,
        ctl: &Control,
    ) -> Result<duplicates::Stats> {
        let run = duplicates::store::begin(&self.db, id, scope, o)?;
        let threads = self.settings.read().hash_threads;
        let r = duplicates::find(&self.snap(id)?, scope, o, &self.policy(), threads, ctl, |p| {
            let mut job = self.dup.lock();
            job.state.progress = Some(p);
            job.state.paused = ctl.is_paused();
            let s = job.state.clone();
            drop(job);
            self.emit(Event::Duplicates(s));
        });
        duplicates::store::finish(&self.db, run, &r)?;
        r.map(|x| x.1)
    }

    fn groups(&self, i: &SnapshotInfo) -> Result<Option<(duplicates::Run, Vec<duplicates::GroupView>)>> {
        let Some(run) = duplicates::store::latest(&self.db, i.id)? else { return Ok(None) };
        let rule = self.settings.read().dup_keep.clone();
        let g = duplicates::store::groups(&self.db, run.id, &i.root, &rule, &self.policy())?;
        Ok(Some((run, g)))
    }

    // ---- Requests -----------------------------------------------------------------------------

    /// Answers a request, remembering expensive results and measuring how long it took.
    pub fn handle(&self, req: Request) -> Result<Value> {
        let (name, start) = (req.name(), std::time::Instant::now());
        let (read_only, review_only) = (req.read_only(), req.review_only());
        let key = req.cacheable().then(|| serde_json::to_string(&req).unwrap_or_default());
        let mut epoch = 0;
        if let Some(k) = &key {
            let a = self.answers.lock();
            epoch = a.epoch;
            if let Some((_, v)) = a.kept.iter().find(|(x, _)| x == k) {
                return Ok(Value::clone(v));
            }
        }
        let r = self.answer(req);
        if review_only {
            let mut a = self.answers.lock();
            a.epoch += 1;
            a.kept.retain(|(k, _)| !k.contains("\"cmd\":\"planner\""));
        } else if !read_only {
            self.forget();
        }
        if let (Some(k), Ok(v)) = (key, &r) {
            let mut a = self.answers.lock();
            if a.epoch == epoch {
                a.kept.push_front((k, Arc::new(v.clone())));
                a.kept.truncate(12);
            }
        }
        self.metrics.record(name, start.elapsed());
        r
    }

    fn forget(&self) {
        let mut a = self.answers.lock();
        a.epoch += 1;
        a.kept.clear();
    }

    fn answer(&self, req: Request) -> Result<Value> {
        match req {
            Request::Bootstrap => to_json(json!({
                "version": env!("CARGO_PKG_VERSION"),
                "platform": std::env::consts::OS,
                "settings": self.settings(),
                "defaults": Settings::default(),
                "snapshots": self.snapshots()?,
                "scan": self.scan.lock().state.clone(),
                "duplicates": self.dup.lock().state.clone(),
                "trash": cleanup::trash_name(),
                "separator": std::path::MAIN_SEPARATOR_STR,
            })),
            Request::Volumes => to_json(self.volumes()),
            Request::SetSettings { settings } => {
                let s = settings.validate()?;
                self.db.set_kv("settings", &s)?;
                *self.settings.write() = s.clone();
                to_json(s)
            }
            Request::CheckPath { path } => to_json(self.resolve_root(&path)?.to_string_lossy()),

            Request::ScanStart { paths } => {
                self.start_scan(&paths)?;
                Ok(Value::Null)
            }
            Request::ScanPause { paused } => {
                let mut job = self.scan.lock();
                job.ctl.set_paused(paused);
                job.state.paused = paused;
                to_json(job.state.clone())
            }
            Request::ScanCancel => {
                let mut job = self.scan.lock();
                job.queue.clear();
                job.ctl.cancel();
                Ok(Value::Null)
            }
            Request::ScanState => to_json(self.scan.lock().state.clone()),

            Request::Snapshots => to_json(self.snapshots()?),
            Request::SnapshotDelete { id } => {
                self.info(id)?;
                if self.is_busy() {
                    return Err(Error::Busy("Wait for the current task to finish before deleting history.".into()));
                }
                self.db.write().execute("DELETE FROM snapshots WHERE id=?1", [id])?;
                self.cache.clear();
                self.db.collect_garbage()?;
                self.emit(Event::Changed("snapshots"));
                Ok(Value::Null)
            }
            Request::SnapshotExport { id, target } => {
                let i = self.info(id)?;
                let rows = export::write(&self.recorded(&i)?, &to_json(i.clone().into_scanned())?, Path::new(&target))?;
                to_json(json!({ "rows": rows }))
            }
            Request::Issues { id, kind } => {
                let c = self.db.read()?;
                let mut st = c.prepare(
                    "SELECT kind,path,message FROM issues WHERE snapshot_id=?1 AND (?2 IS NULL OR kind=?2) ORDER BY id LIMIT 5000",
                )?;
                let v: Vec<scanner::Issue> = st
                    .query_map(params![id, kind], |r| {
                        Ok(scanner::Issue { kind: r.get(0)?, path: r.get(1)?, message: r.get(2)? })
                    })?
                    .collect::<rusqlite::Result<_>>()?;
                to_json(v)
            }

            Request::Children { snapshot, path, sort, desc, metric, filter, cats, offset, limit } => {
                to_json(self.snap(snapshot)?.children(&path, sort, desc, metric, &filter, &cats, offset, limit)?)
            }
            Request::Tree { snapshot, path, depth, max_nodes, metric, cats } => to_json(self.snap(snapshot)?.tree(
                &path,
                depth.clamp(1, 12),
                max_nodes.clamp(1, 20_000),
                metric,
                &cats,
            )?),
            Request::Exists { snapshot, paths } => {
                let snap = self.snap(snapshot)?;
                to_json(
                    paths.iter().map(|p| p.is_empty() || snap.entry(p).is_ok_and(|e| e.is_some())).collect::<Vec<_>>(),
                )
            }
            Request::Inspect { snapshot, path } => self.inspect(snapshot, &path),
            Request::Files { snapshot, path, filter, sort, desc, metric, limit, channel, quick } => {
                let gen = self.channels.lock().entry(channel.clone()).or_default().clone();
                let mine = gen.fetch_add(1, SeqCst) + 1;
                let alive = || channel.is_empty() || gen.load(Relaxed) == mine;
                let snap = self.snap(snapshot)?;
                let limit = limit.clamp(1, 5000);
                if index::supports(&filter) {
                    index::ensure(&snap)?;
                    let mut page = index::query(&snap, &path, &filter, sort, desc, metric, limit)?;
                    // Unlisted files are smaller than every listed one, so a full page sorted by
                    // size is already exact; without filters the totals are known as well.
                    let exact = sort == SortKey::Size && desc && page.items.len() == limit;
                    let unfiltered = filter.min_size == 0
                        && filter.max_size.is_none()
                        && filter.extensions.is_empty()
                        && filter.categories.is_empty()
                        && filter.modified_before.is_none();
                    if exact && unfiltered {
                        let (f, l, a) = match snap.entry(&path)? {
                            Some(e) => (e.dir.as_ref().map_or(0, |d| d.files), e.logical, e.allocated),
                            None => (self.info(snapshot)?.files, snap.logical, snap.allocated),
                        };
                        (page.matched, page.matched_logical, page.matched_allocated) = (f, l, a);
                        page.complete = true;
                    }
                    if page.complete || quick {
                        return to_json(page);
                    }
                }
                if quick {
                    index::ensure(&snap)?;
                    let items = index::named(&snap, &filter.name, metric, limit)?;
                    return to_json(crate::query::FilePage {
                        matched: items.len() as u64,
                        items,
                        matched_logical: 0,
                        matched_allocated: 0,
                        complete: false,
                    });
                }
                to_json(snap.files(&path, &filter, sort, desc, metric, limit, &alive)?)
            }

            Request::Open { snapshot, path } => {
                let abs = self.live_path(snapshot, &path)?;
                let name = path.last().map(String::as_str).unwrap_or_default();
                if abs.is_file() && classify::is_executable(name) {
                    return Err(Error::Refused(
                        "DiskVerse does not launch programs or scripts. Use “Show in folder” instead.".into(),
                    ));
                }
                opener::open(&abs).map_err(|e| Error::Invalid(format!("It could not be opened: {e}")))?;
                Ok(Value::Null)
            }
            Request::Reveal { snapshot, path } => {
                let abs = self.live_path(snapshot, &path)?;
                opener::reveal(&abs).map_err(|e| Error::Invalid(format!("The folder could not be shown: {e}")))?;
                Ok(Value::Null)
            }
            Request::RevealAll { snapshot, paths } => {
                let mut folders: BTreeMap<PathBuf, Vec<PathBuf>> = BTreeMap::new();
                for p in &paths {
                    let abs = self.live_path(snapshot, p)?;
                    folders.entry(abs.parent().unwrap_or(&abs).into()).or_default().push(abs);
                }
                if folders.len() > 5 {
                    return Err(Error::Invalid(
                        "These files are in more than five folders. Show them one by one.".into(),
                    ));
                }
                for files in folders.values() {
                    // Selecting several files is only possible on Windows; elsewhere the first is shown.
                    platform::reveal_all(files)
                        .or_else(|_| opener::reveal(&files[0]).map_err(std::io::Error::other))
                        .map_err(|e| Error::Invalid(format!("The folder could not be shown: {e}")))?;
                }
                Ok(Value::Null)
            }
            Request::Exclude { snapshot, path } => {
                let snap = self.snap(snapshot)?;
                snap.entry(&path)?
                    .ok_or_else(|| Error::Invalid("The scanned location itself cannot be excluded.".into()))?;
                let p = util::join(&snap.root, &path).to_string_lossy().into_owned();
                let mut s = self.settings();
                if !s.excluded_paths.contains(&p) {
                    s.excluded_paths.push(p);
                }
                self.handle(Request::SetSettings { settings: Box::new(s) })
            }

            Request::DuplicatesStart { snapshot, path, options } => {
                self.start_duplicates(snapshot, path, options)?;
                Ok(Value::Null)
            }
            Request::DuplicatesCancel => {
                self.dup.lock().ctl.cancel();
                Ok(Value::Null)
            }
            Request::DuplicatesPause { paused } => {
                let mut job = self.dup.lock();
                job.ctl.set_paused(paused);
                job.state.paused = paused;
                to_json(job.state.clone())
            }
            Request::DuplicatesState => to_json(self.dup.lock().state.clone()),
            Request::Duplicates { snapshot } => {
                let g = self.groups(&self.info(snapshot)?)?;
                to_json(g.map(|(run, groups)| json!({ "run": run, "groups": groups })))
            }

            Request::Insights { snapshot } => {
                let i = self.info(snapshot)?;
                let snap = self.snap_of(&i)?;
                let recorded = self.recorded(&i)?;
                let prev = self.previous(&i)?;
                let prev = prev.as_ref().map(|p| self.recorded(p)).transpose()?;
                let groups = self.groups(&i)?;
                let managed = managed::find(&snap, 100 << 20)?;
                to_json(insights::build(&insights::Input {
                    snap: &snap,
                    recorded: &recorded,
                    previous: prev.as_ref(),
                    groups: groups.as_ref().map(|g| &g.1[..]),
                    hot: &i.hot,
                    managed: &managed,
                    unread: i.unread,
                    settings: &self.settings(),
                    now: util::now_ms(),
                })?)
            }
            Request::Analytics { snapshot } => {
                let i = self.info(snapshot)?;
                let snap = self.snap_of(&i)?;
                index::ensure(&snap)?;
                let groups = self.groups(&i)?;
                to_json(analytics::build(&snap, groups.as_ref().map(|g| &g.1[..]), util::now_ms())?)
            }
            Request::CompareFolders { snapshot, a, b, other } => self.compare_folders(snapshot, &a, other, &b),
            Request::CompareLevel { snapshot, a, b, other, path } => {
                let (i, j) = (self.info(snapshot)?, self.info(other.unwrap_or(snapshot))?);
                let (sa, sb) = (self.snap_of(&i)?.at(&a)?, self.snap_of(&j)?.at(&b)?);
                to_json(timemachine::side_by_side(&sa, &sb, &path)?)
            }
            Request::Ages { snapshot, path, cats } => {
                to_json(ages::build(&self.snap(snapshot)?, &path, &cats, util::now_ms())?)
            }
            Request::AgeFiles { snapshot, path, cats, span, metric, limit } => {
                to_json(ages::files(&self.snap(snapshot)?, &path, &cats, &span, metric, limit, util::now_ms())?)
            }
            Request::Preview { snapshot, path } => {
                let abs = self.live_path(snapshot, &path)?;
                let st = platform::stat(&abs)?;
                if !st.is_file {
                    return Err(Error::Invalid("Only files have a preview.".into()));
                }
                if st.attrs & attr::CLOUD != 0 {
                    return Err(Error::Refused("This file is only online. A preview would download it.".into()));
                }
                let name = path.last().map(String::as_str).unwrap_or_default();
                to_json(preview::look(&abs, name, st.logical, || {
                    let n = self.tokens.fetch_add(1, SeqCst);
                    let t =
                        util::hex(&blake3::hash(format!("{n}:{}:media", util::now_ms()).as_bytes()).as_bytes()[..16]);
                    let mut m = self.media.lock();
                    m.push_front((t.clone(), abs.clone()));
                    m.truncate(4);
                    t
                })?)
            }
            Request::Locate { path } => self.locate(&path),
            Request::Report { snapshot, target } => {
                let i = self.info(snapshot)?;
                let snap = self.snap_of(&i)?;
                index::ensure(&snap)?;
                let groups = self.groups(&i)?;
                let settings = self.settings();
                let now = util::now_ms();
                let plan = planner::plan(
                    &snap,
                    groups.as_ref().map(|g| (&g.0, &g.1[..])),
                    &HashSet::new(),
                    &settings,
                    &self.policy(),
                    now,
                )?;
                let prev = self.previous(&i)?;
                let growth = match &prev {
                    Some(p) => Some((p.clone(), timemachine::diff(&self.recorded(p)?, &self.recorded(&i)?, &|| true)?)),
                    None => None,
                };
                let files = index::query(&snap, &[], &Default::default(), SortKey::Size, true, Metric::Allocated, 100)?;
                let analytics = analytics::build(&snap, groups.as_ref().map(|g| &g.1[..]), now)?;
                let data = report::Data {
                    info: &i,
                    plan: &plan,
                    growth: growth.as_ref().map(|g| (&g.0, &g.1)),
                    files: &files.items,
                    groups: groups.as_ref().map(|g| &g.1[..]),
                    analytics: &analytics,
                    binary: settings.binary(),
                    now,
                };
                report::write(&data, Path::new(&target))?;
                to_json(json!({ "bytes": Path::new(&target).metadata()?.len() }))
            }
            Request::Performance => {
                let last = self.snapshots()?.into_iter().find(|s| s.hash.is_some() && s.duration_ms > 0);
                let cleanup = cleanup::history(&self.db)?.into_iter().find(|c| c.finished.is_some());
                let mut v = to_json(self.metrics.usage())?;
                v["scan"] = to_json(last.map(|s| {
                    let sec = s.duration_ms.max(1) as f64 / 1000.0;
                    json!({ "root": s.root, "durationMs": s.duration_ms, "files": s.files, "dirs": s.dirs,
                        "filesPerSecond": s.files as f64 / sec, "dirsPerSecond": s.dirs as f64 / sec })
                }))?;
                v["cleanup"] = to_json(cleanup.map(
                    |c| json!({ "files": c.selected, "durationMs": c.finished.unwrap_or(c.started) - c.started }),
                ))?;
                v["debugBuild"] = cfg!(debug_assertions).into();
                Ok(v)
            }
            Request::Diff { before, after } => {
                let (a, b) = self.pair(before, after)?;
                let d = timemachine::diff(&self.recorded(&a)?, &self.recorded(&b)?, &|| true)?;
                let downloads = insights::find_downloads(&self.recorded(&b)?)?;
                let size = |s: &SnapshotInfo, p: &[String]| {
                    self.recorded(s).and_then(|s| s.entry(p)).ok().flatten().map_or(0, |e| e.allocated)
                };
                let dl = downloads.map(|p| json!({ "path": p, "before": size(&a, &p), "after": size(&b, &p) }));
                let (a, b) = (a.into_scanned(), b.into_scanned());
                to_json(json!({ "before": a, "after": b, "diff": d, "downloads": dl }))
            }
            Request::DiffLevel { before, after, path } => {
                let (a, b) = self.pair(before, after)?;
                to_json(timemachine::level(&self.recorded(&a)?, &self.recorded(&b)?, &path)?)
            }

            Request::Planner { snapshot } => {
                let i = self.info(snapshot)?;
                let groups = self.groups(&i)?;
                let queued: HashSet<String> = self
                    .db
                    .read()?
                    .prepare("SELECT path FROM cleanup_queue WHERE snapshot_id=?1")?
                    .query_map([snapshot], |r| r.get(0))?
                    .collect::<rusqlite::Result<_>>()?;
                let s = self.settings();
                let mut p = to_json(planner::plan(
                    &self.snap_of(&i)?,
                    groups.as_ref().map(|g| (&g.0, &g.1[..])),
                    &queued,
                    &s,
                    &self.policy(),
                    util::now_ms(),
                )?)?;
                p["heavyFolders"] = to_json(&i.hot)?;
                Ok(p)
            }
            Request::QueueAdd { snapshot, paths, source } => self.queue_add(snapshot, &paths, &source),
            Request::QueueRemove { snapshot, paths } => {
                let mut c = self.db.write();
                let tx = c.transaction()?;
                for p in &paths {
                    tx.execute(
                        "DELETE FROM cleanup_queue WHERE snapshot_id=?1 AND path=?2",
                        params![snapshot, p.join("/")],
                    )?;
                }
                tx.commit()?;
                Ok(Value::Null)
            }
            Request::QueueReview { snapshot, path } => {
                self.attached(&self.info(snapshot)?)?;
                let snap = self.snap(snapshot)?;
                snap.entry(&path)?;
                let st = platform::stat(&util::join(&snap.root, &path))?;
                let was_dir = snap.entry(&path)?.is_some_and(|e| e.dir.is_some());
                if was_dir != st.is_dir || was_dir == st.is_file {
                    return Err(Error::Refused("This is no longer what was scanned. Scan again.".into()));
                }
                // The choice is stored with the item, so it has to be in review.
                self.queue_add(snapshot, std::slice::from_ref(&path), "manual")?;
                let rel = path.join("/");
                if was_dir {
                    let ctl = self.new_check();
                    let c = cleanup::review_folder(&util::join(&snap.root, &path), &ctl)?;
                    self.db.write().execute(
                        "UPDATE cleanup_queue SET logical=?3,allocated=?4,modified=?5,file_id=?6,files=?7,dirs=?8,digest=?9
                         WHERE snapshot_id=?1 AND path=?2",
                        params![
                            snapshot,
                            rel,
                            c.logical,
                            c.allocated,
                            st.modified,
                            st.file_id as i64,
                            c.files,
                            c.dirs,
                            &c.digest.bytes()[..]
                        ],
                    )?;
                    return Ok(Value::Null);
                }
                self.db.write().execute(
                    "UPDATE cleanup_queue SET logical=?3,allocated=?4,modified=?5,file_id=?6 WHERE snapshot_id=?1 AND path=?2",
                    params![snapshot, rel, st.logical, st.allocated, st.modified, st.file_id as i64],
                )?;
                Ok(Value::Null)
            }
            Request::Queue { snapshot } => self.queue(snapshot),
            Request::Measure { snapshot, paths } => to_json(cleanup::measure(&self.snap(snapshot)?, &paths)?),
            Request::CleanupPrepare { snapshot, paths } => {
                let i = self.info(snapshot)?;
                self.attached(&i)?;
                let snap = self.snap_of(&i)?;
                let n = self.tokens.fetch_add(1, SeqCst);
                let token =
                    util::hex(&blake3::hash(format!("{n}:{}:{snapshot}", util::now_ms()).as_bytes()).as_bytes()[..16]);
                let ctl = self.new_check();
                let plan = cleanup::prepare(
                    &self.db,
                    &snap,
                    &paths,
                    &self.policy(),
                    &*self.probe.read(),
                    token.clone(),
                    &ctl,
                )?;
                let mut plans = self.plans.lock();
                plans.retain(|_, p| !p.expired());
                let v = to_json(&plan)?;
                plans.insert(token, plan);
                Ok(v)
            }
            Request::CleanupCancel => {
                self.checking.lock().cancel();
                Ok(Value::Null)
            }
            Request::CleanupExecute { token, acknowledge_caution } => {
                let _one =
                    self.cleaning.try_lock().ok_or_else(|| Error::Busy("A cleanup is already running.".into()))?;
                let plan = {
                    let mut plans = self.plans.lock();
                    let p = plans.get(&token).filter(|p| !p.expired());
                    let p =
                        p.ok_or_else(|| Error::Refused("This review has expired. Review the items again.".into()))?;
                    if p.ready == 0 {
                        return Err(Error::Refused("None of the selected items can be moved.".into()));
                    }
                    if p.caution > 0 && !acknowledge_caution {
                        return Err(Error::Refused("Confirm the items that need care first.".into()));
                    }
                    plans.remove(&token).expect("looked up above")
                };
                self.attached(&self.info(plan.snapshot_id)?)?;
                let rep = cleanup::execute(&self.db, &plan, &self.policy(), |done, total| {
                    self.emit(Event::Cleanup { done, total });
                })?;
                // The files are safe in the trash whatever happens here; the view catches up at the next start.
                if let Err(e) = view::apply(&self.db, &self.cache) {
                    tracing::warn!(code = e.code(), "the view could not be refreshed after a cleanup");
                }
                let size = util::bytes(rep.logical, self.settings().binary());
                let mut m = if rep.moved == 0 {
                    format!("Nothing was moved to the {}", rep.destination)
                } else {
                    let s = |n: u64, w: &str| format!("{} {w}{}", util::count(n), if n == 1 { "" } else { "s" });
                    let what = match rep.folders {
                        0 => s(rep.files, "file"),
                        n if n == rep.moved => format!("{} with {}", s(n, "folder"), s(rep.files, "file")),
                        n => format!(
                            "{} and {}, {} in all",
                            s(n, "folder"),
                            s(rep.moved - n, "file"),
                            s(rep.files, "file")
                        ),
                    };
                    format!("Moved {what} ({size}) to the {}", rep.destination)
                };
                if rep.failed > 0 {
                    m += &format!("; {} could not be moved", rep.failed);
                }
                self.db.log("cleanup", &m, Some(plan.snapshot_id))?;
                self.emit(Event::CleanupFinished(rep.clone()));
                to_json(rep)
            }
            Request::CleanupHistory => to_json(cleanup::history(&self.db)?),
            Request::CleanupItems { op } => to_json(cleanup::items(&self.db, op)?),

            Request::Monitors => to_json(self.monitors.list(&self.db)?),
            Request::MonitorAdd { path } => {
                let p = self.resolve_root(&path)?;
                self.monitors.add(&self.db, &p, &self.data_dir)?;
                self.db.log("monitor", &format!("Started monitoring {}", p.display()), None)?;
                to_json(self.monitors.list(&self.db)?)
            }
            Request::MonitorRemove { path } => {
                self.monitors.remove(&self.db, &path)?;
                to_json(self.monitors.list(&self.db)?)
            }

            Request::Activity => {
                let c = self.db.read()?;
                let mut st = c.prepare("SELECT at,kind,message,snapshot_id FROM activity ORDER BY id DESC LIMIT 30")?;
                let v: Vec<Value> = st
                    .query_map([], |r| {
                        Ok(json!({ "at": r.get::<_, i64>(0)?, "kind": r.get::<_, String>(1)?,
                            "message": r.get::<_, String>(2)?, "snapshot": r.get::<_, Option<i64>>(3)? }))
                    })?
                    .collect::<rusqlite::Result<_>>()?;
                to_json(v)
            }
            Request::Storage => to_json(json!({
                "database": self.db.file_size(),
                "location": self.data_dir.to_string_lossy(),
                "healthy": self.db.integrity_ok()?,
            })),
            Request::EraseHistory => {
                if self.is_busy() {
                    return Err(Error::Busy("Wait for the current task to finish first.".into()));
                }
                {
                    let c = self.db.write();
                    c.execute_batch(
                        "DELETE FROM file_index; DELETE FROM snapshots; DELETE FROM cleanup_ops; DELETE FROM activity; DELETE FROM blocks;",
                    )?;
                }
                self.cache.clear();
                self.db.collect_garbage()?;
                self.db.write().execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")?;
                self.emit(Event::Changed("snapshots"));
                Ok(Value::Null)
            }
        }
    }

    /// Two folders of one snapshot, matched by relative path. "Same" means equal size and date;
    /// only the duplicate counts are verified by content.
    /// The picture, sound or film behind a preview token. Tokens name files the user opened a
    /// preview of; only the latest few are valid, and only harmless types are ever answered.
    pub fn media(&self, token: &str, range: Option<&str>) -> Result<(&'static str, preview::Part)> {
        let path = self.media.lock().iter().find(|m| m.0 == token).map(|m| m.1.clone());
        let path = path.ok_or_else(|| Error::NotFound("This preview has ended.".into()))?;
        let mime = path.file_name().and_then(|n| preview::mime(&n.to_string_lossy()));
        let mime = mime.ok_or_else(|| Error::Refused("Not a preview type.".into()))?;
        Ok((mime, preview::part(&path, range)?))
    }

    fn locate(&self, path: &str) -> Result<Value> {
        let clean = path.trim().trim_matches('"');
        let want: Vec<&str> = clean.split(['/', '\\']).filter(|s| !s.is_empty()).collect();
        let same = |a: &str, b: &str| util::fold(a) == util::fold(b);
        let mut out = Vec::new();
        let mut seen = HashSet::new();
        for i in self.snapshots()?.into_iter().filter(|i| i.hash.is_some()) {
            let root: Vec<&str> = i.root.split(['/', '\\']).filter(|s| !s.is_empty()).collect();
            if root.len() > want.len()
                || !root.iter().zip(&want).all(|(a, b)| same(a, b))
                || !seen.insert(i.lineage.clone())
            {
                continue;
            }
            // Take the spelling the scan knows: Windows does not distinguish case, the index does.
            let snap = self.snap_of(&i)?;
            let (mut at, mut dir, mut found) = (Segments::new(), true, true);
            for name in &want[root.len()..] {
                let block = snap.dir(&at)?;
                let hit = block.get(name).or_else(|| block.entries.iter().find(|e| same(&e.name, name)));
                let Some(e) = hit.filter(|_| dir) else {
                    found = false;
                    break;
                };
                dir = e.dir.is_some();
                at.push(e.name.clone());
                if e.dir.as_ref().is_some_and(|d| d.hash.is_none()) && at.len() < want.len() - root.len() {
                    found = false;
                    break;
                }
            }
            out.push(json!({ "snapshot": i.id, "root": i.root, "path": at, "isDir": dir, "found": found,
                "label": i.volume["label"], "started": i.started }));
        }
        // The scan that knows the place exactly comes first, then the most specific one.
        out.sort_by_key(|v| (v["found"] != true, v["root"].as_str().map_or(0, |r| usize::MAX - r.len())));
        to_json(out)
    }

    fn compare_folders(&self, id: i64, a: &[String], other: Option<i64>, b: &[String]) -> Result<Value> {
        let i = self.info(id)?;
        let j = self.info(other.unwrap_or(id))?;
        let one_scan = i.id == j.id;
        let within = |x: &[String], y: &[String]| x.len() > y.len() && x.starts_with(y);
        if one_scan && (a == b || within(a, b) || within(b, a)) {
            return Err(Error::Invalid("Choose two separate folders.".into()));
        }
        let (sa, sb) = (self.snap_of(&i)?.at(a)?, self.snap_of(&j)?.at(b)?);
        let d = timemachine::compare(&sa, &sb, timemachine::COPY_SLACK, &|| true)?;
        let files = |s: &Snap| -> Result<u64> { Ok(s.load(&s.hash)?.cats.iter().map(|c| c.files).sum()) };
        let (fa, moved) = (files(&sa)?, d.moved.count);
        let same = fa.saturating_sub(d.removed.count + d.modified.count + moved + d.unknown.count);
        let (mut groups, mut bytes) = (0u64, 0u64);
        // Contents were only compared within one scan; across drives nothing is claimed.
        let checked = if one_scan { self.groups(&i)? } else { None };
        if let Some((_, gs)) = &checked {
            for g in gs {
                let count =
                    |p: &[String]| g.files.iter().filter(|f| !f.trashed && f.path.starts_with(p)).count() as u64;
                if count(a) > 0 && count(b) > 0 {
                    groups += 1;
                    bytes += g.size;
                }
            }
        }
        to_json(json!({
            "same": same, "filesA": fa, "filesB": files(&sb)?, "oneScan": one_scan, "different": d.modified.count, "onlyA": d.removed, "onlyB": d.added,
            "largestOnlyA": &d.removed_files[..d.removed_files.len().min(8)],
            "largestOnlyB": &d.added_files[..d.added_files.len().min(8)],
            "duplicatesChecked": checked.is_some(), "sharedGroups": groups, "sharedBytes": bytes,
        }))
    }

    /// Two snapshots that may be compared, older first.
    fn pair(&self, x: i64, y: i64) -> Result<(SnapshotInfo, SnapshotInfo)> {
        let (a, b) = (self.info(x.min(y))?, self.info(x.max(y))?);
        if a.lineage != b.lineage {
            return Err(Error::Refused(
                "These scans cover different places, so comparing them would be misleading.".into(),
            ));
        }
        if a.id == b.id {
            return Err(Error::Invalid("Choose two different scans.".into()));
        }
        Ok((a, b))
    }

    fn live_path(&self, snapshot: i64, path: &[String]) -> Result<PathBuf> {
        let i = self.info(snapshot)?;
        self.attached(&i)?;
        let snap = self.snap_of(&i)?;
        if snap.entry(path)?.is_some_and(|e| e.attrs & attr::LOSSY_NAME != 0) {
            return Err(Error::Refused("The name contains characters DiskVerse cannot represent safely.".into()));
        }
        let abs = util::join(&snap.root, path);
        match platform::stat(&abs) {
            Ok(_) => Ok(abs),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(Error::NotFound(
                "It is no longer there. It was moved or deleted after the scan; scan again to refresh.".into(),
            )),
            Err(e) => Err(Error::Invalid(scanner::describe(&e).1)),
        }
    }

    fn inspect(&self, snapshot: i64, path: &[String]) -> Result<Value> {
        let i = self.info(snapshot)?;
        let snap = self.snap_of(&i)?;
        let entry = snap.entry(path)?;
        let abs = util::join(&snap.root, path);
        let is_dir = entry.as_ref().is_none_or(|e| e.dir.is_some());
        let item = match &entry {
            Some(e) => Item::new(&path[..path.len() - 1], e),
            None => Item {
                path: vec![],
                name: snap.root.clone(),
                is_dir: true,
                logical: i.logical,
                allocated: i.allocated,
                modified: 0,
                created: 0,
                attrs: 0,
                cat: classify::Category::Other,
                files: i.files,
                dirs: i.dirs,
                unread: i.unread,
            },
        };
        // Live metadata is reported next to the snapshot, never mixed into it.
        let link = self.attached(&i);
        let live = if link.is_ok() { platform::stat(&abs) } else { Err(std::io::ErrorKind::NotConnected.into()) };
        let state = match (&live, &entry) {
            _ if link.is_err() => "offline",
            (Err(e), _) if e.kind() == std::io::ErrorKind::NotFound => "missing",
            (Err(_), _) => "unknown",
            (Ok(s), Some(e)) if e.dir.is_none() && (s.logical != e.logical || s.modified != e.modified) => "changed",
            (Ok(s), Some(e)) if e.dir.is_some() != s.is_dir => "changed",
            _ => "same",
        };
        let policy = self.policy();
        let (level, level_reason) =
            if is_dir { policy.assess_folder(&abs, item.attrs) } else { policy.assess(&abs, item.attrs) };
        let queued = self.queued(snapshot, path)?;
        let when = crate::dates::assess(item.modified, item.created, util::now_ms());
        let names: Vec<String> = managed::names_of(&snap.root).into_iter().chain(path.iter().cloned()).collect();
        let owner = managed::owner(&names).map(|(name, advice)| json!({ "name": name, "advice": advice }));
        let mut v = json!({
            "dates": when, "managed": owner,
            "item": item, "location": abs.to_string_lossy(), "live": live.ok(), "liveState": state,
            "level": level, "levelReason": level_reason,
            "protected": level == Level::Protected, "queued": queued,
        });
        if is_dir {
            let block = snap.dir(path)?;
            v["children"] = json!({
                "files": block.entries.iter().filter(|e| e.dir.is_none()).count(),
                "folders": block.entries.iter().filter(|e| e.dir.is_some()).count(),
            });
            v["cats"] = to_json(block.cats)?;
            let metric = if self.settings.read().metric == "logical" { Metric::Logical } else { Metric::Allocated };
            // The index answers when it lists five files here; smaller folders are searched.
            let mut top = Vec::new();
            if index::is_ready(&self.db, snapshot)? {
                let f = crate::query::FileFilter { min_size: index::MIN, ..Default::default() };
                top = index::query(&snap, path, &f, SortKey::Size, true, metric, 5)?.items;
            }
            if top.len() < 5 {
                top = snap.largest(path, metric, 5)?;
            }
            v["largest"] = to_json(top)?;
        } else {
            let run = duplicates::store::latest(&self.db, snapshot)?;
            v["duplicate"] = match run {
                None => json!({ "state": "notChecked" }),
                Some(run) => {
                    let c = self.db.read()?;
                    let gid: Option<i64> = c
                        .query_row(
                            "SELECT g.id FROM dup_files f JOIN dup_groups g ON g.id=f.group_id
                             WHERE g.run_id=?1 AND f.path=?2 AND f.trashed=0",
                            params![run.id, path.join("/")],
                            |r| r.get(0),
                        )
                        .optional()?;
                    match gid {
                        Some(g) => {
                            let others: Vec<String> = c
                                .prepare(
                                    "SELECT path FROM dup_files WHERE group_id=?1 AND path<>?2 AND trashed=0 LIMIT 20",
                                )?
                                .query_map(params![g, path.join("/")], |r| r.get(0))?
                                .collect::<rusqlite::Result<_>>()?;
                            let state = if others.is_empty() { "unique" } else { "verified" };
                            json!({ "state": state, "group": g, "others": others })
                        }
                        None if item_checked(&run, &entry, path) => json!({ "state": "unique" }),
                        None => json!({ "state": "notChecked" }),
                    }
                }
            };
        }
        Ok(v)
    }

    /// Starts a new round of checks on disk and ends the one before it.
    fn new_check(&self) -> Arc<Control> {
        let next = Arc::new(Control::default());
        std::mem::replace(&mut *self.checking.lock(), next.clone()).cancel();
        next
    }

    fn queue_add(&self, snapshot: i64, paths: &[Segments], source: &str) -> Result<Value> {
        if !["manual", "planner", "duplicates", "large", "retry"].contains(&source) {
            return Err(Error::Invalid("Unknown source.".into()));
        }
        let snap = self.snap(snapshot)?;
        let policy = self.policy();
        let (mut added, mut refused) = (0, Vec::new());
        let mut rows = Vec::new();
        for p in paths {
            let e = snap.entry(p)?;
            let Some(e) = e else {
                refused.push(json!({ "path": p, "reason": "A whole drive or scan root cannot be moved." }));
                continue;
            };
            let abs = util::join(&snap.root, p);
            let (level, why) =
                if e.dir.is_some() { policy.assess_folder(&abs, e.attrs) } else { policy.assess(&abs, e.attrs) };
            if level == Level::Protected {
                refused.push(json!({ "path": p, "reason": why }));
                continue;
            }
            rows.push((p.join("/"), e));
        }
        let mut c = self.db.write();
        let tx = c.transaction()?;
        for (p, e) in rows {
            added += tx.execute(
                "INSERT OR IGNORE INTO cleanup_queue(snapshot_id,path,logical,allocated,modified,file_id,cat,source,added,is_dir,files,dirs)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)",
                params![
                    snapshot,
                    p,
                    e.logical,
                    e.allocated,
                    e.modified,
                    e.file_id as i64,
                    e.cat,
                    source,
                    util::now_ms(),
                    e.dir.is_some(),
                    e.dir.as_ref().map_or(1, |d| d.files),
                    e.dir.as_ref().map_or(0, |d| d.dirs)
                ],
            )?;
        }
        tx.commit()?;
        Ok(json!({ "added": added, "refused": refused }))
    }

    /// How an item stands in review: itself, inside a folder that is, or not at all.
    fn queued(&self, snapshot: i64, path: &[String]) -> Result<Option<&'static str>> {
        let c = self.db.read()?;
        let mut st = c.prepare_cached("SELECT 1 FROM cleanup_queue WHERE snapshot_id=?1 AND path=?2")?;
        for n in (1..=path.len()).rev() {
            if st.exists(params![snapshot, path[..n].join("/")])? {
                return Ok(Some(if n == path.len() { "self" } else { "parent" }));
            }
        }
        Ok(None)
    }

    fn queue(&self, snapshot: i64) -> Result<Value> {
        let snap = self.snap(snapshot)?;
        let policy = self.policy();
        let c = self.db.read()?;
        let mut st = c.prepare(
            "SELECT path,logical,allocated,modified,cat,source,added,is_dir,files,dirs FROM cleanup_queue WHERE snapshot_id=?1 ORDER BY allocated DESC, path",
        )?;
        let v: Vec<Value> = st
            .query_map([snapshot], |r| {
                let path = duplicates::split(&r.get::<_, String>(0)?);
                let (abs, is_dir) = (util::join(&snap.root, &path), r.get::<_, bool>(7)?);
                let (level, why) = if is_dir { policy.assess_folder(&abs, 0) } else { policy.assess(&abs, 0) };
                Ok(json!({ "isDir": is_dir, "files": r.get::<_, u64>(8)?, "dirs": r.get::<_, u64>(9)?, "path": path, "logical": r.get::<_, u64>(1)?, "allocated": r.get::<_, u64>(2)?,
                    "modified": r.get::<_, i64>(3)?, "cat": classify::Category::from_u8(r.get(4)?),
                    "source": r.get::<_, String>(5)?, "added": r.get::<_, i64>(6)?, "level": level, "levelReason": why }))
            })?
            .collect::<rusqlite::Result<_>>()?;
        to_json(v)
    }
}

/// Whether the duplicate run actually looked at this file.
fn item_checked(run: &duplicates::Run, e: &Option<Entry>, path: &[String]) -> bool {
    e.as_ref().is_some_and(|e| {
        e.logical >= run.options.min_size
            && e.attrs & attr::CLOUD == 0
            && path.starts_with(&run.scope)
            && !run.options.excluded_extensions.iter().any(|x| x.eq_ignore_ascii_case(classify::extension(&e.name)))
    })
}
