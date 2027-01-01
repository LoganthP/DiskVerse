//! Measures the engine on a generated tree or an existing folder.
//!
//! cargo run --release -p diskverse-core --example bench -- [--files N | --path DIR]

use diskverse_core::{api::*, Engine};
use serde_json::{json, Value};
use std::{
    fs,
    path::PathBuf,
    sync::{mpsc, Mutex},
    time::Instant,
};

fn rss_mb(field: &str) -> f64 {
    let s = fs::read_to_string("/proc/self/status").unwrap_or_default();
    let line = s.lines().find(|l| l.starts_with(field)).unwrap_or_default();
    line.split_whitespace().nth(1).and_then(|n| n.parse::<f64>().ok()).unwrap_or(f64::NAN) / 1024.0
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let opt = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let work = std::env::temp_dir().join(format!("dv-bench-{}", std::process::id()));
    let root = match opt("--path") {
        Some(p) => PathBuf::from(p),
        None => {
            let n: usize = opt("--files").and_then(|s| s.parse().ok()).unwrap_or(200_000);
            let root = work.join("tree");
            let t = Instant::now();
            // Shaped like a real system drive: under five files per folder, eight levels deep,
            // mostly tiny files, a few percent above 1 MB (sparse, so generation stays quick).
            for i in 0..n {
                let f = i / 5;
                let d = root.join(format!(
                    "a{}/b{}/c{}/d{}/e{}/f{f}",
                    f % 7,
                    f / 7 % 11,
                    f / 77 % 13,
                    f / 1001 % 17,
                    f / 17017 % 19
                ));
                if i % 5 == 0 {
                    fs::create_dir_all(&d).unwrap();
                }
                let ext = ["txt", "jpg", "js", "mp4", "zip"][i % 5];
                let file = fs::File::create(d.join(format!("file-{i}.{ext}"))).unwrap();
                file.set_len(if i % 50 == 0 { (1 << 20) + (i as u64 * 7919) % (300 << 20) } else { (i % 4000) as u64 })
                    .unwrap();
            }
            println!("generated {n} files in {:.1}s", t.elapsed().as_secs_f64());
            root
        }
    };
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let e = Engine::open(&work.join("data"), move |ev| {
        if let Event::ScanFinished(f) = ev {
            let _ = tx.lock().unwrap().send(f);
        }
    })
    .unwrap();
    let call = |cmd: &str, a: Value| {
        let t = Instant::now();
        let r: Request = serde_json::from_value(json!({ "cmd": cmd, "args": a })).unwrap();
        let v = e.handle(r).unwrap();
        (v, t.elapsed().as_secs_f64() * 1000.0)
    };
    println!("idle memory: {:.0} MB", rss_mb("VmRSS"));
    let mut ids = vec![];
    for round in ["first scan", "repeat scan"] {
        let t = Instant::now();
        e.start_scan(&[root.to_string_lossy().into_owned()]).unwrap();
        let f = rx.recv().unwrap();
        let s = t.elapsed().as_secs_f64();
        let (all, _) = call("snapshots", Value::Null);
        let n = all[0]["files"].as_u64().unwrap() + all[0]["dirs"].as_u64().unwrap();
        let (st, _) = call("storage", Value::Null);
        println!(
            "{round}: {} items in {s:.2}s = {:.0} items/s, status {}, history {:.1} MB, peak memory {:.0} MB",
            n,
            n as f64 / s,
            f.status,
            st["database"].as_f64().unwrap() / 1e6,
            rss_mb("VmHWM")
        );
        ids.push(f.snapshot.unwrap());
    }
    let id = ids[1];
    // The generated large files are sparse and occupy nothing, so rank by file size.
    let mut st = serde_json::to_value(e.settings()).unwrap();
    st["metric"] = "logical".into();
    call("setSettings", json!({ "settings": st }));
    for (what, cmd, a) in [
        ("inspect the scan root", "inspect", json!({ "snapshot": id, "path": [] })),
        (
            "large files, top 100",
            "files",
            json!({ "snapshot": id, "path": [], "filter": {}, "sort": "size", "desc": true, "metric": "logical", "limit": 100 }),
        ),
        (
            "large files, videos only",
            "files",
            json!({ "snapshot": id, "path": [], "filter": { "categories": ["videos"] }, "sort": "size", "desc": true, "limit": 100 }),
        ),
        (
            "large files, videos only, first answer",
            "files",
            json!({ "snapshot": id, "path": [], "filter": { "categories": ["videos"] }, "sort": "size", "desc": true, "metric": "logical", "limit": 100, "quick": true }),
        ),
        ("intelligence charts", "analytics", json!({ "snapshot": id })),
        ("insights", "insights", json!({ "snapshot": id })),
        (
            "treemap (3000 nodes)",
            "tree",
            json!({ "snapshot": id, "path": [], "depth": 6, "maxNodes": 3000, "metric": "allocated" }),
        ),
        ("open a folder", "children", json!({ "snapshot": id, "path": [], "limit": 200 })),
        (
            "name search, all files",
            "files",
            json!({ "snapshot": id, "path": [], "filter": { "name": "file-77" }, "limit": 100 }),
        ),
        (
            "name search, first results",
            "files",
            json!({ "snapshot": id, "path": [], "filter": { "name": "file-77" }, "sort": "size", "desc": true, "limit": 12, "quick": true }),
        ),
        ("age chart", "ages", json!({ "snapshot": id, "path": [], "cats": [] })),
        (
            "files of one period",
            "ageFiles",
            json!({ "snapshot": id, "path": [], "cats": [], "span": { "kind": "months", "from": 0, "to": 9999 }, "metric": "logical", "limit": 500 }),
        ),
        (
            "files over 1 GB",
            "files",
            json!({ "snapshot": id, "path": [], "filter": { "minSize": 1u64 << 30 }, "limit": 100 }),
        ),
        ("compare snapshots", "diff", json!({ "before": ids[0], "after": ids[1] })),
        ("cleanup plan", "planner", json!({ "snapshot": id })),
    ] {
        println!("{what}: {:.1} ms", call(cmd, a).1);
    }
    // Whole folders: what is checked on disk before and during a move, and the refreshed totals.
    let (kids, _) = call("children", json!({ "snapshot": id, "path": [], "limit": 200, "sort": "size", "desc": true }));
    let dir = kids["items"].as_array().unwrap().iter().find(|i| i["isDir"] == true).unwrap().clone();
    let path = json!([dir["path"]]);
    println!("whole folder with {} files:", dir["files"]);
    println!("  measure: {:.1} ms", call("measure", json!({ "snapshot": id, "paths": path })).1);
    println!(
        "  add to review: {:.1} ms",
        call("queueAdd", json!({ "snapshot": id, "paths": path, "source": "manual" })).1
    );
    println!("  insights after that: {:.1} ms", call("insights", json!({ "snapshot": id })).1);
    let (plan, ms) = call("cleanupPrepare", json!({ "snapshot": id, "paths": path }));
    println!("  check on disk: {ms:.1} ms, {}", plan["items"][0]["state"]);
    if std::env::args().any(|a| a == "--move") {
        let (r, ms) = call("cleanupExecute", json!({ "token": plan["token"], "acknowledgeCaution": true }));
        println!("  move and refresh totals: {ms:.1} ms, moved {}", r["moved"]);
        println!(
            "  open the map again: {:.1} ms",
            call("children", json!({ "snapshot": id, "path": [], "limit": 200 })).1
        );
    }
    println!("peak memory: {:.0} MB", rss_mb("VmHWM"));
    drop(e);
    if opt("--keep").is_none() {
        let _ = fs::remove_dir_all(&work);
    }
}
