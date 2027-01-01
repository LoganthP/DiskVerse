//! Local performance measurements. They stay in memory and are shown only to the user.

use parking_lot::Mutex;
use serde::Serialize;
use std::{
    collections::{BTreeMap, VecDeque},
    time::{Duration, Instant},
};

const KEEP: usize = 240;

#[derive(Default)]
pub struct Metrics {
    calls: Mutex<BTreeMap<&'static str, (u64, VecDeque<f32>)>>,
    cpu: Mutex<Option<(Instant, u64)>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallStat {
    pub name: &'static str,
    pub count: u64,
    pub median_ms: f32,
    pub p95_ms: f32,
    pub max_ms: f32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// Resident memory of the engine process. The web view runs in processes of its own.
    pub memory: Option<u64>,
    /// Share of one processor core since the previous reading, in percent.
    pub cpu: Option<f64>,
    pub calls: Vec<CallStat>,
}

impl Metrics {
    pub fn record(&self, name: &'static str, took: Duration) {
        let mut m = self.calls.lock();
        let e = m.entry(name).or_default();
        e.0 += 1;
        if e.1.len() == KEEP {
            e.1.pop_front();
        }
        e.1.push_back(took.as_secs_f32() * 1000.0);
    }

    pub fn usage(&self) -> Usage {
        let p = crate::platform::process_usage();
        let now = Instant::now();
        let cpu = p.and_then(|p| {
            let before = self.cpu.lock().replace((now, p.cpu_ms));
            before.and_then(|(t, ms)| {
                let wall = now.duration_since(t).as_secs_f64() * 1000.0;
                (wall > 200.0).then(|| p.cpu_ms.saturating_sub(ms) as f64 * 100.0 / wall)
            })
        });
        let calls = self
            .calls
            .lock()
            .iter()
            .map(|(name, (count, v))| {
                let mut s: Vec<f32> = v.iter().copied().collect();
                s.sort_by(f32::total_cmp);
                let at = |q: f32| s[((s.len() - 1) as f32 * q).round() as usize];
                CallStat { name, count: *count, median_ms: at(0.5), p95_ms: at(0.95), max_ms: at(1.0) }
            })
            .collect();
        Usage { memory: p.map(|p| p.memory), cpu, calls }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn percentiles_and_memory() {
        let m = Metrics::default();
        (1..=100).for_each(|i| m.record("x", Duration::from_millis(i)));
        let u = m.usage();
        assert_eq!((u.calls[0].count, u.calls[0].median_ms.round(), u.calls[0].max_ms.round()), (100, 51.0, 100.0));
        assert!(u.memory.unwrap() > 1 << 20);
    }
}
