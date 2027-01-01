//! Concurrent, cancellable directory traversal.
//!
//! Workers take folders from a shared last-in-first-out queue, so the walk proceeds roughly
//! depth-first and only the unfinished frontier is held in memory. When the last child of a
//! folder completes, its block is encoded, handed to the database writer and released; only
//! the folder's totals travel up to its parent.

use crate::{
    classify::{self, Context},
    db::Db,
    index,
    model::*,
    platform::{self, attr, Kind},
    settings::Settings,
    util, Error, Result,
};
use crossbeam_channel::{bounded, Sender};
use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashSet},
    io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering::*},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

/// Kept per kind, so thousands of cloud files cannot crowd out a permission problem.
const MAX_ISSUES: u64 = 1000;
const HOT_FOLDERS: usize = 12;

#[derive(Default)]
pub struct Control {
    cancel: AtomicBool,
    paused: Mutex<bool>,
    resume: Condvar,
}

impl Control {
    pub fn cancel(&self) {
        self.cancel.store(true, SeqCst);
        self.set_paused(false);
    }
    pub fn cancelled(&self) -> bool {
        self.cancel.load(Relaxed)
    }
    pub fn set_paused(&self, p: bool) {
        *self.paused.lock() = p;
        self.resume.notify_all();
    }
    pub fn is_paused(&self) -> bool {
        *self.paused.lock()
    }
    /// Blocks while paused. Called between folders, never while a handle is open.
    pub fn checkpoint(&self) {
        let mut p = self.paused.lock();
        while *p && !self.cancelled() {
            self.resume.wait(&mut p);
        }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub files: u64,
    pub dirs: u64,
    pub logical: u64,
    pub allocated: u64,
    pub issues: u64,
    /// Folders discovered but not read yet.
    pub queued: u64,
    pub current: String,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub kind: String,
    pub path: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotFolder {
    /// Names below the scanned root.
    pub path: Vec<String>,
    pub own_logical: u64,
    pub own_allocated: u64,
    pub files: u64,
}

#[derive(Debug)]
pub struct Outcome {
    pub root: DirRef,
    pub logical: u64,
    pub allocated: u64,
    /// Allocated bytes counted more than once because of hard links.
    pub hardlink_shared: u64,
    pub links: u64,
    pub cats: Cats,
    pub issues: Vec<Issue>,
    pub issue_counts: BTreeMap<String, u64>,
    pub hot: Vec<HotFolder>,
    pub elapsed_ms: u64,
    /// The root itself vanished (for example an unplugged drive).
    pub root_lost: bool,
}

struct Pending {
    parent: Option<(Arc<Pending>, usize)>,
    path: PathBuf,
    remaining: AtomicUsize,
    build: Mutex<Build>,
}

#[derive(Default)]
struct Build {
    block: DirBlock,
    unread: u64,
}

/// Work for the database thread.
enum Write {
    Block(Hash, Vec<u8>),
    Files(Vec<index::Row>),
    End,
}

struct Task {
    node: Arc<Pending>,
    ctx: Context,
}

struct Queue {
    tasks: Vec<Task>,
    done: bool,
}

struct Shared<'a> {
    root: &'a Path,
    root_dev: u64,
    cross_volumes: bool,
    excluded: Vec<String>,
    globs: globset::GlobSet,
    /// Filesystems such as FAT recycle identifiers, so hard-link detection is skipped there.
    stable_ids: bool,
    ctl: &'a Control,
    queue: Mutex<Queue>,
    wake: Condvar,
    out: Sender<Write>,
    files: AtomicU64,
    dirs: AtomicU64,
    logical: AtomicU64,
    allocated: AtomicU64,
    links: AtomicU64,
    shared: AtomicU64,
    issue_total: AtomicU64,
    current: Mutex<String>,
    /// Snapshot that receives index rows, when one is being recorded.
    index_for: Option<i64>,
    issues: Mutex<(Vec<Issue>, BTreeMap<String, u64>)>,
    seen: Vec<Mutex<HashSet<(u64, u64)>>>,
    hot: Mutex<Vec<HotFolder>>,
    result: Mutex<Option<(DirRef, u64, u64, Cats)>>,
}

pub fn describe(e: &io::Error) -> (&'static str, String) {
    match e.kind() {
        io::ErrorKind::PermissionDenied => ("permission", "Access was denied by the operating system".into()),
        io::ErrorKind::NotFound => ("vanished", "It disappeared while the scan was running".into()),
        _ => ("unreadable", e.to_string()),
    }
}

impl Shared<'_> {
    fn issue(&self, kind: &str, path: &Path, message: impl Into<String>) {
        self.issue_total.fetch_add(1, Relaxed);
        let mut g = self.issues.lock();
        let n = g.1.entry(kind.into()).or_default();
        *n += 1;
        if *n <= MAX_ISSUES {
            g.0.push(Issue { kind: kind.into(), path: path.to_string_lossy().into_owned(), message: message.into() });
        }
    }

    fn next(&self) -> Option<Task> {
        let mut q = self.queue.lock();
        loop {
            if q.done || self.ctl.cancelled() {
                return None;
            }
            if let Some(t) = q.tasks.pop() {
                return Some(t);
            }
            self.wake.wait_for(&mut q, Duration::from_millis(100));
        }
    }

    fn is_excluded(&self, path: &Path, name: &str) -> bool {
        self.globs.is_match(name)
            || (!self.excluded.is_empty() && self.excluded.contains(&util::fold(&path.to_string_lossy())))
    }

    /// True the second and later times a file identity is met.
    fn already_counted(&self, dev: u64, id: u64) -> bool {
        !self.seen[(id % self.seen.len() as u64) as usize].lock().insert((dev, id))
    }

    fn process(&self, t: Task) {
        let node = t.node;
        if let Some(mut c) = self.current.try_lock() {
            c.clear();
            c.push_str(&node.path.to_string_lossy());
        }
        let listing = match platform::list_dir(&node.path) {
            Ok(l) => l,
            Err(e) => {
                let (kind, msg) = describe(&e);
                self.issue(kind, &node.path, msg);
                self.unread(&node);
                return;
            }
        };
        self.dirs.fetch_add(1, Relaxed);
        let mut entries = Vec::with_capacity(listing.entries.len());
        let (mut subdirs, mut own) = (Vec::new(), CatStat::default());
        let mut cats = Cats::default();
        for r in listing.entries {
            let path = node.path.join(&r.os_name);
            let mut name = r.os_name.to_string_lossy().into_owned();
            if r.attrs & attr::LOSSY_NAME != 0 {
                // Different undecodable names can look the same; keep them apart.
                name = format!("{name} [#{}]", r.file_id);
            }
            let mut e = Entry {
                dir: None,
                logical: r.logical,
                allocated: r.allocated,
                modified: r.modified,
                created: r.created,
                attrs: r.attrs,
                file_id: r.file_id,
                cat: classify::Category::Other as u8,
                name,
            };
            let excluded = self.is_excluded(&path, &e.name);
            match r.kind {
                _ if excluded => {
                    e.attrs |= attr::EXCLUDED;
                    (e.logical, e.allocated) = (0, 0);
                    if r.kind == Kind::Dir {
                        e.dir = Some(unread_ref(false));
                    }
                    self.issue("excluded", &path, "Excluded by your settings");
                }
                Kind::Dir => {
                    let mounted = r.dev != self.root_dev && !self.cross_volumes && !firmlink(&path);
                    if mounted {
                        e.attrs |= attr::OTHER_VOLUME;
                        e.dir = Some(unread_ref(false));
                        self.issue("otherVolume", &path, "A different volume is mounted here; scan it separately");
                    } else if r.attrs & attr::CLOUD != 0 {
                        e.attrs |= attr::UNREAD;
                        e.dir = Some(unread_ref(true));
                        self.issue("cloud", &path, "This folder is only in the cloud; reading it would download it");
                    } else {
                        (e.logical, e.allocated) = (0, 0);
                        e.dir = Some(unread_ref(false));
                        subdirs.push((e.name.clone(), path));
                    }
                }
                Kind::File => {
                    e.cat = classify::classify(&e.name, t.ctx) as u8;
                    if r.attrs & attr::CLOUD != 0 {
                        self.issue(
                            "cloudFile",
                            &path,
                            "Stored in the cloud; only the space used on this disk is counted",
                        );
                    }
                    let maybe_linked = cfg!(windows) || r.attrs & attr::HARDLINK != 0;
                    if self.stable_ids && maybe_linked && r.file_id != 0 && self.already_counted(r.dev, r.file_id) {
                        self.shared.fetch_add(r.allocated, Relaxed);
                    }
                    let s = CatStat { logical: e.logical, allocated: e.allocated, files: 1 };
                    cats[e.cat as usize].add(&s);
                    own.add(&s);
                }
                Kind::Link => {
                    self.links.fetch_add(1, Relaxed);
                }
                Kind::Other => {
                    let s = CatStat { files: 1, ..Default::default() };
                    cats[e.cat as usize].add(&s);
                    own.add(&s);
                }
            }
            entries.push(e);
        }
        let mut unread = entries.iter().filter_map(|e| e.dir.as_ref()).map(|d| d.unread).sum::<u64>();
        if !listing.errors.is_empty() {
            unread += listing.errors.len() as u64;
            for (n, e) in &listing.errors {
                let (kind, msg) = describe(e);
                self.issue(kind, &node.path.join(n), msg);
            }
        }
        self.files.fetch_add(own.files, Relaxed);
        self.logical.fetch_add(own.logical, Relaxed);
        self.allocated.fetch_add(own.allocated, Relaxed);
        self.note_hot(&node.path, &own);
        if self.index_for.is_some() {
            let mut rows = Vec::new();
            for e in entries.iter().filter(|e| index::wanted(e)) {
                let rel = node.path.strip_prefix(self.root).unwrap_or(&node.path);
                let folder: Vec<String> =
                    rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
                rows.push(index::Row { path: index::join(&folder, &e.name), entry: e.clone() });
            }
            if !rows.is_empty() {
                let _ = self.out.send(Write::Files(rows));
            }
        }
        entries.sort_unstable_by(|a, b| a.name.cmp(&b.name));
        let tasks: Vec<Task> = subdirs
            .into_iter()
            .filter_map(|(name, path)| {
                let i = entries.binary_search_by(|e| e.name.cmp(&name)).ok()?;
                let ctx = classify::context(t.ctx, &path, &name);
                let build = Mutex::default();
                let parent = Some((node.clone(), i));
                Some(Task { node: Arc::new(Pending { parent, path, remaining: AtomicUsize::new(0), build }), ctx })
            })
            .collect();
        {
            let mut b = node.build.lock();
            b.block = DirBlock { entries, cats };
            b.unread = unread;
        }
        if !listing.errors.is_empty() {
            self.mark(&node, attr::PARTIAL);
        }
        if tasks.is_empty() {
            self.finish(node);
        } else {
            node.remaining.store(tasks.len(), SeqCst);
            self.queue.lock().tasks.extend(tasks);
            self.wake.notify_all();
        }
    }

    fn note_hot(&self, path: &Path, own: &CatStat) {
        if own.files == 0 {
            return;
        }
        let mut hot = self.hot.lock();
        if hot.len() == HOT_FOLDERS && hot.last().is_some_and(|h| h.own_allocated >= own.allocated) {
            return;
        }
        let rel = path.strip_prefix(self.root).unwrap_or(path);
        hot.push(HotFolder {
            path: rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect(),
            own_logical: own.logical,
            own_allocated: own.allocated,
            files: own.files,
        });
        hot.sort_by(|a, b| b.own_allocated.cmp(&a.own_allocated).then_with(|| a.path.cmp(&b.path)));
        hot.truncate(HOT_FOLDERS);
    }

    /// Adds attribute bits to a folder's entry in its parent.
    fn mark(&self, node: &Pending, bits: u32) {
        if let Some((parent, i)) = &node.parent {
            parent.build.lock().block.entries[*i].attrs |= bits;
        }
    }

    fn unread(&self, node: &Arc<Pending>) {
        self.mark(node, attr::UNREAD);
        self.complete(node, unread_ref(true), 0, 0, None);
    }

    fn finish(&self, node: Arc<Pending>) {
        let mut b = std::mem::take(&mut *node.build.lock());
        let mut d = DirRef { hash: None, files: 0, dirs: 0, max_file: 0, newest: 0, unread: b.unread };
        let (mut logical, mut allocated) = (0, 0);
        for e in &b.block.entries {
            logical += e.logical;
            allocated += e.allocated;
            match &e.dir {
                Some(c) => {
                    d.files += c.files;
                    d.dirs += c.dirs + 1;
                    d.max_file = d.max_file.max(c.max_file);
                    d.newest = d.newest.max(c.newest);
                }
                None if e.attrs & (attr::LINK | attr::EXCLUDED) == 0 => {
                    d.files += 1;
                    d.max_file = d.max_file.max(e.logical).max(e.allocated);
                    d.newest = d.newest.max(e.modified);
                }
                None => {}
            }
        }
        b.block.entries.shrink_to_fit();
        let (hash, data) = b.block.encode();
        d.hash = Some(hash);
        // Fails only when the writer stopped after an error, which cancels the scan anyway.
        let _ = self.out.send(Write::Block(hash, data));
        self.complete(&node, d, logical, allocated, Some(b.block.cats));
    }

    /// Reports a finished folder to its parent and finishes the parent when it was the last.
    fn complete(&self, node: &Arc<Pending>, d: DirRef, logical: u64, allocated: u64, cats: Option<Cats>) {
        let cats = cats.unwrap_or_default();
        let Some((parent, i)) = &node.parent else {
            *self.result.lock() = Some((d, logical, allocated, cats));
            self.queue.lock().done = true;
            self.wake.notify_all();
            return;
        };
        {
            let mut p = parent.build.lock();
            p.unread += d.unread;
            for (a, b) in p.block.cats.iter_mut().zip(&cats) {
                a.add(b);
            }
            let e = &mut p.block.entries[*i];
            (e.logical, e.allocated) = (logical, allocated);
            e.cat = dominant(&cats);
            e.dir = Some(d);
        }
        if parent.remaining.fetch_sub(1, SeqCst) == 1 {
            self.finish(parent.clone());
        }
    }

    fn progress(&self, start: Instant) -> Progress {
        Progress {
            files: self.files.load(Relaxed),
            dirs: self.dirs.load(Relaxed),
            logical: self.logical.load(Relaxed),
            allocated: self.allocated.load(Relaxed),
            issues: self.issue_total.load(Relaxed),
            queued: self.queue.lock().tasks.len() as u64,
            current: self.current.lock().clone(),
            elapsed_ms: start.elapsed().as_millis() as u64,
        }
    }
}

fn unread_ref(counts: bool) -> DirRef {
    DirRef { hash: None, files: 0, dirs: 0, max_file: 0, newest: 0, unread: counts as u64 }
}

/// macOS joins the read-only system and the data volume with firmlinks, which look like mount
/// points but belong to the same disk.
fn firmlink(path: &Path) -> bool {
    cfg!(target_os = "macos") && !path.starts_with("/System/Volumes") && !path.starts_with("/Volumes")
}

/// Scans `root`, streaming folder blocks into `db`. The caller records the snapshot itself.
pub fn scan(
    root: &Path,
    fs: &str,
    settings: &Settings,
    ctl: &Control,
    db: &Db,
    index_for: Option<i64>,
    mut on_progress: impl FnMut(Progress) + Send,
) -> Result<Outcome> {
    let st = platform::stat(root)?;
    if !st.is_dir {
        return Err(Error::Invalid("Only folders and drives can be scanned.".into()));
    }
    let start = Instant::now();
    let (tx, rx) = bounded::<Write>(4096);
    let mut ctx = Context::None;
    // Scanning C:\Windows\Fonts directly must classify like scanning C:\.
    for p in root.ancestors().collect::<Vec<_>>().into_iter().rev() {
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        ctx = classify::context(ctx, p, &name);
    }
    let fs = fs.to_ascii_lowercase();
    let first =
        Arc::new(Pending { parent: None, path: root.into(), remaining: AtomicUsize::new(0), build: Mutex::default() });
    let shared = Shared {
        root,
        root_dev: if cfg!(windows) { 0 } else { st.dev },
        cross_volumes: settings.cross_volumes,
        excluded: settings.excluded_paths.iter().map(|p| util::fold(p.trim_end_matches(['/', '\\']))).collect(),
        globs: crate::settings::build_globs(&settings.excluded_names)?,
        stable_ids: !(fs.contains("fat") || fs == "vfat" || fs == "msdos"),
        ctl,
        queue: Mutex::new(Queue { tasks: vec![Task { node: first, ctx }], done: false }),
        wake: Condvar::new(),
        out: tx,
        files: 0.into(),
        dirs: 0.into(),
        logical: 0.into(),
        allocated: 0.into(),
        links: 0.into(),
        shared: 0.into(),
        issue_total: 0.into(),
        current: Mutex::default(),
        index_for,
        issues: Mutex::default(),
        seen: (0..16).map(|_| Mutex::default()).collect(),
        hot: Mutex::default(),
        result: Mutex::default(),
    };
    let write_error: Mutex<Option<Error>> = Mutex::new(None);
    let final_progress = thread::scope(|s| {
        s.spawn(|| {
            let rx = rx;
            let (mut batch, mut rows, mut size) = (Vec::new(), Vec::new(), 0);
            loop {
                let mut idle = false;
                let mut end = false;
                match rx.recv_timeout(Duration::from_millis(500)) {
                    Ok(Write::Block(h, d)) => {
                        size += d.len();
                        batch.push((h, d));
                    }
                    Ok(Write::Files(r)) => rows.extend(r),
                    Ok(Write::End) => end = true,
                    Err(e) => (idle, end) = (true, e.is_disconnected()),
                }
                let full = batch.len() >= 2000 || rows.len() >= 2000 || size > 8 << 20;
                if (end || idle || full) && !(batch.is_empty() && rows.is_empty()) {
                    let r = db.put_blocks(&batch).and_then(|_| match index_for {
                        Some(id) if !rows.is_empty() => index::insert(db, id, &rows),
                        _ => Ok(()),
                    });
                    if let Err(e) = r {
                        *write_error.lock() = Some(e);
                        ctl.cancel();
                        return;
                    }
                    batch.clear();
                    rows.clear();
                    size = 0;
                }
                if end {
                    return;
                }
            }
        });
        let workers: Vec<_> = (0..settings.effective_scan_threads())
            .map(|_| {
                s.spawn(|| {
                    while let Some(t) = shared.next() {
                        ctl.checkpoint();
                        shared.process(t);
                    }
                })
            })
            .collect();
        let mut last = Instant::now();
        while !workers.iter().all(|w| w.is_finished()) {
            thread::sleep(Duration::from_millis(20));
            if last.elapsed() >= Duration::from_millis(150) {
                last = Instant::now();
                on_progress(shared.progress(start));
            }
        }
        let _ = shared.out.send(Write::End);
        shared.progress(start)
    });
    on_progress(final_progress);
    if let Some(e) = write_error.into_inner() {
        return Err(e);
    }
    if ctl.cancelled() {
        return Err(Error::Cancelled);
    }
    let (root_ref, logical, allocated, cats) =
        shared.result.into_inner().ok_or_else(|| Error::Corrupt("the scan ended without a result".into()))?;
    let root_lost = platform::stat(root).map_or(true, |s| !s.is_dir) || root_ref.hash.is_none();
    let (issues, issue_counts) = shared.issues.into_inner();
    Ok(Outcome {
        root: root_ref,
        logical,
        allocated,
        hardlink_shared: shared.shared.into_inner(),
        links: shared.links.into_inner(),
        cats,
        issues,
        issue_counts,
        hot: shared.hot.into_inner(),
        elapsed_ms: start.elapsed().as_millis() as u64,
        root_lost,
    })
}
