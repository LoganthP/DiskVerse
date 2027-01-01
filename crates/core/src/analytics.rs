//! Distributions for the Intelligence module, computed from the file index and stored results.

use crate::{
    dates::{self, Trust},
    duplicates::GroupView,
    index::{self, Row},
    query::Snap,
    Result,
};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Default, Clone, Serialize)]
pub struct Bin {
    pub label: String,
    pub count: u64,
    pub logical: u64,
    pub allocated: u64,
}
impl Bin {
    fn add(&mut self, r: &Row) {
        self.count += 1;
        self.logical += r.entry.logical;
        self.allocated += r.entry.allocated;
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub path: Vec<String>,
    pub copies: u64,
    /// Redundant bytes: copies here that are not the suggested keeper.
    pub allocated: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analytics {
    /// Files below this size are not part of these distributions.
    pub threshold: u64,
    pub covered: Bin,
    pub ages: Vec<Bin>,
    /// Files whose dates are placeholders or impossible. Never counted as old.
    pub undated: Bin,
    pub carried_over: u64,
    pub sizes: Vec<Bin>,
    pub extensions: Vec<Bin>,
    pub duplicate_places: Vec<Place>,
}

const AGES: [(&str, i64); 6] = [
    ("Last month", 30),
    ("1 to 6 months", 182),
    ("6 to 12 months", 365),
    ("1 to 2 years", 730),
    ("2 to 4 years", 1461),
    ("Over 4 years", i64::MAX),
];
const SIZES: [(&str, u64); 5] = [
    ("1 to 10 MB", 10 << 20),
    ("10 to 100 MB", 100 << 20),
    ("100 MB to 1 GB", 1 << 30),
    ("1 to 10 GB", 10 << 30),
    ("Over 10 GB", u64::MAX),
];

pub fn build(snap: &Snap, groups: Option<&[GroupView]>, now: i64) -> Result<Analytics> {
    let named = |l: &str| Bin { label: l.into(), ..Default::default() };
    let mut a = Analytics {
        threshold: index::MIN,
        covered: Bin::default(),
        ages: AGES.iter().map(|x| named(x.0)).collect(),
        undated: Bin::default(),
        carried_over: 0,
        sizes: SIZES.iter().map(|x| named(x.0)).collect(),
        extensions: vec![],
        duplicate_places: vec![],
    };
    let mut exts: HashMap<String, Bin> = HashMap::new();
    for r in index::all(snap, 0)? {
        let e = &r.entry;
        a.covered.add(&r);
        let d = dates::assess(e.modified, e.created, now);
        a.carried_over += (d.trust == Trust::CarriedOver) as u64;
        match d.idle_days(now) {
            None => a.undated.add(&r),
            Some(n) => a.ages[AGES.iter().position(|x| n < x.1).unwrap_or(AGES.len() - 1)].add(&r),
        }
        let s = e.logical.max(e.allocated);
        a.sizes[SIZES.iter().position(|x| s < x.1).unwrap_or(SIZES.len() - 1)].add(&r);
        let ext = crate::classify::extension(&e.name).to_lowercase();
        let ext = if ext.is_empty() || ext.len() > 12 { "No extension".to_string() } else { format!(".{ext}") };
        exts.entry(ext).or_default().add(&r);
    }
    a.extensions = exts.into_iter().map(|(label, b)| Bin { label, ..b }).collect();
    a.extensions.sort_by(|x, y| y.allocated.cmp(&x.allocated).then_with(|| x.label.cmp(&y.label)));
    a.extensions.truncate(12);

    // Where redundant copies live, by the two topmost folders.
    let mut places: HashMap<Vec<String>, (u64, u64)> = HashMap::new();
    for g in groups.unwrap_or_default() {
        for (_, f) in g.files.iter().enumerate().filter(|(i, f)| *i != g.keep && f.removable()) {
            let n = f.path.len().saturating_sub(1).min(3);
            let p = places.entry(f.path[..n].to_vec()).or_default();
            p.0 += 1;
            p.1 += f.allocated;
        }
    }
    a.duplicate_places =
        places.into_iter().map(|(path, (copies, allocated))| Place { path, copies, allocated }).collect();
    a.duplicate_places.sort_by(|x, y| y.allocated.cmp(&x.allocated).then_with(|| x.path.cmp(&y.path)));
    a.duplicate_places.truncate(12);
    Ok(a)
}
