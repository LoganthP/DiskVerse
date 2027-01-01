use crate::{attr, Kind, Listing, LiveStat, RawEntry};
use std::{
    fs::{self, Metadata},
    io,
    os::unix::fs::{FileTypeExt, MetadataExt},
    path::Path,
};

fn created_ms(m: &Metadata) -> i64 {
    m.created().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

#[cfg(target_os = "macos")]
fn is_dataless(m: &Metadata) -> bool {
    use std::os::macos::fs::MetadataExt as _;
    const SF_DATALESS: u32 = 0x4000_0000;
    m.st_flags() & SF_DATALESS != 0
}

fn attrs(name: &std::ffi::OsStr, m: &Metadata) -> u32 {
    let mut a = 0;
    if name.as_encoded_bytes().first() == Some(&b'.') {
        a |= attr::HIDDEN;
    }
    if name.to_str().is_none() {
        a |= attr::LOSSY_NAME;
    }
    if m.is_file() {
        if m.nlink() > 1 {
            a |= attr::HARDLINK;
        }
        // Fewer blocks than bytes: a sparse (or transparently compressed) file. Very small
        // files may be stored inline in the inode, which is not sparseness.
        if m.blocks() * 512 < m.len() && m.len() > 4096 {
            a |= attr::SPARSE;
        }
    }
    if m.file_type().is_symlink() {
        a |= attr::LINK;
    }
    #[cfg(target_os = "macos")]
    if is_dataless(m) {
        a |= attr::CLOUD;
        a &= !attr::SPARSE;
    }
    a
}

pub fn list_dir(path: &Path) -> io::Result<Listing> {
    let mut out = Listing { entries: Vec::new(), errors: Vec::new() };
    for item in fs::read_dir(path)? {
        // An error here means the directory stream itself broke: report the whole directory.
        let item = item?;
        let os_name = item.file_name();
        let m = match item.metadata() {
            Ok(m) => m,
            Err(e) => {
                out.errors.push((os_name, e));
                continue;
            }
        };
        let ft = m.file_type();
        let kind = if ft.is_dir() {
            Kind::Dir
        } else if ft.is_file() {
            Kind::File
        } else if ft.is_symlink() {
            Kind::Link
        } else {
            debug_assert!(ft.is_socket() || ft.is_fifo() || ft.is_block_device() || ft.is_char_device());
            Kind::Other
        };
        let counts = matches!(kind, Kind::File | Kind::Link);
        out.entries.push(RawEntry {
            attrs: attrs(&os_name, &m),
            os_name,
            kind,
            logical: if counts { m.len() } else { 0 },
            allocated: if counts { m.blocks() * 512 } else { 0 },
            modified: m.mtime() * 1000 + m.mtime_nsec() / 1_000_000,
            created: created_ms(&m),
            file_id: m.ino(),
            dev: m.dev(),
        });
    }
    Ok(out)
}

pub fn stat(path: &Path) -> io::Result<LiveStat> {
    let m = fs::symlink_metadata(path)?;
    Ok(LiveStat {
        is_file: m.is_file(),
        is_dir: m.is_dir(),
        is_link: m.file_type().is_symlink(),
        logical: m.len(),
        allocated: m.blocks() * 512,
        modified: m.mtime() * 1000 + m.mtime_nsec() / 1_000_000,
        created: created_ms(&m),
        accessed: m.atime() * 1000 + m.atime_nsec() / 1_000_000,
        attrs: attrs(path.file_name().unwrap_or_default(), &m),
        file_id: m.ino(),
        dev: m.dev(),
        links: m.nlink() as u32,
    })
}

pub fn cpu_ms() -> Option<u64> {
    // SAFETY: plain-old-data out-parameter.
    let u = unsafe {
        let mut u: libc::rusage = std::mem::zeroed();
        if libc::getrusage(libc::RUSAGE_SELF, &mut u) != 0 {
            return None;
        }
        u
    };
    let ms = |t: libc::timeval| t.tv_sec as u64 * 1000 + t.tv_usec as u64 / 1000;
    Some(ms(u.ru_utime) + ms(u.ru_stime))
}
