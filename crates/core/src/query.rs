//! Read access to snapshots: lazy folder loading, listings, bounded trees and file queries.

use crate::{
    classify::{self, Category},
    db::Db,
    model::*,
    platform::attr,
    util, Error, Result,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::{
    cmp::{Ordering, Reverse},
    collections::{BinaryHeap, HashMap},
    sync::Arc,
};

/// Keeps recently opened folders decoded, bounded by an approximate byte budget.
#[derive(Default)]
pub struct Cache {
    inner: Mutex<CacheInner>,
}
#[derive(Default)]
struct CacheInner {
    map: HashMap<Hash, (Arc<DirBlock>, u64, usize)>,
    tick: u64,
    bytes: usize,
}
const CACHE_BYTES: usize = 48 << 20;

impl Cache {
    fn get(&self, h: &Hash) -> Option<Arc<DirBlock>> {
        let mut c = self.inner.lock();
        c.tick += 1;
        let t = c.tick;
        c.map.get_mut(h).map(|e| {
            e.1 = t;
            e.0.clone()
        })
    }
    fn put(&self, h: Hash, b: Arc<DirBlock>) {
        let size = 400 + b.entries.iter().map(|e| std::mem::size_of::<Entry>() + e.name.len()).sum::<usize>();
        let mut c = self.inner.lock();
        c.tick += 1;
        let t = c.tick;
        if c.map.insert(h, (b, t, size)).is_none() {
            c.bytes += size;
        }
        if c.bytes > CACHE_BYTES {
            let mut ages: Vec<u64> = c.map.values().map(|v| v.1).collect();
            let mid = ages.len() / 2;
            let cut = *ages.select_nth_unstable(mid).1;
            c.map.retain(|_, v| v.1 > cut);
            c.bytes = c.map.values().map(|v| v.2).sum();
        }
    }
    pub fn clear(&self) {
        *self.inner.lock() = CacheInner::default();
    }
}

/// A snapshot opened for reading.
#[derive(Clone)]
pub struct Snap<'a> {
    pub db: &'a Db,
    pub cache: &'a Cache,
    pub id: i64,
    pub root: String,
    pub hash: Hash,
    pub logical: u64,
    pub allocated: u64,
    pub finished: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// Names below the scanned root.
    pub path: Vec<String>,
    pub name: String,
    pub is_dir: bool,
    pub logical: u64,
    pub allocated: u64,
    pub modified: i64,
    pub created: i64,
    pub attrs: u32,
    pub cat: Category,
    pub files: u64,
    pub dirs: u64,
    pub unread: u64,
}

impl Item {
    pub fn new(parent: &[String], e: &Entry) -> Self {
        let mut path = Vec::with_capacity(parent.len() + 1);
        path.extend_from_slice(parent);
        path.push(e.name.clone());
        let d = e.dir.as_ref();
        Item {
            path,
            name: e.name.clone(),
            is_dir: d.is_some(),
            logical: e.logical,
            allocated: e.allocated,
            modified: d.map_or(e.modified, |d| if d.newest > 0 { d.newest } else { e.modified }),
            created: e.created,
            attrs: e.attrs,
            cat: Category::from_u8(e.cat),
            files: d.map_or(0, |d| d.files),
            dirs: d.map_or(0, |d| d.dirs),
            unread: d.map_or(0, |d| d.unread),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SortKey {
    #[default]
    Size,
    Name,
    Type,
    Modified,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FileFilter {
    pub min_size: u64,
    pub max_size: Option<u64>,
    pub name: String,
    pub extensions: Vec<String>,
    pub categories: Vec<Category>,
    /// Only files last modified before this instant (Unix ms).
    pub modified_before: Option<i64>,
    pub include_dirs: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePage {
    pub items: Vec<Item>,
    pub matched: u64,
    pub matched_logical: u64,
    pub matched_allocated: u64,
    /// False when only part of the files was examined and more could match.
    pub complete: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChildPage {
    pub items: Vec<Item>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub name: String,
    pub is_dir: bool,
    pub logical: u64,
    pub allocated: u64,
    pub files: u64,
    pub cat: Category,
    pub attrs: u32,
    pub modified: i64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<TreeNode>,
    /// Entries too small to draw, summed so areas stay truthful.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rest: Option<Rest>,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct Rest {
    pub count: u64,
    pub logical: u64,
    pub allocated: u64,
}

impl<'a> Snap<'a> {
    pub fn load(&self, h: &Hash) -> Result<Arc<DirBlock>> {
        if let Some(b) = self.cache.get(h) {
            return Ok(b);
        }
        let b = Arc::new(Db::load_block(&*self.db.read()?, h)?);
        self.cache.put(*h, b.clone());
        Ok(b)
    }

    /// The entry at `path`; `None` stands for the root itself.
    pub fn entry(&self, path: &[String]) -> Result<Option<Entry>> {
        util::check_segments(path)?;
        let mut hash = Some(self.hash);
        let mut found = None;
        for (i, name) in path.iter().enumerate() {
            let missing = || Error::NotFound(format!("“{}” is not part of this scan.", path[..=i].join("/")));
            let block = self.load(&hash.ok_or_else(missing)?)?;
            let e = block.get(name).ok_or_else(missing)?;
            hash = e.dir.as_ref().and_then(|d| d.hash);
            found = Some(e.clone());
        }
        Ok(found)
    }

    pub fn dir_hash(&self, path: &[String]) -> Result<Option<Hash>> {
        match self.entry(path)? {
            None => Ok(Some(self.hash)),
            Some(Entry { dir: Some(d), .. }) => Ok(d.hash),
            Some(e) => Err(Error::Invalid(format!("“{}” is a file, not a folder.", e.name))),
        }
    }

    /// The block of a folder; an unread folder yields an empty one (its entry carries the flag).
    /// The same scan as if `path` had been its root.
    pub fn at(&self, path: &[String]) -> Result<Snap<'a>> {
        let hash =
            self.dir_hash(path)?.ok_or_else(|| Error::Invalid("One of the folders could not be read.".into()))?;
        Ok(Snap { hash, ..self.clone() })
    }

    pub fn dir(&self, path: &[String]) -> Result<Arc<DirBlock>> {
        self.dir_hash(path)?.map_or_else(|| Ok(Arc::default()), |h| self.load(&h))
    }

    pub fn children(
        &self,
        path: &[String],
        sort: SortKey,
        desc: bool,
        metric: Metric,
        filter: &str,
        cats: &[Category],
        offset: usize,
        limit: usize,
    ) -> Result<ChildPage> {
        let mut block = self.dir(path)?;
        if !cats.is_empty() {
            let mut only = DirBlock::clone(&block);
            only.entries = self.only(&block, cats)?;
            block = Arc::new(only);
        }
        let needle = filter.to_lowercase();
        let mut list: Vec<&Entry> =
            block.entries.iter().filter(|e| needle.is_empty() || e.name.to_lowercase().contains(&needle)).collect();
        let by_name =
            |a: &Entry, b: &Entry| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.name.cmp(&b.name));
        let when = |e: &Entry| e.dir.as_ref().map_or(e.modified, |d| d.newest);
        list.sort_by(|a, b| {
            let o = match sort {
                SortKey::Size => a.size(metric).cmp(&b.size(metric)),
                SortKey::Name => by_name(a, b),
                SortKey::Modified => when(a).cmp(&when(b)),
                // Folders group together, then files by extension.
                SortKey::Type => a.dir.is_none().cmp(&b.dir.is_none()).then_with(|| {
                    classify::extension(&a.name).to_lowercase().cmp(&classify::extension(&b.name).to_lowercase())
                }),
            };
            (if desc { o.reverse() } else { o }).then_with(|| by_name(a, b))
        });
        let total = list.len();
        let items = list.into_iter().skip(offset).take(limit.min(2000)).map(|e| Item::new(path, e)).collect();
        Ok(ChildPage { items, total })
    }

    /// The entries of a folder as if only files of these categories existed.
    fn only(&self, block: &DirBlock, cats: &[Category]) -> Result<Vec<Entry>> {
        let mut out = Vec::new();
        for e in &block.entries {
            let mut e = e.clone();
            match &mut e.dir {
                None if !cats.contains(&Category::from_u8(e.cat)) => continue,
                None => {}
                Some(d) => {
                    let Some(h) = &d.hash else { continue };
                    let mut sum = CatStat::default();
                    let b = self.load(h)?;
                    let mut best = (0, e.cat);
                    for c in cats {
                        let s = &b.cats[*c as usize];
                        sum.add(s);
                        if s.allocated.max(s.logical) > best.0 {
                            best = (s.allocated.max(s.logical), *c as u8);
                        }
                    }
                    if sum.files == 0 {
                        continue;
                    }
                    (e.logical, e.allocated, e.cat) = (sum.logical, sum.allocated, best.1);
                    d.files = sum.files;
                }
            }
            out.push(e);
        }
        Ok(out)
    }

    /// The largest files below `path`. Folders are visited in order of their largest file, so
    /// the search ends as soon as no unvisited folder can hold a larger one.
    pub fn largest(&self, path: &[String], metric: Metric, n: usize) -> Result<Vec<Item>> {
        let Some(h) = self.dir_hash(path)? else { return Ok(vec![]) };
        let mut open: BinaryHeap<(u64, Reverse<Vec<String>>, Hash)> =
            BinaryHeap::from([(u64::MAX, Reverse(path.to_vec()), h)]);
        let mut best: Vec<(u64, Item)> = Vec::new();
        while let Some((bound, Reverse(p), h)) = open.pop() {
            if best.len() >= n && best[n - 1].0 >= bound {
                break;
            }
            for e in &self.load(&h)?.entries {
                match &e.dir {
                    Some(DirRef { hash: Some(c), max_file, .. }) if *max_file > 0 => {
                        let mut np = p.clone();
                        np.push(e.name.clone());
                        open.push((*max_file, Reverse(np), *c));
                    }
                    None if e.attrs & (attr::LINK | attr::EXCLUDED) == 0 => {
                        let s = e.size(metric);
                        if s > 0 && (best.len() < n || s > best[n - 1].0) {
                            let at = best.partition_point(|b| b.0 >= s);
                            best.insert(at, (s, Item::new(&p, e)));
                            best.truncate(n);
                        }
                    }
                    _ => {}
                }
            }
        }
        Ok(best.into_iter().map(|b| b.1).collect())
    }

    /// Visits every folder below `path` on several threads. Each thread folds into its own
    /// state; the caller merges them, so the visiting order must not matter.
    pub fn par_walk<S: Send>(
        &self,
        path: &[String],
        enter: impl Fn(&Entry) -> bool + Sync,
        init: impl Fn() -> S + Sync,
        visit: impl Fn(&mut S, &[String], &DirBlock) -> Result<()> + Sync,
    ) -> Result<Vec<S>> {
        let Some(h) = self.dir_hash(path)? else { return Ok(vec![]) };
        let threads = std::thread::available_parallelism().map_or(2, |n| n.get()).clamp(1, 8);
        let mut first = init();
        let mut level = vec![(path.to_vec(), h)];
        let step = |s: &mut S, p: &[String], b: &DirBlock, next: &mut Vec<(Vec<String>, Hash)>| -> Result<()> {
            visit(s, p, b)?;
            for e in &b.entries {
                if let (Some(DirRef { hash: Some(c), .. }), true) = (&e.dir, e.dir.is_some() && enter(e)) {
                    let mut np = Vec::with_capacity(p.len() + 1);
                    np.extend_from_slice(p);
                    np.push(e.name.clone());
                    next.push((np, *c));
                }
            }
            Ok(())
        };
        // Widen until there is enough independent work to share out evenly.
        while !level.is_empty() && level.len() < threads * 32 {
            let mut next = Vec::new();
            for (p, h) in &level {
                step(&mut first, p, &*self.load(h)?, &mut next)?;
            }
            level = next;
        }
        if level.is_empty() {
            return Ok(vec![first]);
        }
        let at = std::sync::atomic::AtomicUsize::new(0);
        let rest: Vec<Result<S>> = std::thread::scope(|sc| {
            let hs: Vec<_> = (0..threads)
                .map(|_| {
                    sc.spawn(|| -> Result<S> {
                        let conn = self.db.read()?;
                        let mut s = init();
                        while let Some(job) = level.get(at.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                            let mut stack = vec![job.clone()];
                            while let Some((p, h)) = stack.pop() {
                                step(&mut s, &p, &Db::load_block(&conn, &h)?, &mut stack)?;
                            }
                        }
                        Ok(s)
                    })
                })
                .collect();
            hs.into_iter()
                .map(|h| h.join().unwrap_or_else(|_| Err(Error::Corrupt("a query thread failed".into()))))
                .collect()
        });
        let mut out = vec![first];
        for r in rest {
            out.push(r?);
        }
        Ok(out)
    }

    /// Streams every folder below `path`, parents first. `enter` decides per subfolder whether
    /// to descend. Folders are read one at a time and dropped again.
    pub fn walk_dirs(
        &self,
        path: &[String],
        mut enter: impl FnMut(&Entry, &[String]) -> bool,
        mut visit: impl FnMut(&[String], &DirBlock) -> Result<()>,
    ) -> Result<()> {
        let Some(h) = self.dir_hash(path)? else { return Ok(()) };
        let conn = self.db.read()?;
        let mut stack: Vec<(Vec<String>, Hash)> = vec![(path.to_vec(), h)];
        while let Some((p, h)) = stack.pop() {
            let block = match self.cache.get(&h) {
                Some(b) => b,
                None => Arc::new(Db::load_block(&conn, &h)?),
            };
            visit(&p, &block)?;
            for e in &block.entries {
                if let Some(DirRef { hash: Some(c), .. }) = &e.dir {
                    if enter(e, &p) {
                        let mut np = Vec::with_capacity(p.len() + 1);
                        np.extend_from_slice(&p);
                        np.push(e.name.clone());
                        stack.push((np, *c));
                    }
                }
            }
        }
        Ok(())
    }

    /// Like [`Snap::walk_dirs`], one entry at a time.
    pub fn walk(
        &self,
        path: &[String],
        enter: impl FnMut(&Entry, &[String]) -> bool,
        mut visit: impl FnMut(&[String], &Entry) -> Result<()>,
    ) -> Result<()> {
        self.walk_dirs(path, enter, |p, b| b.entries.iter().try_for_each(|e| visit(p, e)))
    }

    /// Files matching `f`, best `limit` by `sort`, plus exact totals over all matches.
    pub fn files(
        &self,
        path: &[String],
        f: &FileFilter,
        sort: SortKey,
        desc: bool,
        metric: Metric,
        limit: usize,
        alive: &(dyn Fn() -> bool + Sync),
    ) -> Result<FilePage> {
        let limit = limit.clamp(1, 5000);
        let needle = f.name.trim().to_lowercase();
        let exts: Vec<String> = f
            .extensions
            .iter()
            .map(|e| e.trim().trim_start_matches('.').to_lowercase())
            .filter(|e| !e.is_empty())
            .collect();
        #[derive(Default)]
        struct State {
            heap: BinaryHeap<Reverse<Ranked>>,
            seen: u64,
            matched: u64,
            logical: u64,
            allocated: u64,
        }
        let states = self.par_walk(
            path,
            |e| f.min_size == 0 || e.dir.as_ref().is_some_and(|d| d.max_file >= f.min_size),
            State::default,
            |s, p, block| {
                s.seen += block.entries.len() as u64 + 1;
                if s.seen > 4096 {
                    s.seen = 0;
                    if !alive() {
                        return Err(Error::Cancelled);
                    }
                }
                for e in &block.entries {
                    if (e.dir.is_some() && !f.include_dirs) || e.attrs & (attr::LINK | attr::EXCLUDED) != 0 {
                        continue;
                    }
                    let size = e.size(metric);
                    if size < f.min_size || f.max_size.is_some_and(|m| size > m) {
                        continue;
                    }
                    if !f.categories.is_empty() && !f.categories.contains(&Category::from_u8(e.cat)) {
                        continue;
                    }
                    if f.modified_before.is_some_and(|t| e.modified <= 0 || e.modified >= t) {
                        continue;
                    }
                    if !exts.is_empty() {
                        let x = classify::extension(&e.name);
                        if e.dir.is_some() || !exts.iter().any(|w| w.eq_ignore_ascii_case(x)) {
                            continue;
                        }
                    }
                    if !needle.is_empty() && !contains_fold(&e.name, &needle) {
                        continue;
                    }
                    s.matched += 1;
                    if e.dir.is_none() {
                        s.logical += e.logical;
                        s.allocated += e.allocated;
                    }
                    let key = match sort {
                        SortKey::Size => Key::Num(size as i64),
                        SortKey::Modified => Key::Num(e.modified),
                        SortKey::Name => Key::Text(e.name.to_lowercase()),
                        SortKey::Type => Key::Text(classify::extension(&e.name).to_lowercase()),
                    };
                    let full = s.heap.len() == limit;
                    if full {
                        let worst = &s.heap.peek().expect("limit is at least one").0;
                        if worst.cmp_key(&key, desc) == Ordering::Greater {
                            continue;
                        }
                    }
                    s.heap.push(Reverse(Ranked { key, desc, item: Item::new(p, e) }));
                    if full {
                        s.heap.pop();
                    }
                }
                Ok(())
            },
        )?;
        let mut page = FilePage { items: vec![], matched: 0, matched_logical: 0, matched_allocated: 0, complete: true };
        let mut v: Vec<Ranked> = Vec::new();
        for s in states {
            page.matched += s.matched;
            page.matched_logical += s.logical;
            page.matched_allocated += s.allocated;
            v.extend(s.heap.into_iter().map(|r| r.0));
        }
        v.sort_by(|a, b| b.cmp(a));
        v.truncate(limit);
        page.items = v.into_iter().map(|r| r.item).collect();
        Ok(page)
    }

    /// A tree of at most about `max_nodes` nodes that always expands the largest folder next,
    /// so detail goes where the bytes are.
    pub fn tree(
        &self,
        path: &[String],
        depth: usize,
        max_nodes: usize,
        metric: Metric,
        cats: &[Category],
    ) -> Result<TreeNode> {
        struct Arena {
            node: TreeNode,
            hash: Option<Hash>,
            depth: usize,
            kids: Vec<usize>,
        }
        let entry = self.entry(path)?;
        let root = match &entry {
            None => TreeNode {
                name: self.root.clone(),
                is_dir: true,
                logical: self.logical,
                allocated: self.allocated,
                files: 0,
                cat: Category::Other,
                attrs: 0,
                modified: 0,
                children: vec![],
                rest: None,
            },
            Some(e) => tree_node(e),
        };
        let mut root = root;
        let hash = self.dir_hash(path)?;
        if let (Some(h), false) = (&hash, cats.is_empty()) {
            let b = self.load(h)?;
            let mut sum = CatStat::default();
            cats.iter().for_each(|c| sum.add(&b.cats[*c as usize]));
            (root.logical, root.allocated, root.files) = (sum.logical, sum.allocated, sum.files);
        }
        let total = if metric == Metric::Allocated { root.allocated } else { root.logical };
        let floor = total / (max_nodes as u64 * 6).max(1);
        let mut arena = vec![Arena { node: root, hash, depth: 0, kids: vec![] }];
        let mut queue: BinaryHeap<(u64, Reverse<usize>)> = BinaryHeap::from([(total, Reverse(0))]);
        while let Some((_, Reverse(i))) = queue.pop() {
            if arena.len() >= max_nodes && i != 0 {
                break;
            }
            let (Some(h), d) = (arena[i].hash, arena[i].depth) else { continue };
            let block = self.load(&h)?;
            let filtered;
            let entries = if cats.is_empty() {
                &block.entries
            } else {
                filtered = self.only(&block, cats)?;
                &filtered
            };
            let mut kids: Vec<&Entry> = entries.iter().collect();
            kids.sort_unstable_by(|a, b| b.size(metric).cmp(&a.size(metric)).then_with(|| a.name.cmp(&b.name)));
            let room = if i == 0 { max_nodes.max(1) } else { (max_nodes - arena.len()).clamp(1, 400) };
            let mut rest = Rest::default();
            for (n, e) in kids.into_iter().enumerate() {
                let size = e.size(metric);
                // Empty and unread folders stay visible at the first level: silence would look
                // like "empty".
                let show =
                    n < room && (size > floor || (d == 0 && n < 60 && (size > 0 || e.attrs & attr::UNREAD != 0)));
                if !show {
                    rest.count += 1;
                    rest.logical += e.logical;
                    rest.allocated += e.allocated;
                    continue;
                }
                let id = arena.len();
                let hash = e.dir.as_ref().and_then(|x| x.hash);
                arena.push(Arena { node: tree_node(e), hash, depth: d + 1, kids: vec![] });
                arena[i].kids.push(id);
                if hash.is_some() && d + 1 < depth && size > 0 {
                    queue.push((size, Reverse(id)));
                }
            }
            if rest.count > 0 {
                arena[i].node.rest = Some(rest);
            }
        }
        // Children always follow their parent in the arena, so building backwards works.
        let mut built: Vec<Option<TreeNode>> = arena.iter().map(|_| None).collect();
        for i in (0..arena.len()).rev() {
            let mut n = arena[i].node.clone();
            n.children = arena[i].kids.iter().filter_map(|&k| built[k].take()).collect();
            built[i] = Some(n);
        }
        Ok(built.swap_remove(0).expect("the root is always built"))
    }
}

fn tree_node(e: &Entry) -> TreeNode {
    TreeNode {
        name: e.name.clone(),
        is_dir: e.dir.is_some(),
        logical: e.logical,
        allocated: e.allocated,
        files: e.dir.as_ref().map_or(0, |d| d.files),
        cat: Category::from_u8(e.cat),
        attrs: e.attrs,
        modified: e.modified,
        children: vec![],
        rest: None,
    }
}

/// Case-insensitive `contains`; `needle` is lower case already. Plain ASCII, by far the most
/// common case, is compared without allocating.
pub fn contains_fold(name: &str, needle: &str) -> bool {
    if !name.is_ascii() || !needle.is_ascii() {
        return name.to_lowercase().contains(needle);
    }
    let (h, n) = (name.as_bytes(), needle.as_bytes());
    h.len() >= n.len() && h.windows(n.len()).any(|w| w.eq_ignore_ascii_case(n))
}

#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Num(i64),
    Text(String),
}
struct Ranked {
    key: Key,
    desc: bool,
    item: Item,
}
impl Ranked {
    fn cmp_key(&self, other: &Key, desc: bool) -> Ordering {
        let o = self.key.cmp(other);
        if desc {
            o
        } else {
            o.reverse()
        }
    }
}
impl Ord for Ranked {
    fn cmp(&self, o: &Self) -> Ordering {
        self.cmp_key(&o.key, self.desc).then_with(|| o.item.path.cmp(&self.item.path))
    }
}
impl PartialOrd for Ranked {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl PartialEq for Ranked {
    fn eq(&self, o: &Self) -> bool {
        self.cmp(o) == Ordering::Equal
    }
}
impl Eq for Ranked {}
