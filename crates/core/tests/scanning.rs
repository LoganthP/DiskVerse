mod common;
use common::*;
use diskverse_core::{api::Event, db::Db, platform, platform::attr, scanner, settings::Settings};
use serde_json::{json, Value};
use std::{fs, path::Path, sync::atomic::*, time::Duration};

/// Independent re-count with nothing but the standard library.
fn walk(p: &Path) -> (u64, u64, u64) {
    let (mut files, mut dirs, mut bytes) = (0, 0, 0);
    for e in fs::read_dir(p).unwrap().flatten() {
        let m = e.metadata().unwrap();
        if m.is_dir() {
            let r = walk(&e.path());
            files += r.0;
            dirs += r.1 + 1;
            bytes += r.2;
        } else {
            files += 1;
            bytes += m.len();
        }
    }
    (files, dirs, bytes)
}

#[test]
fn totals_match_an_independent_count() {
    let r = Rig::new();
    for i in 0..300u64 {
        r.file(&format!("a{}/b{}/f{i}.dat", i % 7, i % 13), &noise(i, (i * 37) as usize % 9000));
    }
    let id = r.scan();
    let i = r.info(id);
    let (f, d, b) = walk(&r.root());
    assert_eq!((i["files"].as_u64(), i["dirs"].as_u64(), i["logical"].as_u64()), (Some(f), Some(d), Some(b)));
    assert_eq!(i["status"], "complete");
    // Every level adds up to its parent, for both size measures.
    let top = r.children(id, &[]);
    for m in ["logical", "allocated"] {
        assert_eq!(top.iter().map(|c| c[m].as_u64().unwrap()).sum::<u64>(), i[m].as_u64().unwrap());
        let a = r.child(id, &[], "a3");
        assert_eq!(r.children(id, &["a3"]).iter().map(|c| c[m].as_u64().unwrap()).sum::<u64>(), a[m].as_u64().unwrap());
    }
    let cats: u64 = i["cats"].as_array().unwrap().iter().map(|c| c["files"].as_u64().unwrap()).sum();
    assert_eq!(cats, f, "categories cover every file exactly once");
}

#[test]
fn empty_nested_zero_byte_and_unicode() {
    let r = Rig::new();
    fs::create_dir_all(r.root().join("empty")).unwrap();
    r.file("zero.txt", b"");
    r.file("写真 📷/été – naïve.png", &[1; 100]);
    let deep = (0..40).map(|i| format!("d{i}")).collect::<Vec<_>>().join("/");
    r.file(&format!("{deep}/end.txt"), b"x");
    let id = r.scan();
    let e = r.child(id, &[], "empty");
    assert_eq!((e["isDir"].as_bool(), e["files"].as_u64(), e["attrs"].as_u64()), (Some(true), Some(0), Some(0)));
    assert_eq!(r.child(id, &[], "zero.txt")["logical"], 0);
    let u = r.child(id, &["写真 📷"], "été – naïve.png");
    assert_eq!((u["logical"].as_u64(), u["cat"].as_str()), (Some(100), Some("images")));
    assert_eq!(r.child(id, &[], "d0")["dirs"], 39);
}

#[test]
fn paths_longer_than_260_characters() {
    let r = Rig::new();
    let part = "long-directory-name-0123456789-abcdefghij";
    let mut p = r.root();
    if cfg!(windows) {
        p = format!(r"\\?\{}", p.display()).into();
    }
    for i in 0..12 {
        p = p.join(format!("{part}{i}"));
    }
    fs::create_dir_all(&p).unwrap();
    fs::write(p.join("deep.bin"), [7; 1234]).unwrap();
    assert!(p.as_os_str().len() > 400);
    let i = r.info(r.scan());
    assert_eq!(
        (i["files"].as_u64(), i["logical"].as_u64(), i["status"].as_str()),
        (Some(1), Some(1234), Some("complete"))
    );
}

#[test]
#[cfg(unix)]
fn permission_denied_is_reported_not_shown_as_empty() {
    use std::os::unix::fs::PermissionsExt;
    let r = Rig::new();
    let secret = r.file("secret/data.bin", &[1; 5000]);
    r.file("open/data.bin", &[1; 5000]);
    let dir = secret.parent().unwrap();
    fs::set_permissions(dir, fs::Permissions::from_mode(0o000)).unwrap();
    if fs::read_dir(dir).is_ok() {
        assert!(std::env::var_os("CI").is_none(), "CI must run as a normal user");
        eprintln!("SKIPPED: running as root, permissions are not enforced");
        return;
    }
    let id = r.scan();
    fs::set_permissions(dir, fs::Permissions::from_mode(0o755)).unwrap();
    let i = r.info(id);
    assert_eq!((i["status"].as_str(), i["unread"].as_u64()), (Some("partial"), Some(1)));
    assert_eq!(i["issueCounts"]["permission"], 1);
    let s = r.child(id, &[], "secret");
    assert_ne!(s["attrs"].as_u64().unwrap() as u32 & attr::UNREAD, 0);
    assert_eq!(s["unread"], 1);
    let issues = r.call("issues", json!({ "id": id, "kind": "permission" }));
    assert!(issues[0]["path"].as_str().unwrap().ends_with("secret"));
}

#[test]
#[cfg(unix)]
fn symlinks_are_listed_but_never_followed() {
    let r = Rig::new();
    r.file("real/big.bin", &[1; 50_000]);
    std::os::unix::fs::symlink(r.root(), r.root().join("loop")).unwrap();
    std::os::unix::fs::symlink(r.root().join("real/big.bin"), r.root().join("alias.bin")).unwrap();
    std::os::unix::fs::symlink("/nowhere", r.root().join("dangling")).unwrap();
    let id = r.scan();
    let i = r.info(id);
    assert_eq!((i["files"].as_u64(), i["links"].as_u64()), (Some(1), Some(3)));
    assert!(i["logical"].as_u64().unwrap() < 51_000);
}

#[test]
#[cfg(windows)]
fn junctions_are_not_followed() {
    let r = Rig::new();
    r.file("real/big.bin", &[1; 50_000]);
    let (link, target) = (r.root().join("junction"), r.root().join("real"));
    let ok = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&target).output();
    if !link.exists() {
        eprintln!("SKIPPED: junctions unavailable: {ok:?}");
        return;
    }
    let id = r.scan();
    assert_eq!(r.info(id)["files"], 1);
    assert_ne!(r.child(id, &[], "junction")["attrs"].as_u64().unwrap() as u32 & attr::LINK, 0);
}

#[test]
fn hard_links_are_counted_once_in_unique_usage() {
    let r = Rig::new();
    let a = r.file("a/data.bin", &noise(1, 100_000));
    fs::create_dir(r.root().join("b")).unwrap();
    for n in ["one.bin", "two.bin"] {
        fs::hard_link(&a, r.root().join("b").join(n)).unwrap();
    }
    let i = r.info(r.scan());
    let one = platform::stat(&a).unwrap().allocated;
    assert!(one >= 100_000);
    assert_eq!(i["allocated"].as_u64().unwrap(), 3 * one);
    assert_eq!(i["hardlinkShared"].as_u64().unwrap(), 2 * one);
}

#[test]
#[cfg(unix)]
fn sparse_files_show_both_sizes() {
    let r = Rig::new();
    let f = fs::File::create(r.root().join("sparse.img")).unwrap();
    f.set_len(64 << 20).unwrap();
    let s = r.child(r.scan(), &[], "sparse.img");
    assert_eq!(s["logical"], 64 << 20);
    assert!(s["allocated"].as_u64().unwrap() < 1 << 20);
    assert_ne!(s["attrs"].as_u64().unwrap() as u32 & attr::SPARSE, 0);
}

#[test]
#[cfg(target_os = "linux")]
fn undecodable_names_survive_and_are_flagged() {
    use std::os::unix::ffi::OsStrExt;
    let r = Rig::new();
    for b in [b"bad\xff", b"bad\xfe"] {
        fs::write(r.root().join(std::ffi::OsStr::from_bytes(b)), [1; 10]).unwrap();
    }
    let c = r.children(r.scan(), &[]);
    assert_eq!(c.len(), 2);
    assert_ne!(c[0]["name"], c[1]["name"]);
    assert!(c.iter().all(|x| x["attrs"].as_u64().unwrap() as u32 & attr::LOSSY_NAME != 0));
}

#[test]
fn hidden_files_are_included() {
    let r = Rig::new();
    let p = r.file(".hidden", &[1; 10]);
    if cfg!(windows) {
        std::process::Command::new("attrib").arg("+h").arg(&p).status().unwrap();
    }
    let c = r.child(r.scan(), &[], ".hidden");
    assert_ne!(c["attrs"].as_u64().unwrap() as u32 & attr::HIDDEN, 0);
}

#[test]
fn files_changing_during_the_scan_leave_consistent_totals() {
    let r = Rig::new();
    for i in 0..400 {
        r.file(&format!("d{}/f{i}", i % 40), &[1; 100]);
    }
    let stop = AtomicBool::new(false);
    let root = r.root();
    let id = std::thread::scope(|s| {
        s.spawn(|| {
            let mut n = 0u32;
            while !stop.load(Ordering::Relaxed) {
                let p = root.join(format!("d{}/churn{}", n % 40, n % 200));
                let _ =
                    if n.is_multiple_of(3) { fs::remove_file(&p) } else { fs::write(&p, vec![2; (n % 5000) as usize]) };
                n += 1;
            }
        });
        let mut id = 0;
        for _ in 0..5 {
            id = r.scan();
        }
        stop.store(true, Ordering::Relaxed);
        id
    });
    let i = r.info(id);
    let top = r.children(id, &[]);
    assert_eq!(top.iter().map(|c| c["logical"].as_u64().unwrap()).sum::<u64>(), i["logical"].as_u64().unwrap());
    assert!(i["files"].as_u64().unwrap() >= 400);
}

fn with_paused_scan(r: &Rig, act: impl FnOnce(&scanner::Control)) -> diskverse_core::Result<scanner::Outcome> {
    let db = Db::open(&r.tmp.path().join("direct.db")).unwrap();
    let ctl = scanner::Control::default();
    ctl.set_paused(true);
    let root = r.root();
    std::thread::scope(|s| {
        let h = s.spawn(|| scanner::scan(&root, "", &Settings::default(), &ctl, &db, None, |_| {}));
        std::thread::sleep(Duration::from_millis(200));
        assert!(!h.is_finished(), "a paused scan must not progress");
        act(&ctl);
        h.join().unwrap()
    })
}

#[test]
fn pause_resume_and_cancel() {
    let r = Rig::new();
    r.file("a/b.txt", b"hi");
    let o = with_paused_scan(&r, |c| c.set_paused(false)).unwrap();
    assert_eq!(o.root.files, 1);
    let e = with_paused_scan(&r, |c| c.cancel()).unwrap_err();
    assert_eq!(e.code(), "cancelled");
}

#[test]
fn a_drive_that_disappears_is_detected() {
    let r = Rig::new();
    r.file("a/b.txt", b"hi");
    let root = r.root();
    let o = with_paused_scan(&r, |c| {
        // An unplugged drive looks exactly like this to the scanner: the root is gone.
        fs::remove_dir_all(&root).unwrap();
        c.set_paused(false);
    })
    .unwrap();
    assert!(o.root_lost);
    assert!(!o.issues.is_empty());
}

#[test]
fn a_cancelled_scan_leaves_no_snapshot_and_no_orphans() {
    let r = Rig::new();
    for i in 0..3000 {
        r.file(&format!("d{}/e{}/f{i}", i % 60, i % 50), &[1; 10]);
    }
    r.settings(json!({ "scanThreads": 1 }));
    r.engine.start_scan(&[r.root().to_string_lossy().into_owned()]).unwrap();
    r.call("scanCancel", Value::Null);
    let f = r.wait(|e| if let Event::ScanFinished(f) = e { Some(f) } else { None });
    assert_eq!((f.status.as_str(), f.snapshot), ("cancelled", None));
    let all = r.call("snapshots", Value::Null);
    assert_eq!(all[0]["status"], "cancelled");
    let e = r.try_call("children", json!({ "snapshot": all[0]["id"], "path": [], "limit": 5 })).unwrap_err();
    assert_eq!(e["code"], "invalid");
    let c = rusqlite::Connection::open(r.data.join("diskverse.db")).unwrap();
    assert_eq!(c.query_row("SELECT COUNT(*) FROM blocks", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    r.scan();
}

#[test]
fn an_interrupted_scan_is_marked_on_restart() {
    let r = Rig::new();
    let id = r.scan();
    let c = rusqlite::Connection::open(r.data.join("diskverse.db")).unwrap();
    c.execute("INSERT INTO snapshots(lineage,root,volume,status,started) VALUES ('x','/x','null','running',5)", [])
        .unwrap();
    drop(c);
    let r = r.restart();
    let all = r.call("snapshots", Value::Null);
    assert!(all.as_array().unwrap().iter().any(|s| s["status"] == "interrupted"));
    assert_eq!(r.info(id)["status"], "complete");
}

#[test]
fn exclusions_apply_and_are_visible() {
    let r = Rig::new();
    r.file("keep/a.bin", &[1; 1000]);
    r.file("skip/b.bin", &[1; 1000]);
    r.file("keep/x.iso", &[1; 1000]);
    let id = r.scan();
    r.call("exclude", json!({ "snapshot": id, "path": ["skip"] }));
    r.settings(json!({ "excludedNames": ["*.ISO"] }));
    let id = r.scan();
    let i = r.info(id);
    assert_eq!((i["files"].as_u64(), i["logical"].as_u64()), (Some(1), Some(1000)));
    assert_eq!(i["issueCounts"]["excluded"], 2);
    assert_ne!(r.child(id, &[], "skip")["attrs"].as_u64().unwrap() as u32 & attr::EXCLUDED, 0);
}

#[test]
fn overlapping_selections_are_scanned_once() {
    let r = Rig::new();
    r.file("a/b/c.txt", b"x");
    r.file("z/c.txt", b"x");
    let p = |s: &str| r.root().join(s).to_string_lossy().into_owned();
    r.engine.start_scan(&[p("a/b"), p("a"), p("z"), p("a")]).unwrap();
    let mut roots = vec![];
    loop {
        let f = r.wait(|e| if let Event::ScanFinished(f) = e { Some(f) } else { None });
        roots.push(f.root);
        if f.remaining == 0 {
            break;
        }
    }
    assert_eq!(roots, [p("a"), p("z")]);
}

#[test]
fn invalid_locations_are_rejected() {
    let r = Rig::new();
    let f = r.file("file.txt", b"x");
    for bad in ["relative/path", "", &r.root().join("nope").to_string_lossy(), &f.to_string_lossy()] {
        assert!(r.engine.start_scan(&[bad.to_string()]).is_err(), "{bad}");
    }
}

#[test]
fn snapshot_paths_cannot_escape_the_root() {
    let r = Rig::new();
    r.file("a.txt", b"x");
    let id = r.scan();
    for p in [json!([".."]), json!(["..", "appdata"]), json!(["a/../../appdata"]), json!([""]), json!(["nope"])] {
        for cmd in ["inspect", "reveal", "open"] {
            assert!(r.try_call(cmd, json!({ "snapshot": id, "path": p })).is_err(), "{cmd} {p}");
        }
    }
}

#[test]
fn programs_are_never_launched() {
    let r = Rig::new();
    r.file("tool.exe", b"MZ");
    r.file("run.sh", b"#!/bin/sh");
    let id = r.scan();
    for f in ["tool.exe", "run.sh"] {
        assert_eq!(r.try_call("open", json!({ "snapshot": id, "path": [f] })).unwrap_err()["code"], "refused");
    }
}

#[test]
fn tree_areas_always_add_up() {
    let r = Rig::new();
    for i in 0..2000u64 {
        r.file(&format!("a{}/b{}/f{i}.bin", i % 11, i % 5), &noise(i, 1 + (i * i % 20_000) as usize));
    }
    let id = r.scan();
    fn check(n: &Value) -> u64 {
        let own = n["allocated"].as_u64().unwrap();
        let Some(kids) = n["children"].as_array() else { return 1 };
        let mut sum = n["rest"]["allocated"].as_u64().unwrap_or(0);
        let mut count = 1;
        for k in kids {
            sum += k["allocated"].as_u64().unwrap();
            count += check(k);
        }
        assert_eq!(sum, own, "{}", n["name"]);
        count
    }
    for max in [50, 500, 5000] {
        let t =
            r.call("tree", json!({ "snapshot": id, "path": [], "depth": 4, "maxNodes": max, "metric": "allocated" }));
        let n = check(&t);
        assert!(n <= max + 400, "{n} nodes for a limit of {max}");
        assert_eq!(t["allocated"], r.info(id)["allocated"]);
    }
}

#[test]
fn file_queries_agree_with_brute_force() {
    let r = Rig::new();
    let mut want = vec![];
    for i in 0..500u64 {
        let ext = ["mp4", "txt", "zip"][i as usize % 3];
        let len = (i * 7919 % 100_000) as usize;
        r.file(&format!("d{}/e{}/f{i}.{ext}", i % 9, i % 4), &vec![1; len]);
        want.push((len as u64, ext, i));
    }
    let id = r.scan();
    let q = |filter: Value, limit: usize| {
        r.call("files", json!({ "snapshot": id, "path": [], "filter": filter, "sort": "size", "desc": true, "metric": "logical", "limit": limit }))
    };
    want.sort_by_key(|w| std::cmp::Reverse(w.0));
    let got = q(json!({}), 20);
    let sizes: Vec<u64> = got["items"].as_array().unwrap().iter().map(|f| f["logical"].as_u64().unwrap()).collect();
    assert_eq!(sizes, want.iter().take(20).map(|w| w.0).collect::<Vec<_>>());
    let big: Vec<_> = want.iter().filter(|w| w.0 >= 60_000 && w.1 == "zip").collect();
    let got = q(json!({ "minSize": 60_000, "extensions": [".ZIP"] }), 5);
    assert_eq!(got["matched"].as_u64().unwrap(), big.len() as u64);
    assert_eq!(got["matchedLogical"].as_u64().unwrap(), big.iter().map(|w| w.0).sum::<u64>());
    assert_eq!(q(json!({ "categories": ["videos"] }), 5)["matched"], 167);
    assert_eq!(q(json!({ "name": "F49" }), 50)["matched"], 11);
}

#[test]
fn settings_survive_a_restart() {
    let r = Rig::new();
    r.settings(json!({ "theme": "light", "oldFileDays": 99 }));
    let r = r.restart();
    let b = r.call("bootstrap", Value::Null);
    assert_eq!((b["settings"]["theme"].as_str(), b["settings"]["oldFileDays"].as_u64()), (Some("light"), Some(99)));
}

#[test]
fn monitoring_counts_changes_and_persists() {
    let r = Rig::new();
    let root = r.root().to_string_lossy().into_owned();
    r.call("monitorAdd", json!({ "path": root }));
    std::thread::sleep(Duration::from_millis(300));
    r.file("new.txt", b"hello");
    let mut n = 0;
    for _ in 0..50 {
        std::thread::sleep(Duration::from_millis(100));
        n = r.call("monitors", Value::Null)[0]["changes"].as_u64().unwrap();
        if n > 0 {
            break;
        }
    }
    assert!(n > 0, "the native watcher reported nothing");
    let r = r.restart();
    assert!(r.call("monitors", Value::Null)[0]["changes"].as_u64().unwrap() >= n);
    r.scan();
    assert_eq!(r.call("monitors", Value::Null)[0]["changes"], 0, "a scan reconciles the folder");
    r.call("monitorRemove", json!({ "path": root }));
    assert_eq!(r.call("monitors", Value::Null), json!([]));
}
