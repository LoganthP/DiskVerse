//! When the larger files of a folder last changed on this disk, month by month.

use crate::{
    classify::{Category, COUNT},
    dates::{self, Trust},
    index,
    model::Metric,
    query::{Item, Snap},
    Result,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Default, Clone, Serialize)]
pub struct Sum {
    pub count: u64,
    pub logical: u64,
    pub allocated: u64,
}
impl Sum {
    fn add(&mut self, r: &index::Row) {
        self.count += 1;
        self.logical += r.entry.logical;
        self.allocated += r.entry.allocated;
    }
}

#[derive(Debug, Serialize)]
pub struct Month {
    /// Months since January 1970, in UTC.
    pub month: i32,
    pub total: Sum,
    /// Allocated and logical bytes by category, in the order of `classify::ALL`.
    pub allocated: [u64; COUNT],
    pub logical: [u64; COUNT],
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ages {
    pub threshold: u64,
    pub months: Vec<Month>,
    pub undated: Sum,
    pub carried_over: Sum,
}

/// Civil month from a timestamp (Howard Hinnant's algorithm).
pub fn month_of(ms: i64) -> i32 {
    let z = ms.div_euclid(86_400_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + (m <= 2) as i64;
    ((y - 1970) * 12 + m - 1) as i32
}

fn rows(snap: &Snap, path: &[String], cats: &[Category]) -> Result<Vec<index::Row>> {
    index::ensure(snap)?;
    let keep = |r: &index::Row| {
        (cats.is_empty() || cats.contains(&index::category(r))) && (path.is_empty() || r.segments().starts_with(path))
    };
    Ok(index::all(snap, 0)?.into_iter().filter(keep).collect())
}

pub fn build(snap: &Snap, path: &[String], cats: &[Category], now: i64) -> Result<Ages> {
    let mut a = Ages { threshold: index::MIN, months: vec![], undated: Sum::default(), carried_over: Sum::default() };
    let mut by = std::collections::BTreeMap::<i32, Month>::new();
    for r in rows(snap, path, cats)? {
        let d = dates::assess(r.entry.modified, r.entry.created, now);
        if d.trust == Trust::Unreliable {
            a.undated.add(&r);
            continue;
        }
        if d.trust == Trust::CarriedOver {
            a.carried_over.add(&r);
        }
        let month = month_of(d.since);
        let m = by.entry(month).or_insert_with(|| Month {
            month,
            total: Sum::default(),
            allocated: [0; COUNT],
            logical: [0; COUNT],
        });
        m.total.add(&r);
        let c = index::category(&r) as usize;
        m.allocated[c] += r.entry.allocated;
        m.logical[c] += r.entry.logical;
    }
    a.months = by.into_values().collect();
    Ok(a)
}

/// Which files stand behind a part of the chart.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Span {
    /// First and last month, both included.
    Months {
        from: i32,
        to: i32,
    },
    Undated,
}

#[derive(Debug, Serialize)]
pub struct Aged {
    #[serde(flatten)]
    pub item: Item,
    pub since: i64,
    pub trust: Trust,
}
#[derive(Debug, Serialize)]
pub struct Files {
    pub items: Vec<Aged>,
    pub total: Sum,
}

pub fn files(
    snap: &Snap,
    path: &[String],
    cats: &[Category],
    span: &Span,
    metric: Metric,
    limit: usize,
    now: i64,
) -> Result<Files> {
    let mut total = Sum::default();
    let mut hits = Vec::new();
    for r in rows(snap, path, cats)? {
        let d = dates::assess(r.entry.modified, r.entry.created, now);
        let hit = match span {
            Span::Undated => d.trust == Trust::Unreliable,
            Span::Months { from, to } => d.trust != Trust::Unreliable && (*from..=*to).contains(&month_of(d.since)),
        };
        if hit {
            total.add(&r);
            let size = if metric == Metric::Logical { r.entry.logical } else { r.entry.allocated };
            hits.push((size, d, r));
        }
    }
    hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.2.segments().cmp(&b.2.segments())));
    hits.truncate(limit.min(1000));
    let items = hits.into_iter().map(|(_, d, r)| Aged { item: r.item(), since: d.since, trust: d.trust }).collect();
    Ok(Files { items, total })
}

#[cfg(test)]
mod tests {
    use super::month_of;
    #[test]
    fn months_are_calendar_months() {
        assert_eq!(month_of(0), 0);
        assert_eq!(month_of(-1), -1);
        assert_eq!(month_of(1_709_251_199_000), (2024 - 1970) * 12 + 1); // 2024-02-29 23:59:59
        assert_eq!(month_of(1_709_251_200_000), (2024 - 1970) * 12 + 2); // 2024-03-01
        assert_eq!(month_of(1_798_675_200_000), (2026 - 1970) * 12 + 11); // 2026-12-31
    }
}
