//! Evidence-based observations. Every sentence is computed from a stored snapshot.

use crate::{
    classify::{self, Category},
    dates,
    duplicates::GroupView,
    model::*,
    query::{FileFilter, Item, Snap, SortKey},
    scanner::HotFolder,
    settings::Settings,
    timemachine, util, Result,
};
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Insight {
    pub id: &'static str,
    /// "size", "growth", "duplicates", "age" or "limits"
    pub kind: &'static str,
    pub title: String,
    pub detail: String,
    pub bytes: u64,
    /// Share of the scanned data, 0-100, where it is meaningful.
    pub share: Option<f64>,
    /// Where the evidence can be inspected.
    pub view: &'static str,
    pub path: Option<Vec<String>>,
    pub evidence: Vec<Item>,
}

/// Where Windows keeps recycled files on every drive.
const BIN: &str = "$Recycle.Bin";

pub struct Input<'a> {
    pub snap: &'a Snap<'a>,
    /// The scan as recorded, for comparing it with `previous`.
    pub recorded: &'a Snap<'a>,
    pub previous: Option<&'a Snap<'a>>,
    pub groups: Option<&'a [GroupView]>,
    pub hot: &'a [HotFolder],
    pub managed: &'a [crate::managed::Managed],
    pub unread: u64,
    pub settings: &'a Settings,
    pub now: i64,
}

pub fn build(i: &Input) -> Result<Vec<Insight>> {
    let (snap, s) = (i.snap, i.settings);
    let metric = if s.metric == "logical" { Metric::Logical } else { Metric::Allocated };
    let total = if metric == Metric::Logical { snap.logical } else { snap.allocated };
    let fmt = |n| util::bytes(n, s.binary());
    let pct = |n| util::percent(n, total);
    let mut out = Vec::new();
    if total == 0 {
        return Ok(out);
    }
    let root = snap.load(&snap.hash)?;

    let mut folders: Vec<&Entry> = root.entries.iter().filter(|e| e.dir.is_some()).collect();
    folders.sort_by_key(|e| std::cmp::Reverse(e.size(metric)));
    if let Some(top) = folders.first().filter(|e| pct(e.size(metric)) >= 10.0) {
        let n = top.size(metric);
        out.push(Insight {
            id: "topFolder",
            kind: "size",
            title: format!("{} holds {:.0}% of the scanned storage", top.name, pct(n)),
            detail: format!("{} in {}.", fmt(n), files(top.dir.as_ref().map_or(0, |d| d.files))),
            bytes: n,
            share: Some(pct(n)),
            view: "universe",
            path: Some(vec![top.name.clone()]),
            evidence: vec![Item::new(&[], top)],
        });
    }
    if folders.len() > 5 {
        let five = &folders[..5];
        let n: u64 = five.iter().map(|e| e.size(metric)).sum();
        out.push(Insight {
            id: "topFive",
            kind: "size",
            title: format!("Your five largest folders account for {:.0}% of the scanned data", pct(n)),
            detail: format!("{} together, out of {} top-level folders.", fmt(n), folders.len()),
            bytes: n,
            share: Some(pct(n)),
            view: "universe",
            path: Some(vec![]),
            evidence: five.iter().map(|e| Item::new(&[], e)).collect(),
        });
    }

    let cat_size = |c: Category| {
        let x = &root.cats[c as usize];
        if metric == Metric::Logical {
            x.logical
        } else {
            x.allocated
        }
    };
    if let Some(c) = classify::ALL.into_iter().filter(|c| *c != Category::Other).max_by_key(|c| cat_size(*c)) {
        let n = cat_size(c);
        if pct(n) >= 20.0 {
            out.push(Insight {
                id: "topCategory",
                kind: "size",
                title: format!(
                    "{} make up {:.0}% of the scanned data",
                    match c {
                        Category::Videos => "Video files",
                        Category::Audio => "Audio files",
                        Category::Images => "Image files",
                        other => other.label(),
                    },
                    pct(n)
                ),
                detail: format!("{} in {}.", fmt(n), files(root.cats[c as usize].files)),
                bytes: n,
                share: Some(pct(n)),
                view: "large",
                path: None,
                evidence: vec![],
            });
        }
    }

    if let Some(h) = i.hot.first().filter(|h| pct(h.own_allocated) >= 5.0) {
        out.push(Insight {
            id: "denseFolder",
            kind: "size",
            title: format!("One folder holds {} directly", fmt(h.own_allocated)),
            detail: format!(
                "{} contains {} of its own, not counting subfolders.",
                if h.path.is_empty() { snap.root.clone() } else { h.path.join(" / ") },
                files(h.files)
            ),
            bytes: h.own_allocated,
            share: Some(util::percent(h.own_allocated, snap.allocated)),
            view: "universe",
            path: Some(h.path.clone()),
            evidence: vec![],
        });
    }

    crate::index::ensure(snap)?;
    let query = |f: FileFilter| crate::index::query(snap, &[], &f, SortKey::Size, true, metric, 5);
    // Only dates that can be trusted count; a placeholder such as 1980 proves nothing.
    let size = |r: &crate::index::Row| r.entry.size(metric);
    let mut rows: Vec<crate::index::Row> = crate::index::all(snap, 100 << 20)?;
    rows.retain(|r| {
        dates::assess(r.entry.modified, r.entry.created, i.now)
            .idle_days(i.now)
            .is_some_and(|d| d >= s.old_file_days as i64)
    });
    rows.sort_by_key(|r| std::cmp::Reverse(size(r)));
    let old = crate::query::FilePage {
        matched: rows.len() as u64,
        matched_logical: rows.iter().map(|r| r.entry.logical).sum(),
        matched_allocated: rows.iter().map(|r| r.entry.allocated).sum(),
        items: rows.iter().take(5).map(|r| r.item()).collect(),
        complete: true,
    };
    if old.matched > 0 {
        let n = if metric == Metric::Logical { old.matched_logical } else { old.matched_allocated };
        out.push(Insight {
            id: "oldLarge",
            kind: "age",
            title: format!(
                "{} large {} not been modified for {}",
                util::count(old.matched),
                if old.matched == 1 { "file has" } else { "files have" },
                crate::planner::age_text(s.old_file_days as i64)
            ),
            detail: format!("{} in files of 100 MB or more. Not modified does not mean not needed.", fmt(n)),
            bytes: n,
            share: Some(pct(n)),
            view: "planner",
            path: None,
            evidence: old.items,
        });
    }
    let arch = query(FileFilter { min_size: 100 << 20, categories: vec![Category::Archives], ..Default::default() })?;
    if arch.matched > 0 {
        let n = if metric == Metric::Logical { arch.matched_logical } else { arch.matched_allocated };
        out.push(Insight {
            id: "archives",
            kind: "size",
            title: format!("{} large {} {} {}", util::count(arch.matched), if arch.matched == 1 { "archive" } else { "archives" }, if arch.matched == 1 { "uses" } else { "use" }, fmt(n)),
            detail: "Archives and disk images of 100 MB or more. If the contents are already extracted, one of the two may be redundant.".into(),
            bytes: n,
            share: Some(pct(n)),
            view: "planner",
            path: None,
            evidence: arch.items,
        });
    }

    if let Some(p) = find_downloads(snap)? {
        if let Some(e) = snap.entry(&p)?.filter(|e| pct(e.size(metric)) >= 2.0 && e.size(metric) > 100 << 20) {
            let n = e.size(metric);
            out.push(Insight {
                id: "downloads",
                kind: "size",
                title: format!("Downloads takes up {}", fmt(n)),
                detail: format!(
                    "{:.1}% of the scanned data, in {}.",
                    pct(n),
                    files(e.dir.as_ref().map_or(0, |d| d.files))
                ),
                bytes: n,
                share: Some(pct(n)),
                view: "universe",
                path: Some(p.clone()),
                evidence: snap.largest(&p, metric, 5)?,
            });
        }
    }

    if let Some(e) = root.entries.iter().find(|e| e.name.eq_ignore_ascii_case(BIN) && e.size(metric) >= 100 << 20) {
        let n = e.size(metric);
        out.push(Insight {
            id: "recycleBin",
            kind: "size",
            title: format!("The Recycle Bin of this drive holds {}", fmt(n)),
            detail: "Emptying it frees that space. What is in it can be restored until then, not afterwards.".into(),
            bytes: n,
            share: Some(pct(n)),
            view: "universe",
            path: Some(vec![e.name.clone()]),
            evidence: vec![],
        });
    }

    if let Some(m) =
        i.managed.first().filter(|m| pct(if metric == Metric::Logical { m.logical } else { m.allocated }) >= 3.0)
    {
        let n: u64 = i.managed.iter().map(|m| if metric == Metric::Logical { m.logical } else { m.allocated }).sum();
        out.push(Insight {
            id: "managed",
            kind: "size",
            title: format!("{} sit in data that belongs to other programs", fmt(n)),
            detail: format!(
                "Mostly {}. Each program has its own safe way to shrink it, listed in the planner.",
                m.name
            ),
            bytes: n,
            share: Some(pct(n)),
            view: "planner",
            path: None,
            evidence: vec![],
        });
    }

    if let Some(gs) = i.groups {
        let n: u64 = gs.iter().map(|g| g.reclaimable).sum();
        let extra: usize =
            gs.iter().map(|g| g.files.iter().enumerate().filter(|(i, f)| *i != g.keep && f.removable()).count()).sum();
        if n > 0 {
            let sets = gs.iter().filter(|g| g.reclaimable > 0).count() as u64;
            out.push(Insight {
                id: "duplicates",
                kind: "duplicates",
                title: format!(
                    "{} confirmed duplicate {} could potentially reclaim {}",
                    util::count(extra as u64),
                    if extra == 1 { "file" } else { "files" },
                    fmt(n)
                ),
                detail: format!(
                    "Verified byte for byte in {} {}.",
                    util::count(sets),
                    if sets == 1 { "group" } else { "groups" }
                ),
                bytes: n,
                share: Some(util::percent(n, snap.allocated)),
                view: "duplicates",
                path: None,
                evidence: vec![],
            });
        }
    }

    if let Some(prev) = i.previous {
        let d = timemachine::diff(prev, i.recorded, &|| true)?;
        let driver = d.driver.map(|mut g| {
            // What is inside the bin has invented names; the bin itself is the answer.
            if let Some(b) = d.growing.iter().find(|b| b.path.len() == 1 && in_bin(&g.path) && in_bin(&b.path)) {
                g = b.clone();
            }
            g
        });
        if let Some(g) = driver.filter(|g| g.after_allocated.saturating_sub(g.before_allocated) >= 50 << 20) {
            let n = g.after_allocated - g.before_allocated;
            let days = ((snap.finished - prev.finished) as f64 / util::DAY_MS as f64).max(0.01);
            out.push(Insight {
                id: "growth",
                kind: "growth",
                title: if in_bin(&g.path) {
                    format!("The Recycle Bin grew by {} since the previous scan", fmt(n))
                } else {
                    format!("{} grew by {} since the previous scan", short(&g.path), fmt(n))
                },
                detail: if days >= 1.0 {
                    format!(
                        "From {} to {}, about {} per day.",
                        fmt(g.before_allocated),
                        fmt(g.after_allocated),
                        fmt((n as f64 / days) as u64)
                    )
                } else {
                    format!("From {} to {}.", fmt(g.before_allocated), fmt(g.after_allocated))
                },
                bytes: n,
                share: None,
                view: "timemachine",
                path: Some(g.path),
                evidence: vec![],
            });
        }
    }
    if i.unread > 0 {
        out.push(Insight {
            id: "unread",
            kind: "limits",
            title: format!(
                "{} {} could not be read",
                util::count(i.unread),
                if i.unread == 1 { "location" } else { "locations" }
            ),
            detail: "Their size is unknown and missing from every number shown. The scan details list each one.".into(),
            bytes: 0,
            share: None,
            view: "history",
            path: None,
            evidence: vec![],
        });
    }
    Ok(out)
}

/// `1 file`, `1,715,050 files`
fn files(n: u64) -> String {
    format!("{} {}", util::count(n), if n == 1 { "file" } else { "files" })
}

fn in_bin(p: &[String]) -> bool {
    p.first().is_some_and(|n| n.eq_ignore_ascii_case(BIN))
}

/// The end of a long path; the full one travels in `path`.
fn short(p: &[String]) -> String {
    match p.len() {
        0..=2 => p.join(" / "),
        n => format!("… / {}", p[n - 2..].join(" / ")),
    }
}

/// The largest folder called "Downloads" within the first levels of the scan.
pub fn find_downloads(snap: &Snap) -> Result<Option<Vec<String>>> {
    if snap.root.replace('\\', "/").rsplit('/').next().is_some_and(|n| n.eq_ignore_ascii_case("downloads")) {
        return Ok(None);
    }
    let mut best: Option<(u64, Vec<String>)> = None;
    snap.walk(
        &[],
        |e, p| p.len() < 3 && !e.name.eq_ignore_ascii_case("downloads"),
        |p, e| {
            if e.dir.is_some()
                && e.name.eq_ignore_ascii_case("downloads")
                && best.as_ref().is_none_or(|b| b.0 < e.allocated)
            {
                let mut path = p.to_vec();
                path.push(e.name.clone());
                best = Some((e.allocated, path));
            }
            Ok(())
        },
    )?;
    Ok(best.map(|b| b.1))
}
