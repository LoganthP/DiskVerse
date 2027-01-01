use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// User preferences. Unknown or missing fields fall back to defaults, so older databases load.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub onboarded: bool,
    // Appearance
    pub theme: String,
    pub reduce_motion: bool,
    /// "binary" (1024, as Windows shows) or "decimal" (1000, as macOS shows).
    pub units: String,
    pub metric: String,
    /// 3D maps: "auto" (falls back when the computer is too slow), "on" or "off".
    pub view3d: String,
    /// Draws 3D at most 30 times a second.
    pub saver3d: bool,
    // Scanning
    pub cross_volumes: bool,
    // Performance
    pub scan_threads: usize,
    pub hash_threads: usize,
    // Exclusions
    pub excluded_paths: Vec<String>,
    pub excluded_names: Vec<String>,
    // Duplicates
    pub dup_min_size: u64,
    pub dup_excluded_extensions: Vec<String>,
    pub dup_skip_protected: bool,
    /// Which copy to suggest keeping: "oldest", "newest" or "shortestPath".
    pub dup_keep: String,
    // Cleanup planner
    pub protected_paths: Vec<String>,
    pub temp_paths: Vec<String>,
    pub cleanup_excluded_extensions: Vec<String>,
    pub cleanup_min_size: u64,
    pub cleanup_min_age_days: u32,
    pub large_file_size: u64,
    pub old_file_days: u32,
    pub confirm_typed: bool,
    // Monitoring
    pub reconcile_hours: u32,
    // Notifications
    pub notify_scan: bool,
    pub notify_duplicates: bool,
}

impl Default for Settings {
    fn default() -> Self {
        const MB: u64 = 1024 * 1024;
        Settings {
            onboarded: false,
            theme: "system".into(),
            reduce_motion: false,
            units: if cfg!(target_os = "macos") { "decimal" } else { "binary" }.into(),
            metric: "allocated".into(),
            view3d: "auto".into(),
            saver3d: false,
            cross_volumes: false,
            scan_threads: 0,
            hash_threads: 2,
            excluded_paths: vec![],
            excluded_names: vec![],
            dup_min_size: MB,
            dup_excluded_extensions: vec![],
            dup_skip_protected: true,
            dup_keep: "oldest".into(),
            protected_paths: vec![],
            temp_paths: vec![],
            cleanup_excluded_extensions: vec![],
            cleanup_min_size: 10 * MB,
            cleanup_min_age_days: 0,
            large_file_size: 500 * MB,
            old_file_days: 365,
            confirm_typed: false,
            reconcile_hours: 12,
            notify_scan: true,
            notify_duplicates: true,
        }
    }
}

impl Settings {
    pub fn binary(&self) -> bool {
        self.units != "decimal"
    }

    /// 0 means automatic: enough parallelism to keep a solid-state drive busy without taking
    /// over the machine.
    pub fn effective_scan_threads(&self) -> usize {
        let cores = std::thread::available_parallelism().map_or(4, |n| n.get());
        match self.scan_threads {
            0 => cores.clamp(2, 8),
            n => n.clamp(1, 32),
        }
    }

    pub fn validate(mut self) -> Result<Self> {
        let one_of = |v: &str, allowed: &[&str], what: &str| {
            if allowed.contains(&v) {
                Ok(())
            } else {
                Err(Error::Invalid(format!("Unknown {what}: {v}")))
            }
        };
        one_of(&self.theme, &["system", "dark", "light"], "theme")?;
        one_of(&self.units, &["binary", "decimal"], "unit system")?;
        one_of(&self.metric, &["allocated", "logical"], "size metric")?;
        one_of(&self.view3d, &["auto", "on", "off"], "3D view setting")?;
        one_of(&self.dup_keep, &["oldest", "newest", "shortestPath"], "duplicate preference")?;
        for p in self.excluded_paths.iter().chain(&self.protected_paths).chain(&self.temp_paths) {
            if !Path::new(p).is_absolute() {
                return Err(Error::Invalid(format!("“{p}” is not a full path.")));
            }
        }
        build_globs(&self.excluded_names)?;
        for list in [&mut self.dup_excluded_extensions, &mut self.cleanup_excluded_extensions] {
            for e in list.iter_mut() {
                *e = e.trim().trim_start_matches("*.").trim_start_matches('.').to_lowercase();
            }
            list.retain(|e| !e.is_empty());
            list.sort();
            list.dedup();
        }
        self.scan_threads = self.scan_threads.min(32);
        self.hash_threads = self.hash_threads.clamp(1, 16);
        self.reconcile_hours = self.reconcile_hours.clamp(1, 24 * 30);
        self.dup_min_size = self.dup_min_size.max(1);
        Ok(self)
    }
}

pub fn build_globs(patterns: &[String]) -> Result<globset::GlobSet> {
    let mut b = globset::GlobSetBuilder::new();
    for p in patterns {
        let g = globset::GlobBuilder::new(p)
            .case_insensitive(true)
            .build()
            .map_err(|e| Error::Invalid(format!("“{p}” is not a valid name pattern: {}", e.kind())))?;
        b.add(g);
    }
    b.build().map_err(|e| Error::Invalid(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn partial_json_loads_with_defaults() {
        let s: Settings = serde_json::from_str(r#"{"theme":"light","futureField":1}"#).unwrap();
        assert_eq!(s.theme, "light");
        assert_eq!(s.old_file_days, 365);
    }
    #[test]
    fn validation_normalises_and_rejects() {
        let s =
            Settings { dup_excluded_extensions: vec!["*.TMP".into(), ".tmp".into(), " ".into()], ..Default::default() };
        assert_eq!(s.validate().unwrap().dup_excluded_extensions, ["tmp"]);
        assert!(Settings { theme: "neon".into(), ..Default::default() }.validate().is_err());
        assert!(Settings { excluded_paths: vec!["relative".into()], ..Default::default() }.validate().is_err());
        assert!(Settings { excluded_names: vec!["[".into()], ..Default::default() }.validate().is_err());
    }
}
