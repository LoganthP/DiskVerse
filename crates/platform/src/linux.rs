use crate::{Volume, VolumeKind};
use std::{collections::HashMap, ffi::CString, fs, mem, os::unix::ffi::OsStrExt, path::Path};

struct Mount {
    dev: String,
    root: String,
    point: String,
    fs: String,
    source: String,
}

const NETWORK: &[&str] = &["nfs", "nfs4", "cifs", "smb3", "smbfs", "fuse.sshfs", "afs", "ceph", "glusterfs", "9p"];
/// Kernel and image filesystems that never represent user storage.
const PSEUDO: &[&str] = &[
    "proc",
    "sysfs",
    "devtmpfs",
    "devpts",
    "tmpfs",
    "cgroup",
    "cgroup2",
    "pstore",
    "securityfs",
    "debugfs",
    "tracefs",
    "configfs",
    "fusectl",
    "mqueue",
    "hugetlbfs",
    "bpf",
    "binfmt_misc",
    "autofs",
    "squashfs",
    "ramfs",
    "nsfs",
    "efivarfs",
    "rpc_pipefs",
    "fuse.gvfsd-fuse",
    "fuse.portal",
    "fuse.lxcfs",
    "selinuxfs",
    "overlay",
];

fn unescape(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\\' && i + 3 < b.len() {
            if let Ok(n) = u8::from_str_radix(&s[i + 1..i + 4], 8) {
                out.push(n);
                i += 4;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn mounts() -> Vec<Mount> {
    let text = fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    text.lines().filter_map(parse_mount).collect()
}

fn parse_mount(line: &str) -> Option<Mount> {
    let (left, right) = line.split_once(" - ")?;
    let l: Vec<&str> = left.split(' ').collect();
    let r: Vec<&str> = right.split(' ').collect();
    Some(Mount {
        dev: l.get(2)?.to_string(),
        root: unescape(l.get(3)?),
        point: unescape(l.get(4)?),
        fs: r.first()?.to_string(),
        source: unescape(r.get(1)?),
    })
}

fn capacity(point: &str) -> Option<(u64, u64, u64)> {
    let c = CString::new(Path::new(point).as_os_str().as_bytes()).ok()?;
    // SAFETY: `c` is a valid NUL-terminated path and `s` is a properly sized out-parameter.
    let s = unsafe {
        let mut s: libc::statvfs = mem::zeroed();
        if libc::statvfs(c.as_ptr(), &mut s) != 0 {
            return None;
        }
        s
    };
    let unit = s.f_frsize as u64;
    let total = s.f_blocks as u64 * unit;
    Some((total, total.saturating_sub(s.f_bfree as u64 * unit), s.f_bavail as u64 * unit))
}

fn by_link(dir: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        if let Ok(target) = fs::canonicalize(e.path()) {
            map.insert(target.to_string_lossy().into_owned(), e.file_name().to_string_lossy().into_owned());
        }
    }
    map
}

fn bus(dev: &str) -> (bool, bool) {
    let Ok(sys) = fs::canonicalize(format!("/sys/dev/block/{dev}")) else { return (false, false) };
    let usb = sys.to_string_lossy().contains("/usb");
    let removable = [sys.join("removable"), sys.join("../removable")]
        .iter()
        .any(|p| fs::read_to_string(p).is_ok_and(|s| s.trim() == "1"));
    (removable, usb)
}

fn to_volume(m: &Mount, uuids: &HashMap<String, String>, labels: &HashMap<String, String>) -> Option<Volume> {
    let (total, used, available) = capacity(&m.point)?;
    if total == 0 {
        return None;
    }
    let real = fs::canonicalize(&m.source).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    let (removable, usb) = bus(&m.dev);
    let kind = if NETWORK.contains(&m.fs.as_str()) {
        VolumeKind::Network
    } else if m.fs == "iso9660" || m.fs == "udf" {
        VolumeKind::Optical
    } else if removable {
        VolumeKind::Removable
    } else {
        VolumeKind::Fixed
    };
    let label = labels.get(&real).map(|l| l.replace("\\x20", " ")).unwrap_or_else(|| {
        if m.point == "/" {
            "System".into()
        } else {
            Path::new(&m.point).file_name().map_or(m.point.clone(), |n| n.to_string_lossy().into_owned())
        }
    });
    // Btrfs subvolumes share a UUID, so the mounted subtree is part of the identity.
    let sub = if m.root == "/" { String::new() } else { format!(":{}", m.root) };
    Some(Volume {
        id: match uuids.get(&real) {
            Some(u) => format!("uuid:{u}{sub}"),
            None => format!("mount:{}:{}{sub}", m.fs, m.source),
        },
        label,
        mount: m.point.clone(),
        fs: m.fs.clone(),
        kind,
        external: usb,
        total,
        used,
        available,
        is_system: m.point == "/",
    })
}

pub fn volumes() -> Vec<Volume> {
    let uuids = by_link("/dev/disk/by-uuid");
    let labels = by_link("/dev/disk/by-label");
    let mut seen = std::collections::HashSet::new();
    let mut list: Vec<Mount> = mounts();
    // The shortest mount point wins when one device is mounted repeatedly (bind mounts).
    list.sort_by_key(|m| m.point.len());
    list.iter()
        .filter(|m| m.point == "/" || !PSEUDO.contains(&m.fs.as_str()))
        .filter(|m| Path::new(&m.point).is_dir())
        .filter(|m| seen.insert(m.dev.clone()))
        .filter_map(|m| to_volume(m, &uuids, &labels))
        .collect()
}

pub fn volume_for(path: &Path) -> Option<Volume> {
    // Unlike the drive list, this must also resolve folders on tmpfs or bind mounts.
    let list = mounts();
    let m = list.iter().filter(|m| path.starts_with(&m.point)).max_by_key(|m| m.point.len())?;
    to_volume(m, &by_link("/dev/disk/by-uuid"), &by_link("/dev/disk/by-label"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_escaped_mount_points() {
        let m = parse_mount(r"36 35 8:17 / /media/My\040Disk rw,relatime shared:1 - ext4 /dev/sdb1 rw").unwrap();
        assert_eq!((m.point.as_str(), m.fs.as_str(), m.dev.as_str()), ("/media/My Disk", "ext4", "8:17"));
    }
}
