mod common;
use common::*;
use serde_json::{json, Value};
use std::fs;

fn diff(r: &Rig, a: i64, b: i64) -> Value {
    r.call("diff", json!({ "before": a, "after": b }))["diff"].clone()
}
fn names(v: &Value) -> Vec<String> {
    let mut n: Vec<String> = v
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["path"].as_array().unwrap().iter().map(|s| s.as_str().unwrap()).collect::<Vec<_>>().join("/"))
        .collect();
    n.sort();
    n
}

#[test]
fn finds_exactly_what_changed() {
    let r = Rig::new();
    r.file("docs/same.txt", &[1; 100]);
    r.file("docs/edit.txt", &[1; 100]);
    r.file("docs/gone.txt", &noise(5, 700));
    r.file("old/inner/x.bin", &noise(6, 9000));
    let mv = r.file("docs/rename-me.bin", &noise(3, 5000));
    let a = r.scan();
    std::thread::sleep(std::time::Duration::from_millis(30));
    r.file("docs/edit.txt", &[2; 40_000]);
    fs::remove_file(r.root().join("docs/gone.txt")).unwrap();
    fs::remove_dir_all(r.root().join("old")).unwrap();
    r.file("fresh/new.bin", &noise(9, 70_000));
    fs::rename(&mv, r.root().join("fresh/renamed.bin")).unwrap();
    let b = r.scan();
    let d = diff(&r, a, b);
    assert_eq!(names(&d["addedFiles"]), ["fresh/new.bin"]);
    assert_eq!(names(&d["removedFiles"]), ["docs/gone.txt", "old/inner/x.bin"]);
    assert_eq!(names(&d["modifiedFiles"]), ["docs/edit.txt"]);
    assert_eq!(names(&d["movedFiles"]), ["fresh/renamed.bin"]);
    assert_eq!(d["movedFiles"][0]["from"], json!(["docs", "rename-me.bin"]));
    assert_eq!(names(&d["newFolders"]), ["fresh"]);
    assert_eq!(names(&d["removedFolders"]), ["old", "old/inner"]);
    assert_eq!(d["unknown"]["count"], 0);
    // Per-folder growth equals the difference between the two snapshots.
    let size = |id, k: &str| r.info(id)[k].as_u64().unwrap() as i64;
    let level = r.call("diffLevel", json!({ "before": a, "after": b, "path": [] }));
    for (k, x, y) in [("logical", "beforeLogical", "afterLogical"), ("allocated", "beforeAllocated", "afterAllocated")]
    {
        let sum: i64 = level.as_array().unwrap().iter().map(|c| c[y].as_i64().unwrap() - c[x].as_i64().unwrap()).sum();
        assert_eq!(sum, size(b, k) - size(a, k));
    }
    assert_eq!(d["driver"]["path"], json!(["fresh"]));
}

#[test]
fn an_unchanged_folder_has_no_differences_and_costs_nothing() {
    let r = Rig::new();
    for i in 0..200 {
        r.file(&format!("d{}/f{i}", i % 20), &[1; 50]);
    }
    // Flush the Windows fixture before comparing metadata from two scans.
    #[cfg(windows)]
    for i in 0..200 {
        let path = r.root().join(format!("d{}/f{i}", i % 20));
        std::fs::OpenOptions::new().write(true).open(path).unwrap().sync_all().unwrap();
    }
    let a = r.scan();
    let blocks = || {
        let c = rusqlite::Connection::open(r.data.join("diskverse.db")).unwrap();
        c.query_row("SELECT COUNT(*) FROM blocks", [], |r| r.get::<_, i64>(0)).unwrap()
    };
    let n = blocks();
    let b = r.scan();
    assert_eq!(blocks(), n, "identical folders are stored once");
    let d = diff(&r, a, b);
    for k in ["added", "removed", "modified", "moved", "unknown"] {
        assert_eq!(d[k]["count"], 0, "{k}");
    }
    r.file("d3/extra", b"!");
    r.scan();
    assert_eq!(blocks(), n + 2, "only the changed folder and its parent are new");
}

#[test]
fn unreadable_or_excluded_places_are_never_reported_as_deleted() {
    let r = Rig::new();
    r.file("private/a.bin", &[1; 8000]);
    r.file("b.bin", &[1; 10]);
    let a = r.scan();
    // Exclusion exercises the same "not read" path as a permission failure, also as root.
    r.settings(json!({ "excludedPaths": [r.root().join("private").to_string_lossy()] }));
    let b = r.scan();
    let d = diff(&r, a, b);
    assert_eq!((d["removed"]["count"].as_u64(), d["dirsRemoved"].as_u64()), (Some(0), Some(0)));
    assert_eq!(d["unknown"]["count"], 1);
    assert_eq!(names(&d["unknownPlaces"]), ["private"]);
    // And reading it again later is not "new" either.
    r.settings(json!({ "excludedPaths": [] }));
    let c = r.scan();
    let d = diff(&r, b, c);
    assert_eq!((d["added"]["count"].as_u64(), d["unknown"]["count"].as_u64()), (Some(0), Some(1)));
    assert_eq!(diff(&r, a, c)["unknown"]["count"], 0);
}

#[test]
#[cfg(unix)]
fn permission_loss_is_not_deletion() {
    use std::os::unix::fs::PermissionsExt;
    let r = Rig::new();
    r.file("p/inner/a.bin", &[1; 8000]);
    let a = r.scan();
    let p = r.root().join("p");
    fs::set_permissions(&p, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::read_dir(&p).is_ok() {
        assert!(std::env::var_os("CI").is_none(), "CI must run as a normal user");
        eprintln!("SKIPPED: running as root");
        return;
    }
    let b = r.scan();
    fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
    let d = diff(&r, a, b);
    assert_eq!((d["removed"]["count"].as_u64(), d["unknown"]["count"].as_u64()), (Some(0), Some(1)));
}

#[test]
fn history_survives_restart_and_deletion_of_the_originals() {
    let r = Rig::new();
    r.file("a/b/c.txt", &[1; 321]);
    let id = r.scan();
    fs::remove_dir_all(r.root().join("a")).unwrap();
    let r = r.restart();
    assert_eq!(r.child(id, &["a", "b"], "c.txt")["logical"], 321);
    let i = r.call("inspect", json!({ "snapshot": id, "path": ["a", "b", "c.txt"] }));
    assert_eq!(i["liveState"], "missing");
    let e = r.try_call("reveal", json!({ "snapshot": id, "path": ["a"] })).unwrap_err();
    assert_eq!(e["code"], "notFound");
}

#[test]
fn unrelated_places_cannot_be_compared() {
    let r = Rig::new();
    r.file("x/a", b"1");
    r.file("y/a", b"1");
    let a = r.scan_result(&r.root().join("x")).snapshot.unwrap();
    let b = r.scan_result(&r.root().join("y")).snapshot.unwrap();
    assert_eq!(r.try_call("diff", json!({ "before": a, "after": b })).unwrap_err()["code"], "refused");
}

#[test]
fn deleting_one_snapshot_keeps_the_others_intact() {
    let r = Rig::new();
    r.file("a/1", &[1; 100]);
    let a = r.scan();
    r.file("b/2", &[1; 200]);
    let b = r.scan();
    r.file("b/2", &[1; 300]);
    let c = r.scan();
    r.call("snapshotDelete", json!({ "id": b }));
    assert!(r.try_call("children", json!({ "snapshot": b, "path": [], "limit": 9 })).is_err());
    assert_eq!(r.child(a, &["a"], "1")["logical"], 100);
    assert_eq!(r.child(c, &["b"], "2")["logical"], 300);
    assert_eq!(diff(&r, a, c)["added"]["count"], 1);
    assert_eq!(r.call("storage", Value::Null)["healthy"], true);
}

#[test]
fn exports_every_entry() {
    let r = Rig::new();
    r.file("a/=evil.csv", b"1");
    r.file("a/b.txt", b"22");
    let id = r.scan();
    let csv = r.tmp.path().join("out.csv");
    assert_eq!(r.call("snapshotExport", json!({ "id": id, "target": csv }))["rows"], 3);
    let t = fs::read_to_string(&csv).unwrap();
    assert_eq!(t.lines().count(), 4);
    assert!(t.contains("\"a/b.txt\",file,Documents,2,"));
    let jl = r.tmp.path().join("out.jsonl");
    r.call("snapshotExport", json!({ "id": id, "target": jl }));
    let t = fs::read_to_string(&jl).unwrap();
    assert_eq!(t.lines().filter(|l| serde_json::from_str::<Value>(l).is_ok()).count(), 4);
    for bad in ["relative.csv", "/tmp/x.exe"] {
        assert!(r.try_call("snapshotExport", json!({ "id": id, "target": bad })).is_err());
    }
}

#[test]
fn erasing_history_removes_everything() {
    let r = Rig::new();
    r.file("very-private-name.txt", b"1");
    r.scan();
    r.call("eraseHistory", Value::Null);
    assert_eq!(r.call("snapshots", Value::Null), json!([]));
    let raw = fs::read(r.data.join("diskverse.db")).unwrap();
    assert!(!raw.windows(17).any(|w| w == b"very-private-name"), "names must not linger in the file");
}

#[test]
fn insights_quote_real_numbers() {
    let r = Rig::new();
    r.file("Videos/a.mp4", &noise(1, 900_000));
    r.file("Docs/a.pdf", &noise(2, 100_000));
    let id = r.scan();
    let v = r.call("insights", json!({ "snapshot": id }));
    let top = v.as_array().unwrap().iter().find(|i| i["id"] == "topFolder").unwrap();
    let share =
        r.child(id, &[], "Videos")["allocated"].as_f64().unwrap() * 100.0 / r.info(id)["allocated"].as_f64().unwrap();
    assert_eq!(top["title"], format!("Videos holds {share:.0}% of the scanned storage"));
    assert!(v.as_array().unwrap().iter().all(|i| i["id"] != "duplicates"), "no claim without a duplicate search");
}
