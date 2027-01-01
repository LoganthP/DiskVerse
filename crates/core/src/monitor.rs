//! Opt-in folder monitoring.
//!
//! Native watchers only count changes; they never produce measurements. When changes have
//! accumulated and the reconciliation interval has passed, a normal scan is started, which also
//! corrects any event the operating system dropped.

use crate::{db::Db, util, Error, Result};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use rusqlite::params;
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicI64, AtomicU64, Ordering::*},
        Arc,
    },
};

#[derive(Default)]
struct Counter {
    changes: AtomicU64,
    last: AtomicI64,
}

struct Active {
    _watcher: RecommendedWatcher,
    counter: Arc<Counter>,
}

#[derive(Default)]
pub struct Monitors {
    active: Mutex<HashMap<String, std::result::Result<Active, String>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorView {
    pub path: String,
    pub added: i64,
    pub changes: u64,
    pub last_change: Option<i64>,
    pub last_reconcile: Option<i64>,
    /// Why the native watcher is not running, if it is not.
    pub problem: Option<String>,
}

fn watch(path: &Path, ignore: PathBuf) -> std::result::Result<Active, String> {
    let counter = Arc::new(Counter::default());
    let c = counter.clone();
    let mut w = notify::recommended_watcher(move |r: notify::Result<notify::Event>| {
        let relevant = match &r {
            // DiskVerse writing its own history must not look like activity.
            Ok(e) => !e.kind.is_access() && !e.paths.iter().all(|p| !e.paths.is_empty() && p.starts_with(&ignore)),
            // Overflow or a lost watch: something happened, details unknown.
            Err(_) => true,
        };
        if relevant {
            c.changes.fetch_add(1, Relaxed);
            c.last.store(util::now_ms(), Relaxed);
        }
    })
    .map_err(|e| e.to_string())?;
    w.watch(path, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    Ok(Active { _watcher: w, counter })
}

impl Monitors {
    pub fn start_all(&self, db: &Db, data_dir: &Path) -> Result<()> {
        for m in self.list(db)? {
            let a = watch(Path::new(&m.path), data_dir.into());
            self.active.lock().insert(m.path, a);
        }
        Ok(())
    }

    pub fn add(&self, db: &Db, path: &Path, data_dir: &Path) -> Result<()> {
        if !path.is_dir() {
            return Err(Error::Invalid("Only existing folders can be monitored.".into()));
        }
        let key = platform_key(path);
        let a = watch(path, data_dir.into());
        if let Err(e) = &a {
            return Err(Error::Invalid(format!("This folder cannot be monitored: {e}")));
        }
        db.write().execute(
            "INSERT OR IGNORE INTO monitors(path,added,last_reconcile) VALUES (?1,?2,?2)",
            params![key, util::now_ms()],
        )?;
        self.active.lock().insert(key, a);
        Ok(())
    }

    pub fn remove(&self, db: &Db, path: &str) -> Result<()> {
        self.active.lock().remove(path);
        db.write().execute("DELETE FROM monitors WHERE path=?1", [path])?;
        Ok(())
    }

    /// Persists the in-memory counters.
    pub fn flush(&self, db: &Db) -> Result<()> {
        for (p, a) in self.active.lock().iter() {
            let Ok(a) = a else { continue };
            let n = a.counter.changes.swap(0, Relaxed);
            if n > 0 {
                db.write().execute(
                    "UPDATE monitors SET changes=changes+?2,last_change=?3 WHERE path=?1",
                    params![p, n, a.counter.last.load(Relaxed)],
                )?;
            }
        }
        Ok(())
    }

    pub fn list(&self, db: &Db) -> Result<Vec<MonitorView>> {
        self.flush(db)?;
        let c = db.read()?;
        let mut st = c.prepare("SELECT path,added,changes,last_change,last_reconcile FROM monitors ORDER BY path")?;
        let active = self.active.lock();
        let v = st.query_map([], |r| {
            let path: String = r.get(0)?;
            Ok(MonitorView {
                problem: active.get(&path).and_then(|a| a.as_ref().err().cloned()),
                path,
                added: r.get(1)?,
                changes: r.get(2)?,
                last_change: r.get(3)?,
                last_reconcile: r.get(4)?,
            })
        })?;
        Ok(v.collect::<rusqlite::Result<_>>()?)
    }

    /// Folders whose reconciliation scan is due.
    pub fn due(&self, db: &Db, hours: u32) -> Result<Vec<PathBuf>> {
        let now = util::now_ms();
        let wait = hours as i64 * 3_600_000;
        // Without recorded changes a folder is still verified once a week.
        Ok(self
            .list(db)?
            .into_iter()
            .filter(|m| {
                let since = now - m.last_reconcile.unwrap_or(m.added);
                (m.changes > 0 && since >= wait) || since >= wait.max(7 * util::DAY_MS)
            })
            .map(|m| PathBuf::from(m.path))
            .collect())
    }

    pub fn reconciled(&self, db: &Db, path: &str) -> Result<()> {
        self.flush(db)?;
        db.write()
            .execute("UPDATE monitors SET changes=0,last_reconcile=?2 WHERE path=?1", params![path, util::now_ms()])?;
        Ok(())
    }
}

pub fn platform_key(p: &Path) -> String {
    crate::platform::simplify(p).to_string_lossy().into_owned()
}
