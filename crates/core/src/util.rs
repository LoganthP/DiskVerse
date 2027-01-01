use crate::{Error, Result};
use std::{
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

pub const DAY_MS: i64 = 86_400_000;

/// `1,234,567`
pub fn count(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// Formats a byte count. `binary` uses 1024 steps with the KB/MB/GB labels Windows shows.
pub fn bytes(n: u64, binary: bool) -> String {
    let step = if binary { 1024.0 } else { 1000.0 };
    let units = ["bytes", "KB", "MB", "GB", "TB", "PB"];
    let (mut v, mut i) = (n as f64, 0);
    while v >= step && i < units.len() - 1 {
        v /= step;
        i += 1;
    }
    match i {
        0 => format!("{n} bytes"),
        _ if v >= 100.0 => format!("{v:.0} {}", units[i]),
        _ => format!("{v:.1} {}", units[i]),
    }
}

pub fn percent(part: u64, whole: u64) -> f64 {
    if whole == 0 {
        0.0
    } else {
        part as f64 * 100.0 / whole as f64
    }
}

/// Lower-cases paths on platforms whose filesystems are case-insensitive by default.
pub fn fold(p: &str) -> String {
    if cfg!(any(windows, target_os = "macos")) {
        p.to_lowercase()
    } else {
        p.to_string()
    }
}

/// Case-aware `starts_with` on whole path components.
pub fn is_within(path: &Path, base: &Path) -> bool {
    let (mut p, b) = (path.components(), base.components());
    for want in b {
        match p.next() {
            Some(got) if fold(&got.as_os_str().to_string_lossy()) == fold(&want.as_os_str().to_string_lossy()) => {}
            _ => return false,
        }
    }
    true
}

/// A path inside a snapshot is a list of names. Reject anything that could step outside it.
pub fn check_segments(segments: &[String]) -> Result<()> {
    for s in segments {
        let bad =
            s.is_empty() || s == "." || s == ".." || s.contains(['/', '\0']) || (cfg!(windows) && s.contains('\\'));
        if bad {
            return Err(Error::Invalid("That path is not valid inside a scan.".into()));
        }
    }
    Ok(())
}

pub fn join(root: &str, segments: &[String]) -> PathBuf {
    let mut p = PathBuf::from(root);
    p.extend(segments);
    p
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formats_bytes() {
        assert_eq!(bytes(0, true), "0 bytes");
        assert_eq!(bytes(1536, true), "1.5 KB");
        assert_eq!(bytes(1_500_000, false), "1.5 MB");
        assert_eq!(bytes(250 * 1024 * 1024, true), "250 MB");
    }
    #[test]
    fn rejects_traversal() {
        for bad in ["..", ".", "", "a/b", "a\0"] {
            assert!(check_segments(&[bad.to_string()]).is_err(), "{bad:?}");
        }
        assert!(check_segments(&["..hidden".into(), "名前".into()]).is_ok());
    }
    #[test]
    fn containment_respects_component_boundaries() {
        assert!(is_within(Path::new("/a/b/c"), Path::new("/a/b")));
        assert!(!is_within(Path::new("/a/bc"), Path::new("/a/b")));
    }
}
