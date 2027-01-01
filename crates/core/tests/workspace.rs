//! Comparing folders, looking inside files, finding paths and the age of files.
mod common;
use common::*;
use serde_json::{json, Value};
use std::{fs, time::Duration, time::SystemTime};

fn age(p: &std::path::Path, days: u64) {
    let t = SystemTime::now() - Duration::from_secs(days * 86_400);
    fs::File::options().write(true).open(p).unwrap().set_modified(t).unwrap();
}

#[test]
fn two_folders_compare_within_and_across_scans() {
    let r = Rig::new();
    for side in ["a", "b"] {
        let p = r.file(&format!("{side}/same.bin"), &noise(1, 70_000));
        age(&p, 10);
        let q = r.file(&format!("{side}/sub/deep.bin"), &noise(2, 30_000));
        age(&q, 10);
    }
    // One second apart, as after copying to a USB stick.
    let p = r.root().join("b/same.bin");
    let t = fs::metadata(&p).unwrap().modified().unwrap() + Duration::from_secs(1);
    fs::File::options().write(true).open(&p).unwrap().set_modified(t).unwrap();
    r.file("a/only-a.bin", &noise(3, 5_000));
    r.file("b/only-b.bin", &noise(4, 9_000));
    r.file("a/x.txt", b"one");
    r.file("b/x.txt", b"other");
    let id = r.scan();
    let c = r.call("compareFolders", json!({ "snapshot": id, "a": ["a"], "b": ["b"] }));
    assert_eq!((c["same"].as_u64(), c["different"].as_u64()), (Some(2), Some(1)), "{c}");
    assert_eq!((c["onlyA"]["count"].as_u64(), c["onlyB"]["logical"].as_u64()), (Some(1), Some(9_000)));
    assert_eq!((c["filesA"].as_u64(), c["filesB"].as_u64()), (Some(4), Some(4)));
    let l = r.call("compareLevel", json!({ "snapshot": id, "a": ["a"], "b": ["b"], "path": [] }));
    let state = |n: &str| l.as_array().unwrap().iter().find(|x| x["name"] == n).unwrap()["state"].clone();
    let states = ["same.bin", "sub", "x.txt", "only-a.bin", "only-b.bin"].map(state);
    assert_eq!(json!(states), json!(["same", "same", "changed", "removed", "added"]));
    // Nested folders make no sense within one scan, but the same folder in two scans does.
    assert!(r.try_call("compareFolders", json!({ "snapshot": id, "a": ["a"], "b": ["a", "sub"] })).is_err());
    let other = r.scan_result(&r.root().join("b")).snapshot.unwrap();
    let x = r.call("compareFolders", json!({ "snapshot": id, "a": ["a"], "b": [], "other": other }));
    assert_eq!(
        (x["same"].as_u64(), x["oneScan"].as_bool(), x["duplicatesChecked"].as_bool()),
        (Some(2), Some(false), Some(false))
    );
}

#[test]
fn previews_show_text_and_media_but_nothing_else() {
    let r = Rig::new();
    r.file("notes.md", "# Title\nünï".as_bytes());
    r.file("photo.png", &noise(1, 3_000));
    r.file("tool.exe", b"MZ\0\0\x01\x02");
    r.file("page.html", b"<script>alert(1)</script>");
    let id = r.scan();
    let look = |n: &str| r.call("preview", json!({ "snapshot": id, "path": [n] }));
    assert_eq!(look("notes.md"), json!({ "kind": "text", "text": "# Title\nünï", "truncated": false }));
    assert_eq!(look("page.html")["kind"], "text", "web pages are shown as source");
    assert_eq!(look("tool.exe")["kind"], "none");
    let p = look("photo.png");
    let (mime, part) = r.engine.media(p["token"].as_str().unwrap(), None).unwrap();
    assert_eq!((mime, part.body), ("image/png", noise(1, 3_000)));
    assert!(r.engine.media("guess", None).is_err());
    for _ in 0..4 {
        look("photo.png");
    }
    assert!(r.engine.media(p["token"].as_str().unwrap(), None).is_err(), "old tokens end");
}

#[test]
fn a_quick_name_search_answers_from_the_index() {
    let r = Rig::new();
    r.file("a/Dune Part Two.mkv", &noise(1, 3 << 20));
    r.file("b/dune.nfo", b"small");
    r.file("dune/other.mkv", &noise(2, 2 << 20));
    let id = r.scan();
    let ask = |quick: bool| {
        r.call("files", json!({ "snapshot": id, "path": [], "filter": { "name": "DUNE" }, "sort": "size", "desc": true, "limit": 10, "quick": quick }))
    };
    let (fast, full) = (ask(true), ask(false));
    assert_eq!((fast["items"].as_array().unwrap().len(), fast["complete"].as_bool()), (1, Some(false)), "{fast}");
    assert_eq!(fast["items"][0]["name"], "Dune Part Two.mkv");
    assert_eq!(full["items"].as_array().unwrap().len(), 2);
}

#[test]
fn an_absolute_path_leads_to_its_scan() {
    let r = Rig::new();
    let p = r.file("docs/tax/2024.pdf", &noise(1, 2_000));
    let outer = r.scan();
    let inner = r.scan_result(&r.root().join("docs")).snapshot.unwrap();
    let hits = r.call("locate", json!({ "path": p.to_string_lossy() }));
    assert_eq!((hits[0]["snapshot"].as_i64(), &hits[0]["path"]), (Some(inner), &json!(["tax", "2024.pdf"])), "{hits}");
    assert_eq!((hits[1]["snapshot"].as_i64(), hits[1]["isDir"].as_bool()), (Some(outer), Some(false)));
    let near = r.call("locate", json!({ "path": r.root().join("docs/nope/x").to_string_lossy() }));
    assert_eq!((near[0]["found"].as_bool(), &near[0]["path"]), (Some(false), &json!([])));
    assert_eq!(r.call("locate", json!({ "path": "/somewhere/else" })), json!([]));
    assert_eq!(
        r.call("exists", json!({ "snapshot": outer, "paths": [["docs"], ["docs", "gone"], []] })),
        json!([true, false, true])
    );
}

#[test]
fn ages_add_up_and_lead_to_their_files() {
    let r = Rig::new();
    let mb = 1 << 20;
    for (n, days) in [("new.mp4", 1), ("mid.mp4", 200), ("old.zip", 1500)] {
        let p = r.file(&format!("d/{n}"), &noise(days, 2 * mb));
        age(&p, days);
    }
    let zip = r.file("d/placeholder.zip", &noise(9, mb));
    age(&zip, 20_000);
    let id = r.scan();
    if cfg!(not(windows)) {
        // The real creation date is today, which would make old dates "carried over".
        r.sql("UPDATE file_index SET created=0");
    }
    let a = r.call("ages", json!({ "snapshot": id, "path": [], "cats": [] }));
    if cfg!(windows) {
        return;
    }
    let months = a["months"].as_array().unwrap();
    assert_eq!((months.len(), a["undated"]["count"].as_u64()), (3, Some(1)), "{a}");
    let oldest = months[0]["month"].as_i64().unwrap();
    let ask = |span: Value, cats: Value| {
        r.call(
            "ageFiles",
            json!({ "snapshot": id, "path": ["d"], "cats": cats, "span": span, "metric": "logical", "limit": 10 }),
        )
    };
    let f = ask(json!({ "kind": "months", "from": oldest, "to": oldest + 2 }), json!([]));
    assert_eq!((f["items"][0]["name"].as_str(), f["total"]["count"].as_u64()), (Some("old.zip"), Some(1)));
    assert_eq!(ask(json!({ "kind": "undated" }), json!([]))["items"][0]["trust"], "unreliable");
    assert_eq!(ask(json!({ "kind": "months", "from": 0, "to": 9999 }), json!(["videos"]))["total"]["count"], 2);
}
