//! Decides whether a file may be moved to the trash.
//!
//! *Protected* files are refused by the backend no matter what the interface sends. *Caution*
//! files need an additional explicit acknowledgement. Folder names such as "temp" or "cache"
//! never make a file safer.

use crate::{classify, platform::attr, settings::Settings, util};
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Normal,
    Caution,
    Protected,
}

const PROGRAM: &[&str] = &["exe", "dll", "sys", "drv", "ocx", "so", "dylib", "msi", "asar"];

pub fn is_program(name: &str) -> bool {
    PROGRAM.iter().any(|x| classify::extension(name).eq_ignore_ascii_case(x))
}

/// Folders the system and programs expect to find in every account.
const ACCOUNT: &[&str] = &[
    "Desktop",
    "Documents",
    "Downloads",
    "Pictures",
    "Music",
    "Videos",
    "Movies",
    "Public",
    "Templates",
    "AppData",
    "AppData/Local",
    "AppData/LocalLow",
    "AppData/Roaming",
    "Library",
    "Saved Games",
    "Favorites",
    "Contacts",
    "Links",
    "Searches",
    "3D Objects",
    "Applications",
    ".config",
    ".local",
    ".local/share",
    ".cache",
    ".ssh",
];

#[derive(Debug, Clone)]
pub struct Policy {
    /// The folder that holds all accounts, and this one.
    accounts: Vec<PathBuf>,
    homes: Vec<PathBuf>,
    protected: Vec<(PathBuf, String)>,
    caution: Vec<(PathBuf, &'static str)>,
}

impl Policy {
    pub fn new(settings: &Settings, data_dir: &Path) -> Self {
        let mut protected: Vec<(PathBuf, String)> = Vec::new();
        let mut caution: Vec<(PathBuf, &'static str)> = Vec::new();
        let env = |k: &str| std::env::var_os(k).map(PathBuf::from).filter(|p| p.is_absolute());
        if cfg!(windows) {
            for k in ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"] {
                if let Some(p) = env(k) {
                    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    protected.push((p, format!("Inside {name}, which Windows and installed programs depend on")));
                }
            }
            for k in ["APPDATA", "LOCALAPPDATA"] {
                if let Some(p) = env(k) {
                    caution.push((p, "Application data: a program may still need this file"));
                }
            }
        } else if cfg!(target_os = "macos") {
            protected.push(("/Applications".into(), "Inside Applications: remove apps with Finder instead".into()));
            if let Some(h) = env("HOME") {
                caution.push((h.join("Library"), "Application data: a program may still need this file"));
            }
        } else {
            protected.push(("/opt".into(), "Installed software".into()));
            if let Some(h) = env("HOME") {
                for d in [".config", ".local"] {
                    caution.push((h.join(d), "Application data: a program may still need this file"));
                }
            }
        }
        protected.push((data_dir.to_path_buf(), "DiskVerse's own data".into()));
        for p in &settings.protected_paths {
            protected.push((p.into(), "In a folder you protected".into()));
        }
        let homes: Vec<PathBuf> = ["USERPROFILE", "HOME"].iter().filter_map(|k| env(k)).collect();
        let mut accounts: Vec<PathBuf> =
            homes.iter().filter_map(|h| h.parent()).filter(|p| p.parent().is_some()).map(Path::to_path_buf).collect();
        if cfg!(unix) {
            accounts.extend(["/home".into(), "/Users".into()]);
        }
        Policy { accounts, homes, protected, caution }
    }

    /// The same decision for a folder that would move with everything inside it.
    pub fn assess_folder(&self, path: &Path, attrs: u32) -> (Level, Option<String>) {
        let deny = |s: String| (Level::Protected, Some(s));
        let same = |a: &Path, b: &Path| util::is_within(a, b) && util::is_within(b, a);
        if path.parent().is_none() {
            return deny("A whole drive cannot be moved".into());
        }
        if self.accounts.iter().chain(&self.homes).any(|a| util::is_within(a, path)) {
            return deny("Holds the accounts of this computer".into());
        }
        if path.parent().is_some_and(|p| self.accounts.iter().any(|a| same(p, a))) {
            return deny("The home folder of an account".into());
        }
        let personal = |n: &str| self.homes.iter().any(|h| same(path, &n.split('/').fold(h.clone(), |p, s| p.join(s))));
        let cloud =
            path.parent().and_then(|p| p.file_name()).is_some_and(|n| n.to_string_lossy().starts_with("OneDrive"))
                && path.file_name().is_some_and(|n| ACCOUNT[..6].iter().any(|a| n.eq_ignore_ascii_case(a)));
        if cloud || ACCOUNT.iter().any(|n| personal(n)) {
            return deny("The system expects this folder. Choose what is inside it instead".into());
        }
        if let Some((p, _)) = self.protected.iter().find(|(p, _)| util::is_within(p, path) && !util::is_within(path, p))
        {
            return deny(format!("Contains a protected place: {}", p.display()));
        }
        let (level, why) = self.assess(path, attrs & !attr::SYSTEM);
        // Shell folders with their own icon carry the mark too, so the name decides here.
        if level != Level::Protected && attrs & attr::SYSTEM != 0 && attrs & attr::HIDDEN != 0 {
            return deny("Marked as a system folder by the operating system".into());
        }
        (level, why)
    }

    pub fn assess(&self, path: &Path, attrs: u32) -> (Level, Option<String>) {
        use Level::*;
        let deny = |s: &str| (Protected, Some(s.to_string()));
        // User-protected and platform folders first: they carry the most specific reason.
        if let Some((_, why)) = self.protected.iter().find(|(p, _)| util::is_within(path, p)) {
            return (Protected, Some(why.clone()));
        }
        let names: Vec<String> = path
            .components()
            .filter_map(|c| match c {
                Component::Normal(n) => Some(n.to_string_lossy().into_owned()),
                _ => None,
            })
            .collect();
        // Windows and macOS repeat these folders on every volume. On Linux only the real root
        // has them, and temporary folders below /tmp stay usable.
        if let Some(first) = names.first() {
            if classify::system_roots().iter().any(|r| util::fold(r) == util::fold(first)) {
                return deny("Operating system location");
            }
        }
        let name = names.last().map(String::as_str).unwrap_or_default();
        if ["pagefile.sys", "hiberfil.sys", "swapfile.sys", "bootmgr"].iter().any(|n| n.eq_ignore_ascii_case(name)) {
            return deny("Operating system file");
        }
        if attrs & attr::SYSTEM != 0 {
            return deny("Marked as a system file by the operating system");
        }
        if attrs & attr::LOSSY_NAME != 0 {
            return deny("The file name contains characters DiskVerse cannot represent safely");
        }
        if attrs & attr::LINK != 0 {
            return deny("A link, not a regular file");
        }
        if let Some((_, why)) = self.caution.iter().find(|(p, _)| util::is_within(path, p)) {
            return (Caution, Some(why.to_string()));
        }
        if let Some((name, _)) = crate::managed::owner(&names) {
            return (Caution, Some(format!("Part of {name}. Removing single files can damage it")));
        }
        if names.iter().any(|n| n.to_lowercase().ends_with(".app")) {
            return (Caution, Some("Part of an application".into()));
        }
        let ext = classify::extension(name).to_ascii_lowercase();
        if PROGRAM.contains(&ext.as_str()) {
            return (Caution, Some("Application file: something installed may need it".into()));
        }
        (Normal, None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn policy() -> Policy {
        let user = if cfg!(windows) { r"D:\keep" } else { "/data/keep" };
        Policy::new(&Settings { protected_paths: vec![user.into()], ..Default::default() }, Path::new("/dv-data"))
    }
    #[test]
    #[cfg(target_os = "linux")]
    fn protects_system_and_user_folders() {
        let p = policy();
        for f in ["/usr/lib/libc.so", "/etc/passwd", "/data/keep/a.txt", "/dv-data/diskverse.db", "/opt/x/y"] {
            assert_eq!(p.assess(Path::new(f), 0).0, Level::Protected, "{f}");
        }
        assert_eq!(p.assess(Path::new("/data/keeper/a.txt"), 0).0, Level::Normal);
    }
    #[test]
    #[cfg(target_os = "linux")]
    fn folders_the_system_expects_stay() {
        let mut p = policy();
        p.accounts = vec!["/home".into()];
        p.homes = vec!["/home/ann".into()];
        let level = |f: &str| p.assess_folder(Path::new(f), 0).0;
        for f in ["/", "/home", "/home/ann", "/home/bob", "/home/ann/Downloads", "/home/ann/.config", "/data", "/opt/x"]
        {
            assert_eq!(level(f), Level::Protected, "{f}");
        }
        for f in ["/home/ann/Downloads/old", "/home/ann/projects", "/data/other", "/mnt/Downloads"] {
            assert_eq!(level(f), Level::Normal, "{f}");
        }
        assert_eq!(level("/home/ann/OneDrive - Uni/Documents"), Level::Protected);
        assert_eq!(p.assess_folder(Path::new("/data/other"), attr::LINK).0, Level::Protected);
    }
    #[test]
    fn attributes_and_types() {
        let p = policy();
        let f = Path::new(if cfg!(windows) { r"D:\stuff\movie.mp4" } else { "/data/stuff/movie.mp4" });
        assert_eq!(p.assess(f, 0).0, Level::Normal);
        assert_eq!(p.assess(f, attr::SYSTEM).0, Level::Protected);
        assert_eq!(p.assess(&f.with_file_name("setup.exe"), 0).0, Level::Caution);
        assert_eq!(p.assess(&f.with_file_name("pagefile.sys"), 0).0, Level::Protected);
        assert_eq!(p.assess(&f.with_file_name(".git").join("pack"), 0).0, Level::Caution);
    }
    #[test]
    fn suggestive_names_are_not_treated_as_safe_or_special() {
        let f = Path::new(if cfg!(windows) { r"D:\temp\cache\backup.zip" } else { "/data/temp/cache/backup.zip" });
        assert_eq!(policy().assess(f, 0), (Level::Normal, None));
    }
    #[test]
    #[cfg(windows)]
    fn windows_locations() {
        let p = policy();
        for f in [r"C:\Windows\System32\a.txt", r"c:\program files\App\a.txt", r"D:\$RECYCLE.BIN\x", r"D:\KEEP\x"] {
            assert_eq!(p.assess(Path::new(f), 0).0, Level::Protected, "{f}");
        }
    }
}
