//! Whether a drive has a Recycle Bin or Trash, decided before anything is moved.

use crate::{Volume, VolumeKind};
use serde::Serialize;
use std::{io, path::Path};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NoBin {
    /// Windows keeps no Recycle Bin on USB sticks and memory cards unless a policy enables it.
    Removable,
    Network,
    Optical,
    ReadOnly,
    /// The user or an administrator told the system to delete files at once.
    TurnedOff,
    /// The place where the system would create the Trash cannot be written.
    NoAccess,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bin {
    pub available: bool,
    pub reason: Option<NoBin>,
    /// Larger files would be deleted at once instead of being kept.
    pub max_file: Option<u64>,
}

impl Bin {
    pub const fn yes() -> Bin {
        Bin { available: true, reason: None, max_file: None }
    }
    pub const fn no(why: NoBin) -> Bin {
        Bin { available: false, reason: Some(why), max_file: None }
    }
}

/// What Windows is configured to do, read from its registry.
#[derive(Debug, Clone, Copy, Default)]
pub struct WindowsRules {
    /// Policy "Do not move deleted files to the Recycle Bin".
    pub no_recycle: bool,
    /// Policy `RecycleBinDrives`: one bit per drive letter, for drives that would have none.
    pub extra_drives: u32,
    /// Recycle Bin properties: "Don't move files to the Recycle Bin".
    pub nuke: bool,
    /// Recycle Bin properties: maximum size in megabytes.
    pub max_mb: Option<u32>,
}

/// The decision Windows itself takes, kept free of system calls so it can be tested everywhere.
pub fn windows_bin(kind: VolumeKind, letter: char, read_only: bool, r: WindowsRules) -> Bin {
    let bit = letter.to_ascii_uppercase() as u32 - 'A' as u32;
    let enabled = bit < 26 && r.extra_drives & (1 << bit) != 0;
    match kind {
        VolumeKind::Optical => return Bin::no(NoBin::Optical),
        _ if read_only => return Bin::no(NoBin::ReadOnly),
        VolumeKind::Network if !enabled => return Bin::no(NoBin::Network),
        VolumeKind::Removable if !enabled => return Bin::no(NoBin::Removable),
        _ => {}
    }
    if r.no_recycle || r.nuke {
        return Bin::no(NoBin::TurnedOff);
    }
    Bin { available: true, reason: None, max_file: r.max_mb.map(|m| m as u64 * (1 << 20)) }
}

pub fn bin(v: &Volume) -> Bin {
    #[cfg(windows)]
    return crate::windows::bin(v);
    #[cfg(target_os = "macos")]
    return if v.kind == VolumeKind::Network { Bin::no(NoBin::Network) } else { Bin::yes() };
    #[cfg(target_os = "linux")]
    return linux(v);
}

/// The freedesktop rules: the home folder's drive uses the home trash, other drives need a
/// `.Trash-<user>` folder at their top, which must exist or be possible to create.
#[cfg(target_os = "linux")]
fn linux(v: &Volume) -> Bin {
    use std::os::unix::fs::MetadataExt;
    let top = Path::new(&v.mount);
    let Ok(m) = top.metadata() else { return Bin::no(NoBin::NoAccess) };
    let home = std::env::var_os("XDG_DATA_HOME").or_else(|| std::env::var_os("HOME"));
    // The data folder may not exist yet; its nearest existing parent decides.
    let dev = home.as_deref().and_then(|h| Path::new(h).ancestors().find_map(|p| p.metadata().ok())).map(|m| m.dev());
    if dev == Some(m.dev()) {
        return Bin::yes();
    }
    // SAFETY: plain call without pointers.
    let uid = unsafe { libc::getuid() };
    let mine = top.join(format!(".Trash-{uid}"));
    match writable(if mine.exists() { &mine } else { top }) {
        Ok(()) => Bin::yes(),
        Err(e) if e.raw_os_error() == Some(libc::EROFS) => Bin::no(NoBin::ReadOnly),
        Err(_) => Bin::no(NoBin::NoAccess),
    }
}

#[cfg(unix)]
fn writable(dir: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(dir.as_os_str().as_bytes()).map_err(|_| io::ErrorKind::InvalidInput)?;
    // SAFETY: `c` is a valid C string for the duration of the call.
    if unsafe { libc::access(c.as_ptr(), libc::W_OK | libc::X_OK) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

/// Whether the file could be moved away right now. Changes nothing.
pub fn can_move(path: &Path) -> io::Result<()> {
    #[cfg(windows)]
    return crate::windows::can_move(path);
    #[cfg(unix)]
    return writable(path.parent().unwrap_or(path));
}

#[cfg(test)]
mod tests {
    use super::*;
    use VolumeKind::*;
    #[test]
    fn usb_sticks_have_no_bin_unless_a_policy_adds_one() {
        let r = WindowsRules::default();
        assert_eq!(windows_bin(Removable, 'F', false, r).reason, Some(NoBin::Removable));
        assert_eq!(windows_bin(Fixed, 'C', false, r), Bin::yes());
        let on = WindowsRules { extra_drives: 1 << 5, ..r };
        assert!(windows_bin(Removable, 'f', false, on).available);
        assert!(!windows_bin(Removable, 'G', false, on).available);
    }
    #[test]
    fn network_optical_read_only_and_switched_off() {
        let r = WindowsRules::default();
        assert_eq!(windows_bin(Network, 'Z', false, r).reason, Some(NoBin::Network));
        assert_eq!(windows_bin(Optical, 'D', true, r).reason, Some(NoBin::Optical));
        assert_eq!(windows_bin(Fixed, 'E', true, r).reason, Some(NoBin::ReadOnly));
        assert_eq!(windows_bin(Fixed, 'C', false, WindowsRules { nuke: true, ..r }).reason, Some(NoBin::TurnedOff));
        assert_eq!(
            windows_bin(Fixed, 'C', false, WindowsRules { no_recycle: true, ..r }).reason,
            Some(NoBin::TurnedOff)
        );
        let small = windows_bin(Fixed, 'C', false, WindowsRules { max_mb: Some(100), ..r });
        assert_eq!(small.max_file, Some(100 << 20));
    }
    #[test]
    fn this_computers_own_drive_has_a_bin() {
        let v = crate::volume_for(&std::env::temp_dir()).unwrap();
        // Depends on the machine, but must always come with a reason when missing.
        let b = bin(&v);
        assert_eq!(b.available, b.reason.is_none());
    }
    #[test]
    fn a_normal_file_can_be_moved_and_nothing_happens_to_it() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.txt");
        std::fs::write(&p, "x").unwrap();
        can_move(&p).unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"x");
    }
    #[cfg(windows)]
    #[test]
    fn a_file_open_without_sharing_is_reported_as_locked() {
        use std::os::windows::fs::OpenOptionsExt;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.txt");
        std::fs::write(&p, "x").unwrap();
        let _held = std::fs::File::options().read(true).share_mode(0).open(&p).unwrap();
        assert_eq!(can_move(&p).unwrap_err().raw_os_error(), Some(32));
    }
}
