//! How far a file's dates can be trusted.
//!
//! Archives, build tools and app stores often write a fixed placeholder date (1980-01-01 is the
//! ZIP epoch), and copying keeps the date of the original. Neither says how long a file has
//! been lying around unused, so neither may make a file look "old".

use crate::util::DAY_MS;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Trust {
    /// Modification date is consistent with the file's life on this disk.
    Reliable,
    /// Older than the file's arrival on this disk: carried over from somewhere else.
    CarriedOver,
    /// Missing, a known placeholder, or impossible.
    Unreliable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Dates {
    pub trust: Trust,
    /// The latest moment the file certainly was new or changed here; 0 when unknown.
    pub since: i64,
}

/// 1990-01-01. No NTFS, APFS or ext4 volume existed then.
const PLAUSIBLE: i64 = 631_152_000_000;

pub fn assess(modified: i64, created: i64, now: i64) -> Dates {
    if modified < PLAUSIBLE || modified > now + DAY_MS {
        return Dates { trust: Trust::Unreliable, since: 0 };
    }
    if created >= PLAUSIBLE && created <= now + DAY_MS && modified < created - DAY_MS {
        return Dates { trust: Trust::CarriedOver, since: created };
    }
    Dates { trust: Trust::Reliable, since: modified }
}

impl Dates {
    /// Days without a change on this disk; `None` when no trustworthy date exists.
    pub fn idle_days(&self, now: i64) -> Option<i64> {
        if self.trust == Trust::Unreliable {
            None
        } else {
            Some((now - self.since).max(0) / DAY_MS)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOW: i64 = 1_798_000_000_000;
    #[test]
    fn placeholders_never_count_as_old() {
        // 1980-01-01 (ZIP), 1970-01-01 (Unix), 1601 (Windows zero), missing, and next year
        for t in [315_532_800_000, 0, -11_644_473_600_000, 1, NOW + 400 * DAY_MS] {
            let d = assess(t, NOW - 5 * DAY_MS, NOW);
            assert_eq!((d.trust, d.idle_days(NOW)), (Trust::Unreliable, None), "{t}");
        }
    }
    #[test]
    fn a_fresh_copy_of_an_old_file_is_as_old_as_the_copy() {
        let d = assess(NOW - 7000 * DAY_MS, NOW - 10 * DAY_MS, NOW);
        assert_eq!((d.trust, d.idle_days(NOW)), (Trust::CarriedOver, Some(10)));
    }
    #[test]
    fn ordinary_files() {
        let d = assess(NOW - 500 * DAY_MS, NOW - 900 * DAY_MS, NOW);
        assert_eq!((d.trust, d.idle_days(NOW)), (Trust::Reliable, Some(500)));
        assert_eq!(assess(NOW - 500 * DAY_MS, 0, NOW).idle_days(NOW), Some(500), "no creation date available");
    }
}
