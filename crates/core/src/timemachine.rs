//! Snapshot comparison.
//!
//! Both snapshots are Merkle trees, so identical folders are recognised by their hash and
//! skipped. Anything that either scan could not read is reported as *not comparable*, never as
//! added or removed.

use crate::{
    classify::Category,
    model::*,
    platform::attr,
    query::{Item, Snap},
    util, Result,
};
use serde::Serialize;
use std::collections::{BinaryHeap, HashMap};

const TOP: usize = 1000;
const NOT_READ: u32 = attr::UNREAD | attr::EXCLUDED | attr::OTHER_VOLUME;
/// Above this many candidates, move detection is skipped (and reported) to bound memory.
const MAX_MOVES: usize = 1_000_000;

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tally {
    pub count: u64,
    pub logical: u64,
    pub allocated: u64,
}
impl Tally {
    fn add(&mut self, e: &Entry) {
        self.count += 1;
        self.logical += e.logical;
        self.allocated += e.allocated;
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: Vec<String>,
    /// Previous location, for moved or renamed files.
    pub from: Option<Vec<String>>,
    pub cat: Category,
    pub before_logical: u64,
    pub after_logical: u64,
    pub before_allocated: u64,
    pub after_allocated: u64,
    pub modified: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderChange {
    pub path: Vec<String>,
    /// "changed", "added", "removed" or "unknown"
    pub state: &'static str,
    pub before_logical: u64,
    pub after_logical: u64,
    pub before_allocated: u64,
    pub after_allocated: u64,
}
impl FolderChange {
    fn delta(&self) -> i64 {
        self.after_allocated as i64 - self.before_allocated as i64
    }
    fn weight(&self) -> u64 {
        self.delta().unsigned_abs().max((self.after_logical as i64 - self.before_logical as i64).unsigned_abs())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatChange {
    pub cat: Category,
    pub before: CatStat,
    pub after: CatStat,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    pub added: Tally,
    pub removed: Tally,
    pub modified: Tally,
    pub moved: Tally,
    /// Content only one of the two scans could see.
    pub unknown: Tally,
    pub dirs_added: u64,
    pub dirs_removed: u64,
    pub added_files: Vec<FileChange>,
    pub removed_files: Vec<FileChange>,
    pub modified_files: Vec<FileChange>,
    pub moved_files: Vec<FileChange>,
    pub unknown_places: Vec<FolderChange>,
    pub new_folders: Vec<FolderChange>,
    pub removed_folders: Vec<FolderChange>,
    pub growing: Vec<FolderChange>,
    pub shrinking: Vec<FolderChange>,
    pub cats: Vec<CatChange>,
    /// The deepest folder that still explains most of the growth.
    pub driver: Option<FolderChange>,
    /// Growing folders that do not contain each other, so their sizes may be added up.
    pub distinct: Vec<FolderChange>,
    pub moves_checked: bool,
}

/// Keeps the `TOP` heaviest values without sorting everything.
struct Best<T> {
    heap: BinaryHeap<Weighted<T>>,
}
struct Weighted<T>(u64, u64, T);
impl<T> PartialEq for Weighted<T> {
    fn eq(&self, o: &Self) -> bool {
        (self.0, self.1) == (o.0, o.1)
    }
}
impl<T> Eq for Weighted<T> {}
impl<T> PartialOrd for Weighted<T> {
    fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(o))
    }
}
impl<T> Ord for Weighted<T> {
    // Reversed: the lightest element sits on top of the heap and is evicted first.
    fn cmp(&self, o: &Self) -> std::cmp::Ordering {
        o.0.cmp(&self.0).then(self.1.cmp(&o.1))
    }
}
impl<T> Best<T> {
    fn new() -> Self {
        Best { heap: BinaryHeap::new() }
    }
    fn push(&mut self, w: u64, v: impl FnOnce() -> T) {
        if self.heap.len() == TOP {
            if self.heap.peek().is_some_and(|m| m.0 >= w) {
                return;
            }
            self.heap.pop();
        }
        let seq = self.heap.len() as u64;
        self.heap.push(Weighted(w, seq, v()));
    }
    fn done(self) -> Vec<T> {
        let mut v = self.heap.into_vec();
        v.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
        v.into_iter().map(|w| w.2).collect()
    }
}

fn child(p: &[String], n: &str) -> Vec<String> {
    let mut v = p.to_vec();
    v.push(n.to_string());
    v
}

fn file_change(path: Vec<String>, a: Option<&Entry>, b: Option<&Entry>) -> FileChange {
    let any = b.or(a).expect("one side exists");
    FileChange {
        path,
        from: None,
        cat: Category::from_u8(any.cat),
        before_logical: a.map_or(0, |e| e.logical),
        after_logical: b.map_or(0, |e| e.logical),
        before_allocated: a.map_or(0, |e| e.allocated),
        after_allocated: b.map_or(0, |e| e.allocated),
        modified: any.modified,
    }
}

fn folder_change(path: Vec<String>, state: &'static str, a: Option<&Entry>, b: Option<&Entry>) -> FolderChange {
    FolderChange {
        path,
        state,
        before_logical: a.map_or(0, |e| e.logical),
        after_logical: b.map_or(0, |e| e.logical),
        before_allocated: a.map_or(0, |e| e.allocated),
        after_allocated: b.map_or(0, |e| e.allocated),
    }
}

type Pair<'a> = (Option<&'a Entry>, Option<&'a Entry>);

/// Walks two name-sorted listings in step.
fn merge<'a>(a: &'a [Entry], b: &'a [Entry]) -> Vec<Pair<'a>> {
    let (mut i, mut j) = (0, 0);
    let mut out = Vec::with_capacity(a.len().max(b.len()));
    while i < a.len() || j < b.len() {
        let o = match (a.get(i), b.get(j)) {
            (Some(x), Some(y)) => x.name.cmp(&y.name),
            (Some(_), None) => std::cmp::Ordering::Less,
            _ => std::cmp::Ordering::Greater,
        };
        out.push(match o {
            std::cmp::Ordering::Less => (Some(&a[i]), None),
            std::cmp::Ordering::Greater => (None, Some(&b[j])),
            std::cmp::Ordering::Equal => (Some(&a[i]), Some(&b[j])),
        });
        i += o.is_le() as usize;
        j += o.is_ge() as usize;
    }
    out
}

/// Identity that is safe across time: identifiers alone are recycled by filesystems, so the
/// creation time must match too (or size and modification time where creation is unknown).
fn identity(e: &Entry) -> Option<(u64, i64, u64, i64)> {
    if e.file_id == 0 || e.attrs & (attr::LINK | attr::HARDLINK) != 0 {
        None
    } else if e.created > 0 {
        Some((e.file_id, e.created, 0, 0))
    } else {
        Some((e.file_id, 0, e.logical, e.modified))
    }
}

pub fn diff(a: &Snap, b: &Snap, alive: &dyn Fn() -> bool) -> Result<Diff> {
    compare(a, b, 0, alive)
}

/// FAT and exFAT keep times in steps of two seconds, so a copy on such a drive differs a little.
pub const COPY_SLACK: i64 = 2000;

/// Compares two trees. With `slack` above zero they are different places: dates may differ by
/// that much, and file identities, which only mean something on one volume, are not used.
pub fn compare(a: &Snap, b: &Snap, slack: i64, alive: &dyn Fn() -> bool) -> Result<Diff> {
    let mut d = Diff { moves_checked: true, ..Default::default() };
    let (mut added, mut removed) = (Vec::<(Vec<String>, Entry)>::new(), Vec::<(Vec<String>, Entry)>::new());
    let (mut modified, mut unknown) = (Best::new(), Best::new());
    let (mut grow, mut shrink, mut new_dirs, mut gone_dirs) = (Best::new(), Best::new(), Best::new(), Best::new());

    struct Job {
        path: Vec<String>,
        a: Option<Hash>,
        b: Option<Hash>,
        a_partial: bool,
        b_partial: bool,
    }
    let mut stack = vec![Job { path: vec![], a: Some(a.hash), b: Some(b.hash), a_partial: false, b_partial: false }];
    while let Some(j) = stack.pop() {
        if j.a == j.b {
            continue;
        }
        if !alive() {
            return Err(crate::Error::Cancelled);
        }
        let load = |s: &Snap, h: Option<Hash>| h.map(|h| s.load(&h)).transpose();
        let (ba, bb) = (load(a, j.a)?.unwrap_or_default(), load(b, j.b)?.unwrap_or_default());
        for (ea, eb) in merge(&ba.entries, &bb.entries) {
            let name = &ea.or(eb).expect("merge yields one side").name;
            let path = child(&j.path, name);
            let blind = |e: Option<&Entry>| e.is_some_and(|e| e.attrs & NOT_READ != 0);
            // One side could not look here at all.
            let one_sided = (ea.is_none() && j.a_partial) || (eb.is_none() && j.b_partial);
            if blind(ea) || blind(eb) || one_sided {
                if blind(ea) && blind(eb) {
                    continue;
                }
                let seen = if blind(ea) || ea.is_none() { eb } else { ea };
                if let Some(e) = seen {
                    d.unknown.count += e.dir.as_ref().map_or(1, |x| x.files);
                    d.unknown.logical += e.logical;
                    d.unknown.allocated += e.allocated;
                    unknown.push(e.allocated, || folder_change(path.clone(), "unknown", ea, eb));
                }
                continue;
            }
            let (da, db) = (ea.and_then(|e| e.dir.as_ref()), eb.and_then(|e| e.dir.as_ref()));
            // Files, including a name that changed from file to folder or back.
            let (fa, fb) = (ea.filter(|e| e.dir.is_none()), eb.filter(|e| e.dir.is_none()));
            match (fa, fb) {
                (Some(x), Some(y)) if x.logical != y.logical || (x.modified - y.modified).abs() > slack => {
                    d.modified.add(y);
                    let w = x.allocated.abs_diff(y.allocated).max(x.logical.abs_diff(y.logical));
                    modified.push(w, || file_change(path.clone(), Some(x), Some(y)));
                }
                (Some(_), Some(_)) => {}
                (Some(x), None) => removed.push((path.clone(), x.clone())),
                (None, Some(y)) => added.push((path.clone(), y.clone())),
                (None, None) => {}
            }
            if da.is_none() && db.is_none() {
                continue;
            }
            let (ha, hb) = (da.and_then(|x| x.hash), db.and_then(|x| x.hash));
            if ha == hb {
                continue;
            }
            let (ea, eb) = (ea.filter(|e| e.dir.is_some()), eb.filter(|e| e.dir.is_some()));
            let state = match (da, db) {
                (Some(_), Some(_)) => "changed",
                (None, _) => "added",
                _ => "removed",
            };
            let c = folder_change(path.clone(), state, ea, eb);
            match state {
                "added" => {
                    d.dirs_added += 1;
                    new_dirs.push(c.weight(), || c.clone());
                }
                "removed" => {
                    d.dirs_removed += 1;
                    gone_dirs.push(c.weight(), || c.clone());
                }
                _ => {}
            }
            let signed = if c.delta() != 0 { c.delta() } else { c.after_logical as i64 - c.before_logical as i64 };
            if signed > 0 {
                grow.push(c.weight(), || c);
            } else if signed < 0 {
                shrink.push(c.weight(), || c);
            }
            let partial = |e: Option<&Entry>| e.is_some_and(|e| e.attrs & attr::PARTIAL != 0);
            stack.push(Job { a_partial: partial(ea), b_partial: partial(eb), path, a: ha, b: hb });
        }
    }

    // A removed and an added name with the same file identity is one file that moved.
    let mut moved = Best::new();
    if slack > 0 {
        d.moves_checked = false;
    } else if removed.len() <= MAX_MOVES && added.len() <= MAX_MOVES {
        let mut by_id: HashMap<_, usize> = HashMap::new();
        for (i, (_, e)) in removed.iter().enumerate() {
            if let Some(k) = identity(e) {
                by_id.insert(k, i);
            }
        }
        let mut gone = vec![false; removed.len()];
        added.retain(|(p, e)| {
            let Some(i) = identity(e).and_then(|k| by_id.remove(&k)) else { return true };
            gone[i] = true;
            d.moved.add(e);
            moved.push(e.allocated, || FileChange {
                from: Some(removed[i].0.clone()),
                ..file_change(p.clone(), Some(&removed[i].1), Some(e))
            });
            false
        });
        let mut it = gone.into_iter();
        removed.retain(|_| !it.next().unwrap_or(false));
    } else {
        d.moves_checked = false;
    }
    let (mut top_added, mut top_removed) = (Best::new(), Best::new());
    for (p, e) in added {
        d.added.add(&e);
        top_added.push(e.allocated.max(e.logical), || file_change(p, None, Some(&e)));
    }
    for (p, e) in removed {
        d.removed.add(&e);
        top_removed.push(e.allocated.max(e.logical), || file_change(p, Some(&e), None));
    }
    d.added_files = top_added.done();
    d.removed_files = top_removed.done();
    d.modified_files = modified.done();
    d.moved_files = moved.done();
    d.unknown_places = unknown.done();
    d.new_folders = new_dirs.done();
    d.removed_folders = gone_dirs.done();
    d.growing = grow.done();
    d.shrinking = shrink.done();
    let (ra, rb) = (a.load(&a.hash)?, b.load(&b.hash)?);
    d.cats = (0..crate::classify::COUNT)
        .map(|i| CatChange { cat: Category::from_u8(i as u8), before: ra.cats[i], after: rb.cats[i] })
        .collect();
    d.driver = driver(&d.growing);
    d.distinct = distinct(&d.growing);
    Ok(d)
}

/// Names the places where growth happened, once each: a folder gives way to its subfolders when
/// those explain at least 60 % of it.
fn distinct(growing: &[FolderChange]) -> Vec<FolderChange> {
    let mut below: HashMap<&[String], Vec<&FolderChange>> = HashMap::new();
    for g in growing.iter().filter(|g| !g.path.is_empty()) {
        below.entry(&g.path[..g.path.len() - 1]).or_default().push(g);
    }
    let mut out = Vec::new();
    let mut open: Vec<&FolderChange> = below.get(&[][..]).cloned().unwrap_or_default();
    while let Some(g) = open.pop() {
        // Recycled files carry invented names; the bin itself says more.
        let bin = g.path[0].eq_ignore_ascii_case("$Recycle.Bin");
        match below.get(g.path.as_slice()) {
            Some(c) if !bin && c.iter().map(|x| x.weight()).sum::<u64>() * 10 >= g.weight() * 6 => open.extend(c),
            _ => out.push(g.clone()),
        }
    }
    out.sort_by(|a, b| b.weight().cmp(&a.weight()).then_with(|| a.path.cmp(&b.path)));
    out.truncate(50);
    out
}

/// Follows the largest growth downwards while one subfolder explains at least 60 % of it.
fn driver(growing: &[FolderChange]) -> Option<FolderChange> {
    let mut at = growing.iter().filter(|g| g.path.len() == 1).max_by_key(|g| g.weight())?;
    while let Some(next) = growing
        .iter()
        .filter(|g| g.path.len() == at.path.len() + 1 && g.path.starts_with(&at.path))
        .max_by_key(|g| g.weight())
        .filter(|g| g.weight() * 10 >= at.weight() * 6)
    {
        at = next;
    }
    Some(at.clone())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelChange {
    #[serde(flatten)]
    pub item: Item,
    /// "same", "changed", "added", "removed" or "unknown"
    pub state: &'static str,
    pub before_logical: u64,
    pub before_allocated: u64,
    pub after_logical: u64,
    pub after_allocated: u64,
}

/// One level of two different folders side by side. Folders count as the same when they hold the
/// same number of files and bytes: their stored checksums include identities that always differ.
pub fn side_by_side(a: &Snap, b: &Snap, path: &[String]) -> Result<Vec<LevelChange>> {
    let (ba, bb) = (a.dir(path).ok(), b.dir(path).ok());
    let mut v = level(a, b, path)?;
    for c in v.iter_mut().filter(|c| c.state == "changed") {
        let (Some(x), Some(y)) =
            (ba.as_ref().and_then(|d| d.get(&c.item.name)), bb.as_ref().and_then(|d| d.get(&c.item.name)))
        else {
            continue;
        };
        let same = match (&x.dir, &y.dir) {
            (Some(p), Some(q)) => p.files == q.files && x.logical == y.logical,
            (None, None) => x.logical == y.logical && (x.modified - y.modified).abs() <= COPY_SLACK,
            _ => false,
        };
        if same {
            c.state = "same";
        }
    }
    Ok(v)
}

/// One level of the growth treemap: every child of `path` with its size in both snapshots.
pub fn level(a: &Snap, b: &Snap, path: &[String]) -> Result<Vec<LevelChange>> {
    util::check_segments(path)?;
    // The folder may exist on one side only; its absence is not an error here.
    let side = |s: &Snap| match s.dir(path) {
        Ok(b) => Ok(b),
        Err(crate::Error::NotFound(_) | crate::Error::Invalid(_)) => Ok(Default::default()),
        Err(e) => Err(e),
    };
    let partial = |s: &Snap| s.entry(path).ok().flatten().is_some_and(|e| e.attrs & (attr::PARTIAL | NOT_READ) != 0);
    let (ba, bb) = (side(a)?, side(b)?);
    let (pa, pb) = (partial(a), partial(b));
    let mut v: Vec<LevelChange> = merge(&ba.entries, &bb.entries)
        .into_iter()
        .map(|(ea, eb)| {
            let any = eb.or(ea).expect("merge yields one side");
            let blind = |e: Option<&Entry>| e.is_some_and(|e| e.attrs & NOT_READ != 0);
            let state =
                if (blind(ea) != blind(eb) && (blind(ea) || blind(eb))) || (ea.is_none() && pa) || (eb.is_none() && pb)
                {
                    "unknown"
                } else {
                    match (ea, eb) {
                        (None, _) => "added",
                        (_, None) => "removed",
                        (Some(x), Some(y)) => {
                            let same = match (&x.dir, &y.dir) {
                                (Some(p), Some(q)) => p.hash == q.hash,
                                (None, None) => x.logical == y.logical && x.modified == y.modified,
                                _ => false,
                            };
                            if same {
                                "same"
                            } else {
                                "changed"
                            }
                        }
                    }
                };
            LevelChange {
                item: Item::new(path, any),
                state,
                before_logical: ea.map_or(0, |e| e.logical),
                before_allocated: ea.map_or(0, |e| e.allocated),
                after_logical: eb.map_or(0, |e| e.logical),
                after_allocated: eb.map_or(0, |e| e.allocated),
            }
        })
        .collect();
    v.sort_by_key(|c| std::cmp::Reverse(c.before_allocated.max(c.after_allocated)));
    v.truncate(3000);
    Ok(v)
}
