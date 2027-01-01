//! What a whole folder holds right now, and whether that is still what was reviewed.
//!
//! A folder moves with everything inside it, so its contents are read again from disk (names,
//! sizes and dates only, never file contents) before the plan is shown and once more before the
//! move. The result is one checksum over every path, size and date below the folder. The same
//! checksum can be computed from a scan, which tells whether anything is different.

use crate::{
    model::Entry,
    platform::{self, attr, Kind},
    query::Snap,
    scanner::{describe, Control},
    Error, Result,
};
use parking_lot::{Condvar, Mutex};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering::Relaxed},
};

/// Files at least this large are asked how many names they have.
const LINKED: u64 = 1 << 20;
/// Questions that need a handle per file stop here; large folders would take minutes.
const ASKED: u64 = 5000;

/// Order-independent checksum: the wrapping sum of one hash per entry.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Digest(u128);

impl Digest {
    fn add(&mut self, rel: &str, kind: u8, logical: u64, modified: i64) {
        let mut h = blake3::Hasher::new();
        h.update(&[kind]);
        h.update(&logical.to_le_bytes());
        h.update(&modified.to_le_bytes());
        h.update(rel.as_bytes());
        let b: [u8; 16] = h.finalize().as_bytes()[..16].try_into().expect("16 of 32 bytes");
        self.0 = self.0.wrapping_add(u128::from_le_bytes(b));
    }
    pub fn bytes(self) -> [u8; 16] {
        self.0.to_le_bytes()
    }
    pub fn from_bytes(b: [u8; 16]) -> Self {
        Digest(u128::from_le_bytes(b))
    }
}

#[derive(Debug, Clone, Default)]
pub struct Contents {
    pub files: u64,
    pub dirs: u64,
    /// Links and junctions. They move as links; nothing behind them is read or touched.
    pub links: u64,
    pub logical: u64,
    pub allocated: u64,
    /// Bytes that stay in use after the move because other names outside the folder share them.
    pub shared: u64,
    pub digest: Digest,
    /// Programs and libraries.
    pub programs: u64,
    /// Files the operating system marked as its own, and one example.
    pub system: u64,
    pub system_name: Option<String>,
    pub cloud: u64,
    /// A file another program holds open.
    pub locked: Option<PathBuf>,
    /// Another drive is mounted inside.
    pub mounted: Option<PathBuf>,
    /// Places that could not be read, and the first one with its reason.
    pub unread: u64,
    pub unread_why: Option<String>,
}

fn join(p: &str, name: &str) -> String {
    if p.is_empty() {
        name.into()
    } else {
        format!("{p}/{name}")
    }
}

/// Files Windows marks as system files in ordinary folders only to hide them.
fn shell_file(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    matches!(n.as_str(), "desktop.ini" | "thumbs.db" | "ehthumbs.db" | "folder.jpg" | ".ds_store")
        || (n.starts_with("albumart") && n.ends_with(".jpg"))
}

type Linked = HashMap<u64, (u64, u64, u64)>;

/// Folders still to read. `busy` counts threads that may still add more.
#[derive(Default)]
struct Work {
    open: Vec<(PathBuf, String)>,
    busy: usize,
}

/// Reads the folder as it is on disk, without following links. `deep` also asks large files for
/// their other names and every file whether another program holds it open.
pub fn live(root: &Path, deep: bool, ctl: &Control) -> Result<Contents> {
    let dev = platform::stat(root)?.dev;
    let work = Mutex::new(Work { open: vec![(root.to_path_buf(), String::new())], busy: 0 });
    let (wake, asked) = (Condvar::new(), AtomicU64::new(0));
    let threads = std::thread::available_parallelism().map_or(2, |n| n.get()).clamp(1, 8);
    let run = || {
        let (mut c, mut linked) = (Contents::default(), Linked::new());
        loop {
            let next = {
                let mut w = work.lock();
                loop {
                    if ctl.cancelled() {
                        wake.notify_all();
                        return (c, linked);
                    }
                    if let Some(d) = w.open.pop() {
                        w.busy += 1;
                        break d;
                    }
                    if w.busy == 0 {
                        return (c, linked);
                    }
                    wake.wait(&mut w);
                }
            };
            let more = read(&mut c, &mut linked, &next.0, &next.1, dev, deep, &asked);
            let mut w = work.lock();
            w.busy -= 1;
            if !more.is_empty() || w.busy == 0 {
                w.open.extend(more);
                wake.notify_all();
            }
        }
    };
    let mut all = Contents::default();
    let mut linked = Linked::new();
    std::thread::scope(|s| {
        let others: Vec<_> = (1..threads).map(|_| s.spawn(run)).collect();
        let mine = run();
        for (c, l) in others.into_iter().map(|h| h.join().expect("reading does not panic")).chain([mine]) {
            all.add(c);
            for (id, (links, seen, size)) in l {
                linked.entry(id).or_insert((links, 0, size)).1 += seen;
            }
        }
    });
    if ctl.cancelled() {
        return Err(Error::Cancelled);
    }
    // Every further name of the same data was added up above although it takes no space.
    all.shared = linked.values().map(|(links, seen, size)| size * if seen < links { *seen } else { seen - 1 }).sum();
    Ok(all)
}

impl Contents {
    fn add(&mut self, o: Contents) {
        self.files += o.files;
        self.dirs += o.dirs;
        self.links += o.links;
        self.logical += o.logical;
        self.allocated += o.allocated;
        self.digest.0 = self.digest.0.wrapping_add(o.digest.0);
        self.programs += o.programs;
        self.system += o.system;
        self.cloud += o.cloud;
        self.unread += o.unread;
        self.system_name = self.system_name.take().or(o.system_name);
        self.locked = self.locked.take().or(o.locked);
        self.mounted = self.mounted.take().or(o.mounted);
        self.unread_why = self.unread_why.take().or(o.unread_why);
    }
}

/// Adds one folder to the totals and returns the folders inside it.
fn read(
    c: &mut Contents,
    linked: &mut Linked,
    dir: &Path,
    rel: &str,
    dev: u64,
    deep: bool,
    asked: &AtomicU64,
) -> Vec<(PathBuf, String)> {
    let mut more = Vec::new();
    let list = match platform::list_dir(dir) {
        Ok(l) => l,
        Err(e) => {
            c.unread += 1;
            c.unread_why.get_or_insert_with(|| format!("{}: {}", dir.display(), describe(&e).1));
            return more;
        }
    };
    for (n, e) in &list.errors {
        c.unread += 1;
        c.unread_why.get_or_insert_with(|| format!("{}: {}", dir.join(n).display(), describe(e).1));
    }
    for e in list.entries {
        let name = e.os_name.to_string_lossy().into_owned();
        let here = join(rel, &name);
        match e.kind {
            Kind::Dir => {
                c.dirs += 1;
                c.digest.add(&here, 1, 0, 0);
                let path = dir.join(&e.os_name);
                if e.attrs & attr::CLOUD != 0 {
                    c.cloud += 1;
                } else if e.dev != 0 && dev != 0 && e.dev != dev {
                    c.mounted.get_or_insert(path);
                } else {
                    more.push((path, here));
                }
            }
            Kind::Link => {
                c.links += 1;
                c.digest.add(&here, 2, 0, 0);
            }
            Kind::File | Kind::Other => {
                c.files += 1;
                c.logical += e.logical;
                c.allocated += e.allocated;
                c.digest.add(&here, 0, e.logical, e.modified);
                c.cloud += u64::from(e.attrs & attr::CLOUD != 0);
                if e.attrs & attr::SYSTEM != 0 && !shell_file(&name) {
                    c.system += 1;
                    c.system_name.get_or_insert_with(|| name.clone());
                }
                c.programs += u64::from(crate::safety::is_program(&name));
                let many = e.attrs & attr::HARDLINK != 0 || (cfg!(windows) && e.allocated >= LINKED);
                if deep && many && e.file_id != 0 && asked.load(Relaxed) < ASKED {
                    asked.fetch_add(1, Relaxed);
                    let links = platform::stat(&dir.join(&e.os_name)).map_or(1, |s| s.links as u64);
                    if links > 1 {
                        linked.entry(e.file_id).or_insert((links, 0, e.allocated)).1 += 1;
                    }
                }
                if deep && cfg!(windows) && c.locked.is_none() && c.files <= ASKED {
                    let path = dir.join(&e.os_name);
                    if platform::can_move(&path).is_err_and(|x| matches!(x.raw_os_error(), Some(32 | 33))) {
                        c.locked = Some(path);
                    }
                }
            }
        }
    }
    more
}

/// The same checksum from a scan. `None` when the scan did not see the whole folder.
pub fn scanned(snap: &Snap, path: &[String]) -> Result<Option<Digest>> {
    let mut d = Digest::default();
    let mut whole = true;
    snap.walk(
        path,
        |_, _| true,
        |p, e: &Entry| {
            if e.attrs & attr::EXCLUDED != 0 {
                return Ok(());
            }
            let here = join(&p[path.len()..].join("/"), &e.name);
            match &e.dir {
                Some(r) => {
                    whole &= r.hash.is_some() && e.attrs & attr::PARTIAL == 0;
                    d.add(&here, 1, 0, 0);
                }
                None if e.attrs & attr::LINK != 0 => d.add(&here, 2, 0, 0),
                None => d.add(&here, 0, e.logical, e.modified),
            }
            Ok(())
        },
    )?;
    Ok(whole.then_some(d))
}
