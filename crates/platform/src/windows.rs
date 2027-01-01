use crate::{attr, Kind, Listing, LiveStat, RawEntry, Volume, VolumeKind};
use std::{
    ffi::{OsStr, OsString},
    io, mem,
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::Path,
    ptr,
};
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, GetLastError, ERROR_INVALID_PARAMETER, ERROR_NOT_SUPPORTED, ERROR_NO_MORE_FILES, FILETIME, HANDLE,
        INVALID_HANDLE_VALUE, NO_ERROR,
    },
    Storage::FileSystem::*,
    System::{
        Ioctl::{
            PropertyStandardQuery, StorageDeviceProperty, IOCTL_STORAGE_QUERY_PROPERTY, STORAGE_DEVICE_DESCRIPTOR,
            STORAGE_PROPERTY_QUERY,
        },
        IO::DeviceIoControl,
    },
};

const TAG_MOUNT_POINT: u32 = 0xA000_0003;
const TAG_SYMLINK: u32 = 0xA000_000C;
/// Set on every reparse tag whose target is another name in the namespace.
const TAG_NAME_SURROGATE: u32 = 0x2000_0000;

struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: constructed only from a successful CreateFileW.
        unsafe { CloseHandle(self.0) };
    }
}

fn wide(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(Some(0)).collect()
}

/// Extended-length form, so paths beyond MAX_PATH and names with trailing dots work.
fn long(path: &Path) -> Vec<u16> {
    const SLASH: u16 = b'/' as u16;
    const BACK: u16 = b'\\' as u16;
    let raw: Vec<u16> = path.as_os_str().encode_wide().map(|c| if c == SLASH { BACK } else { c }).collect();
    let verbatim = raw.starts_with(&[BACK, BACK, b'?' as u16]) || raw.starts_with(&[BACK, BACK, b'.' as u16]);
    let (prefix, skip) = match (verbatim || !path.is_absolute(), raw.starts_with(&[BACK, BACK])) {
        (true, _) => ("", 0),
        (_, true) => (r"\\?\UNC", 1),
        _ => (r"\\?\", 0),
    };
    prefix.encode_utf16().chain(raw.into_iter().skip(skip)).chain(Some(0)).collect()
}

fn open(path: &Path, access: u32, flags: u32) -> io::Result<Handle> {
    let w = long(path);
    // SAFETY: `w` is NUL-terminated and outlives the call.
    let h = unsafe {
        CreateFileW(
            w.as_ptr(),
            access,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | flags,
            ptr::null_mut(),
        )
    };
    if h == INVALID_HANDLE_VALUE {
        Err(io::Error::last_os_error())
    } else {
        Ok(Handle(h))
    }
}

/// 100 ns ticks since 1601 to Unix milliseconds.
fn ticks_ms(t: i64) -> i64 {
    if t <= 0 {
        0
    } else {
        t / 10_000 - 11_644_473_600_000
    }
}
fn ft(t: FILETIME) -> i64 {
    ticks_ms(((t.dwHighDateTime as i64) << 32) | t.dwLowDateTime as i64)
}

fn map_attrs(a: u32, name: &OsStr) -> u32 {
    let mut out = 0;
    let mut set = |bits: u32, to: u32| {
        if a & bits != 0 {
            out |= to
        }
    };
    set(FILE_ATTRIBUTE_HIDDEN, attr::HIDDEN);
    set(FILE_ATTRIBUTE_SYSTEM, attr::SYSTEM);
    set(FILE_ATTRIBUTE_READONLY, attr::READONLY);
    set(FILE_ATTRIBUTE_SPARSE_FILE, attr::SPARSE);
    set(FILE_ATTRIBUTE_COMPRESSED, attr::COMPRESSED);
    set(FILE_ATTRIBUTE_ENCRYPTED, attr::ENCRYPTED);
    set(FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_OFFLINE, attr::CLOUD);
    if name.to_str().is_none() {
        out |= attr::LOSSY_NAME;
    }
    out
}

fn is_link(attributes: u32, tag: u32) -> bool {
    attributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        && (tag == TAG_MOUNT_POINT || tag == TAG_SYMLINK || tag & TAG_NAME_SURROGATE != 0)
}

fn compressed_size(path: &Path) -> Option<u64> {
    let w = long(path);
    let mut high = 0u32;
    // SAFETY: valid NUL-terminated path and out-pointer.
    unsafe {
        let low = GetCompressedFileSizeW(w.as_ptr(), &mut high);
        if low == INVALID_FILE_SIZE && GetLastError() != NO_ERROR {
            return None;
        }
        Some(((high as u64) << 32) | low as u64)
    }
}

/// One handle per directory: names, sizes, allocation, timestamps, reparse tags and file
/// references all come from the directory query, so files themselves are never opened.
pub fn list_dir(path: &Path) -> io::Result<Listing> {
    let h = open(path, FILE_LIST_DIRECTORY, 0)?;
    let mut entries = Vec::new();
    // u64 elements guarantee the 8-byte alignment the records require.
    let mut buf = vec![0u64; 16 * 1024];
    let bytes = (buf.len() * 8) as u32;
    let mut first = true;
    loop {
        let class = if first { FileIdBothDirectoryRestartInfo } else { FileIdBothDirectoryInfo };
        // SAFETY: the buffer is writable for `bytes` bytes.
        let ok = unsafe { GetFileInformationByHandleEx(h.0, class, buf.as_mut_ptr().cast(), bytes) };
        if ok == 0 {
            // SAFETY: trivially safe.
            let code = unsafe { GetLastError() };
            if code == ERROR_NO_MORE_FILES {
                break;
            }
            if first && (code == ERROR_INVALID_PARAMETER || code == ERROR_NOT_SUPPORTED) {
                return list_dir_portable(path);
            }
            return Err(io::Error::from_raw_os_error(code as i32));
        }
        first = false;
        let mut offset = 0usize;
        loop {
            // SAFETY: the system guarantees NextEntryOffset chains stay inside the buffer and
            // that each record is 8-byte aligned; the name length is bounded by the record.
            let (info, name) = unsafe {
                let p = (buf.as_ptr() as *const u8).add(offset) as *const FILE_ID_BOTH_DIR_INFO;
                let n = ptr::addr_of!((*p).FileName) as *const u16;
                (&*p, std::slice::from_raw_parts(n, (*p).FileNameLength as usize / 2))
            };
            if name != [b'.' as u16] && name != [b'.' as u16, b'.' as u16] {
                let os_name = OsString::from_wide(name);
                let a = info.FileAttributes;
                // For reparse points this field carries the reparse tag.
                let link = is_link(a, info.EaSize);
                let dir = a & FILE_ATTRIBUTE_DIRECTORY != 0;
                let mut attrs = map_attrs(a, &os_name);
                if link {
                    attrs |= attr::LINK;
                }
                let kind = match (link, dir) {
                    (true, _) => Kind::Link,
                    (_, true) => Kind::Dir,
                    _ => Kind::File,
                };
                let is_file = kind == Kind::File;
                let mut allocated = if is_file { info.AllocationSize.max(0) as u64 } else { 0 };
                if is_file
                    && a & (FILE_ATTRIBUTE_COMPRESSED | FILE_ATTRIBUTE_SPARSE_FILE) != 0
                    && attrs & attr::CLOUD == 0
                {
                    allocated = compressed_size(&path.join(&os_name)).unwrap_or(allocated);
                }
                entries.push(RawEntry {
                    os_name,
                    kind,
                    logical: if is_file { info.EndOfFile.max(0) as u64 } else { 0 },
                    allocated,
                    modified: ticks_ms(info.LastWriteTime),
                    created: ticks_ms(info.CreationTime),
                    attrs,
                    file_id: info.FileId as u64,
                    dev: 0,
                });
            }
            if info.NextEntryOffset == 0 {
                break;
            }
            offset += info.NextEntryOffset as usize;
        }
    }
    Ok(Listing { entries, errors: Vec::new() })
}

/// Fallback for filesystems and redirectors without the by-handle directory query.
fn list_dir_portable(path: &Path) -> io::Result<Listing> {
    use std::os::windows::fs::MetadataExt;
    let cluster = cluster_size(path).unwrap_or(4096);
    let mut out = Listing { entries: Vec::new(), errors: Vec::new() };
    for item in std::fs::read_dir(path)? {
        let item = item?;
        let os_name = item.file_name();
        let m = match item.metadata() {
            Ok(m) => m,
            Err(e) => {
                out.errors.push((os_name, e));
                continue;
            }
        };
        let kind = if m.file_type().is_symlink() {
            Kind::Link
        } else if m.is_dir() {
            Kind::Dir
        } else {
            Kind::File
        };
        let logical = if kind == Kind::File { m.len() } else { 0 };
        out.entries.push(RawEntry {
            attrs: map_attrs(m.file_attributes(), &os_name)
                | attr::ALLOC_ESTIMATED
                | if kind == Kind::Link { attr::LINK } else { 0 },
            os_name,
            kind,
            logical,
            allocated: logical.div_ceil(cluster) * cluster,
            modified: ticks_ms(m.last_write_time() as i64),
            created: ticks_ms(m.creation_time() as i64),
            file_id: 0,
            dev: 0,
        });
    }
    Ok(out)
}

fn cluster_size(path: &Path) -> Option<u64> {
    let mut root = [0u16; 512];
    let w = wide(path);
    let (mut spc, mut bps, mut free, mut total) = (0, 0, 0, 0);
    // SAFETY: buffers are sized as declared.
    unsafe {
        if GetVolumePathNameW(w.as_ptr(), root.as_mut_ptr(), root.len() as u32) == 0
            || GetDiskFreeSpaceW(root.as_ptr(), &mut spc, &mut bps, &mut free, &mut total) == 0
        {
            return None;
        }
    }
    Some((spc as u64 * bps as u64).max(1))
}

pub fn stat(path: &Path) -> io::Result<LiveStat> {
    // FILE_FLAG_OPEN_NO_RECALL keeps cloud placeholders from being downloaded.
    let h = open(path, FILE_READ_ATTRIBUTES, FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_OPEN_NO_RECALL)?;
    // SAFETY: plain-old-data out-parameters of the documented type and size.
    let (i, std_info, tag) = unsafe {
        let mut i: BY_HANDLE_FILE_INFORMATION = mem::zeroed();
        if GetFileInformationByHandle(h.0, &mut i) == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut s: FILE_STANDARD_INFO = mem::zeroed();
        let has = GetFileInformationByHandleEx(
            h.0,
            FileStandardInfo,
            (&mut s as *mut FILE_STANDARD_INFO).cast(),
            mem::size_of::<FILE_STANDARD_INFO>() as u32,
        ) != 0;
        let mut t: FILE_ATTRIBUTE_TAG_INFO = mem::zeroed();
        GetFileInformationByHandleEx(
            h.0,
            FileAttributeTagInfo,
            (&mut t as *mut FILE_ATTRIBUTE_TAG_INFO).cast(),
            mem::size_of::<FILE_ATTRIBUTE_TAG_INFO>() as u32,
        );
        (i, has.then_some(s), t.ReparseTag)
    };
    let a = i.dwFileAttributes;
    let link = is_link(a, tag);
    let dir = a & FILE_ATTRIBUTE_DIRECTORY != 0;
    let logical = ((i.nFileSizeHigh as u64) << 32) | i.nFileSizeLow as u64;
    let mut allocated = std_info.map_or(logical, |s| s.AllocationSize.max(0) as u64);
    if a & (FILE_ATTRIBUTE_COMPRESSED | FILE_ATTRIBUTE_SPARSE_FILE) != 0 {
        allocated = compressed_size(path).unwrap_or(allocated);
    }
    Ok(LiveStat {
        is_file: !dir && !link,
        is_dir: dir && !link,
        is_link: link,
        logical,
        allocated,
        modified: ft(i.ftLastWriteTime),
        created: ft(i.ftCreationTime),
        accessed: ft(i.ftLastAccessTime),
        attrs: map_attrs(a, path.file_name().unwrap_or_default()) | if link { attr::LINK } else { 0 },
        file_id: ((i.nFileIndexHigh as u64) << 32) | i.nFileIndexLow as u64,
        dev: i.dwVolumeSerialNumber as u64,
        links: i.nNumberOfLinks,
    })
}

fn from_buf(b: &[u16]) -> String {
    String::from_utf16_lossy(&b[..b.iter().position(|&c| c == 0).unwrap_or(b.len())])
}

/// Whether the disk behind a drive letter is attached over USB, FireWire or SD.
fn on_external_bus(letter: char) -> bool {
    // Zero access rights: querying the device descriptor needs no administrator privileges.
    let Ok(h) = open(Path::new(&format!(r"\\.\{letter}:")), 0, 0) else { return false };
    // SAFETY: input and output buffers match the IOCTL contract.
    unsafe {
        let mut q: STORAGE_PROPERTY_QUERY = mem::zeroed();
        q.PropertyId = StorageDeviceProperty;
        q.QueryType = PropertyStandardQuery;
        let mut out = [0u64; 128];
        let mut got = 0;
        let ok = DeviceIoControl(
            h.0,
            IOCTL_STORAGE_QUERY_PROPERTY,
            (&q as *const STORAGE_PROPERTY_QUERY).cast(),
            mem::size_of::<STORAGE_PROPERTY_QUERY>() as u32,
            out.as_mut_ptr().cast(),
            mem::size_of_val(&out) as u32,
            &mut got,
            ptr::null_mut(),
        );
        if ok == 0 || (got as usize) < mem::size_of::<STORAGE_DEVICE_DESCRIPTOR>() {
            return false;
        }
        let d = &*(out.as_ptr() as *const STORAGE_DEVICE_DESCRIPTOR);
        // STORAGE_BUS_TYPE: 4 = 1394, 7 = USB, 12 = SD, 13 = MMC
        matches!(d.BusType, 4 | 7 | 12)
    }
}

pub fn volumes() -> Vec<Volume> {
    // SAFETY: returns a bitmask only.
    let mask = unsafe { GetLogicalDrives() };
    (0..26u8).filter(|i| mask & (1 << i) != 0).filter_map(|i| volume((b'A' + i) as char)).collect()
}

/// Asks only the drive in question: a disconnected network drive elsewhere can block for long.
pub fn volume_for(path: &Path) -> Option<Volume> {
    let s = path.to_string_lossy();
    let mut c = s.strip_prefix(r"\\?\").unwrap_or(&s).chars();
    match (c.next(), c.next()) {
        (Some(l), Some(':')) if l.is_ascii_alphabetic() => volume(l.to_ascii_uppercase()),
        _ => None,
    }
}

fn volume(letter: char) -> Option<Volume> {
    let system = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into()).to_uppercase();
    let mount = format!("{letter}:\\");
    let root = wide(&mount);
    let (mut label, mut fs, mut guid) = ([0u16; 261], [0u16; 64], [0u16; 64]);
    let (mut serial, mut max, mut flags) = (0u32, 0u32, 0u32);
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    // SAFETY: every buffer is passed with its real length. Drives without media fail
    // the first call and are skipped rather than reported as empty.
    let drive_type = unsafe {
        let t = GetDriveTypeW(root.as_ptr());
        if GetVolumeInformationW(
            root.as_ptr(),
            label.as_mut_ptr(),
            label.len() as u32,
            &mut serial,
            &mut max,
            &mut flags,
            fs.as_mut_ptr(),
            fs.len() as u32,
        ) == 0
            || GetDiskFreeSpaceExW(root.as_ptr(), &mut avail, &mut total, &mut free) == 0
            || total == 0
        {
            return None;
        }
        GetVolumeNameForVolumeMountPointW(root.as_ptr(), guid.as_mut_ptr(), guid.len() as u32);
        t
    };
    let kind = match drive_type {
        2 => VolumeKind::Removable,
        3 => VolumeKind::Fixed,
        4 => VolumeKind::Network,
        5 => VolumeKind::Optical,
        _ => VolumeKind::Unknown,
    };
    let external = kind == VolumeKind::Removable || (kind == VolumeKind::Fixed && on_external_bus(letter));
    let is_system = mount.starts_with(&system);
    let name = from_buf(&label);
    let label = match (name.is_empty(), kind, external) {
        (false, ..) => name,
        (_, VolumeKind::Network, _) => "Network Drive".into(),
        (_, VolumeKind::Optical, _) => "Disc Drive".into(),
        (_, _, true) => "External Drive".into(),
        _ => "Local Disk".into(),
    };
    Some(Volume {
        // The serial is written into the filesystem, so it follows a disk between
        // letters and computers; the GUID disambiguates cloned disks.
        id: format!("win:{serial:08x}:{}", from_buf(&guid).trim_matches(|c| "\\?/".contains(c))),
        label,
        mount,
        fs: from_buf(&fs),
        kind,
        external,
        total,
        used: total.saturating_sub(free),
        available: avail,
        is_system,
    })
}

pub fn process_usage() -> Option<crate::ProcessUsage> {
    use windows_sys::Win32::System::{
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        Threading::{GetCurrentProcess, GetProcessTimes},
    };
    // SAFETY: the pseudo handle needs no closing; out-parameters have the documented types.
    unsafe {
        let me = GetCurrentProcess();
        let mut m: PROCESS_MEMORY_COUNTERS = mem::zeroed();
        let size = mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
        let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut c, mut x, mut k, mut u) = (zero, zero, zero, zero);
        if K32GetProcessMemoryInfo(me, &mut m, size) == 0 || GetProcessTimes(me, &mut c, &mut x, &mut k, &mut u) == 0 {
            return None;
        }
        let ms = |t: FILETIME| (((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64) / 10_000;
        Some(crate::ProcessUsage { memory: m.WorkingSetSize as u64, cpu_ms: ms(k) + ms(u) })
    }
}

/// A DWORD from the registry, if it is set.
fn dword(root: windows_sys::Win32::System::Registry::HKEY, key: &str, name: &str) -> Option<u32> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_BINARY, RRF_RT_REG_DWORD};
    let (key, name) = (wide(key), wide(name));
    let (mut v, mut size) = (0u32, 4u32);
    // SAFETY: the buffer has the size the call is told; both strings end with NUL.
    let r = unsafe {
        RegGetValueW(
            root,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_DWORD | RRF_RT_REG_BINARY,
            ptr::null_mut(),
            (&mut v as *mut u32).cast(),
            &mut size,
        )
    };
    (r == 0).then_some(v)
}

pub fn bin(v: &Volume) -> crate::Bin {
    use windows_sys::Win32::System::{
        Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        SystemServices::FILE_READ_ONLY_VOLUME,
    };
    const POLICY: &str = r"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer";
    const BUCKET: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume";
    let policy = |n: &str| dword(HKEY_LOCAL_MACHINE, POLICY, n).or_else(|| dword(HKEY_CURRENT_USER, POLICY, n));
    // The identity ends in "Volume{guid}"; the Recycle Bin keeps its settings under that guid.
    let guid = v.id.find('{').map(|i| &v.id[i..]).unwrap_or_default();
    let own = |n: &str| if guid.is_empty() { None } else { dword(HKEY_CURRENT_USER, &format!(r"{BUCKET}\{guid}"), n) };
    let root = wide(&v.mount);
    let mut flags = 0u32;
    // SAFETY: unused outputs are null with length zero, as documented.
    unsafe {
        GetVolumeInformationW(
            root.as_ptr(),
            ptr::null_mut(),
            0,
            ptr::null_mut(),
            ptr::null_mut(),
            &mut flags,
            ptr::null_mut(),
            0,
        );
    }
    let rules = crate::WindowsRules {
        no_recycle: policy("NoRecycleFiles").is_some_and(|v| v != 0),
        extra_drives: policy("RecycleBinDrives").unwrap_or(0),
        nuke: own("NukeOnDelete").is_some_and(|v| v != 0),
        max_mb: own("MaxCapacity"),
    };
    crate::windows_bin(v.kind, v.mount.chars().next().unwrap_or('?'), flags & FILE_READ_ONLY_VOLUME != 0, rules)
}

/// Asks for the right to delete without using it: fails for files another program holds open.
pub fn can_move(path: &Path) -> io::Result<()> {
    const DELETE: u32 = 0x0001_0000;
    open(path, DELETE, FILE_FLAG_OPEN_REPARSE_POINT).map(drop)
}

pub fn reveal_all(files: &[std::path::PathBuf]) -> io::Result<()> {
    use windows_sys::Win32::{
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems},
    };
    let folder = files.first().and_then(|f| f.parent()).ok_or(io::ErrorKind::InvalidInput)?;
    let pidl = |p: &Path| {
        let w: Vec<u16> = p.as_os_str().encode_wide().chain([0]).collect();
        // SAFETY: a NUL-terminated string; null is returned on failure and checked by the caller.
        unsafe { ILCreateFromPathW(w.as_ptr()) }
    };
    // SAFETY: COM is initialised for this thread and released again; every id list is freed once.
    unsafe {
        let com = CoInitializeEx(ptr::null(), COINIT_APARTMENTTHREADED as u32);
        let dir = pidl(folder);
        let items: Vec<_> = files.iter().map(|f| pidl(f)).filter(|p| !p.is_null()).collect();
        let r = if dir.is_null() || items.is_empty() {
            -1
        } else {
            let list: Vec<*const _> = items.iter().map(|p| *p as *const _).collect();
            SHOpenFolderAndSelectItems(dir, list.len() as u32, list.as_ptr(), 0)
        };
        items.into_iter().chain([dir]).filter(|p| !p.is_null()).for_each(|p| ILFree(p));
        if com >= 0 {
            CoUninitialize();
        }
        if r < 0 {
            return Err(io::Error::other("the shell could not select the files"));
        }
    }
    Ok(())
}

pub fn mount_signature() -> u64 {
    use std::hash::{DefaultHasher, Hash, Hasher};
    // SAFETY: returns a bitmask only.
    let mask = unsafe { GetLogicalDrives() };
    let mut h = DefaultHasher::new();
    mask.hash(&mut h);
    for i in (0..26u8).filter(|i| mask & (1 << i) != 0) {
        let root = wide(format!("{}:\\", (b'A' + i) as char));
        let mut serial = 0u32;
        // Only removable drives can change behind the same letter. Fixed and network ones are not
        // touched, so sleeping disks stay asleep.
        // SAFETY: unused outputs are null with length zero, as documented.
        unsafe {
            if matches!(GetDriveTypeW(root.as_ptr()), 2 | 5) {
                let n = ptr::null_mut();
                let ok =
                    GetVolumeInformationW(root.as_ptr(), n, 0, &mut serial, ptr::null_mut(), ptr::null_mut(), n, 0);
                (i, ok, serial).hash(&mut h);
            }
        }
    }
    h.finish()
}
