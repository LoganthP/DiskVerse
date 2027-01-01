//! Native filesystem and volume access.
//!
//! Everything operating-system specific that the scanner depends on lives here, behind one
//! small API, so the analysis engine itself stays portable and testable.

use serde::Serialize;
use std::{ffi::OsString, io, path::Path};

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

/// Bit flags stored with every entry of a snapshot. The values are persisted: never renumber.
pub mod attr {
    pub const HIDDEN: u32 = 1;
    pub const SYSTEM: u32 = 1 << 1;
    pub const READONLY: u32 = 1 << 2;
    pub const SPARSE: u32 = 1 << 3;
    pub const COMPRESSED: u32 = 1 << 4;
    /// Content lives in the cloud; reading it would trigger a download.
    pub const CLOUD: u32 = 1 << 5;
    pub const ENCRYPTED: u32 = 1 << 6;
    /// More than one directory entry points at this file (known at listing time on Unix only).
    pub const HARDLINK: u32 = 1 << 7;
    /// The name is not valid Unicode; it is displayed lossily and never acted upon.
    pub const LOSSY_NAME: u32 = 1 << 8;
    /// The directory could not be read. Its size is unknown, not zero.
    pub const UNREAD: u32 = 1 << 9;
    /// Skipped because of a user exclusion.
    pub const EXCLUDED: u32 = 1 << 10;
    /// A different volume is mounted here; it is not part of this scan.
    pub const OTHER_VOLUME: u32 = 1 << 11;
    /// Some entries of this directory could not be examined.
    pub const PARTIAL: u32 = 1 << 12;
    /// Symbolic link, junction or other name surrogate. Never followed.
    pub const LINK: u32 = 1 << 13;
    /// Allocated size is estimated from the cluster size.
    pub const ALLOC_ESTIMATED: u32 = 1 << 14;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    File,
    Dir,
    /// Symlink, junction, volume mount point.
    Link,
    /// Socket, pipe, device node.
    Other,
}

#[derive(Debug, Clone)]
pub struct RawEntry {
    pub os_name: OsString,
    pub kind: Kind,
    pub logical: u64,
    pub allocated: u64,
    /// Unix milliseconds; 0 when unavailable.
    pub modified: i64,
    pub created: i64,
    pub attrs: u32,
    /// Inode or NTFS file reference; 0 when the filesystem has no stable identity.
    pub file_id: u64,
    /// Device the entry lives on (Unix). 0 on Windows, where mount points are reparse points.
    pub dev: u64,
}

pub struct Listing {
    pub entries: Vec<RawEntry>,
    /// Entries that were named by the directory but could not be examined.
    pub errors: Vec<(OsString, io::Error)>,
}

/// Fresh metadata for one path, read without following links.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveStat {
    pub is_file: bool,
    pub is_dir: bool,
    pub is_link: bool,
    pub logical: u64,
    pub allocated: u64,
    pub modified: i64,
    pub created: i64,
    pub accessed: i64,
    pub attrs: u32,
    #[serde(skip)]
    pub file_id: u64,
    #[serde(skip)]
    pub dev: u64,
    pub links: u32,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum VolumeKind {
    Fixed,
    Removable,
    Network,
    Optical,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Volume {
    /// Stable identity that survives drive-letter and mount-point changes where the OS offers one.
    pub id: String,
    pub label: String,
    pub mount: String,
    pub fs: String,
    pub kind: VolumeKind,
    /// True for fixed-type disks attached over an external bus such as USB.
    pub external: bool,
    pub total: u64,
    pub used: u64,
    pub available: u64,
    pub is_system: bool,
}

/// Lists one directory, reading metadata for each entry without following links.
pub fn list_dir(path: &Path) -> io::Result<Listing> {
    #[cfg(unix)]
    return unix::list_dir(path);
    #[cfg(windows)]
    return windows::list_dir(path);
}

pub fn stat(path: &Path) -> io::Result<LiveStat> {
    #[cfg(unix)]
    return unix::stat(path);
    #[cfg(windows)]
    return windows::stat(path);
}

/// All user-relevant volumes that are mounted right now.
pub fn volumes() -> Vec<Volume> {
    #[cfg(target_os = "linux")]
    return linux::volumes();
    #[cfg(target_os = "macos")]
    return macos::volumes();
    #[cfg(windows)]
    return windows::volumes();
}

/// The volume that holds `path`, chosen by the longest matching mount point.
pub fn volume_for(path: &Path) -> Option<Volume> {
    #[cfg(target_os = "linux")]
    return linux::volume_for(path);
    #[cfg(windows)]
    return windows::volume_for(path);
    #[cfg(target_os = "macos")]
    volumes().into_iter().filter(|v| path.starts_with(&v.mount)).max_by_key(|v| v.mount.len())
}

/// Changes when a drive is connected or disconnected. Cheap enough to ask every few seconds.
pub fn mount_signature() -> u64 {
    #[cfg(windows)]
    return windows::mount_signature();
    #[cfg(unix)]
    {
        use std::hash::{DefaultHasher, Hash, Hasher};
        let mut h = DefaultHasher::new();
        #[cfg(target_os = "linux")]
        for l in std::fs::read_to_string("/proc/self/mounts").unwrap_or_default().lines() {
            let f: Vec<&str> = l.split(' ').collect();
            // Bind mounts of sandboxes come and go; only real places matter.
            (f.first(), f.get(1), f.get(2)).hash(&mut h);
        }
        #[cfg(not(target_os = "linux"))]
        for e in std::fs::read_dir("/Volumes").into_iter().flatten().flatten() {
            e.file_name().hash(&mut h);
        }
        h.finish()
    }
}

mod recycle;
pub use recycle::{bin, can_move, windows_bin, Bin, NoBin, WindowsRules};

/// Opens the file manager with these files of one folder selected.
pub fn reveal_all(files: &[std::path::PathBuf]) -> io::Result<()> {
    #[cfg(windows)]
    return windows::reveal_all(files);
    #[cfg(not(windows))]
    {
        let _ = files;
        Err(io::ErrorKind::Unsupported.into())
    }
}

/// Memory and processor time of this process.
#[derive(Debug, Clone, Copy)]
pub struct ProcessUsage {
    pub memory: u64,
    pub cpu_ms: u64,
}

pub fn process_usage() -> Option<ProcessUsage> {
    #[cfg(target_os = "linux")]
    {
        // SAFETY: returns a configuration value only.
        let page = unsafe { libc::sysconf(libc::_SC_PAGESIZE) } as u64;
        let statm = std::fs::read_to_string("/proc/self/statm").ok()?;
        Some(ProcessUsage { memory: statm.split(' ').nth(1)?.parse::<u64>().ok()? * page, cpu_ms: unix::cpu_ms()? })
    }
    #[cfg(target_os = "macos")]
    {
        Some(ProcessUsage { memory: macos::memory()?, cpu_ms: unix::cpu_ms()? })
    }
    #[cfg(windows)]
    {
        windows::process_usage()
    }
}

/// Removes the `\\?\` prefix Windows canonicalisation adds, for display and comparison.
pub fn simplify(path: &Path) -> std::path::PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return format!(r"\\{rest}").into();
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return rest.to_string().into();
        }
    }
    path.to_path_buf()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn lists_real_entries_with_sizes_and_identity() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a.bin"), vec![7u8; 10_000]).unwrap();
        fs::write(d.path().join("empty"), b"").unwrap();
        fs::create_dir(d.path().join("ünïcode 目录")).unwrap();
        let l = list_dir(d.path()).unwrap();
        assert!(l.errors.is_empty());
        assert_eq!(l.entries.len(), 3, "`.` and `..` must not be reported");
        let a = l.entries.iter().find(|e| e.os_name == "a.bin").unwrap();
        assert_eq!((a.kind, a.logical), (Kind::File, 10_000));
        assert!(a.allocated > 0);
        assert!(a.modified > 1_500_000_000_000);
        let s = stat(&d.path().join("a.bin")).unwrap();
        assert_eq!(s.logical, 10_000);
        assert_eq!(s.file_id, a.file_id, "listing and stat must agree on identity");
        assert_eq!(s.modified, a.modified);
        assert_eq!(s.links, 1);
        let u = l.entries.iter().find(|e| e.os_name == "ünïcode 目录").unwrap();
        assert_eq!(u.kind, Kind::Dir);
    }

    #[test]
    fn hard_links_share_identity() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a"), vec![1u8; 5000]).unwrap();
        fs::hard_link(d.path().join("a"), d.path().join("b")).unwrap();
        let l = list_dir(d.path()).unwrap();
        assert_eq!(l.entries[0].file_id, l.entries[1].file_id);
        assert_ne!(l.entries[0].file_id, 0);
        assert_eq!(stat(&d.path().join("b")).unwrap().links, 2);
    }

    #[test]
    fn missing_directory_is_an_error_not_an_empty_listing() {
        assert!(list_dir(Path::new("definitely-not-here-8231")).is_err());
    }

    #[test]
    fn volumes_report_consistent_capacity() {
        let vols = volumes();
        assert!(!vols.is_empty());
        for v in &vols {
            assert!(v.used <= v.total, "{v:?}");
            assert!(v.available <= v.total, "{v:?}");
            assert!(!v.id.is_empty());
        }
        let here = std::env::current_dir().unwrap();
        assert!(volume_for(&here).is_some());
    }
}
