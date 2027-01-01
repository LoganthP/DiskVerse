mod common;
use common::*;
use serde_json::{json, Value};
use std::time::Duration;

const MB: usize = 1 << 20;

fn names(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap().to_string()).collect()
}

fn library() -> (Rig, i64) {
    let r = Rig::new();
    r.file("Videos/a.mp4", &noise(1, 5 * MB));
    r.file("Videos/trip/b.mp4", &noise(2, 3 * MB));
    r.file("Videos/notes.txt", &noise(3, 900));
    r.file("Work/x.zip", &noise(4, 4 * MB));
    r.file("Work/deep/er/still/c.MP4", &noise(5, 2 * MB));
    r.file("Work/small.mp4", &noise(6, 50_000));
    r.file("Work0/decoy.mp4", &noise(7, 6 * MB));
    let id = r.scan();
    (r, id)
}

#[test]
fn the_index_and_a_full_search_agree() {
    let (r, id) = library();
    for filter in [
        json!({ "minSize": MB }),
        json!({ "minSize": 2 * MB, "maxSize": 4 * MB }),
        json!({ "minSize": MB, "extensions": [".mp4"] }),
        json!({ "minSize": MB, "categories": ["archives"] }),
    ] {
        for path in [json!([]), json!(["Work"]), json!(["Work", "deep"])] {
            for sort in ["size", "name", "modified", "type"] {
                // A name filter that matches everything forces the full search.
                let mut slow = filter.clone();
                slow["name"] = ".".into();
                let ask = |f: &Value| {
                    r.call(
                        "files",
                        json!({ "snapshot": id, "path": path, "filter": f, "sort": sort, "desc": true, "limit": 50 }),
                    )
                };
                let (a, b) = (ask(&filter), ask(&slow));
                for k in ["matched", "matchedLogical", "matchedAllocated", "complete"] {
                    assert_eq!(a[k], b[k], "{k} for {filter} in {path}");
                }
                let set = |v: &Value| {
                    let mut n = names(&v["items"]);
                    n.sort();
                    n
                };
                assert_eq!(set(&a), set(&b));
                if sort == "size" {
                    assert_eq!(names(&a["items"]), names(&b["items"]));
                }
            }
        }
    }
}

#[test]
fn quick_answers_say_when_they_are_partial() {
    let (r, id) = library();
    let ask = |quick: bool, limit: u32| {
        r.call(
            "files",
            json!({ "snapshot": id, "path": [], "filter": { "extensions": ["mp4"] }, "sort": "size",
            "desc": true, "limit": limit, "quick": quick }),
        )
    };
    let (q, full) = (ask(true, 50), ask(false, 50));
    assert_eq!((q["complete"].as_bool(), q["matched"].as_u64()), (Some(false), Some(4)));
    assert_eq!((full["complete"].as_bool(), full["matched"].as_u64()), (Some(true), Some(5)));
    // The largest three of everything need no search: totals come from the snapshot.
    let top =
        r.call("files", json!({ "snapshot": id, "path": [], "filter": {}, "sort": "size", "desc": true, "limit": 3 }));
    assert_eq!(names(&top["items"]), ["decoy.mp4", "a.mp4", "x.zip"]);
    assert_eq!((top["matched"].as_u64(), top["complete"].as_bool()), (Some(7), Some(true)));
}

#[test]
fn an_index_is_rebuilt_when_missing_and_dropped_when_old() {
    let (r, id) = library();
    let rows = |id: i64| r.sql(&format!("SELECT COUNT(*) FROM file_index WHERE snapshot_id={id}"));
    assert_eq!(rows(id), 5);
    let q =
        json!({ "snapshot": id, "path": [], "filter": { "minSize": MB }, "sort": "size", "desc": true, "limit": 9 });
    let before = r.call("files", q.clone());
    // As left behind by version 1.0, which had no index.
    r.sql("DELETE FROM file_index");
    r.sql("UPDATE snapshots SET indexed=0");
    assert_eq!(r.call("files", q), before);
    assert_eq!(rows(id), 5);
    let later: Vec<i64> = (0..3).map(|_| r.scan()).collect();
    assert_eq!((rows(id), rows(later[0]), rows(later[1]), rows(later[2])), (0, 0, 5, 5));
}

#[test]
fn file_queries_use_the_indexes() {
    let (r, _) = library();
    let db = std::fs::read_dir(&r.data)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.extension().is_some_and(|x| x == "db"));
    let c = rusqlite::Connection::open(db.unwrap()).unwrap();
    for (w, index) in [
        ("allocated>=1048576 ORDER BY allocated DESC, path LIMIT 100", "file_index_allocated"),
        ("logical>=1048576 ORDER BY logical DESC, path LIMIT 100", "file_index_logical"),
        ("path>'a/' AND path<'a0'", "file_index_path"),
        ("ext IN ('zip') ORDER BY allocated DESC, path LIMIT 100", "file_index_ext"),
        ("cat IN (1) ORDER BY allocated DESC, path LIMIT 100", "file_index_cat"),
        ("modified>0 AND modified<9 ", "file_index_modified"),
    ] {
        let plan: Vec<String> = c
            .prepare(&format!("EXPLAIN QUERY PLAN SELECT path FROM file_index WHERE snapshot_id=1 AND {w}"))
            .unwrap()
            .query_map([], |r| r.get(3))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert!(plan.iter().any(|p| p.contains(index)), "{w}: {plan:?}");
    }
}

#[test]
fn category_filters_show_sizes_of_matching_files_only() {
    let (r, id) = library();
    let v = r.call("children", json!({ "snapshot": id, "path": [], "limit": 99, "cats": ["videos"], "metric": "logical", "sort": "size", "desc": true }));
    let got: Vec<_> =
        v["items"].as_array().unwrap().iter().map(|x| (x["name"].clone(), x["logical"].as_u64().unwrap())).collect();
    assert_eq!(
        got,
        [(json!("Videos"), 8 * MB as u64), (json!("Work0"), 6 * MB as u64), (json!("Work"), 2 * MB as u64 + 50_000)]
    );
    let t = r.call(
        "tree",
        json!({ "snapshot": id, "path": [], "depth": 5, "maxNodes": 500, "metric": "logical", "cats": ["archives"] }),
    );
    assert_eq!(t["logical"], 4 * MB);
    assert_eq!(names(&t["children"]), ["Work"]);
}

#[test]
fn placeholder_dates_are_never_called_old() {
    let r = Rig::new();
    let p = r.file("models/weights.bin", &noise(1, 3 * MB));
    // 1980-01-01, the date ZIP tools write when they do not know better.
    let t = std::time::UNIX_EPOCH + Duration::from_secs(315_532_800);
    std::fs::File::options()
        .write(true)
        .open(&p)
        .unwrap()
        .set_times(std::fs::FileTimes::new().set_modified(t))
        .unwrap();
    r.settings(json!({ "cleanupMinSize": MB, "largeFileSize": 2 * MB, "oldFileDays": 365 }));
    let id = r.scan();
    r.sql("UPDATE file_index SET created=modified");
    let plan = r.call("planner", json!({ "snapshot": id }));
    let c = &plan["candidates"][0];
    let kinds: Vec<_> = c["reasons"].as_array().unwrap().iter().map(|r| r["kind"].clone()).collect();
    assert_eq!(
        (kinds, &c["dates"]["trust"], &c["score"]["age"]),
        (vec![json!("large")], &json!("unreliable"), &json!(0))
    );
    assert_eq!(plan["undated"], 1);
    let a = r.call("analytics", json!({ "snapshot": id }));
    assert_eq!(a["undated"]["count"], 1);
    assert!(a["ages"].as_array().unwrap().iter().all(|b| b["count"] == 0));
    assert_eq!(
        r.call("inspect", json!({ "snapshot": id, "path": ["models", "weights.bin"] }))["dates"]["trust"],
        "unreliable"
    );
}

#[test]
fn parts_of_a_backup_are_reported_as_one_unit() {
    let r = Rig::new();
    let film = noise(9, 3 * MB);
    r.file("Apple/MobileSync/Backup/0001/ab/ab12", &film);
    r.file("Apple/MobileSync/Backup/0001/cd/cd34", &noise(2, 4 * MB));
    r.file("Movies/film.mp4", &film);
    r.settings(json!({ "cleanupMinSize": MB, "largeFileSize": 2 * MB }));
    let id = r.scan();
    let groups = r.duplicates(id, 1);
    let g = &groups["groups"][0];
    let keep = &g["files"][g["keep"].as_u64().unwrap() as usize];
    assert_eq!(keep["managed"], "iPhone and iPad backups", "the copy inside the backup is the one that stays");
    let plan = r.call("planner", json!({ "snapshot": id }));
    assert_eq!(names(&plan["candidates"]), ["film.mp4"]);
    assert_eq!(plan["managedSkipped"]["count"], 2);
    assert_eq!(r.child(id, &["Apple", "MobileSync", "Backup", "0001", "ab"], "ab12")["cat"], "archives");
    let owner =
        &r.call("inspect", json!({ "snapshot": id, "path": ["Apple", "MobileSync", "Backup", "0001"] }))["managed"];
    assert_eq!(owner["name"], "iPhone and iPad backups");
}

#[test]
fn folders_are_compared_by_content_and_structure() {
    let r = Rig::new();
    for d in ["one", "two"] {
        let p = r.file(&format!("{d}/same/s.bin"), &noise(1, 2 * MB));
        age(&p, 3);
    }
    let day = std::time::SystemTime::now() - Duration::from_secs(9 * 86_400);
    for d in ["one", "two"] {
        let f = std::fs::File::options().write(true).open(r.root().join(d).join("same/s.bin")).unwrap();
        f.set_times(std::fs::FileTimes::new().set_modified(day)).unwrap();
    }
    r.file("one/changed.bin", &noise(2, 10));
    r.file("two/changed.bin", &noise(2, 20));
    r.file("one/only.bin", &noise(3, 30));
    let id = r.scan();
    let ask = || r.call("compareFolders", json!({ "snapshot": id, "a": ["one"], "b": ["two"] }));
    let c = ask();
    assert_eq!(
        (&c["same"], &c["different"], &c["onlyA"]["count"], &c["onlyB"]["count"]),
        (&json!(1), &json!(1), &json!(1), &json!(0))
    );
    assert_eq!((&c["duplicatesChecked"], &c["largestOnlyA"][0]["path"]), (&json!(false), &json!(["only.bin"])));
    r.duplicates(id, 1);
    let c = ask();
    assert_eq!((&c["sharedGroups"], c["sharedBytes"].as_u64()), (&json!(1), Some(2 * MB as u64)));
    for (a, b) in [(json!(["one"]), json!(["one"])), (json!(["one"]), json!(["one", "same"]))] {
        assert!(r.try_call("compareFolders", json!({ "snapshot": id, "a": a, "b": b })).is_err());
    }
}

#[test]
fn reports_contain_the_measured_figures() {
    let (r, id) = library();
    let csv = r.tmp.path().join("report.csv");
    r.call("report", json!({ "snapshot": id, "target": csv }));
    let t = std::fs::read_to_string(&csv).unwrap();
    assert!(t.starts_with("\u{feff}section,item,count"));
    assert!(t.contains(&format!("\"Largest files\",\"Work0/decoy.mp4\",,{}", 6 * MB)), "{t}");
    let pdf = r.tmp.path().join("report.pdf");
    r.call("report", json!({ "snapshot": id, "target": pdf }));
    let b = std::fs::read(&pdf).unwrap();
    assert!(b.starts_with(b"%PDF-") && b.len() > 8_000);
    if let Some(keep) = std::env::var_os("KEEP_REPORT") {
        std::fs::write(keep, &b).unwrap();
    }
    assert!(r.try_call("report", json!({ "snapshot": id, "target": r.tmp.path().join("report.docx") })).is_err());
    assert_eq!(
        std::fs::read_dir(r.tmp.path())
            .unwrap()
            .filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().contains("partial"))
            .count(),
        0
    );
}

#[test]
fn remembered_answers_are_dropped_when_data_changes() {
    let (r, id) = library();
    let queued = |v: Value| v["candidates"].as_array().unwrap().iter().filter(|c| c["queued"] == true).count();
    r.settings(json!({ "cleanupMinSize": MB, "largeFileSize": 4 * MB }));
    assert_eq!(queued(r.call("planner", json!({ "snapshot": id }))), 0);
    r.call("queueAdd", json!({ "snapshot": id, "paths": [["Videos", "a.mp4"]], "source": "manual" }));
    assert_eq!(queued(r.call("planner", json!({ "snapshot": id }))), 1);
    r.settings(json!({ "cleanupMinSize": MB, "largeFileSize": 40 * MB }));
    assert_eq!(r.call("planner", json!({ "snapshot": id }))["totalCandidates"], 0);
}

#[test]
fn performance_figures_come_from_real_calls() {
    let (r, id) = library();
    r.call("inspect", json!({ "snapshot": id, "path": [] }));
    let p = r.call("performance", Value::Null);
    let c = p["calls"].as_array().unwrap().iter().find(|c| c["name"] == "Inspect").unwrap();
    assert_eq!(c["count"], 1);
    assert!(p["memory"].as_u64().unwrap() > 0);
    assert_eq!((p["scan"]["files"].as_u64(), p["cleanup"].is_null()), (Some(7), true));
}
