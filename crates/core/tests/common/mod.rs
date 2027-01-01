#![allow(dead_code)]
use diskverse_core::{api::*, Engine};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};

pub struct Rig {
    pub engine: Arc<Engine>,
    pub events: Mutex<mpsc::Receiver<Event>>,
    pub tmp: tempfile::TempDir,
    pub data: PathBuf,
}

/// Real files, a real database and the same request interface the app uses.
impl Rig {
    pub fn new() -> Rig {
        let tmp = tempfile::Builder::new().prefix("dv-").tempdir().unwrap();
        fs::create_dir(tmp.path().join("files")).unwrap();
        let data = tmp.path().join("appdata");
        let (engine, events) = open(&data);
        Rig { engine, events: Mutex::new(events), tmp, data }
    }
    pub fn restart(self) -> Rig {
        let Rig { engine, tmp, data, events } = self;
        drop(events);
        drop(engine);
        let (engine, events) = open(&data);
        Rig { engine, events: Mutex::new(events), tmp, data }
    }
    pub fn root(&self) -> PathBuf {
        diskverse_core::platform::simplify(&self.tmp.path().join("files").canonicalize().unwrap())
    }
    pub fn file(&self, rel: &str, bytes: &[u8]) -> PathBuf {
        let p = self.root().join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        p
    }
    pub fn try_call(&self, cmd: &str, args: Value) -> Result<Value, Value> {
        let r: Request =
            serde_json::from_value(json!({ "cmd": cmd, "args": args })).unwrap_or_else(|e| panic!("{cmd}: {e}"));
        self.engine.handle(r).map_err(|e| serde_json::to_value(e).unwrap())
    }
    pub fn call(&self, cmd: &str, args: Value) -> Value {
        self.try_call(cmd, args).unwrap_or_else(|e| panic!("{cmd} failed: {e}"))
    }
    pub fn settings(&self, change: Value) {
        let mut s = serde_json::to_value(self.engine.settings()).unwrap();
        for (k, v) in change.as_object().unwrap() {
            assert!(!s[k].is_null(), "unknown setting {k}");
            s[k] = v.clone();
        }
        self.call("setSettings", json!({ "settings": s }));
    }
    pub fn scan_result(&self, root: &Path) -> ScanFinished {
        self.engine.start_scan(&[root.to_string_lossy().into_owned()]).unwrap();
        self.wait(|e| if let Event::ScanFinished(f) = e { Some(f) } else { None })
    }
    pub fn scan(&self) -> i64 {
        let f = self.scan_result(&self.root());
        f.snapshot.unwrap_or_else(|| panic!("{f:?}"))
    }
    pub fn wait<T>(&self, mut pick: impl FnMut(Event) -> Option<T>) -> T {
        let rx = self.events.lock().unwrap();
        loop {
            let e = rx.recv_timeout(Duration::from_secs(60)).expect("timed out waiting for the engine");
            if let Some(t) = pick(e) {
                return t;
            }
        }
    }
    /// Runs SQL against the engine's database, for states no test can create on a real disk
    /// (such as a file that has been on it for years).
    pub fn sql(&self, q: &str) -> i64 {
        let db = fs::read_dir(&self.data)
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| p.extension().is_some_and(|x| x == "db"));
        let c = rusqlite::Connection::open(db.expect("a database file")).unwrap();
        if q.starts_with("SELECT") {
            return c.query_row(q, [], |r| r.get(0)).unwrap();
        }
        c.execute(q, []).unwrap() as i64
    }
    pub fn info(&self, id: i64) -> Value {
        let all = self.call("snapshots", Value::Null);
        all.as_array().unwrap().iter().find(|s| s["id"] == id).unwrap().clone()
    }
    pub fn children(&self, id: i64, path: &[&str]) -> Vec<Value> {
        let v = self.call("children", json!({ "snapshot": id, "path": path, "limit": 1000, "sort": "name" }));
        v["items"].as_array().unwrap().clone()
    }
    pub fn child(&self, id: i64, path: &[&str], name: &str) -> Value {
        self.children(id, path).into_iter().find(|c| c["name"] == name).unwrap_or_else(|| panic!("{name} missing"))
    }
    pub fn duplicates(&self, id: i64, min: u64) -> Value {
        self.call("duplicatesStart", json!({ "snapshot": id, "path": [], "options": { "minSize": min } }));
        let f = self.wait(|e| if let Event::DuplicatesFinished(f) = e { Some(f) } else { None });
        assert_eq!(f.status, "done", "{f:?}");
        self.call("duplicates", json!({ "snapshot": id }))
    }
}

fn open(data: &Path) -> (Arc<Engine>, mpsc::Receiver<Event>) {
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let engine = Engine::open(data, move |e| {
        let _ = tx.lock().unwrap().send(e);
    })
    .unwrap();
    (engine, rx)
}

/// Deterministic but incompressible content.
pub fn noise(seed: u64, len: usize) -> Vec<u8> {
    let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    (0..len)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x as u8
        })
        .collect()
}

pub fn age(p: &Path, days: i64) {
    let t = std::time::SystemTime::now() - Duration::from_secs(days as u64 * 86_400);
    let f = fs::File::options().write(true).open(p).unwrap();
    f.set_times(fs::FileTimes::new().set_modified(t)).unwrap();
}
