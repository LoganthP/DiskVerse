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

#[derive(Debug, Clone)]
pub struct Policy {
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
        Policy { protected, caution }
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
        if matches!(ext.as_str(), "exe" | "dll" | "sys" | "drv" | "ocx" | "so" | "dylib" | "msi" | "asar") {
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
