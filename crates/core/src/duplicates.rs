//! Exact duplicate detection.
//!
//! 1. Group files by logical size.   2. Drop sizes that occur once.
//! 3. Compare content hashes: first and last 64 KiB, then the whole file (BLAKE3, streamed).
//! 4. Compare every remaining candidate byte for byte with its group's reference file.
//!
//! Only files that pass step 4 and did not change while being read are reported.

use crate::{
    index, managed,
    platform::{self, attr},
    query::Snap,
    safety::{Level, Policy},
    scanner::Control,
    util, Error, Result,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, AtomicUsize, Ordering::*},
    thread,
    time::{Duration, Instant},
};

const EDGE: u64 = 64 * 1024;
const CHUNK: usize = 1 << 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    pub min_size: u64,
    pub excluded_extensions: Vec<String>,
    pub skip_protected: bool,
}
impl Default for Options {
    fn default() -> Self {
        Options { min_size: 1 << 20, excluded_extensions: vec![], skip_protected: true }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Stats {
    pub considered: u64,
    pub candidates: u64,
    pub changed: u64,
    pub unreadable: u64,
    pub cloud_skipped: u64,
    pub hardlinks_skipped: u64,
    pub groups: u64,
    pub files: u64,
    /// Allocated bytes held by all copies beyond the first of each group.
    pub reclaimable: u64,
    pub bytes_read: u64,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: &'static str,
    /// Bytes compared so far and in total for the current stage. Real work, not a guess.
    pub done: u64,
    pub total: u64,
    pub candidates: u64,
}

#[derive(Debug, Clone)]
pub struct Candidate {
    pub path: Vec<String>,
    pub abs: PathBuf,
    pub size: u64,
    pub allocated: u64,
    pub modified: i64,
    pub file_id: u64,
}

#[derive(Debug)]
pub struct Group {
    pub size: u64,
    pub hash: [u8; 32],
    pub files: Vec<Candidate>,
}

fn unchanged(c: &Candidate) -> bool {
    platform::stat(&c.abs).is_ok_and(|s| s.is_file && s.logical == c.size && s.modified == c.modified)
}

fn hash_edges(p: &Path, size: u64) -> std::io::Result<[u8; 32]> {
    let mut f = File::open(p)?;
    let mut h = blake3::Hasher::new();
    let mut buf = vec![0u8; EDGE as usize];
    let n = size.min(EDGE) as usize;
    f.read_exact(&mut buf[..n])?;
    h.update(&buf[..n]);
    if size > EDGE {
        let tail = (size - EDGE).min(EDGE);
        f.seek(SeekFrom::End(-(tail as i64)))?;
        f.read_exact(&mut buf[..tail as usize])?;
        h.update(&buf[..tail as usize]);
    }
    Ok(*h.finalize().as_bytes())
}

fn hash_full(p: &Path, ctl: &Control, read: &AtomicU64) -> std::io::Result<[u8; 32]> {
    let mut f = File::open(p)?;
    let mut h = blake3::Hasher::new();
    let mut buf = vec![0u8; CHUNK];
    loop {
        ctl.checkpoint();
        if ctl.cancelled() {
            return Err(std::io::ErrorKind::Interrupted.into());
        }
        let n = match f.read(&mut buf) {
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            r => r?,
        };
        if n == 0 {
            return Ok(*h.finalize().as_bytes());
        }
        h.update(&buf[..n]);
        read.fetch_add(n as u64, Relaxed);
    }
}

fn fill(f: &mut File, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        match f.read(&mut buf[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    Ok(n)
}

/// Streams both files and reports whether every byte matches.
pub fn same_bytes(a: &Path, b: &Path, ctl: &Control, read: &AtomicU64) -> std::io::Result<bool> {
    let (mut fa, mut fb) = (File::open(a)?, File::open(b)?);
    let (mut ba, mut bb) = (vec![0u8; CHUNK], vec![0u8; CHUNK]);
    loop {
        ctl.checkpoint();
        if ctl.cancelled() {
            return Err(std::io::ErrorKind::Interrupted.into());
        }
        let (na, nb) = (fill(&mut fa, &mut ba)?, fill(&mut fb, &mut bb)?);
        if na != nb || ba[..na] != bb[..nb] {
            return Ok(false);
        }
        if na == 0 {
            return Ok(true);
        }
        read.fetch_add(na as u64, Relaxed);
    }
}

/// Runs `work` over `items` on `threads` threads while reporting progress from this thread.
fn parallel<T: Sync, R: Send>(
    items: &[T],
    threads: usize,
    ctl: &Control,
    mut tick: impl FnMut(),
    work: impl Fn(&T) -> R + Sync,
) -> Result<Vec<R>> {
    let next = AtomicUsize::new(0);
    let out: Mutex<Vec<(usize, R)>> = Mutex::new(Vec::with_capacity(items.len()));
    thread::scope(|s| {
        let hs: Vec<_> = (0..threads.min(items.len()).max(1))
            .map(|_| {
                s.spawn(|| loop {
                    ctl.checkpoint();
                    let i = next.fetch_add(1, SeqCst);
                    if i >= items.len() || ctl.cancelled() {
                        return;
                    }
                    let r = work(&items[i]);
                    out.lock().push((i, r));
                })
            })
            .collect();
        let mut last = Instant::now();
        while !hs.iter().all(|h| h.is_finished()) {
            thread::sleep(Duration::from_millis(10));
            if last.elapsed() > Duration::from_millis(150) {
                last = Instant::now();
                tick();
            }
        }
        tick();
    });
    if ctl.cancelled() {
        return Err(Error::Cancelled);
    }
    let mut v = out.into_inner();
    v.sort_by_key(|x| x.0);
    Ok(v.into_iter().map(|x| x.1).collect())
}

fn regroup<K: std::hash::Hash + Eq + Ord + Copy>(files: Vec<Candidate>, keys: Vec<Option<K>>) -> Vec<Vec<Candidate>> {
    let mut m: HashMap<(u64, K), Vec<Candidate>> = HashMap::new();
    for (c, k) in files.into_iter().zip(keys) {
        if let Some(k) = k {
            m.entry((c.size, k)).or_default().push(c);
        }
    }
    let mut v: Vec<_> = m.into_iter().filter(|(_, g)| g.len() > 1).collect();
    v.sort_by(|a, b| b.0 .0.cmp(&a.0 .0).then(a.0 .1.cmp(&b.0 .1)));
    v.into_iter().map(|x| x.1).collect()
}

pub fn find(
    snap: &Snap,
    scope: &[String],
    opt: &Options,
    policy: &Policy,
    threads: usize,
    ctl: &Control,
    mut progress: impl FnMut(Progress),
) -> Result<(Vec<Group>, Stats)> {
    let start = Instant::now();
    let mut st = Stats::default();
    let min = opt.min_size.max(1);
    let wanted = |e: &crate::model::Entry| {
        e.dir.is_none()
            && e.logical >= min
            && e.attrs & (attr::LINK | attr::EXCLUDED | attr::LOSSY_NAME) == 0
            && !opt.excluded_extensions.iter().any(|x| x.eq_ignore_ascii_case(crate::classify::extension(&e.name)))
    };
    let stop = |ctl: &Control| if ctl.cancelled() { Err(Error::Cancelled) } else { Ok(()) };

    // Stage 1 and 2: sizes that occur more than once.
    progress(Progress { stage: "grouping", done: 0, total: 0, candidates: 0 });
    let mut sizes: HashMap<u64, u32> = HashMap::new();
    let mut rows: Vec<index::Row> = Vec::new();
    if min >= index::MIN {
        index::ensure(snap)?;
        rows = index::all(snap, min)?;
        let base = scope.join("/");
        rows.retain(|r| {
            wanted(&r.entry)
                && (base.is_empty() || r.path.strip_prefix(&base).is_some_and(|rest| rest.starts_with('/')))
        });
        rows.iter().for_each(|r| *sizes.entry(r.entry.logical).or_default() += 1);
        st.considered = rows.len() as u64;
    } else {
        // Small files are not indexed: count sizes first, then collect only what can match.
        let enter = |e: &crate::model::Entry| e.dir.as_ref().is_some_and(|d| d.max_file >= min);
        let counts = snap.par_walk(scope, enter, HashMap::<u64, u32>::new, |m, _, b| {
            b.entries.iter().filter(|e| wanted(e)).for_each(|e| *m.entry(e.logical).or_default() += 1);
            stop(ctl)
        })?;
        for m in counts {
            for (k, n) in m {
                st.considered += n as u64;
                *sizes.entry(k).or_default() += n;
            }
        }
        let parts = snap.par_walk(scope, enter, Vec::new, |v: &mut Vec<index::Row>, p, b| {
            let hits = b.entries.iter().filter(|e| wanted(e) && sizes.get(&e.logical).is_some_and(|n| *n > 1));
            v.extend(hits.map(|e| index::Row { path: index::join(p, &e.name), entry: e.clone() }));
            stop(ctl)
        })?;
        rows.extend(parts.into_iter().flatten());
    }
    let mut files: Vec<Candidate> = Vec::new();
    for r in rows.into_iter().filter(|r| sizes[&r.entry.logical] > 1) {
        let e = &r.entry;
        if e.attrs & attr::CLOUD != 0 {
            st.cloud_skipped += 1;
            continue;
        }
        let path = r.segments();
        let abs = util::join(&snap.root, &path);
        if opt.skip_protected && policy.assess(&abs, e.attrs).0 == Level::Protected {
            continue;
        }
        files.push(Candidate {
            path,
            abs,
            size: e.logical,
            allocated: e.allocated,
            modified: e.modified,
            file_id: e.file_id,
        });
    }
    stop(ctl)?;

    // Names of one file (hard links) share their data: removing one frees nothing.
    let mut kept: Vec<Candidate> = Vec::with_capacity(files.len());
    let mut ids = std::collections::HashSet::new();
    files.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.path.cmp(&b.path)));
    for c in files {
        match platform::stat(&c.abs) {
            Ok(s) if s.is_file && s.logical == c.size && s.modified == c.modified => {
                if s.links > 1 && !ids.insert((s.dev, s.file_id)) {
                    st.hardlinks_skipped += 1;
                } else {
                    kept.push(c);
                }
            }
            Ok(_) => st.changed += 1,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => st.changed += 1,
            Err(_) => st.unreadable += 1,
        }
        stop(ctl)?;
    }
    let mut per_size: HashMap<u64, u32> = HashMap::new();
    kept.iter().for_each(|c| *per_size.entry(c.size).or_default() += 1);
    kept.retain(|c| per_size[&c.size] > 1);
    st.candidates = kept.len() as u64;

    // Stage 3a: edges.
    let (n, done) = (kept.len() as u64, AtomicU64::new(0));
    let keys = parallel(
        &kept,
        threads,
        ctl,
        || progress(Progress { stage: "sampling", done: done.load(Relaxed), total: n, candidates: n }),
        |c| {
            let r = hash_edges(&c.abs, c.size);
            done.fetch_add(1, Relaxed);
            r.ok()
        },
    )?;
    st.unreadable += keys.iter().filter(|k| k.is_none()).count() as u64;
    let groups = regroup(kept, keys);

    // Stage 3b: full hashes.
    let flat: Vec<Candidate> = groups.into_iter().flatten().collect();
    let (total, count) = (flat.iter().map(|c| c.size).sum::<u64>(), flat.len() as u64);
    let read = AtomicU64::new(0);
    let keys = parallel(
        &flat,
        threads,
        ctl,
        || progress(Progress { stage: "hashing", done: read.load(Relaxed), total, candidates: count }),
        |c| hash_full(&c.abs, ctl, &read).ok(),
    )?;
    st.unreadable += keys.iter().filter(|k| k.is_none()).count() as u64;
    st.bytes_read += read.load(Relaxed);
    let by_path: HashMap<PathBuf, [u8; 32]> =
        flat.iter().zip(&keys).filter_map(|(c, k)| Some((c.abs.clone(), (*k)?))).collect();
    let groups = regroup(flat, keys);

    // Stage 4: byte-for-byte against the first file of each group.
    let total = groups.iter().map(|g| g[0].size * (g.len() as u64 - 1)).sum();
    let count = groups.iter().map(|g| g.len() as u64).sum();
    let read = AtomicU64::new(0);
    let (changed, unreadable) = (AtomicU64::new(0), AtomicU64::new(0));
    let verified = parallel(
        &groups,
        threads,
        ctl,
        || progress(Progress { stage: "verifying", done: read.load(Relaxed), total, candidates: count }),
        |g| {
            let mut same = vec![g[0].clone()];
            for c in &g[1..] {
                match same_bytes(&g[0].abs, &c.abs, ctl, &read) {
                    Ok(true) => same.push(c.clone()),
                    Ok(false) => {
                        changed.fetch_add(1, Relaxed);
                    }
                    Err(_) => {
                        unreadable.fetch_add(1, Relaxed);
                    }
                }
            }
            // A file written to during the comparison is not a confirmed duplicate.
            let before = same.len();
            same.retain(unchanged);
            changed.fetch_add((before - same.len()) as u64, Relaxed);
            Group { size: g[0].size, hash: by_path[&g[0].abs], files: same }
        },
    )?;
    st.bytes_read += read.load(Relaxed) * 2;
    st.changed += changed.into_inner();
    st.unreadable += unreadable.into_inner();
    let mut out: Vec<Group> = verified.into_iter().filter(|g| g.files.len() > 1).collect();
    out.sort_by_key(|g| std::cmp::Reverse(g.size * (g.files.len() as u64 - 1)));
    st.groups = out.len() as u64;
    for g in &out {
        st.files += g.files.len() as u64;
        let max = g.files.iter().map(|f| f.allocated).max().unwrap_or(0);
        st.reclaimable += g.files.iter().map(|f| f.allocated).sum::<u64>() - max;
    }
    st.elapsed_ms = start.elapsed().as_millis() as u64;
    Ok((out, st))
}

/// Index of the copy to suggest keeping, with the reason shown to the user.
pub fn suggest_keep(files: &[(PathBuf, i64)], rule: &str, policy: &Policy) -> (usize, &'static str) {
    // A copy in a protected place cannot be cleaned up, so it is always the one that stays.
    if let Some(i) = files.iter().position(|(p, _)| policy.assess(p, 0).0 == Level::Protected) {
        return (i, "It is in a protected location");
    }
    let depth = |p: &PathBuf| (p.components().count(), p.as_os_str().len());
    let pick = |key: &dyn Fn(&(PathBuf, i64)) -> (i64, usize, usize)| {
        files.iter().enumerate().min_by_key(|(_, f)| key(f)).map_or(0, |x| x.0)
    };
    match rule {
        "newest" => (pick(&|f| (-f.1, depth(&f.0).0, depth(&f.0).1)), "Most recently modified copy"),
        "shortestPath" => (pick(&|f| (0, depth(&f.0).0, depth(&f.0).1)), "Shortest location"),
        _ => (pick(&|f| (f.1, depth(&f.0).0, depth(&f.0).1)), "Oldest copy"),
    }
}

// ---- Persistence ------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: i64,
    pub snapshot_id: i64,
    pub scope: Vec<String>,
    pub options: Options,
    pub started: i64,
    pub finished: Option<i64>,
    pub status: String,
    pub stats: Stats,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileView {
    pub path: Vec<String>,
    pub allocated: u64,
    pub modified: i64,
    /// Moved to the trash by DiskVerse since detection.
    pub trashed: bool,
    pub level: Level,
    pub level_reason: Option<String>,
    /// Name of the program whose data this file is part of, if it must not be removed alone.
    pub managed: Option<&'static str>,
}

impl FileView {
    /// Still in place and allowed to go.
    pub fn removable(&self) -> bool {
        !self.trashed && self.level != Level::Protected && self.managed.is_none()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupView {
    pub id: i64,
    pub size: u64,
    pub hash: String,
    pub files: Vec<FileView>,
    /// Index into `files` of the copy DiskVerse suggests keeping.
    pub keep: usize,
    pub keep_reason: String,
    pub reclaimable: u64,
}

pub fn split(rel: &str) -> Vec<String> {
    if rel.is_empty() {
        vec![]
    } else {
        rel.split('/').map(str::to_string).collect()
    }
}

pub mod store {
    use super::*;
    use crate::db::Db;
    use rusqlite::{params, OptionalExtension, Row};

    pub fn begin(db: &Db, snapshot: i64, scope: &[String], o: &Options) -> Result<i64> {
        let c = db.write();
        c.execute(
            "INSERT INTO dup_runs(snapshot_id,scope,options,started,status) VALUES (?1,?2,?3,?4,'running')",
            params![snapshot, scope.join("/"), serde_json::to_string(o).unwrap_or_default(), util::now_ms()],
        )?;
        Ok(c.last_insert_rowid())
    }

    pub fn finish(db: &Db, run: i64, result: &Result<(Vec<Group>, Stats)>) -> Result<()> {
        let mut c = db.write();
        let tx = c.transaction()?;
        let (status, stats) = match result {
            Ok((groups, st)) => {
                for g in groups {
                    tx.execute(
                        "INSERT INTO dup_groups(run_id,size,hash) VALUES (?1,?2,?3)",
                        params![run, g.size, g.hash],
                    )?;
                    let gid = tx.last_insert_rowid();
                    let mut ins = tx.prepare_cached(
                        "INSERT INTO dup_files(group_id,path,allocated,modified,file_id) VALUES (?1,?2,?3,?4,?5)",
                    )?;
                    for f in &g.files {
                        ins.execute(params![gid, f.path.join("/"), f.allocated, f.modified, f.file_id as i64])?;
                    }
                }
                ("done", st.clone())
            }
            Err(Error::Cancelled) => ("cancelled", Stats::default()),
            Err(_) => ("failed", Stats::default()),
        };
        tx.execute(
            "UPDATE dup_runs SET finished=?2,status=?3,stats=?4 WHERE id=?1",
            params![run, util::now_ms(), status, serde_json::to_string(&stats).unwrap_or_default()],
        )?;
        tx.commit()?;
        Ok(())
    }

    fn run(r: &Row) -> rusqlite::Result<Run> {
        let json = |i: usize| r.get::<_, String>(i);
        Ok(Run {
            id: r.get(0)?,
            snapshot_id: r.get(1)?,
            scope: split(&json(2)?),
            options: serde_json::from_str(&json(3)?).unwrap_or_default(),
            started: r.get(4)?,
            finished: r.get(5)?,
            status: r.get(6)?,
            stats: serde_json::from_str(&json(7)?).unwrap_or_default(),
        })
    }

    pub fn latest(db: &Db, snapshot: i64) -> Result<Option<Run>> {
        Ok(db
            .read()?
            .query_row(
                "SELECT id,snapshot_id,scope,options,started,finished,status,stats FROM dup_runs
                 WHERE snapshot_id=?1 AND status='done' ORDER BY id DESC LIMIT 1",
                [snapshot],
                run,
            )
            .optional()?)
    }

    pub fn groups(db: &Db, run: i64, root: &str, rule: &str, policy: &Policy) -> Result<Vec<GroupView>> {
        let c = db.read()?;
        let prefix = managed::names_of(root);
        let mut files: HashMap<i64, Vec<FileView>> = HashMap::new();
        let mut st = c.prepare_cached(
            "SELECT f.group_id,f.path,f.allocated,f.modified,f.trashed FROM dup_files f
             JOIN dup_groups g ON g.id=f.group_id WHERE g.run_id=?1 ORDER BY f.id",
        )?;
        let mut rows = st.query([run])?;
        while let Some(r) = rows.next()? {
            let path = split(&r.get::<_, String>(1)?);
            let (level, level_reason) = policy.assess(&util::join(root, &path), 0);
            let full: Vec<String> = prefix.iter().chain(&path).cloned().collect();
            files.entry(r.get(0)?).or_default().push(FileView {
                path,
                allocated: r.get(2)?,
                modified: r.get(3)?,
                trashed: r.get(4)?,
                level,
                level_reason,
                managed: managed::owner(&full).map(|m| m.0),
            });
        }
        let mut st = c.prepare_cached("SELECT id,size,hash FROM dup_groups WHERE run_id=?1 ORDER BY id")?;
        let list = st.query_map([run], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, u64>(1)?, r.get::<_, Vec<u8>>(2)?)))?;
        let mut out = Vec::new();
        for g in list {
            let (id, size, hash) = g?;
            let fs = files.remove(&id).unwrap_or_default();
            // Only copies that are still in place can be kept or reclaimed.
            let here: Vec<usize> = (0..fs.len()).filter(|&i| !fs[i].trashed).collect();
            let refs: Vec<_> = here.iter().map(|&i| (util::join(root, &fs[i].path), fs[i].modified)).collect();
            let owned = here.iter().position(|&i| fs[i].managed.is_some());
            let (k, why) = match owned {
                _ if refs.is_empty() => (0, ""),
                Some(i) => (i, "Belongs to another program's data"),
                None => suggest_keep(&refs, rule, policy),
            };
            let keep = here.get(k).copied().unwrap_or(0);
            let reclaimable = here.iter().filter(|&&i| i != keep && fs[i].removable()).map(|&i| fs[i].allocated).sum();
            out.push(GroupView {
                id,
                size,
                hash: util::hex(&hash),
                files: fs,
                keep,
                keep_reason: why.into(),
                reclaimable,
            });
        }
        out.sort_by_key(|g| std::cmp::Reverse(g.reclaimable));
        Ok(out)
    }
}
