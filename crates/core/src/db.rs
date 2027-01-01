//! SQLite storage: schema, migrations, connection pool and the block store.

use crate::{
    model::{DirBlock, Hash},
    util, Error, Result,
};
use parking_lot::{Mutex, MutexGuard};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    time::Duration,
};

/// Applied in order; `user_version` records how many have run. Never edit a released entry.
const MIGRATIONS: &[&str] = &[
    // 1: snapshots, content-addressed folders, duplicates, preferences
    r#"
    CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    CREATE TABLE snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lineage TEXT NOT NULL,
        root TEXT NOT NULL,
        volume TEXT NOT NULL,
        status TEXT NOT NULL,
        started INTEGER NOT NULL,
        finished INTEGER,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        root_hash BLOB,
        logical INTEGER NOT NULL DEFAULT 0,
        allocated INTEGER NOT NULL DEFAULT 0,
        hardlink_shared INTEGER NOT NULL DEFAULT 0,
        files INTEGER NOT NULL DEFAULT 0,
        dirs INTEGER NOT NULL DEFAULT 0,
        links INTEGER NOT NULL DEFAULT 0,
        unread INTEGER NOT NULL DEFAULT 0,
        os_used INTEGER,
        cats TEXT NOT NULL DEFAULT '[]',
        largest TEXT NOT NULL DEFAULT '[]',
        issue_counts TEXT NOT NULL DEFAULT '{}',
        stale INTEGER NOT NULL DEFAULT 0,
        error TEXT
    );
    CREATE INDEX snapshots_lineage ON snapshots(lineage, started);
    CREATE TABLE blocks (id INTEGER PRIMARY KEY, hash BLOB NOT NULL UNIQUE, data BLOB NOT NULL);
    CREATE TABLE issues (
        id INTEGER PRIMARY KEY,
        snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, path TEXT NOT NULL, message TEXT NOT NULL
    );
    CREATE INDEX issues_snapshot ON issues(snapshot_id, kind);
    CREATE TABLE dup_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        scope TEXT NOT NULL, options TEXT NOT NULL,
        started INTEGER NOT NULL, finished INTEGER, status TEXT NOT NULL,
        stats TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX dup_runs_snapshot ON dup_runs(snapshot_id);
    CREATE TABLE dup_groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL REFERENCES dup_runs(id) ON DELETE CASCADE,
        size INTEGER NOT NULL, hash BLOB NOT NULL
    );
    CREATE INDEX dup_groups_run ON dup_groups(run_id, size);
    CREATE TABLE dup_files (
        id INTEGER PRIMARY KEY,
        group_id INTEGER NOT NULL REFERENCES dup_groups(id) ON DELETE CASCADE,
        path TEXT NOT NULL, allocated INTEGER NOT NULL, modified INTEGER NOT NULL,
        file_id INTEGER NOT NULL, trashed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX dup_files_group ON dup_files(group_id);
    CREATE INDEX dup_files_path ON dup_files(path);
    CREATE TABLE activity (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL,
        snapshot_id INTEGER);
    "#,
    // 2: Smart Cleanup Planner and folder monitoring
    r#"
    CREATE TABLE cleanup_queue (
        id INTEGER PRIMARY KEY,
        snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        path TEXT NOT NULL, logical INTEGER NOT NULL, allocated INTEGER NOT NULL,
        modified INTEGER NOT NULL, file_id INTEGER NOT NULL,
        cat INTEGER NOT NULL, source TEXT NOT NULL, added INTEGER NOT NULL,
        UNIQUE(snapshot_id, path)
    );
    CREATE TABLE cleanup_ops (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        snapshot_id INTEGER, root TEXT NOT NULL,
        started INTEGER NOT NULL, finished INTEGER, status TEXT NOT NULL,
        selected INTEGER NOT NULL, moved INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0,
        logical INTEGER NOT NULL DEFAULT 0, allocated INTEGER NOT NULL DEFAULT 0,
        free_before INTEGER, free_after INTEGER
    );
    CREATE TABLE cleanup_items (
        id INTEGER PRIMARY KEY,
        op_id INTEGER NOT NULL REFERENCES cleanup_ops(id) ON DELETE CASCADE,
        path TEXT NOT NULL, logical INTEGER NOT NULL, allocated INTEGER NOT NULL,
        status TEXT NOT NULL, error TEXT
    );
    CREATE INDEX cleanup_items_op ON cleanup_items(op_id);
    CREATE TABLE monitors (
        path TEXT PRIMARY KEY, added INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
        changes INTEGER NOT NULL DEFAULT 0, last_change INTEGER, last_reconcile INTEGER
    ) WITHOUT ROWID;
    "#,
    // 3: relational index of larger files, and lookups by content hash and identity
    r#"
    ALTER TABLE snapshots ADD COLUMN indexed INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE file_index (
        id INTEGER PRIMARY KEY,
        snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
        path TEXT NOT NULL, ext TEXT NOT NULL, cat INTEGER NOT NULL,
        logical INTEGER NOT NULL, allocated INTEGER NOT NULL,
        modified INTEGER NOT NULL, created INTEGER NOT NULL,
        attrs INTEGER NOT NULL, file_id INTEGER NOT NULL
    );
    CREATE INDEX file_index_allocated ON file_index(snapshot_id, allocated);
    CREATE INDEX file_index_logical ON file_index(snapshot_id, logical);
    CREATE INDEX file_index_path ON file_index(snapshot_id, path);
    CREATE INDEX file_index_ext ON file_index(snapshot_id, ext, allocated);
    CREATE INDEX file_index_cat ON file_index(snapshot_id, cat, allocated);
    CREATE INDEX file_index_modified ON file_index(snapshot_id, modified);
    CREATE INDEX dup_groups_hash ON dup_groups(hash);
    CREATE INDEX dup_files_identity ON dup_files(file_id);
    "#,
    // 4: whole folders in review and history; the picture of a scan after a cleanup
    r#"
    ALTER TABLE snapshots ADD COLUMN view_hash BLOB;
    ALTER TABLE snapshots ADD COLUMN view TEXT;
    ALTER TABLE cleanup_queue ADD COLUMN is_dir INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cleanup_queue ADD COLUMN files INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE cleanup_queue ADD COLUMN dirs INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cleanup_queue ADD COLUMN digest BLOB;
    ALTER TABLE cleanup_ops ADD COLUMN applied INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cleanup_items ADD COLUMN is_dir INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cleanup_items ADD COLUMN files INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE cleanup_items ADD COLUMN dirs INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cleanup_items ADD COLUMN freed INTEGER NOT NULL DEFAULT 0;
    UPDATE cleanup_items SET freed=allocated;
    UPDATE snapshots SET stale=0;
    "#,
];

pub struct Db {
    path: PathBuf,
    writer: Mutex<Connection>,
    readers: Mutex<Vec<Connection>>,
    pruning: Mutex<()>,
}

pub struct Reader<'a> {
    db: &'a Db,
    conn: Option<Connection>,
}
impl std::ops::Deref for Reader<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        self.conn.as_ref().expect("held until drop")
    }
}
impl Drop for Reader<'_> {
    fn drop(&mut self) {
        let mut pool = self.db.readers.lock();
        if pool.len() < 6 {
            pool.extend(self.conn.take());
        }
    }
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        Self::open_at(path, MIGRATIONS.len())
    }

    fn open_at(path: &Path, version: usize) -> Result<Self> {
        let mut c = Connection::open(path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // Paths are sensitive: only this user may read the history.
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        }
        c.busy_timeout(Duration::from_secs(20))?;
        c.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
        c.pragma_update(None, "journal_mode", "WAL")?;
        c.pragma_update(None, "synchronous", "NORMAL")?;
        c.pragma_update(None, "foreign_keys", "ON")?;
        c.pragma_update(None, "cache_size", -16_000)?;
        migrate(&mut c, version)?;
        Ok(Db { path: path.into(), writer: Mutex::new(c), readers: Mutex::default(), pruning: Mutex::default() })
    }

    pub fn write(&self) -> MutexGuard<'_, Connection> {
        self.writer.lock()
    }

    pub fn read(&self) -> Result<Reader<'_>> {
        let pooled = self.readers.lock().pop();
        let conn = match pooled {
            Some(c) => c,
            None => {
                let c = Connection::open_with_flags(
                    &self.path,
                    OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
                )?;
                c.busy_timeout(Duration::from_secs(20))?;
                c.pragma_update(None, "cache_size", -8_000)?;
                c
            }
        };
        Ok(Reader { db: self, conn: Some(conn) })
    }

    pub fn get_kv<T: serde::de::DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let raw: Option<String> =
            self.read()?.query_row("SELECT value FROM kv WHERE key=?1", [key], |r| r.get(0)).optional()?;
        raw.map(|s| serde_json::from_str(&s).map_err(|e| Error::Corrupt(e.to_string()))).transpose()
    }

    pub fn set_kv<T: serde::Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let s = serde_json::to_string(value).map_err(|e| Error::Invalid(e.to_string()))?;
        self.write().execute("INSERT OR REPLACE INTO kv(key,value) VALUES (?1,?2)", params![key, s])?;
        Ok(())
    }

    pub fn log(&self, kind: &str, message: &str, snapshot: Option<i64>) -> Result<()> {
        let c = self.write();
        c.execute(
            "INSERT INTO activity(at,kind,message,snapshot_id) VALUES (?1,?2,?3,?4)",
            params![util::now_ms(), kind, message, snapshot],
        )?;
        c.execute("DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - 200", [])?;
        Ok(())
    }

    /// Holds back the removal of unreferenced blocks while new ones are being linked.
    pub fn pruning(&self) -> MutexGuard<'_, ()> {
        self.pruning.lock()
    }

    /// Writes a batch of folder blocks in one transaction; known blocks are left untouched.
    pub fn put_blocks(&self, batch: &[(Hash, Vec<u8>)]) -> Result<()> {
        let mut c = self.write();
        let tx = c.transaction()?;
        {
            let mut st = tx.prepare_cached("INSERT OR IGNORE INTO blocks(hash,data) VALUES (?1,?2)")?;
            for (h, d) in batch {
                st.execute(params![&h[..], d])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn load_block(conn: &Connection, hash: &Hash) -> Result<DirBlock> {
        let data: Option<Vec<u8>> = conn
            .prepare_cached("SELECT data FROM blocks WHERE hash=?1")?
            .query_row([&hash[..]], |r| r.get(0))
            .optional()?;
        DirBlock::decode(hash, &data.ok_or_else(|| Error::Corrupt("a stored folder is missing".into()))?)
    }

    /// Removes blocks no remaining snapshot refers to. Must not run while a scan is writing.
    pub fn collect_garbage(&self) -> Result<u64> {
        let _quiet = self.pruning();
        let r = self.read()?;
        let mut live: HashSet<Hash> = HashSet::new();
        let mut stack: Vec<Hash> = r
            .prepare("SELECT root_hash FROM snapshots WHERE root_hash IS NOT NULL UNION SELECT view_hash FROM snapshots WHERE view_hash IS NOT NULL")?
            .query_map([], |r| r.get::<_, Hash>(0))?
            .collect::<rusqlite::Result<_>>()?;
        while let Some(h) = stack.pop() {
            if live.insert(h) {
                let b = Db::load_block(&r, &h)?;
                stack.extend(b.entries.iter().filter_map(|e| e.dir.as_ref()?.hash).filter(|h| !live.contains(h)));
            }
        }
        let dead: Vec<i64> = r
            .prepare("SELECT id, hash FROM blocks")?
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Hash>(1)?)))?
            .filter_map(|x| x.ok().filter(|(_, h)| !live.contains(h)).map(|(id, _)| id))
            .collect();
        drop(r);
        for chunk in dead.chunks(2000) {
            let mut c = self.write();
            let tx = c.transaction()?;
            {
                let mut st = tx.prepare_cached("DELETE FROM blocks WHERE id=?1")?;
                for id in chunk {
                    st.execute([id])?;
                }
            }
            tx.commit()?;
        }
        if !dead.is_empty() {
            let c = self.write();
            let mut st = c.prepare("PRAGMA incremental_vacuum")?;
            let mut rows = st.query([])?;
            while rows.next()?.is_some() {}
        }
        Ok(dead.len() as u64)
    }

    pub fn file_size(&self) -> u64 {
        let wal = PathBuf::from(format!("{}-wal", self.path.display()));
        [self.path.clone(), wal].iter().filter_map(|p| p.metadata().ok()).map(|m| m.len()).sum()
    }

    pub fn integrity_ok(&self) -> Result<bool> {
        Ok(self.read()?.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? == "ok")
    }
}

fn migrate(c: &mut Connection, target: usize) -> Result<()> {
    let have: i64 = c.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if have as usize > MIGRATIONS.len() {
        return Err(Error::Invalid("This history was created by a newer version of DiskVerse.".into()));
    }
    for (i, sql) in MIGRATIONS.iter().enumerate().take(target).skip(have as usize) {
        let tx = c.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", i as i64 + 1)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_an_older_database_in_place() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("t.db");
        {
            let old = Db::open_at(&p, 1).unwrap();
            old.set_kv("k", &"kept").unwrap();
            assert!(old.read().unwrap().prepare("SELECT * FROM cleanup_ops").is_err());
        }
        let db = Db::open(&p).unwrap();
        assert_eq!(db.get_kv::<String>("k").unwrap().as_deref(), Some("kept"));
        assert!(db.read().unwrap().prepare("SELECT * FROM cleanup_ops").is_ok());
        assert!(db.integrity_ok().unwrap());
    }

    #[test]
    fn refuses_a_newer_database() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("t.db");
        Connection::open(&p).unwrap().pragma_update(None, "user_version", 99).unwrap();
        assert!(Db::open(&p).is_err());
    }

    #[test]
    #[cfg(unix)]
    fn history_is_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("t.db");
        Db::open(&p).unwrap();
        assert_eq!(p.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    }
}
