use crate::{Volume, VolumeKind};
use std::{ffi::CStr, mem, path::Path, ptr};

fn text(raw: &[libc::c_char]) -> String {
    // SAFETY: the kernel always NUL-terminates these fixed-size fields.
    unsafe { CStr::from_ptr(raw.as_ptr()) }.to_string_lossy().into_owned()
}

pub fn volumes() -> Vec<Volume> {
    // SAFETY: first call asks for the count, second fills a buffer of that size.
    let list: Vec<libc::statfs> = unsafe {
        let n = libc::getfsstat(ptr::null_mut(), 0, libc::MNT_NOWAIT);
        if n <= 0 {
            return Vec::new();
        }
        let mut buf: Vec<libc::statfs> = vec![mem::zeroed(); n as usize + 4];
        let bytes = (buf.len() * mem::size_of::<libc::statfs>()) as libc::c_int;
        let got = libc::getfsstat(buf.as_mut_ptr(), bytes, libc::MNT_NOWAIT);
        buf.truncate(got.max(0) as usize);
        buf
    };
    list.iter()
        .filter_map(|s| {
            let mount = text(&s.f_mntonname);
            let fs = text(&s.f_fstypename);
            // "/" and the Data volume form one APFS volume group; showing both would list the
            // same disk twice.
            if fs == "devfs" || fs == "autofs" || mount.starts_with("/System/Volumes") {
                return None;
            }
            let unit = s.f_bsize as u64;
            let total = s.f_blocks as u64 * unit;
            if total == 0 {
                return None;
            }
            let local = s.f_flags & libc::MNT_LOCAL as u32 != 0;
            let system = mount == "/";
            let label = if system {
                "Macintosh HD".to_string()
            } else {
                Path::new(&mount).file_name().map_or(mount.clone(), |n| n.to_string_lossy().into_owned())
            };
            Some(Volume {
                id: format!("mac:{fs}:{label}:{total}"),
                label,
                fs,
                // macOS exposes removability only through DiskArbitration; report what is known.
                kind: match (local, system) {
                    (false, _) => VolumeKind::Network,
                    (true, true) => VolumeKind::Fixed,
                    _ => VolumeKind::Unknown,
                },
                external: local && !system,
                total,
                used: total.saturating_sub(s.f_bfree as u64 * unit),
                available: s.f_bavail as u64 * unit,
                is_system: system,
                mount,
            })
        })
        .collect()
}

pub fn memory() -> Option<u64> {
    // SAFETY: the buffer has the size the call is told.
    unsafe {
        let mut i: libc::proc_taskinfo = mem::zeroed();
        let size = mem::size_of::<libc::proc_taskinfo>() as libc::c_int;
        let got = libc::proc_pidinfo(
            libc::getpid(),
            libc::PROC_PIDTASKINFO,
            0,
            (&mut i as *mut libc::proc_taskinfo).cast(),
            size,
        );
        (got == size).then_some(i.pti_resident_size)
    }
}
