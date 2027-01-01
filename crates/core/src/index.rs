//! A relational index over the larger files of a snapshot.
//!
//! Snapshots themselves are trees of folder blocks, which answer folder questions in constant
//! time. Questions about individual files (largest, by type, by date, same size) are answered
//! from this table instead of visiting every folder. Only files of [`MIN`] bytes or more are
//! listed: a few percent of all files, but nearly all bytes.

use crate::{
    classify::{self, Category},
    db::Db,
    model::*,
    platform::attr,
    query::{FileFilter, FilePage, Item, Snap, SortKey},
    Result,
};
use rusqlite::{params, params_from_iter, types::Value as Sql};

pub const MIN: u64 = 1 << 20;

#[derive(Debug, Clone)]
pub struct Row {
    /// Names below the root, joined with `/`.
    pub path: String,
    pub entry: Entry,
}

pub fn wanted(e: &Entry) -> bool {
    e.dir.is_none() && e.logical.max(e.allocated) >= MIN && e.attrs & (attr::LINK | attr::EXCLUDED) == 0
}

pub fn insert(db: &Db, snapshot: i64, rows: &[Row]) -> Result<()> {
    let mut c = db.write();
    let tx = c.transaction()?;
    {
        let mut st = tx.prepare_cached(
            "INSERT INTO file_index(snapshot_id,path,ext,cat,logical,allocated,modified,created,attrs,file_id)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        )?;
        for r in rows {
            let e = &r.entry;
            st.execute(params![
                snapshot,
                r.path,
                classify::extension(&e.name).to_lowercase(),
                e.cat,
                e.logical,
                e.allocated,
                e.modified,
                e.created,
                e.attrs,
                e.file_id as i64
            ])?;
        }
    }
    tx.commit()?;
    Ok(())
}

pub fn is_ready(db: &Db, snapshot: i64) -> Result<bool> {
    Ok(db.read()?.query_row("SELECT indexed FROM snapshots WHERE id=?1", [snapshot], |r| r.get(0))?)
}

/// Builds the index for a snapshot that has none (made by an older version, or dropped).
pub fn ensure(snap: &Snap) -> Result<()> {
    if is_ready(snap.db, snap.id)? {
        return Ok(());
    }
    // One builder at a time; a second caller finds the work done.
    static ONE: parking_lot::Mutex<()> = parking_lot::Mutex::new(());
    let _g = ONE.lock();
    if is_ready(snap.db, snap.id)? {
        return Ok(());
    }
    snap.db.write().execute("DELETE FROM file_index WHERE snapshot_id=?1", [snap.id])?;
    let mut batch = Vec::new();
    snap.walk(
        &[],
        |e, _| e.dir.as_ref().is_some_and(|d| d.max_file >= MIN),
        |p, e| {
            if wanted(e) {
                batch.push(Row { path: join(p, &e.name), entry: e.clone() });
                if batch.len() >= 2000 {
                    insert(snap.db, snap.id, &batch)?;
                    batch.clear();
                }
            }
            Ok(())
        },
    )?;
    insert(snap.db, snap.id, &batch)?;
    snap.db.write().execute("UPDATE snapshots SET indexed=1 WHERE id=?1", [snap.id])?;
    Ok(())
}

/// Keeps the index of the two newest snapshots per place; older ones are rebuilt on demand.
pub fn trim(db: &Db) -> Result<()> {
    let old: Vec<i64> = db
        .read()?
        .prepare(
            "SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY lineage ORDER BY id DESC) n
             FROM snapshots WHERE indexed=1) WHERE n>2",
        )?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in old {
        let c = db.write();
        c.execute("UPDATE snapshots SET indexed=0 WHERE id=?1", [id])?;
        c.execute("DELETE FROM file_index WHERE snapshot_id=?1", [id])?;
    }
    Ok(())
}

pub fn join(p: &[String], name: &str) -> String {
    let mut s = String::with_capacity(p.iter().map(|x| x.len() + 1).sum::<usize>() + name.len());
    for x in p {
        s.push_str(x);
        s.push('/');
    }
    s.push_str(name);
    s
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    let path: String = r.get(0)?;
    let name = path.rsplit('/').next().unwrap_or_default().to_string();
    Ok(Row {
        entry: Entry {
            name,
            dir: None,
            logical: r.get(1)?,
            allocated: r.get(2)?,
            modified: r.get(3)?,
            created: r.get(4)?,
            attrs: r.get(5)?,
            file_id: r.get::<_, i64>(6)? as u64,
            cat: r.get(7)?,
        },
        path,
    })
}
const COLS: &str = "path,logical,allocated,modified,created,attrs,file_id,cat";

impl Row {
    pub fn segments(&self) -> Vec<String> {
        self.path.split('/').map(String::from).collect()
    }
    pub fn item(&self) -> Item {
        let mut p = self.segments();
        p.pop();
        Item::new(&p, &self.entry)
    }
}

/// Every indexed file of at least `min` bytes in either measure.
pub fn all(snap: &Snap, min: u64) -> Result<Vec<Row>> {
    let c = snap.db.read()?;
    let mut st = c.prepare_cached(&format!(
        "SELECT {COLS} FROM file_index WHERE snapshot_id=?1 AND (logical>=?2 OR allocated>=?2)"
    ))?;
    let v = st.query_map(params![snap.id, min], row)?.collect::<rusqlite::Result<_>>()?;
    Ok(v)
}

/// The largest indexed files whose name contains `needle`, largest first. A first answer while the
/// complete search is still reading every folder.
pub fn named(snap: &Snap, needle: &str, metric: Metric, limit: usize) -> Result<Vec<Item>> {
    let col = if metric == Metric::Logical { "logical" } else { "allocated" };
    let needle = needle.trim().to_lowercase();
    let c = snap.db.read()?;
    let mut st =
        c.prepare_cached(&format!("SELECT {COLS} FROM file_index WHERE snapshot_id=?1 ORDER BY {col} DESC, path"))?;
    let mut rows = st.query([snap.id])?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        // Look at the text in place: most rows do not match and need no copy.
        let path = r.get_ref(0)?.as_str().unwrap_or_default();
        if crate::query::contains_fold(path.rsplit('/').next().unwrap_or_default(), &needle) {
            out.push(row(r)?.item());
            if out.len() >= limit {
                break;
            }
        }
    }
    Ok(out)
}

/// Answers a file query from the index. `complete` is false when smaller files could also match.
pub fn query(
    snap: &Snap,
    path: &[String],
    f: &FileFilter,
    sort: SortKey,
    desc: bool,
    metric: Metric,
    limit: usize,
) -> Result<FilePage> {
    let col = if metric == Metric::Logical { "logical" } else { "allocated" };
    let mut sql = String::from("snapshot_id=?");
    let mut args: Vec<Sql> = vec![snap.id.into()];
    let mut add = |s: &str, v: Vec<Sql>| {
        sql.push_str(" AND ");
        sql.push_str(s);
        args.extend(v);
    };
    if !path.is_empty() {
        // Everything between "folder/" and "folder0" ('0' follows '/') starts with "folder/".
        let base = path.join("/");
        add("path>? AND path<?", vec![format!("{base}/").into(), format!("{base}0").into()]);
    }
    if f.min_size > 0 {
        add(&format!("{col}>=?"), vec![(f.min_size.min(i64::MAX as u64) as i64).into()]);
    }
    if let Some(m) = f.max_size {
        add(&format!("{col}<=?"), vec![(m.min(i64::MAX as u64) as i64).into()]);
    }
    if let Some(t) = f.modified_before {
        add("modified>0 AND modified<?", vec![t.into()]);
    }
    if !f.categories.is_empty() {
        let q = vec!["?"; f.categories.len()].join(",");
        add(&format!("cat IN ({q})"), f.categories.iter().map(|c| Sql::from(*c as i64)).collect());
    }
    let exts: Vec<String> = f
        .extensions
        .iter()
        .map(|e| e.trim().trim_start_matches("*.").trim_start_matches('.').to_lowercase())
        .filter(|e| !e.is_empty())
        .collect();
    if !exts.is_empty() {
        let q = vec!["?"; exts.len()].join(",");
        add(&format!("ext IN ({q})"), exts.into_iter().map(Sql::from).collect());
    }
    let order = match sort {
        SortKey::Size => col,
        SortKey::Modified => "modified",
        SortKey::Name => "path",
        SortKey::Type => "ext",
    };
    let c = snap.db.read()?;
    let (n, l, a): (u64, u64, u64) = c
        .prepare_cached(&format!(
            "SELECT COUNT(*),COALESCE(SUM(logical),0),COALESCE(SUM(allocated),0) FROM file_index WHERE {sql}"
        ))?
        .query_row(params_from_iter(&args), |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    let dir = if desc { "DESC" } else { "ASC" };
    let mut st = c.prepare_cached(&format!(
        "SELECT {COLS} FROM file_index WHERE {sql} ORDER BY {order} {dir}, path LIMIT {limit}"
    ))?;
    let items = st
        .query_map(params_from_iter(&args), row)?
        .map(|r| r.map(|r| r.item()))
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(FilePage { items, matched: n, matched_logical: l, matched_allocated: a, complete: f.min_size >= MIN })
}

/// Whether the index can serve this request at all.
pub fn supports(f: &FileFilter) -> bool {
    f.name.trim().is_empty() && !f.include_dirs
}

pub fn category(r: &Row) -> Category {
    Category::from_u8(r.entry.cat)
}
