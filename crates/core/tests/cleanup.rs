mod common;
use common::*;
use diskverse_core::cleanup::is_in_trash;
use serde_json::{json, Value};
use std::fs;
#[cfg(unix)]
use std::path::Path;

/// Points the freedesktop trash at a throw-away folder. Windows tests use the real Recycle Bin.
fn isolate() {
    #[cfg(target_os = "linux")]
    {
        use std::sync::OnceLock;
        static HOME: OnceLock<tempfile::TempDir> = OnceLock::new();
        let d = HOME.get_or_init(|| tempfile::tempdir().unwrap());
        std::env::set_var("HOME", d.path());
        std::env::set_var("XDG_DATA_HOME", d.path().join("share"));
    }
}

fn rig() -> Rig {
    isolate();
    Rig::new()
}
fn prepare(r: &Rig, id: i64, paths: Value) -> Value {
    r.call("cleanupPrepare", json!({ "snapshot": id, "paths": paths }))
}
fn run(r: &Rig, plan: &Value) -> Value {
    r.call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true }))
}

#[test]
fn duplicates_are_verified_by_content() {
    let r = rig();
    let data = noise(1, 300_000);
    r.file("a/photo.jpg", &data);
    r.file("b/other name.bin", &data);
    r.file("c/copy.jpg", &data);
    // Same size and identical first and last 64 KiB, one byte different in the middle.
    let mut near = data.clone();
    near[150_000] ^= 1;
    r.file("d/near.jpg", &near);
    // Same name, different content.
    r.file("e/photo.jpg", &noise(2, 300_000));
    r.file("tiny1", b"abc");
    r.file("tiny2", b"abc");
    let id = r.scan();
    let d = r.duplicates(id, 1000);
    let g = d["groups"].as_array().unwrap();
    assert_eq!(g.len(), 1);
    let mut f: Vec<String> =
        g[0]["files"].as_array().unwrap().iter().map(|f| f["path"][0].as_str().unwrap().into()).collect();
    f.sort();
    assert_eq!(f, ["a", "b", "c"]);
    let alloc = r.child(id, &["a"], "photo.jpg")["allocated"].as_u64().unwrap();
    assert_eq!(g[0]["reclaimable"].as_u64().unwrap(), 2 * alloc);
    assert_eq!(r.duplicates(id, 1)["groups"].as_array().unwrap().len(), 2);
}

#[test]
fn hard_links_are_not_duplicates() {
    let r = rig();
    let a = r.file("a.bin", &noise(1, 50_000));
    fs::hard_link(&a, r.root().join("b.bin")).unwrap();
    let id = r.scan();
    let d = r.duplicates(id, 1);
    assert_eq!(d["groups"], json!([]));
}

#[test]
fn files_edited_after_the_scan_are_not_reported() {
    let r = rig();
    r.file("a.bin", &noise(1, 50_000));
    let b = r.file("b.bin", &noise(1, 50_000));
    let id = r.scan();
    std::thread::sleep(std::time::Duration::from_millis(30));
    fs::write(&b, noise(3, 50_000)).unwrap();
    assert_eq!(r.duplicates(id, 1)["groups"], json!([]));
}

#[test]
fn approved_files_go_to_the_trash_and_history_persists() {
    let r = rig();
    let p = r.file("big/old.iso", &noise(1, 200_000));
    r.file("keep.txt", b"keep");
    let id = r.scan();
    r.call("queueAdd", json!({ "snapshot": id, "paths": [["big", "old.iso"]], "source": "manual" }));
    let plan = prepare(&r, id, json!([["big", "old.iso"]]));
    assert_eq!((plan["ready"].as_u64(), plan["logical"].as_u64()), (Some(1), Some(200_000)));
    assert!(p.exists(), "preparing must not touch anything");
    let rep = run(&r, &plan);
    if rep["moved"] != 1 && cfg!(windows) && std::env::var_os("DV_NO_RECYCLE_BIN").is_some() {
        // Wine has no recycle-only transfer: the file must then still be there.
        assert!(p.exists());
        eprintln!("SKIPPED: no Recycle Bin here; file correctly preserved: {}", rep["items"][0]["error"]);
        return;
    }
    assert_eq!((rep["moved"].as_u64(), rep["failed"].as_u64()), (Some(1), Some(0)), "{rep}");
    assert!(!p.exists() && r.root().join("keep.txt").exists());
    assert_ne!(is_in_trash(&p), Some(false), "the file must be recoverable");
    assert_eq!(r.info(id)["stale"], 1);
    assert_eq!(r.call("queue", json!({ "snapshot": id })), json!([]));
    let r = r.restart();
    let h = r.call("cleanupHistory", Value::Null);
    assert_eq!(
        (h[0]["status"].as_str(), h[0]["moved"].as_u64(), h[0]["logical"].as_u64()),
        (Some("done"), Some(1), Some(200_000))
    );
    let items = r.call("cleanupItems", json!({ "op": h[0]["id"] }));
    assert_eq!(items[0]["path"], json!(["big", "old.iso"]));
}

#[test]
fn a_plan_is_single_use_and_unknown_tokens_are_refused() {
    let r = rig();
    r.file("a", b"1");
    let id = r.scan();
    let plan = prepare(&r, id, json!([["a"]]));
    let bad = json!({ "token": "guess", "acknowledgeCaution": true });
    assert_eq!(r.try_call("cleanupExecute", bad).unwrap_err()["code"], "refused");
    run(&r, &plan);
    assert!(r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true })).is_err());
}

#[test]
fn changed_and_missing_files_are_blocked_until_reviewed_again() {
    let r = rig();
    let a = r.file("a.bin", &noise(1, 5000));
    let b = r.file("b.bin", &noise(2, 5000));
    let id = r.scan();
    let paths = json!([["a.bin"], ["b.bin"]]);
    r.call("queueAdd", json!({ "snapshot": id, "paths": paths, "source": "manual" }));
    std::thread::sleep(std::time::Duration::from_millis(30));
    fs::write(&a, b"precious new work").unwrap();
    fs::remove_file(&b).unwrap();
    let plan = prepare(&r, id, paths.clone());
    assert_eq!(
        (plan["items"][0]["state"].as_str(), plan["items"][1]["state"].as_str()),
        (Some("changed"), Some("missing"))
    );
    let e = r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true })).unwrap_err();
    assert_eq!(e["code"], "refused");
    assert!(a.exists());
    r.call("queueReview", json!({ "snapshot": id, "path": ["a.bin"] }));
    assert_eq!(prepare(&r, id, json!([["a.bin"]]))["items"][0]["state"], "ready");
}

#[test]
fn a_file_changed_between_confirmation_and_move_is_kept() {
    let r = rig();
    let a = r.file("a.bin", &noise(1, 5000));
    let id = r.scan();
    let plan = prepare(&r, id, json!([["a.bin"]]));
    std::thread::sleep(std::time::Duration::from_millis(30));
    fs::write(&a, b"changed at the last moment").unwrap();
    let rep = run(&r, &plan);
    assert_eq!((rep["moved"].as_u64(), rep["failed"].as_u64()), (Some(0), Some(1)));
    assert_eq!(fs::read(&a).unwrap(), b"changed at the last moment");
    let h = r.call("cleanupHistory", Value::Null);
    assert_eq!((h[0]["status"].as_str(), h[0]["failed"].as_u64()), (Some("failed"), Some(1)));
}

#[test]
fn the_last_copy_of_a_duplicate_cannot_be_selected() {
    let r = rig();
    for n in ["a", "b", "c"] {
        r.file(n, &noise(1, 50_000));
    }
    let id = r.scan();
    r.duplicates(id, 1);
    let plan = prepare(&r, id, json!([["a"], ["b"], ["c"]]));
    assert_eq!(plan["ready"], 0);
    assert!(plan["items"].as_array().unwrap().iter().all(|i| i["state"] == "lastCopy"));
    assert_eq!(prepare(&r, id, json!([["a"], ["b"]]))["ready"], 2);
}

#[test]
fn a_duplicate_is_kept_when_its_twin_changed_after_confirmation() {
    let r = rig();
    let a = r.file("a", &noise(1, 50_000));
    let b = r.file("b", &noise(1, 50_000));
    let id = r.scan();
    r.duplicates(id, 1);
    let plan = prepare(&r, id, json!([["a"]]));
    assert_eq!(plan["ready"], 1);
    fs::write(&b, noise(7, 50_000)).unwrap();
    let rep = run(&r, &plan);
    assert_eq!(rep["moved"], 0);
    assert!(a.exists(), "the only remaining copy of the content survives");
}

#[test]
fn protected_folders_are_refused_everywhere() {
    let r = rig();
    let p = r.file("family/photo.jpg", &noise(1, 5000));
    r.settings(json!({ "protectedPaths": [r.root().join("family").to_string_lossy()] }));
    let id = r.scan();
    let q = r.call("queueAdd", json!({ "snapshot": id, "paths": [["family", "photo.jpg"]], "source": "manual" }));
    assert_eq!((q["added"].as_u64(), q["refused"].as_array().unwrap().len()), (Some(0), 1));
    let plan = prepare(&r, id, json!([["family", "photo.jpg"]]));
    assert_eq!(plan["items"][0]["state"], "protected");
    assert!(r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true })).is_err());
    assert!(p.exists());
    // Protection added after a plan was made still wins.
    let x = r.file("x.bin", b"1");
    let id = r.scan();
    let plan = prepare(&r, id, json!([["x.bin"]]));
    r.settings(json!({ "protectedPaths": [r.root().to_string_lossy()] }));
    assert_eq!(run(&r, &plan)["moved"], 0);
    assert!(x.exists());
}

#[test]
fn caution_needs_acknowledgement_and_folders_are_refused() {
    let r = rig();
    r.file("app/tool.dll", &[1; 50]);
    let id = r.scan();
    let plan = prepare(&r, id, json!([["app", "tool.dll"]]));
    assert_eq!(plan["caution"], 1);
    let e = r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": false })).unwrap_err();
    assert_eq!(e["code"], "refused");
    for p in [json!([["app"]]), json!([[]])] {
        assert_eq!(r.try_call("cleanupPrepare", json!({ "snapshot": id, "paths": p })).unwrap_err()["code"], "refused");
    }
}

#[test]
#[cfg(unix)]
fn a_folder_swapped_for_a_link_cannot_redirect_a_cleanup() {
    let r = rig();
    r.file("d/f.bin", &noise(1, 500));
    let id = r.scan();
    let outside = r.tmp.path().join("outside");
    fs::rename(r.root().join("d"), &outside).unwrap();
    std::os::unix::fs::symlink(&outside, r.root().join("d")).unwrap();
    let plan = prepare(&r, id, json!([["d", "f.bin"]]));
    assert_eq!(plan["items"][0]["state"], "protected");
    assert!(outside.join("f.bin").exists());
}

#[test]
fn planner_explains_candidates_and_never_double_counts() {
    let r = rig();
    const MB: usize = 1 << 20;
    let film = noise(1, 12 * MB);
    let a = r.file("Videos/film.mp4", &film);
    let b = r.file("Backup/film copy.mp4", &film);
    r.file("Downloads/setup.zip", &noise(2, 11 * MB));
    r.file("Downloads/setup (1).zip", &noise(2, 11 * MB));
    r.file("small.txt", b"tiny");
    age(&a, 900);
    age(&b, 800);
    r.settings(json!({ "largeFileSize": 12 * MB, "oldFileDays": 365 }));
    let id = r.scan();
    // These copies arrived just now, so their old dates say nothing about being unused here.
    r.sql("UPDATE file_index SET created=modified WHERE path LIKE 'Backup/%'");
    let kinds = |p: &Value, name: &str| -> Vec<String> {
        let c = p["candidates"].as_array().unwrap().iter().find(|c| c["name"] == name);
        c.map_or(vec![], |c| {
            c["reasons"].as_array().unwrap().iter().map(|r| r["kind"].as_str().unwrap().into()).collect()
        })
    };
    let p = r.call("planner", json!({ "snapshot": id }));
    assert_eq!((p["duplicatesChecked"].as_bool(), p["confirmed"]["count"].as_u64()), (Some(false), Some(0)));
    assert!(kinds(&p, "setup (1).zip").contains(&"repeatedDownload".into()), "unverified copies are only a hint");
    r.duplicates(id, 1);
    let p = r.call("planner", json!({ "snapshot": id }));
    // One of two films and one of two archives are redundant; each counts once.
    let alloc = |d: &str, n: &str| r.child(id, &[d], n)["allocated"].as_u64().unwrap();
    assert_eq!(p["confirmed"]["count"], 2);
    let want = alloc("Backup", "film copy.mp4") + alloc("Downloads", "setup.zip");
    assert_eq!(p["confirmed"]["allocated"].as_u64().unwrap(), want);
    // `film copy` is a duplicate, large and old, yet is one candidate.
    assert_eq!(kinds(&p, "film copy.mp4"), ["duplicate", "large", "old"]);
    let all = p["candidates"].as_array().unwrap();
    let mut seen: Vec<_> = all.iter().map(|c| c["path"].to_string()).collect();
    let n = seen.len();
    seen.sort();
    seen.dedup();
    assert_eq!(seen.len(), n);
    let sum: u64 = all.iter().map(|c| c["allocated"].as_u64().unwrap()).sum();
    assert_eq!(sum, p["confirmed"]["allocated"].as_u64().unwrap() + p["review"]["allocated"].as_u64().unwrap());
    let kept = all.iter().find(|c| c["name"] == "film.mp4").unwrap();
    assert_eq!(kept["duplicate"], "kept");
    // Wine has no creation dates and reports the modification date instead.
    let m = a.metadata().unwrap();
    if m.created().is_ok_and(|c| c > m.modified().unwrap() + std::time::Duration::from_secs(2 * 86_400)) {
        assert_eq!(kept["dates"]["trust"], "carriedOver");
        assert!(!kinds(&p, "film.mp4").contains(&"old".into()), "a fresh copy of an old film is not old here");
    } else {
        eprintln!("SKIPPED: created {:?}, modified {:?}", m.created(), m.modified());
    }
    let impact: u64 = p["impact"].as_object().unwrap().values().map(|s| s["allocated"].as_u64().unwrap()).sum();
    assert_eq!(impact, sum, "the impact chart counts every file once");
    assert_eq!(kinds(&p, "small.txt"), Vec::<String>::new());
}

#[test]
#[cfg(unix)]
fn a_failed_move_is_reported_and_can_be_retried() {
    use std::os::unix::fs::PermissionsExt;
    let r = rig();
    let locked = r.file("locked/a.bin", &noise(1, 500));
    let ok = r.file("ok.bin", &noise(2, 500));
    let id = r.scan();
    let dir = locked.parent().unwrap().to_path_buf();
    let mode = |m| fs::set_permissions(&dir, fs::Permissions::from_mode(m)).unwrap();
    mode(0o555);
    if fs::write(dir.join("probe"), b"").is_ok() {
        mode(0o755);
        assert!(std::env::var_os("CI").is_none(), "CI must run as a normal user");
        eprintln!("SKIPPED: running as root");
        return;
    }
    let blocked = prepare(&r, id, json!([["locked", "a.bin"], ["ok.bin"]]));
    assert_eq!((blocked["ready"].as_u64(), blocked["items"][0]["state"].as_str()), (Some(1), Some("unavailable")));
    // Permission taken away between the review and the click.
    mode(0o755);
    let plan = prepare(&r, id, json!([["locked", "a.bin"], ["ok.bin"]]));
    mode(0o555);
    let rep = run(&r, &plan);
    assert_eq!((rep["moved"].as_u64(), rep["failed"].as_u64()), (Some(1), Some(1)), "{rep}");
    assert!(locked.exists() && !ok.exists());
    assert_eq!(r.call("cleanupHistory", Value::Null)[0]["status"], "partial");
    mode(0o755);
    let again = run(&r, &prepare(&r, id, json!([["locked", "a.bin"]])));
    assert_eq!(again["moved"], 1);
    assert!(!Path::new(&locked).exists());
}

#[test]
fn a_drive_without_a_recycle_bin_is_known_before_confirming() {
    use diskverse_core::platform::{Bin, NoBin};
    let r = rig();
    let a = r.file("films/a.mkv", &noise(1, 9000));
    let b = r.file("films/b.mkv", &noise(2, 9000));
    let id = r.scan();
    r.engine.set_bin_probe(|_| Bin::no(NoBin::Removable));
    let paths = json!([["films", "a.mkv"], ["films", "b.mkv"]]);
    let plan = prepare(&r, id, paths.clone());
    assert_eq!((plan["ready"].as_u64(), plan["blocked"].as_u64()), (Some(0), Some(2)), "{plan}");
    assert_eq!(plan["bin"], json!({ "available": false, "reason": "removable", "maxFile": null }));
    assert_eq!(plan["items"][0]["state"], "noBin");
    assert!(plan["binNote"].as_str().unwrap().contains("gone for good"));
    let go = json!({ "token": plan["token"], "acknowledgeCaution": true });
    assert_eq!(r.try_call("cleanupExecute", go).unwrap_err()["code"], "refused");
    assert_eq!(r.call("cleanupHistory", Value::Null), json!([]), "nothing was attempted");
    assert!(a.exists() && b.exists());
    // The same review works as soon as the drive has one.
    r.engine.set_bin_probe(|_| Bin::yes());
    assert_eq!(prepare(&r, id, paths)["ready"], 2);
}

#[test]
fn files_too_large_for_the_recycle_bin_are_not_offered() {
    use diskverse_core::platform::Bin;
    let r = rig();
    r.file("big.iso", &noise(1, 50_000));
    r.file("small.txt", &noise(2, 500));
    let id = r.scan();
    r.engine.set_bin_probe(|_| Bin { max_file: Some(10_000), ..Bin::yes() });
    let plan = prepare(&r, id, json!([["big.iso"], ["small.txt"]]));
    assert_eq!(
        (plan["items"][0]["state"].as_str(), plan["items"][1]["state"].as_str()),
        (Some("noBin"), Some("ready"))
    );
}

#[test]
fn a_scan_of_another_drive_can_never_touch_files() {
    let r = rig();
    let a = r.file("a.bin", &noise(1, 5000));
    let id = r.scan();
    let plan = prepare(&r, id, json!([["a.bin"]]));
    // As if another stick had been plugged in under the same letter.
    r.sql(&format!("UPDATE snapshots SET volume=json_set(volume,'$.id','win:12345678:other') WHERE id={id}"));
    let e = r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true })).unwrap_err();
    assert!(e["message"].as_str().unwrap().contains("another drive"), "{e}");
    for (cmd, args) in [
        ("cleanupPrepare", json!({ "snapshot": id, "paths": [["a.bin"]] })),
        ("reveal", json!({ "snapshot": id, "path": ["a.bin"] })),
        ("open", json!({ "snapshot": id, "path": ["a.bin"] })),
        ("duplicatesStart", json!({ "snapshot": id, "path": [], "options": { "minSize": 1 } })),
    ] {
        assert_eq!(r.try_call(cmd, args).unwrap_err()["code"], "refused", "{cmd}");
    }
    assert_eq!(r.call("inspect", json!({ "snapshot": id, "path": ["a.bin"] }))["liveState"], "offline");
    assert!(a.exists());
}

#[test]
fn a_disconnected_drive_keeps_its_scan_and_says_so() {
    let r = rig();
    r.file("a.bin", &noise(1, 5000));
    let id = r.scan();
    let away = r.tmp.path().join("unplugged");
    let root = r.root();
    fs::rename(&root, &away).unwrap();
    let e = r.try_call("cleanupPrepare", json!({ "snapshot": id, "paths": [["a.bin"]] })).unwrap_err();
    assert!(e["message"].as_str().unwrap().contains("not connected"), "{e}");
    let v = r.call("inspect", json!({ "snapshot": id, "path": ["a.bin"] }));
    assert_eq!((v["liveState"].as_str(), v["item"]["logical"].as_u64()), (Some("offline"), Some(5000)));
    assert_eq!(r.info(id)["files"], 1);
    fs::rename(&away, &root).unwrap();
    assert_eq!(prepare(&r, id, json!([["a.bin"]]))["ready"], 1);
}

#[test]
fn clicking_twice_moves_once() {
    let r = rig();
    for i in 0..30 {
        r.file(&format!("f{i}"), &noise(i, 2000));
    }
    let id = r.scan();
    let paths: Vec<Value> = (0..30).map(|i| json!([format!("f{i}")])).collect();
    let plan = prepare(&r, id, json!(paths));
    let args = json!({ "token": plan["token"], "acknowledgeCaution": true });
    let done: Vec<bool> = std::thread::scope(|s| {
        let t: Vec<_> = (0..4).map(|_| s.spawn(|| r.try_call("cleanupExecute", args.clone()).is_ok())).collect();
        t.into_iter().map(|t| t.join().unwrap()).collect()
    });
    assert_eq!(done.iter().filter(|d| **d).count(), 1);
    assert_eq!(r.call("cleanupHistory", Value::Null).as_array().unwrap().len(), 1);
}

#[cfg(windows)]
#[test]
fn a_file_in_use_is_named_as_such() {
    use std::os::windows::fs::OpenOptionsExt;
    let r = rig();
    let a = r.file("a.bin", &noise(1, 5000));
    let id = r.scan();
    let held = fs::File::options().read(true).share_mode(1).open(&a).unwrap();
    let plan = prepare(&r, id, json!([["a.bin"]]));
    assert_eq!((plan["ready"].as_u64(), plan["items"][0]["state"].as_str()), (Some(0), Some("locked")), "{plan}");
    drop(held);
    assert_eq!(prepare(&r, id, json!([["a.bin"]]))["ready"], 1);
    assert!(a.exists());
}
