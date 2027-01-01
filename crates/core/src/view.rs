//! Keeps the newest picture of a place true after a cleanup.
//!
//! A scan never changes: Time Machine compares what each scan really saw. What moved to the
//! Recycle Bin since is left out of a second tree, the *view*, which shares every untouched
//! folder with the scan. Map, lists, search, totals and insights read the view.

use crate::{
    db::Db,
    duplicates,
    engine::{top_folders, Item2},
    model::*,
    query::{Cache, Snap},
    scanner::HotFolder,
    Result,
};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Totals of the view, stored next to those of the scan.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub logical: u64,
    pub allocated: u64,
    pub files: u64,
    pub dirs: u64,
    pub cats: Cats,
    pub hardlink_shared: u64,
    pub top: Vec<Item2>,
    pub hot: Vec<HotFolder>,
}

/// Names to take out, as a tree. `gone` ends a path.
#[derive(Default)]
struct Cut {
    gone: bool,
    below: BTreeMap<String, Cut>,
}

fn cats_of(snap: &Snap, e: &Entry) -> Result<Cats> {
    let mut c = Cats::default();
    match &e.dir {
        Some(DirRef { hash: Some(h), .. }) => c = snap.load(h)?.cats,
        Some(_) => {}
        None if counted(e) => {
            c[e.cat as usize] = CatStat { logical: e.logical, allocated: e.allocated, files: 1 };
        }
        None => {}
    }
    Ok(c)
}

fn minus(a: &mut Cats, b: &Cats) {
    for (x, y) in a.iter_mut().zip(b) {
        x.logical = x.logical.saturating_sub(y.logical);
        x.allocated = x.allocated.saturating_sub(y.allocated);
        x.files = x.files.saturating_sub(y.files);
    }
}

/// Rebuilds one folder without the cut names. Returns its new hash and what it lost.
fn rebuild(snap: &Snap, h: &Hash, cut: &Cut, out: &mut Vec<(Hash, Vec<u8>)>) -> Result<(Hash, DirBlock, Cats)> {
    let mut block = (*snap.load(h)?).clone();
    let mut lost = Cats::default();
    let mut keep = Vec::with_capacity(block.entries.len());
    for mut e in std::mem::take(&mut block.entries) {
        match cut.below.get(&e.name) {
            Some(c) if c.gone => add(&mut lost, &cats_of(snap, &e)?),
            Some(c) => {
                if let Some(DirRef { hash: Some(h), unread, .. }) = e.dir.clone() {
                    let (hash, inner, l) = rebuild(snap, &h, c, out)?;
                    let (mut d, logical, allocated) = summarize(&inner.entries);
                    d.unread = unread;
                    d.hash = Some(hash);
                    (e.logical, e.allocated, e.cat) = (logical, allocated, dominant(&inner.cats));
                    e.dir = Some(d);
                    add(&mut lost, &l);
                }
                keep.push(e);
            }
            None => keep.push(e),
        }
    }
    block.entries = keep;
    minus(&mut block.cats, &lost);
    let (hash, data) = block.encode();
    out.push((hash, data));
    Ok((hash, block, lost))
}

/// Measures a heavy folder again. `None` when it is gone or empty.
fn own(snap: &Snap, mut h: HotFolder) -> Option<HotFolder> {
    (h.own_logical, h.own_allocated, h.files) = (0, 0, 0);
    for e in snap.dir(&h.path).ok()?.entries.iter().filter(|e| counted(e)) {
        h.own_logical += e.logical;
        h.own_allocated += e.allocated;
        h.files += 1;
    }
    (h.files > 0).then_some(h)
}

fn add(a: &mut Cats, b: &Cats) {
    a.iter_mut().zip(b).for_each(|(x, y)| x.add(y));
}

/// Takes the moved items of every finished cleanup out of the view of the scan they were chosen
/// in, and of every later scan of the same place. Interrupted cleanups are caught up at start.
pub fn apply(db: &Db, cache: &Cache) -> Result<()> {
    let _quiet = db.pruning();
    type Op = (i64, i64, i64);
    let ops: Vec<Op> = db
        .read()?
        .prepare(
            "SELECT o.id,o.snapshot_id,o.started FROM cleanup_ops o JOIN snapshots s ON s.id=o.snapshot_id
             WHERE o.applied=0 AND o.status<>'running' AND o.moved>0 ORDER BY o.id",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (op, from, started) in ops {
        let moved: Vec<(String, u64, u64)> = db
            .read()?
            .prepare("SELECT path,allocated,freed FROM cleanup_items WHERE op_id=?1 AND status='moved'")?
            .query_map([op], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let scans: Vec<i64> = db
            .read()?
            .prepare(
                "SELECT b.id FROM snapshots a JOIN snapshots b ON b.lineage=a.lineage
                 WHERE a.id=?1 AND b.id>=a.id AND b.root_hash IS NOT NULL AND b.started<?2",
            )?
            .query_map(params![from, started], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for id in scans {
            cut(db, cache, id, &moved)?;
        }
        // A scan that is still running may have seen the items before they moved.
        db.write().execute(
            "UPDATE cleanup_ops SET applied=1 WHERE id=?1 AND NOT EXISTS
             (SELECT 1 FROM snapshots a JOIN snapshots b ON b.lineage=a.lineage WHERE a.id=?2 AND b.status='running')",
            params![op, from],
        )?;
    }
    Ok(())
}

fn cut(db: &Db, cache: &Cache, id: i64, moved: &[(String, u64, u64)]) -> Result<()> {
    let (root, hash, mut hardlinks, hot): (String, Hash, u64, Vec<HotFolder>) = db.read()?.query_row(
        "SELECT root,COALESCE(view_hash,root_hash),hardlink_shared,view,largest FROM snapshots WHERE id=?1",
        [id],
        |r| {
            let seen: Option<Totals> = r.get::<_, Option<String>>(3)?.and_then(|s| serde_json::from_str(&s).ok());
            let (shared, hot) = match seen {
                Some(t) => (t.hardlink_shared, t.hot),
                None => {
                    let v: serde_json::Value = serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or_default();
                    (r.get(2)?, serde_json::from_value(v["hot"].clone()).unwrap_or_default())
                }
            };
            Ok((r.get(0)?, r.get(1)?, shared, hot))
        },
    )?;
    let snap = Snap { db, cache, id, root, hash, logical: 0, allocated: 0, finished: 0 };
    let mut tree = Cut::default();
    let mut files = 0;
    for (rel, allocated, freed) in moved {
        let path = duplicates::split(rel);
        // A later scan may already miss it.
        let Ok(Some(e)) = snap.entry(&path) else { continue };
        files += e.dir.as_ref().map_or(1, |d| d.files);
        hardlinks = hardlinks.saturating_sub(allocated.saturating_sub(*freed));
        let mut at = &mut tree;
        for n in path {
            at = at.below.entry(n).or_default();
        }
        at.gone = true;
    }
    if tree.below.is_empty() {
        return Ok(());
    }
    let mut blocks = Vec::new();
    let (hash, block, _) = rebuild(&snap, &hash, &tree, &mut blocks)?;
    let (d, logical, allocated) = summarize(&block.entries);
    db.put_blocks(&blocks)?;
    let after = Snap { hash, ..snap.clone() };
    let t = Totals {
        logical,
        allocated,
        files: d.files,
        dirs: d.dirs,
        cats: block.cats,
        hardlink_shared: hardlinks,
        top: top_folders(&block),
        hot: hot.into_iter().filter_map(|h| own(&after, h)).collect(),
    };
    let mut c = db.write();
    let tx = c.transaction()?;
    tx.execute(
        "UPDATE snapshots SET view_hash=?2,view=?3,stale=stale+?4 WHERE id=?1",
        params![id, &hash[..], serde_json::to_string(&t).expect("plain data"), files],
    )?;
    for (rel, ..) in moved {
        // '0' is the character after '/': everything below the folder, without wildcards.
        let (lo, hi) = (format!("{rel}/"), format!("{rel}0"));
        // One equality and one range per table, because an OR of both would read the whole scan.
        // The plus sign keeps SQLite from starting at every duplicate group.
        const MINE: &str =
            "+group_id IN (SELECT g.id FROM dup_groups g JOIN dup_runs r ON r.id=g.run_id WHERE r.snapshot_id=?1)";
        for (act, and) in [
            ("DELETE FROM file_index WHERE ", "snapshot_id=?1"),
            ("DELETE FROM cleanup_queue WHERE ", "snapshot_id=?1"),
            ("UPDATE dup_files SET trashed=1 WHERE ", MINE),
        ] {
            tx.prepare_cached(&format!("{act}{and} AND path=?2"))?.execute(params![id, rel])?;
            tx.prepare_cached(&format!("{act}{and} AND path>=?2 AND path<?3"))?.execute(params![id, lo, hi])?;
        }
    }
    tx.commit()?;
    Ok(())
}
