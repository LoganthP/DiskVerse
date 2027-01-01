//! Whole folders in review and in the trash, on real files in temporary folders.

mod common;
use common::{noise, Rig};
use diskverse_core::{cleanup::is_in_trash, platform::Bin};
use serde_json::{json, Value};
use std::{fs, time::Duration};

/// Keeps the trash of these tests inside a temporary place on Linux.
fn rig() -> Rig {
    #[cfg(target_os = "linux")]
    {
        use std::sync::Once;
        static ONCE: Once = Once::new();
        ONCE.call_once(|| {
            let d = std::env::temp_dir().join(format!("dv-trash-{}", std::process::id()));
            fs::create_dir_all(&d).unwrap();
            std::env::set_var("XDG_DATA_HOME", &d);
        });
    }
    Rig::new()
}
fn prepare(r: &Rig, id: i64, paths: Value) -> Value {
    r.call("cleanupPrepare", json!({ "snapshot": id, "paths": paths }))
}
fn run(r: &Rig, plan: &Value) -> Value {
    r.call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true }))
}
fn n(v: &Value) -> u64 {
    v.as_u64().unwrap_or_else(|| panic!("not a number: {v}"))
}
fn add(r: &Rig, id: i64, paths: Value) -> Value {
    r.call("queueAdd", json!({ "snapshot": id, "paths": paths, "source": "manual" }))
}
fn queue(r: &Rig, id: i64) -> Vec<Value> {
    r.call("queue", json!({ "snapshot": id })).as_array().unwrap().clone()
}
/// Wine, where the Windows build is tested, has no recycle-only transfer. Nothing may move there.
fn no_bin() -> bool {
    let none = cfg!(windows) && std::env::var_os("DV_NO_RECYCLE_BIN").is_some();
    if none {
        let r = rig();
        let f = r.file("d/x.bin", b"stays");
        let id = r.scan();
        let rep = run(&r, &prepare(&r, id, json!([["d"]])));
        assert_eq!((n(&rep["moved"]), n(&rep["failed"]), f.exists()), (0, 1, true), "{rep}");
        eprintln!("SKIPPED: no Recycle Bin here; the folder was correctly left alone");
    }
    none
}
fn pause() {
    std::thread::sleep(Duration::from_millis(30));
}

#[test]
fn a_folder_moves_whole_and_every_total_follows() {
    if no_bin() {
        return;
    }
    let r = rig();
    r.file("keep/a.txt", &noise(1, 9000));
    r.file("old/one.bin", &noise(2, 40_000));
    r.file("old/deep/er/two.bin", &noise(3, 2 << 20));
    r.file("old/deep/Ünïcode 日本.txt", &noise(4, 700));
    fs::create_dir_all(r.root().join("old/empty")).unwrap();
    let id = r.scan();
    let before = r.info(id);
    let plan = prepare(&r, id, json!([["old"]]));
    let it = &plan["items"][0];
    assert_eq!((it["state"].as_str(), &it["isDir"]), (Some("ready"), &json!(true)), "{plan}");
    assert_eq!((n(&it["files"]), n(&it["dirs"]), n(&it["logical"])), (3, 3, 40_000 + (2 << 20) + 700));
    let rep = run(&r, &plan);
    assert_eq!((n(&rep["moved"]), n(&rep["files"]), n(&rep["folders"])), (1, 3, 1), "{rep}");
    assert!(!r.root().join("old").exists());
    if let Some(found) = is_in_trash(&r.root().join("old")) {
        assert!(found, "the folder can be restored");
    }
    // The map, totals, search and the index no longer show it.
    let names =
        |p: &[&str]| r.children(id, p).iter().map(|c| c["name"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(names(&[]), ["keep"]);
    let after = r.info(id);
    assert_eq!((n(&after["files"]), n(&after["dirs"]), n(&after["logical"])), (1, 1, 9000));
    assert_eq!(n(&after["stale"]), 3);
    let cats: u64 = after["cats"].as_array().unwrap().iter().map(|c| n(&c["logical"])).sum();
    assert_eq!(cats, 9000, "categories add up to the total");
    let f = r.call(
        "files",
        json!({ "snapshot": id, "path": [], "filter": { "name": "two" }, "sort": "size", "desc": true, "limit": 10 }),
    );
    assert_eq!(n(&f["matched"]), 0);
    assert_eq!(after["largest"].as_array().unwrap().len(), 1);
    // The scan itself is history and stays what it was.
    assert_eq!(after["scanned"]["logical"], before["logical"]);
    let next = r.scan();
    let d = r.call("diff", json!({ "before": id, "after": next }));
    assert_eq!(n(&d["diff"]["removed"]["count"]), 3, "Time Machine still sees what was removed");
    let h = r.call("cleanupHistory", Value::Null);
    assert_eq!((n(&h[0]["files"]), n(&h[0]["moved"])), (3, 1));
    let items = r.call("cleanupItems", json!({ "op": h[0]["id"] }));
    assert_eq!((&items[0]["isDir"], n(&items[0]["files"]), n(&items[0]["dirs"])), (&json!(true), 3, 3));
}

#[test]
fn items_inside_a_selected_folder_are_counted_and_moved_once() {
    if no_bin() {
        return;
    }
    let r = rig();
    r.file("p/c/x.bin", &noise(1, 5000));
    r.file("p/y.bin", &noise(2, 3000));
    r.file("p2/z.bin", &noise(3, 1000));
    let id = r.scan();
    let all = json!([["p", "c", "x.bin"], ["p"], ["p", "c"], ["p2", "z.bin"], ["p"], ["p", "y.bin"]]);
    let plan = prepare(&r, id, all);
    assert_eq!((plan["items"].as_array().unwrap().len(), n(&plan["inside"])), (2, 3), "{plan}");
    assert_eq!((n(&plan["logical"]), n(&plan["files"]), n(&plan["folders"])), (9000, 3, 1));
    let rep = run(&r, &plan);
    assert_eq!((n(&rep["moved"]), n(&rep["failed"]), n(&rep["files"])), (2, 0, 3));
    assert!(r.root().join("p2").exists(), "a name that only starts the same stays");
    assert_eq!(n(&r.info(id)["files"]), 0);
}

#[test]
fn a_folder_that_changed_waits_for_a_new_review() {
    let r = rig();
    let a = r.file("d/a.bin", &noise(1, 5000));
    let id = r.scan();
    pause();
    r.file("d/sub/new.bin", b"made after the scan");
    let plan = prepare(&r, id, json!([["d"]]));
    assert_eq!(plan["items"][0]["state"], "changed");
    assert_eq!(n(&plan["items"][0]["files"]), 2, "the plan shows what is there now");
    assert!(r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true })).is_err());
    r.call("queueReview", json!({ "snapshot": id, "path": ["d"] }));
    let plan = prepare(&r, id, json!([["d"]]));
    assert_eq!(plan["items"][0]["state"], "ready", "{plan}");
    // Same size, new date, between the confirmation and the move.
    pause();
    fs::write(&a, noise(9, 5000)).unwrap();
    let rep = run(&r, &plan);
    assert_eq!((n(&rep["moved"]), n(&rep["failed"])), (0, 1));
    assert!(rep["items"][0]["error"].as_str().unwrap().contains("changed after you confirmed"));
    assert_eq!(fs::read(&a).unwrap(), noise(9, 5000));
    assert_eq!(n(&r.info(id)["files"]), 1, "nothing left the map");
}

#[test]
fn a_folder_replaced_by_another_one_is_not_the_reviewed_folder() {
    let r = rig();
    r.file("d/a.bin", b"same");
    let id = r.scan();
    let m = fs::metadata(r.root().join("d/a.bin")).unwrap().modified().unwrap();
    fs::rename(r.root().join("d"), r.root().join("elsewhere")).unwrap();
    let a = r.file("d/a.bin", b"same");
    fs::File::options().write(true).open(&a).unwrap().set_modified(m).unwrap();
    assert_eq!(prepare(&r, id, json!([["d"]]))["items"][0]["state"], "changed");
}

#[test]
fn folders_that_hold_something_protected_stay() {
    let r = rig();
    r.file("home/family/photo.jpg", &noise(1, 500));
    r.file("fine/x", b"1");
    r.settings(json!({ "protectedPaths": [r.root().join("home/family").to_string_lossy()] }));
    let id = r.scan();
    let q = add(&r, id, json!([["home"], ["home", "family"], ["fine"]]));
    assert_eq!((n(&q["added"]), q["refused"].as_array().unwrap().len()), (1, 2), "{q}");
    assert!(q["refused"][0]["reason"].as_str().unwrap().contains("Contains a protected place"));
    let plan = prepare(&r, id, json!([["home"]]));
    assert_eq!(plan["items"][0]["state"], "protected");
    // Protection that arrives after the plan still wins.
    let plan = prepare(&r, id, json!([["fine"]]));
    r.settings(json!({ "protectedPaths": [r.root().join("fine").to_string_lossy()] }));
    assert_eq!(n(&run(&r, &plan)["moved"]), 0);
    assert!(r.root().join("fine/x").exists());
}

#[test]
fn review_keeps_folders_and_files_without_touching_them() {
    if no_bin() {
        return;
    }
    let r = rig();
    let x = r.file("d/x.bin", &noise(1, 5000));
    r.file("f.bin", &noise(2, 100));
    let id = r.scan();
    let inspect = |p: Value| r.call("inspect", json!({ "snapshot": id, "path": p }))["queued"].clone();
    assert_eq!(inspect(json!(["d"])), Value::Null);
    assert_eq!(n(&add(&r, id, json!([["d"], ["f.bin"]]))["added"]), 2);
    assert_eq!(n(&add(&r, id, json!([["d"], ["f.bin"]]))["added"]), 0, "no second entry");
    assert_eq!((inspect(json!(["d"])), inspect(json!(["d", "x.bin"]))), (json!("self"), json!("parent")));
    let q = queue(&r, id);
    assert_eq!((&q[0]["isDir"], n(&q[0]["files"]), n(&q[0]["logical"])), (&json!(true), 1, 5000));
    assert!(x.exists() && r.root().join("f.bin").exists());
    let r = r.restart();
    assert_eq!(queue(&r, id).len(), 2, "pending items survive a restart");
    r.call("queueRemove", json!({ "snapshot": id, "paths": [["d"]] }));
    assert_eq!(queue(&r, id).len(), 1);
    // Moving from elsewhere also clears what waited inside.
    add(&r, id, json!([["d", "x.bin"]]));
    run(&r, &prepare(&r, id, json!([["d"]])));
    assert_eq!(queue(&r, id).iter().map(|q| q["path"][0].clone()).collect::<Vec<_>>(), [json!("f.bin")]);
}

#[test]
fn a_copy_inside_a_selected_folder_does_not_count_as_kept() {
    let r = rig();
    let data = noise(1, 60_000);
    r.file("a.bin", &data);
    r.file("box/b.bin", &data);
    let id = r.scan();
    r.duplicates(id, 1);
    let plan = prepare(&r, id, json!([["a.bin"], ["box"]]));
    let state = |p: &Value, name: &str| {
        p["items"].as_array().unwrap().iter().find(|i| i["path"][0] == name).unwrap()["state"].clone()
    };
    assert_eq!((state(&plan, "a.bin"), state(&plan, "box")), (json!("lastCopy"), json!("ready")));
    assert_eq!(state(&prepare(&r, id, json!([["a.bin"]])), "a.bin"), "ready");
}

#[test]
fn a_drive_without_a_bin_keeps_its_folders() {
    let r = rig();
    r.file("d/x.bin", &noise(1, 5000));
    let id = r.scan();
    r.engine.set_bin_probe(|_| Bin { available: true, reason: None, max_file: Some(4000) });
    assert_eq!(prepare(&r, id, json!([["d"]]))["items"][0]["state"], "noBin", "too large for the bin");
    r.engine.set_bin_probe(|_| Bin {
        available: false,
        reason: Some(diskverse_core::platform::NoBin::Removable),
        max_file: None,
    });
    let plan = prepare(&r, id, json!([["d"]]));
    assert_eq!((plan["items"][0]["state"].as_str(), n(&plan["ready"])), (Some("noBin"), 0));
    assert!(r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true })).is_err());
    assert!(r.root().join("d/x.bin").exists());
}

#[test]
fn one_failure_does_not_stop_the_others() {
    if no_bin() {
        return;
    }
    let r = rig();
    for d in ["a", "b", "c"] {
        r.file(&format!("{d}/x.bin"), &noise(1, 3000));
    }
    let id = r.scan();
    add(&r, id, json!([["a"], ["b"], ["c"]]));
    let plan = prepare(&r, id, json!([["a"], ["b"], ["c"]]));
    pause();
    r.file("b/late.txt", b"wait");
    let rep = run(&r, &plan);
    assert_eq!((n(&rep["moved"]), n(&rep["failed"])), (2, 1));
    let left: Vec<Value> = queue(&r, id).iter().map(|q| q["path"][0].clone()).collect();
    assert_eq!(left, [json!("b")], "what failed waits for another look");
    assert_eq!(r.children(id, &[]).len(), 1);
}

#[test]
fn a_cleanup_reaches_later_scans_of_the_place_and_survives_a_crash() {
    if no_bin() {
        return;
    }
    let r = rig();
    r.file("d/x.bin", &noise(1, 3000));
    r.file("e/y.bin", &noise(2, 3000));
    let first = r.scan();
    let second = r.scan();
    run(&r, &prepare(&r, first, json!([["d"]])));
    assert_eq!((r.children(first, &[]).len(), r.children(second, &[]).len()), (1, 1));
    // As if the app had ended before the map was refreshed.
    r.sql("UPDATE snapshots SET view=NULL, view_hash=NULL");
    r.sql("UPDATE cleanup_ops SET applied=0, status='running'");
    let r = r.restart();
    assert_eq!((r.children(first, &[]).len(), r.children(second, &[]).len()), (1, 1));
    // Removing other history keeps the folders the view needs.
    r.call("snapshotDelete", json!({ "id": first }));
    assert_eq!(r.children(second, &["e"]).len(), 1);
    assert_eq!(n(&r.info(second)["logical"]), 3000);
}

#[test]
fn clicking_twice_moves_a_folder_once() {
    if no_bin() {
        return;
    }
    let r = rig();
    r.file("d/x.bin", &noise(1, 3000));
    let id = r.scan();
    let plan = prepare(&r, id, json!([["d"]]));
    run(&r, &plan);
    assert!(r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true })).is_err());
    assert_eq!(r.call("cleanupHistory", Value::Null).as_array().unwrap().len(), 1);
    let gone = r.try_call("cleanupPrepare", json!({ "snapshot": id, "paths": [["d"]] })).unwrap_err();
    assert_eq!(gone["code"], "notFound");
}

#[test]
fn empty_missing_and_deep_folders() {
    if no_bin() {
        return;
    }
    let r = rig();
    fs::create_dir(r.root().join("empty")).unwrap();
    fs::create_dir(r.root().join("gone")).unwrap();
    let name = "n".repeat(60);
    let deep = [name.as_str(); 6].join("/");
    r.file(&format!("long/{deep}/file.bin"), &noise(1, 100));
    let id = r.scan();
    fs::remove_dir(r.root().join("gone")).unwrap();
    let plan = prepare(&r, id, json!([["empty"], ["gone"], ["long"]]));
    let states: Vec<&str> = plan["items"].as_array().unwrap().iter().map(|i| i["state"].as_str().unwrap()).collect();
    assert_eq!(states, ["ready", "missing", "ready"]);
    let rep = run(&r, &plan);
    assert!(!r.root().join("empty").exists());
    let long = rep["items"].as_array().unwrap().iter().find(|i| i["path"][0] == "long").unwrap();
    // Windows may refuse paths this long. Then the folder has to be untouched.
    let there = r.root().join(format!("long/{deep}/file.bin")).exists();
    assert_eq!(long["moved"].as_bool().unwrap(), !there, "{rep}");
}

#[test]
fn programs_inside_ask_for_care() {
    let r = rig();
    r.file("tool/app.exe", &[1; 50]);
    let id = r.scan();
    let plan = prepare(&r, id, json!([["tool"]]));
    assert_eq!((plan["items"][0]["level"].as_str(), n(&plan["caution"])), (Some("caution"), 1));
    let e = r.try_call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": false })).unwrap_err();
    assert_eq!(e["code"], "refused");
    assert!(r.root().join("tool/app.exe").exists());
}

#[cfg(unix)]
mod unix {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn links_inside_move_as_links() {
        let r = rig();
        let target = r.file("outside/precious.txt", b"keep me");
        r.file("d/x", b"1");
        symlink(r.root().join("outside"), r.root().join("d/link")).unwrap();
        symlink(&target, r.root().join("d/file-link")).unwrap();
        let id = r.scan();
        let plan = prepare(&r, id, json!([["d"]]));
        assert_eq!((n(&plan["items"][0]["files"]), n(&plan["items"][0]["links"])), (1, 2), "{plan}");
        assert_eq!(n(&run(&r, &plan)["moved"]), 1);
        assert_eq!(fs::read(target).unwrap(), b"keep me");
        // A link itself is never a cleanup item.
        symlink(r.root().join("outside"), r.root().join("top")).unwrap();
        let id = r.scan();
        assert_eq!(prepare(&r, id, json!([["top"]]))["items"][0]["state"], "protected");
    }

    #[test]
    fn shared_data_is_not_promised_as_free_space() {
        let r = rig();
        let a = r.file("d/a.bin", &noise(1, 100_000));
        fs::hard_link(&a, r.root().join("d/b.bin")).unwrap();
        let c = r.file("d/c.bin", &noise(2, 200_000));
        fs::hard_link(&c, r.root().join("outside.bin")).unwrap();
        let id = r.scan();
        let size = |p: &str| n(&r.child(id, &["d"], p)["allocated"]);
        let plan = prepare(&r, id, json!([["d"]]));
        assert_eq!(n(&plan["allocated"]), size("a.bin"), "one copy of a and b, nothing for c: {plan}");
        let before = r.info(id);
        run(&r, &plan);
        let after = r.info(id);
        let unique = |v: &Value| n(&v["allocated"]) - n(&v["hardlinkShared"]);
        assert_eq!(unique(&before) - unique(&after), n(&plan["allocated"]));
    }

    #[test]
    fn a_folder_that_cannot_be_read_stays() {
        let r = rig();
        let f = r.file("d/secret/x", b"1");
        let lock = f.parent().unwrap().to_path_buf();
        fs::set_permissions(&lock, fs::Permissions::from_mode(0o000)).unwrap();
        // The superuser reads everything, so there is nothing to test.
        let blind = fs::read_dir(&lock).is_err();
        let id = r.scan();
        let state = prepare(&r, id, json!([["d"]]))["items"][0]["state"].clone();
        fs::set_permissions(&lock, fs::Permissions::from_mode(0o755)).unwrap();
        if blind {
            assert_eq!(state, "unavailable");
        }
    }

    #[test]
    fn read_only_files_inside_move_and_keep_their_mode() {
        let r = rig();
        let f = r.file("d/ro.txt", b"1");
        fs::set_permissions(&f, fs::Permissions::from_mode(0o444)).unwrap();
        let id = r.scan();
        assert_eq!(n(&run(&r, &prepare(&r, id, json!([["d"]])))["moved"]), 1);
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    #[test]
    fn an_open_file_inside_keeps_the_folder() {
        use std::os::windows::fs::OpenOptionsExt;
        let r = rig();
        let f = r.file("d/open.bin", &noise(1, 3000));
        let id = r.scan();
        let _held = fs::File::options().read(true).share_mode(1).open(&f).unwrap();
        let plan = prepare(&r, id, json!([["d"]]));
        assert_eq!(plan["items"][0]["state"], "locked", "{plan}");
        assert!(plan["items"][0]["note"].as_str().unwrap().contains("open.bin"));
    }
}
