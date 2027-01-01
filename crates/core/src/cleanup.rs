//! Moves reviewed files to the operating system's trash.
//!
//! A cleanup is always two calls. `prepare` re-examines every file on disk and returns a plan
//! with a single-use token; `execute` takes that token, checks each file once more immediately
//! before moving it, and records the individual result. There is no permanent-delete path.

use crate::{
    db::Db,
    duplicates,
    folder::{self, Contents, Digest},
    managed,
    platform::{self, attr, Bin, LiveStat, NoBin, Volume},
    query::Snap,
    safety::{Level, Policy},
    scanner::{describe, Control},
    util, Error, Result,
};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::atomic::AtomicU64,
    time::{Duration, Instant},
};

const TOKEN_LIFE: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fingerprint {
    pub logical: u64,
    pub modified: i64,
    pub file_id: u64,
}

impl Fingerprint {
    pub fn matches(&self, s: &LiveStat) -> bool {
        s.logical == self.logical
            && s.modified == self.modified
            && (self.file_id == 0 || s.file_id == 0 || s.file_id == self.file_id)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Ready,
    /// Different from what was scanned or reviewed: must be reviewed again.
    Changed,
    Missing,
    Protected,
    /// Removing it would leave no copy of a verified duplicate.
    LastCopy,
    Unavailable,
    /// Another program holds the file open.
    Locked,
    /// The drive keeps no Recycle Bin, so removing it here would be final. DiskVerse does not do that.
    NoBin,
}

/// Decides whether a drive can keep deleted files. Tests replace it to imitate a USB stick.
pub type BinProbe = dyn Fn(&Volume) -> Bin + Send + Sync;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub path: Vec<String>,
    pub location: String,
    pub logical: u64,
    pub allocated: u64,
    pub modified: i64,
    pub is_dir: bool,
    /// Files and folders below a folder; 1 and 0 for a file.
    pub files: u64,
    pub dirs: u64,
    pub links: u64,
    /// Bytes on disk that emptying the trash is expected to free.
    pub freed: u64,
    pub state: State,
    pub note: Option<String>,
    pub level: Level,
    /// Other names point at the same data, so moving this one frees nothing.
    pub shared: bool,
    pub duplicate: bool,
    #[serde(skip)]
    pub print: Option<Fingerprint>,
    #[serde(skip)]
    pub digest: Option<Digest>,
    #[serde(skip)]
    pub witnesses: Vec<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub token: String,
    pub snapshot_id: i64,
    pub root: String,
    pub items: Vec<PlanItem>,
    /// Selected items inside selected folders. They move with the folder and are counted once.
    pub inside: u64,
    pub files: u64,
    pub folders: u64,
    pub ready: u64,
    pub blocked: u64,
    pub logical: u64,
    /// Allocated bytes that emptying the trash is expected to free.
    pub allocated: u64,
    pub caution: u64,
    pub destination: &'static str,
    pub free_now: Option<u64>,
    pub volume: Option<Volume>,
    pub bin: Bin,
    /// Why this drive has no Recycle Bin, in words.
    pub bin_note: Option<String>,
    #[serde(skip)]
    pub created: Instant,
}

impl Plan {
    pub fn expired(&self) -> bool {
        self.created.elapsed() > TOKEN_LIFE
    }
}

pub fn trash_name() -> &'static str {
    if cfg!(windows) {
        "Recycle Bin"
    } else {
        "Trash"
    }
}

pub fn no_bin_note(why: NoBin, v: &Volume) -> String {
    let (bin, name) = (trash_name(), format!("{} ({})", v.label, v.mount));
    match why {
        NoBin::Removable => format!("{name} is a removable drive. Windows keeps no {bin} on those, so a file deleted there is gone for good."),
        NoBin::Network => format!("{name} is a network drive and has no {bin} on this computer. A file deleted there is gone for good."),
        NoBin::Optical => format!("{name} is a disc. Its files cannot be moved."),
        NoBin::ReadOnly => format!("{name} is write protected. Nothing on it can be moved until that changes."),
        NoBin::TurnedOff => format!("The {bin} is turned off for {name}, so a file deleted there is gone for good. You can turn it on in the {bin} properties."),
        NoBin::NoAccess => format!("DiskVerse may not create a {bin} on {name}, so a file deleted there would be gone for good."),
    }
}

/// The file really is below the scanned root, even if a parent was swapped for a link.
fn contained(root: &Path, abs: &Path) -> bool {
    let (Ok(r), Some(Ok(p))) = (root.canonicalize(), abs.parent().map(|p| p.canonicalize())) else { return false };
    p.starts_with(r)
}

/// Copies of the same verified duplicate group, keyed by path.
fn duplicate_groups(db: &Db, snapshot: i64) -> Result<HashMap<String, (i64, Vec<(String, i64)>)>> {
    let Some(run) = duplicates::store::latest(db, snapshot)? else { return Ok(HashMap::new()) };
    let c = db.read()?;
    let mut groups: HashMap<i64, Vec<(String, i64)>> = HashMap::new();
    let mut st = c.prepare(
        "SELECT f.group_id,f.path,f.modified FROM dup_files f JOIN dup_groups g ON g.id=f.group_id
         WHERE g.run_id=?1 AND f.trashed=0",
    )?;
    let mut rows = st.query([run.id])?;
    while let Some(r) = rows.next()? {
        groups.entry(r.get(0)?).or_default().push((r.get(1)?, r.get(2)?));
    }
    Ok(groups.into_iter().flat_map(|(g, fs)| fs.clone().into_iter().map(move |f| (f.0, (g, fs.clone())))).collect())
}

pub fn queue_print(db: &Db, snapshot: i64, rel: &str) -> Result<Option<Fingerprint>> {
    Ok(db
        .read()?
        .query_row(
            "SELECT logical,modified,file_id FROM cleanup_queue WHERE snapshot_id=?1 AND path=?2",
            params![snapshot, rel],
            |r| Ok(Fingerprint { logical: r.get(0)?, modified: r.get(1)?, file_id: r.get::<_, i64>(2)? as u64 }),
        )
        .optional()?)
}

/// Keeps each place once: an item inside a selected folder moves with that folder.
fn outermost(paths: &[Vec<String>]) -> (Vec<Vec<String>>, u64) {
    let all: HashSet<&[String]> = paths.iter().map(Vec::as_slice).collect();
    let mut seen = HashSet::new();
    let unique: Vec<&Vec<String>> = paths.iter().filter(|p| seen.insert(p.as_slice())).collect();
    let n = unique.len();
    let keep: Vec<Vec<String>> =
        unique.into_iter().filter(|p| !(1..p.len()).any(|i| all.contains(&p[..i]))).cloned().collect();
    let inside = (n - keep.len()) as u64;
    (keep, inside)
}

#[derive(Debug, Default, Serialize)]
pub struct Measure {
    pub items: u64,
    /// Selected items inside other selected ones.
    pub inside: u64,
    pub folders: u64,
    pub files: u64,
    pub logical: u64,
    pub allocated: u64,
}

pub fn measure(snap: &Snap, paths: &[Vec<String>]) -> Result<Measure> {
    let (paths, inside) = outermost(paths);
    let mut m = Measure { inside, ..Default::default() };
    // Something that moved a moment ago is simply no longer part of the selection.
    for e in paths.iter().filter_map(|p| snap.entry(p).ok().flatten()) {
        m.items += 1;
        m.folders += u64::from(e.dir.is_some());
        m.files += e.dir.as_ref().map_or(1, |d| d.files);
        m.logical += e.logical;
        m.allocated += e.allocated;
    }
    Ok(m)
}

fn folder_word(n: u64) -> String {
    format!("{} {}", util::count(n), if n == 1 { "file" } else { "files" })
}

/// Why a folder must stay although its own place is fine.
fn folder_problem(c: &Contents) -> Option<(State, String)> {
    if let Some(p) = &c.mounted {
        return Some((State::Protected, format!("Another drive is connected inside it, at {}", p.display())));
    }
    if c.unread > 0 {
        let why = c.unread_why.clone().unwrap_or_default();
        return Some((State::Unavailable, format!("Not everything inside can be read, so DiskVerse leaves it. {why}")));
    }
    if c.cloud > 0 {
        return Some((
            State::Unavailable,
            "Holds files that are only in the cloud: manage them with your cloud provider".into(),
        ));
    }
    if c.system > 0 {
        let name = c.system_name.clone().unwrap_or_default();
        return Some((
            State::Protected,
            format!("Contains {} marked as system files, such as {name}", folder_word(c.system)),
        ));
    }
    c.locked.as_ref().map(|p| {
        (State::Locked, format!("{} is open in another program. Close it there, then check again", p.display()))
    })
}

pub fn prepare(
    db: &Db,
    snap: &Snap,
    paths: &[Vec<String>],
    policy: &Policy,
    probe: &BinProbe,
    token: String,
    ctl: &Control,
) -> Result<Plan> {
    if paths.is_empty() {
        return Err(Error::Invalid("Select at least one item first.".into()));
    }
    let (paths, inside) = outermost(paths);
    let root = Path::new(&snap.root);
    let home = platform::volume_for(root);
    let bin = home.as_ref().map_or(Bin::yes(), probe);
    // A scan may include drives mounted inside the root; each file is judged by its own drive.
    let root_dev = platform::stat(root).map_or(0, |s| s.dev);
    let mut bins: HashMap<u64, (Option<Volume>, Bin)> = HashMap::from([(root_dev, (home.clone(), bin))]);
    let groups = duplicate_groups(db, snap.id)?;
    let selected: HashSet<String> = paths.iter().map(|p| p.join("/")).collect();
    let mut items = Vec::new();
    let mut folders = Vec::new();
    for p in &paths {
        if snap.entry(p)?.is_some_and(|e| e.dir.is_some()) {
            folders.push(format!("{}/", p.join("/")));
        }
    }
    // A copy that is about to move with a folder proves nothing.
    let leaves = |rel: &str| selected.contains(rel) || folders.iter().any(|f| rel.starts_with(f.as_str()));
    for path in &paths {
        if ctl.cancelled() {
            return Err(Error::Cancelled);
        }
        let rel = path.join("/");
        let entry =
            snap.entry(path)?.ok_or_else(|| Error::Refused("A whole drive or scan root cannot be moved.".into()))?;
        let abs = util::join(&snap.root, path);
        let expected = queue_print(db, snap.id, &rel)?.unwrap_or(Fingerprint {
            logical: entry.logical,
            modified: entry.modified,
            file_id: entry.file_id,
        });
        let live = platform::stat(&abs);
        let attrs = entry.attrs | live.as_ref().map_or(0, |s| s.attrs);
        let (level, why) =
            if entry.dir.is_some() { policy.assess_folder(&abs, attrs) } else { policy.assess(&abs, attrs) };
        let mut it = PlanItem {
            location: abs.parent().unwrap_or(root).to_string_lossy().into_owned(),
            path: path.clone(),
            logical: entry.logical,
            allocated: entry.allocated,
            modified: entry.modified,
            is_dir: entry.dir.is_some(),
            files: entry.dir.as_ref().map_or(1, |d| d.files),
            dirs: entry.dir.as_ref().map_or(0, |d| d.dirs),
            links: 0,
            freed: entry.allocated,
            state: State::Ready,
            note: why,
            level,
            shared: false,
            duplicate: false,
            print: Some(expected),
            digest: None,
            witnesses: vec![],
        };
        let mut set = |state, note: String| {
            it.state = state;
            it.note = Some(note);
        };
        match live {
            _ if level == Level::Protected => it.state = State::Protected,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                set(State::Missing, "No longer at this location".into())
            }
            Err(e) => set(State::Unavailable, describe(&e).1),
            Ok(s) if it.is_dir && !s.is_dir => set(State::Changed, "No longer a folder".into()),
            Ok(s) if !it.is_dir && !s.is_file => set(State::Changed, "No longer a regular file".into()),
            Ok(s) if s.attrs & attr::CLOUD != 0 => {
                set(State::Unavailable, "Stored in the cloud: manage it with your cloud provider".into())
            }
            Ok(_) if !contained(root, &abs) => {
                set(State::Protected, "Its folder now leads outside the scanned location".into())
            }
            Ok(s) if !it.is_dir && !expected.matches(&s) => {
                set(State::Changed, "Changed since you reviewed it. Review it again to continue".into());
                (it.logical, it.allocated, it.modified) = (s.logical, s.allocated, s.modified);
            }
            Ok(s) => {
                let (vol, bin) = bins.entry(s.dev).or_insert_with(|| {
                    let v = platform::volume_for(&abs);
                    let b = v.as_ref().map_or(Bin::yes(), probe);
                    (v, b)
                });
                if let (Some(why), Some(v)) = (bin.reason, vol) {
                    it.state = State::NoBin;
                    it.note = Some(no_bin_note(why, v));
                    items.push(it);
                    continue;
                }
                if it.is_dir {
                    check_folder(db, snap, path, &abs, &s, ctl, &mut it)?;
                    if it.state != State::Ready {
                        items.push(it);
                        continue;
                    }
                }
                let size = if it.is_dir { it.logical } else { s.logical };
                if bin.max_file.is_some_and(|m| size > m) {
                    it.state = State::NoBin;
                    it.note = Some(format!(
                        "Larger than the {0} of this drive allows, so Windows would delete it for good. You can enlarge it in the {0} properties.",
                        trash_name()
                    ));
                    items.push(it);
                    continue;
                }
                if let Err(e) = platform::can_move(&abs) {
                    (it.state, it.note) = blocked(&e);
                    items.push(it);
                    continue;
                }
                if it.is_dir {
                    items.push(it);
                    continue;
                }
                it.allocated = s.allocated;
                it.shared = s.links > 1;
                it.freed = if it.shared { 0 } else { s.allocated };
                if it.shared {
                    it.note = Some("Other names point to the same data, so this frees no space".into());
                }
                // A copy that was edited after detection is no longer a verified duplicate.
                if let Some((_, members)) = groups.get(&rel) {
                    if members.iter().any(|m| m.0 == rel && m.1 == s.modified) {
                        it.duplicate = true;
                        it.witnesses = members
                            .iter()
                            .filter(|m| !leaves(&m.0))
                            .filter(|m| {
                                let p = util::join(&snap.root, &duplicates::split(&m.0));
                                platform::stat(&p)
                                    .is_ok_and(|w| w.is_file && w.logical == s.logical && w.modified == m.1)
                            })
                            .map(|m| duplicates::split(&m.0))
                            .collect();
                        if it.witnesses.is_empty() {
                            it.state = State::LastCopy;
                            it.note = Some("Every remaining copy is selected. Keep at least one".into());
                        }
                    }
                }
            }
        }
        items.push(it);
    }
    let ready: Vec<&PlanItem> = items.iter().filter(|i| i.state == State::Ready).collect();
    Ok(Plan {
        token,
        snapshot_id: snap.id,
        root: snap.root.clone(),
        ready: ready.len() as u64,
        blocked: (items.len() - ready.len()) as u64,
        inside,
        files: ready.iter().map(|i| i.files).sum(),
        folders: ready.iter().filter(|i| i.is_dir).count() as u64,
        logical: ready.iter().map(|i| i.logical).sum(),
        allocated: ready.iter().map(|i| i.freed).sum(),
        caution: ready.iter().filter(|i| i.level == Level::Caution).count() as u64,
        destination: trash_name(),
        free_now: home.as_ref().map(|v| v.available),
        bin_note: bin.reason.zip(home.as_ref()).map(|(w, v)| no_bin_note(w, v)),
        bin,
        volume: home,
        created: Instant::now(),
        items,
    })
}

/// Reads a folder again and compares it with what was scanned or last reviewed.
fn check_folder(
    db: &Db,
    snap: &Snap,
    path: &[String],
    abs: &Path,
    top: &LiveStat,
    ctl: &Control,
    it: &mut PlanItem,
) -> Result<()> {
    let c = match folder::live(abs, true, ctl) {
        Ok(c) => c,
        Err(Error::Io(e)) => {
            (it.state, it.note) = (State::Unavailable, Some(describe(&e).1));
            return Ok(());
        }
        Err(e) => return Err(e),
    };
    let was = (it.files, it.logical);
    (it.files, it.dirs, it.links) = (c.files, c.dirs, c.links);
    (it.logical, it.allocated, it.freed) = (c.logical, c.allocated, c.allocated.saturating_sub(c.shared));
    it.modified = it.modified.max(top.modified);
    if let Some((state, note)) = folder_problem(&c) {
        (it.state, it.note) = (state, Some(note));
        return Ok(());
    }
    let reviewed: Option<Option<[u8; 16]>> = db
        .read()?
        .query_row(
            "SELECT digest FROM cleanup_queue WHERE snapshot_id=?1 AND path=?2",
            params![snap.id, path.join("/")],
            |r| r.get(0),
        )
        .optional()?;
    let expected = match reviewed.flatten() {
        Some(b) => Some(Digest::from_bytes(b)),
        None => folder::scanned(snap, path)?,
    };
    let same_folder = it.print.is_some_and(|p| p.file_id == 0 || top.file_id == 0 || p.file_id == top.file_id);
    it.digest = Some(c.digest);
    // What moves is the folder that was just read, so its identity is taken from now on.
    it.print = Some(Fingerprint { logical: 0, modified: top.modified, file_id: top.file_id });
    if expected != Some(c.digest) || !same_folder {
        it.state = State::Changed;
        it.note = Some(if expected.is_none() {
            "The scan did not see everything inside. Check the numbers, then use the current version".into()
        } else if was == (c.files, c.logical) {
            "Something inside changed since you reviewed it".into()
        } else {
            format!("Changed since you reviewed it: {} then, {} now", folder_word(was.0), folder_word(c.files))
        });
        return Ok(());
    }
    let mut notes = Vec::new();
    let inside = managed::find(&snap.at(path)?, 100 << 20)?;
    if let Some(m) = inside.first().filter(|_| it.level == Level::Normal) {
        notes.push(format!("Contains {}", m.name));
        it.level = Level::Caution;
    }
    if c.programs > 0 && it.level == Level::Normal {
        notes.push(format!("Contains {} of programs", folder_word(c.programs)));
        it.level = Level::Caution;
    }
    if c.links > 0 {
        notes.push("Links inside move as links, what they lead to stays".into());
    }
    if c.shared > 0 {
        notes.push("Some files have other names elsewhere and free no space".into());
    }
    it.shared = it.freed == 0 && c.allocated > 0;
    if !notes.is_empty() {
        it.note = Some(it.note.take().into_iter().chain(notes).collect::<Vec<_>>().join(". "));
    }
    Ok(())
}

/// Accepts a folder as it is now. Returns files, folders, sizes and the checksum to expect.
pub fn review_folder(abs: &Path, ctl: &Control) -> Result<Contents> {
    let c = folder::live(abs, false, ctl)?;
    match folder_problem(&c) {
        Some((_, why)) => Err(Error::Refused(why)),
        None => Ok(c),
    }
}

const IN_USE: &str = "Open in another program. Close it there, then check again";

fn blocked(e: &std::io::Error) -> (State, Option<String>) {
    // ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION
    if cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33)) {
        return (State::Locked, Some(IN_USE.into()));
    }
    let note = match e.kind() {
        std::io::ErrorKind::PermissionDenied => "Your account may not move files out of this folder".into(),
        _ => describe(e).1,
    };
    (State::Unavailable, Some(note))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemResult {
    pub path: Vec<String>,
    pub logical: u64,
    pub allocated: u64,
    pub is_dir: bool,
    pub files: u64,
    pub dirs: u64,
    pub moved: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub op_id: i64,
    pub snapshot_id: i64,
    pub moved: u64,
    pub failed: u64,
    /// Files moved, counting those inside folders.
    pub files: u64,
    pub folders: u64,
    pub logical: u64,
    pub allocated: u64,
    pub items: Vec<ItemResult>,
    pub free_before: Option<u64>,
    pub free_after: Option<u64>,
    pub destination: &'static str,
}

fn move_one(plan: &Plan, it: &PlanItem, policy: &Policy) -> std::result::Result<(), String> {
    let root = Path::new(&plan.root);
    let abs = util::join(&plan.root, &it.path);
    if !root.exists() {
        return Err("The drive was disconnected. Nothing was touched".into());
    }
    let live = platform::stat(&abs).map_err(|e| describe(&e).1)?;
    let level = if it.is_dir { policy.assess_folder(&abs, live.attrs).0 } else { policy.assess(&abs, live.attrs).0 };
    if level == Level::Protected || !contained(root, &abs) {
        return Err("This location is protected".into());
    }
    let print = it.print.ok_or("Not reviewed")?;
    if it.is_dir {
        let same = live.is_dir && (print.file_id == 0 || print.file_id == live.file_id);
        let now = if same { folder::live(&abs, false, &Control::default()).ok() } else { None };
        let Some(now) = now.filter(|c| Some(c.digest) == it.digest) else {
            return Err("Its contents changed after you confirmed. Review it again".into());
        };
        if let Some((_, why)) = folder_problem(&now) {
            return Err(why);
        }
    } else if !live.is_file || !print.matches(&live) {
        return Err("Changed after you confirmed. Review it again".into());
    }
    if it.duplicate {
        let (ctl, read) = (Control::default(), AtomicU64::new(0));
        let alive = it
            .witnesses
            .iter()
            .any(|w| duplicates::same_bytes(&abs, &util::join(&plan.root, w), &ctl, &read).unwrap_or(false));
        if !alive {
            return Err("No identical copy could be verified any more, so this one was kept".into());
        }
        // Reading takes time; make sure nothing was written meanwhile.
        if !platform::stat(&abs).is_ok_and(|s| print.matches(&s)) {
            return Err("Changed while it was being verified. Review it again".into());
        }
    }
    platform::can_move(&abs).map_err(|e| blocked(&e).1.unwrap_or_default())?;
    if let Err(e) = trash::delete(&abs) {
        let why = trash_error(&e);
        // A refused folder should be whole. Say so when it is not.
        let whole =
            !it.is_dir || folder::live(&abs, false, &Control::default()).is_ok_and(|c| Some(c.digest) == it.digest);
        return Err(if whole {
            why
        } else {
            format!("{why}. Some of its contents may already be in the {}. Check the folder", trash_name())
        });
    }
    if !root.exists() {
        return Err("The drive was disconnected during the move. Reconnect it and check what is there".into());
    }
    // Believe the filesystem, not the return value.
    match platform::stat(&abs) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err(format!("The system reported success, but it is still there. {} did not take it", trash_name())),
    }
}

fn trash_error(e: &trash::Error) -> String {
    let s = match e {
        trash::Error::Os { description, .. } | trash::Error::Unknown { description } => description.clone(),
        other => other.to_string(),
    };
    explain(&s)
}

/// Turns the codes Windows returns into something to act on. Unknown ones are passed on.
fn explain(s: &str) -> String {
    let has = |codes: &[&str]| codes.iter().any(|c| s.to_ascii_lowercase().contains(c));
    let why = if has(&["0x80070020", "0x80070021", "0x80270024"]) {
        IN_USE
    } else if has(&["0x80070005", "0x80270021"]) {
        "Windows did not give access to it. It may belong to another account"
    } else if has(&["0x80070013"]) {
        "The drive is write protected"
    } else if has(&["0x80004005"]) {
        "Windows could not put it in the Recycle Bin and gave no reason. This drive may not have one"
    } else {
        return format!("{} refused the file: {s}. It was kept", trash_name());
    };
    format!("{why}. The file was kept")
}

pub fn execute(db: &Db, plan: &Plan, policy: &Policy, mut progress: impl FnMut(u64, u64)) -> Result<Report> {
    let ready: Vec<&PlanItem> = plan.items.iter().filter(|i| i.state == State::Ready).collect();
    let free = || platform::volume_for(Path::new(&plan.root)).map(|v| v.available);
    let free_before = free();
    let op = {
        let c = db.write();
        c.execute(
            "INSERT INTO cleanup_ops(snapshot_id,root,started,status,selected,free_before) VALUES (?1,?2,?3,'running',?4,?5)",
            params![plan.snapshot_id, plan.root, util::now_ms(), ready.len(), free_before],
        )?;
        c.last_insert_rowid()
    };
    let mut rep = Report {
        op_id: op,
        snapshot_id: plan.snapshot_id,
        moved: 0,
        failed: 0,
        files: 0,
        folders: 0,
        logical: 0,
        allocated: 0,
        items: vec![],
        free_before,
        free_after: None,
        destination: trash_name(),
    };
    for (n, it) in ready.iter().enumerate() {
        let r = move_one(plan, it, policy);
        let rel = it.path.join("/");
        let mut c = db.write();
        let tx = c.transaction()?;
        tx.execute(
            "INSERT INTO cleanup_items(op_id,path,logical,allocated,status,error,is_dir,files,dirs,freed)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![
                op,
                rel,
                it.logical,
                it.allocated,
                if r.is_ok() { "moved" } else { "failed" },
                r.as_ref().err(),
                it.is_dir,
                it.files,
                it.dirs,
                it.freed
            ],
        )?;
        if r.is_ok() {
            rep.moved += 1;
            rep.logical += it.logical;
            rep.allocated += it.freed;
            rep.files += it.files;
            rep.folders += u64::from(it.is_dir);
        } else {
            rep.failed += 1;
        }
        tx.execute(
            "UPDATE cleanup_ops SET moved=?2,failed=?3,logical=?4,allocated=?5 WHERE id=?1",
            params![op, rep.moved, rep.failed, rep.logical, rep.allocated],
        )?;
        tx.commit()?;
        drop(c);
        rep.items.push(ItemResult {
            path: it.path.clone(),
            logical: it.logical,
            allocated: it.allocated,
            is_dir: it.is_dir,
            files: it.files,
            dirs: it.dirs,
            moved: r.is_ok(),
            error: r.err(),
        });
        progress(n as u64 + 1, ready.len() as u64);
    }
    rep.free_after = free();
    let status = match (rep.moved, rep.failed) {
        (_, 0) => "done",
        (0, _) => "failed",
        _ => "partial",
    };
    db.write().execute(
        "UPDATE cleanup_ops SET finished=?2,status=?3,free_after=?4 WHERE id=?1",
        params![op, util::now_ms(), status, rep.free_after],
    )?;
    Ok(rep)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpView {
    pub id: i64,
    pub snapshot_id: Option<i64>,
    pub root: String,
    pub started: i64,
    pub finished: Option<i64>,
    pub status: String,
    pub selected: u64,
    pub moved: u64,
    pub failed: u64,
    /// Files moved, counting those inside folders.
    pub files: u64,
    pub logical: u64,
    pub allocated: u64,
    pub free_before: Option<u64>,
    pub free_after: Option<u64>,
}

pub fn history(db: &Db) -> Result<Vec<OpView>> {
    let c = db.read()?;
    let mut st = c.prepare(
        "SELECT id,snapshot_id,root,started,finished,status,selected,moved,failed,logical,allocated,free_before,free_after,
         (SELECT COALESCE(SUM(files),0) FROM cleanup_items i WHERE i.op_id=cleanup_ops.id AND i.status='moved')
         FROM cleanup_ops ORDER BY id DESC LIMIT 500",
    )?;
    let v = st.query_map([], |r| {
        Ok(OpView {
            id: r.get(0)?,
            snapshot_id: r.get(1)?,
            root: r.get(2)?,
            started: r.get(3)?,
            finished: r.get(4)?,
            status: r.get(5)?,
            selected: r.get(6)?,
            moved: r.get(7)?,
            failed: r.get(8)?,
            logical: r.get(9)?,
            allocated: r.get(10)?,
            free_before: r.get(11)?,
            free_after: r.get(12)?,
            files: r.get(13)?,
        })
    })?;
    Ok(v.collect::<rusqlite::Result<_>>()?)
}

pub fn items(db: &Db, op: i64) -> Result<Vec<ItemResult>> {
    let c = db.read()?;
    let mut st = c.prepare(
        "SELECT path,logical,allocated,status,error,is_dir,files,dirs FROM cleanup_items WHERE op_id=?1 ORDER BY id LIMIT 5000",
    )?;
    let v = st.query_map([op], |r| {
        Ok(ItemResult {
            path: duplicates::split(&r.get::<_, String>(0)?),
            logical: r.get(1)?,
            allocated: r.get(2)?,
            moved: r.get::<_, String>(3)? == "moved",
            error: r.get(4)?,
            is_dir: r.get(5)?,
            files: r.get(6)?,
            dirs: r.get(7)?,
        })
    })?;
    Ok(v.collect::<rusqlite::Result<_>>()?)
}

/// Used by tests to prove that files are recoverable.
pub fn is_in_trash(original: &Path) -> Option<bool> {
    #[cfg(any(windows, all(unix, not(target_os = "macos"))))]
    {
        let want: PathBuf = platform::simplify(original);
        return trash::os_limited::list().ok().map(|l| l.iter().any(|i| util::is_within(&i.original_path(), &want)));
    }
    #[allow(unreachable_code)]
    {
        let _: Option<PathBuf> = None;
        let _ = original;
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_codes_become_advice() {
        let e = r"windows error: F:\a.mkv: Unspecified error (0x80004005)";
        assert!(explain(e).contains("may not have one") && explain(e).contains("kept"));
        assert!(explain("windows error: x: (0x80070020)").starts_with("Open in another program"));
        assert!(explain("windows error: x: (0x80070005)").contains("access"));
        assert!(explain("something new").contains("something new"));
    }
}
