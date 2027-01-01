//! Smart Cleanup Planner: finds review candidates and explains every one of them.
//!
//! Score (0-100), shown to the user with its parts:
//! * size, up to 50: `50 * log2(1 + MiB) / log2(1 + 10240)`, reaching 50 at 10 GiB
//! * evidence, up to 30: byte-verified duplicate 30, folder you marked temporary 20,
//!   same-size repeated download 15, anything else 5
//! * age, up to 20: `20 * days without change on this disk / 730`; 0 when the date is a placeholder
//! * minus 15 when the location needs caution

use crate::{
    classify::{self, Category},
    dates::{self, Dates, Trust},
    duplicates::{GroupView, Run},
    index::{self, Row},
    managed::{self, Managed},
    platform::attr,
    query::{Item, Snap},
    safety::{Level, Policy},
    settings::Settings,
    util, Result,
};
use serde::Serialize;
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::PathBuf,
};

const SHOWN: usize = 2000;
const MB: u64 = 1 << 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Duplicate,
    Large,
    Old,
    Archive,
    Media,
    RepeatedDownload,
    Temporary,
}

#[derive(Debug, Clone, Serialize)]
pub struct Reason {
    pub kind: Kind,
    pub text: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct Score {
    pub total: u32,
    pub size: u32,
    pub evidence: u32,
    pub age: u32,
    pub caution: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    #[serde(flatten)]
    pub item: Item,
    pub reasons: Vec<Reason>,
    /// Byte-verified duplicate with another copy that stays.
    pub confirmed: bool,
    pub group: Option<i64>,
    pub keep: Option<Vec<String>>,
    pub level: Level,
    pub level_reason: Option<String>,
    pub score: Score,
    pub queued: bool,
    pub dates: Dates,
    /// "redundant", "kept", "unique" or "notChecked"
    pub duplicate: &'static str,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct Sum {
    pub count: u64,
    pub logical: u64,
    pub allocated: u64,
}
impl Sum {
    fn add(&mut self, i: &Item) {
        self.count += 1;
        self.logical += i.logical;
        self.allocated += i.allocated;
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    /// Space held by redundant, byte-verified copies.
    pub confirmed: Sum,
    /// Every other candidate, each file counted once however many reasons it has.
    pub review: Sum,
    /// Every file that has this reason. A file can appear under several.
    pub by_kind: BTreeMap<String, Sum>,
    /// Every file once, under its strongest reason. Adds up to `confirmed` plus `review`.
    pub impact: BTreeMap<String, Sum>,
    pub candidates: Vec<Candidate>,
    pub total_candidates: u64,
    pub protected_skipped: u64,
    /// Large or old files left out because they are parts of another program's data.
    pub managed_skipped: Sum,
    pub managed: Vec<Managed>,
    /// Candidates whose date is a placeholder; they are never called old.
    pub undated: u64,
    pub duplicates_checked: bool,
}

/// `report (2).pdf` -> `report.pdf`
fn original_name(name: &str) -> Option<String> {
    let ext = classify::extension(name);
    let (stem, tail) = if ext.is_empty() { (name, "") } else { name.split_at(name.len() - ext.len() - 1) };
    let open = stem.rfind('(')?;
    let digits = stem[open + 1..].strip_suffix(')')?;
    if digits.is_empty() || digits.len() > 3 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let base = stem[..open].trim_end();
    (!base.is_empty()).then(|| format!("{base}{tail}"))
}

pub fn score(allocated: u64, evidence: u32, days: i64, level: Level) -> Score {
    let mb = allocated as f64 / MB as f64;
    let size = (50.0 * (1.0 + mb).log2() / (1.0f64 + 10_240.0).log2()).min(50.0).round() as u32;
    let age = (20.0 * days.max(0) as f64 / 730.0).min(20.0).round() as u32;
    let caution = if level == Level::Caution { 15 } else { 0 };
    Score { total: (size + evidence + age).saturating_sub(caution), size, evidence, age, caution }
}

/// Everything the planner may look at: files above the threshold, and every verified copy.
fn sources(snap: &Snap, min: u64, dups: &HashMap<String, Dup>) -> Result<Vec<Row>> {
    let mut rows = if min >= index::MIN {
        index::ensure(snap)?;
        index::all(snap, min)?
    } else {
        let parts = snap.par_walk(
            &[],
            |e| e.dir.as_ref().is_some_and(|d| d.max_file >= min),
            Vec::new,
            |v: &mut Vec<Row>, p, b| {
                let big = b.entries.iter().filter(|e| {
                    e.dir.is_none() && e.attrs & (attr::LINK | attr::EXCLUDED) == 0 && e.logical.max(e.allocated) >= min
                });
                v.extend(big.map(|e| Row { path: index::join(p, &e.name), entry: e.clone() }));
                Ok(())
            },
        )?;
        parts.into_iter().flatten().collect()
    };
    let have: HashSet<&str> = rows.iter().map(|r| r.path.as_str()).collect();
    let missing: Vec<String> = dups.keys().filter(|p| !have.contains(p.as_str())).cloned().collect();
    for path in missing {
        if let Ok(Some(entry)) = snap.entry(&crate::duplicates::split(&path)) {
            rows.push(Row { path, entry });
        }
    }
    Ok(rows)
}

struct Dup<'a> {
    group: &'a GroupView,
    keep: bool,
}

pub fn plan(
    snap: &Snap,
    found: Option<(&Run, &[GroupView])>,
    queued: &HashSet<String>,
    s: &Settings,
    policy: &Policy,
    now: i64,
) -> Result<Plan> {
    let fmt = |n| util::bytes(n, s.binary());
    let mut dups: HashMap<String, Dup> = HashMap::new();
    for g in found.map_or(&[][..], |f| f.1) {
        for (i, f) in g.files.iter().enumerate().filter(|(_, f)| !f.trashed) {
            dups.insert(f.path.join("/"), Dup { group: g, keep: i == g.keep });
        }
    }
    let temp: Vec<PathBuf> = s.temp_paths.iter().map(PathBuf::from).collect();
    let min_size = s.cleanup_min_size.max(1);
    let min_age = s.cleanup_min_age_days as i64;
    let mut plan = Plan {
        confirmed: Sum::default(),
        review: Sum::default(),
        by_kind: BTreeMap::new(),
        impact: BTreeMap::new(),
        candidates: vec![],
        total_candidates: 0,
        protected_skipped: 0,
        managed_skipped: Sum::default(),
        managed: managed::find(snap, 100 * MB)?,
        undated: 0,
        duplicates_checked: found.is_some(),
    };
    let prefix = managed::names_of(&snap.root);
    let rows = sources(snap, min_size, &dups)?;
    let sizes: HashMap<&str, u64> = rows.iter().map(|r| (r.path.as_str(), r.entry.logical)).collect();
    for r in &rows {
        let e = &r.entry;
        if e.attrs & attr::CLOUD != 0
            || s.cleanup_excluded_extensions.iter().any(|x| x.eq_ignore_ascii_case(classify::extension(&e.name)))
        {
            continue;
        }
        let dup = dups.get(&r.path);
        let when = dates::assess(e.modified, e.created, now);
        let idle = when.idle_days(now);
        // An untrustworthy date cannot prove a minimum age either.
        if min_age > 0 && idle.is_none_or(|d| d < min_age) {
            continue;
        }
        let confirmed = dup.is_some_and(|d| !d.keep);
        let size = e.allocated.max(e.logical);
        let mut reasons = Vec::new();
        if let Some(d) = dup.filter(|d| !d.keep) {
            let n = d.group.files.iter().filter(|f| !f.trashed).count();
            reasons.push(Reason {
                kind: Kind::Duplicate,
                text: format!(
                    "One of {n} byte-verified identical files. The copy that stays: {}",
                    d.group.files[d.group.keep].path.join("/")
                ),
            });
        }
        let cat = Category::from_u8(e.cat);
        let folder = r.path.rsplit_once('/').map_or("", |x| x.0);
        if size >= min_size {
            if e.logical >= s.large_file_size {
                reasons.push(Reason { kind: Kind::Large, text: format!("Large file: {}", fmt(e.logical)) });
            }
            if let Some(days) = idle.filter(|d| *d >= s.old_file_days as i64) {
                let text = match when.trust {
                    Trust::CarriedOver => format!("Unchanged here for {}", age_text(days)),
                    _ => format!("Not modified for {}", age_text(days)),
                };
                reasons.push(Reason { kind: Kind::Old, text });
            }
            if cat == Category::Archives && e.logical >= 50 * MB {
                reasons.push(Reason {
                    kind: Kind::Archive,
                    text: "Archive or disk image: check whether its contents are already extracted".into(),
                });
            }
            if matches!(cat, Category::Videos | Category::Audio | Category::Images) && e.logical >= 200 * MB {
                reasons.push(Reason { kind: Kind::Media, text: "Large media file".into() });
            }
            if !confirmed {
                if let Some(o) = original_name(&e.name) {
                    let twin = if folder.is_empty() { o.clone() } else { format!("{folder}/{o}") };
                    if sizes.get(twin.as_str()) == Some(&e.logical) {
                        reasons.push(Reason {
                            kind: Kind::RepeatedDownload,
                            text: format!("Same size as “{o}” next to it. Run Duplicate Finder to confirm"),
                        });
                    }
                }
            }
            if !temp.is_empty() {
                let abs = util::join(&snap.root, &crate::duplicates::split(folder));
                if temp.iter().any(|t| util::is_within(&abs, t)) {
                    reasons.push(Reason { kind: Kind::Temporary, text: "In a folder you marked as temporary".into() });
                }
            }
        }
        if reasons.is_empty() {
            continue;
        }
        let item = r.item();
        let full: Vec<String> = prefix.iter().chain(&item.path).cloned().collect();
        if managed::owner(&full).is_some() {
            plan.managed_skipped.add(&item);
            continue;
        }
        let (level, level_reason) = policy.assess(&util::join(&snap.root, &item.path), e.attrs);
        if level == Level::Protected {
            plan.protected_skipped += 1;
            continue;
        }
        plan.undated += (when.trust == Trust::Unreliable) as u64;
        let has = |k: Kind| reasons.iter().any(|r| r.kind == k);
        let evidence = match () {
            _ if confirmed => 30,
            _ if has(Kind::Temporary) => 20,
            _ if has(Kind::RepeatedDownload) => 15,
            _ => 5,
        };
        if confirmed { &mut plan.confirmed } else { &mut plan.review }.add(&item);
        for (i, r) in reasons.iter().enumerate() {
            let k = serde_json::to_value(r.kind).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
            if i == 0 {
                plan.impact.entry(k.clone()).or_default().add(&item);
            }
            plan.by_kind.entry(k).or_default().add(&item);
        }
        plan.total_candidates += 1;
        plan.candidates.push(Candidate {
            score: score(e.allocated, evidence, idle.unwrap_or(0), level),
            queued: queued.contains(&r.path),
            group: dup.map(|d| d.group.id),
            keep: dup.filter(|d| !d.keep).map(|d| d.group.files[d.group.keep].path.clone()),
            duplicate: match (dup, found) {
                (Some(d), _) if d.keep => "kept",
                (Some(_), _) => "redundant",
                (None, Some((run, _))) if e.logical >= run.options.min_size && item.path.starts_with(&run.scope) => {
                    "unique"
                }
                _ => "notChecked",
            },
            item,
            reasons,
            confirmed,
            level,
            level_reason,
            dates: when,
        });
        if plan.candidates.len() >= SHOWN * 2 {
            trim(&mut plan.candidates);
        }
    }
    trim(&mut plan.candidates);
    Ok(plan)
}

fn trim(c: &mut Vec<Candidate>) {
    c.sort_by(|a, b| {
        (b.score.total, b.item.allocated)
            .cmp(&(a.score.total, a.item.allocated))
            .then_with(|| a.item.path.cmp(&b.item.path))
    });
    c.truncate(SHOWN);
}

pub fn age_text(days: i64) -> String {
    match days {
        0..=1 => "a day".into(),
        2..=60 => format!("{days} days"),
        61..=729 => format!("{} months", days / 30),
        _ => format!("{} years", days / 365),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recognises_browser_copies() {
        assert_eq!(original_name("setup (1).exe").as_deref(), Some("setup.exe"));
        assert_eq!(original_name("report(12).pdf").as_deref(), Some("report.pdf"));
        assert_eq!(original_name("Film (2019).mkv"), None);
        assert_eq!(original_name("(1).txt"), None);
        assert_eq!(original_name("notes.txt"), None);
    }
    #[test]
    fn score_follows_its_documentation() {
        let s = score(10 << 30, 30, 730, Level::Normal);
        assert_eq!((s.size, s.evidence, s.age, s.total), (50, 30, 20, 100));
        assert_eq!(score(10 << 30, 30, 730, Level::Caution).total, 85);
        assert!(score(100 << 20, 5, 0, Level::Normal).total < score(1 << 30, 5, 0, Level::Normal).total);
    }
}
