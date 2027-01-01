//! Storage that belongs to another program.
//!
//! A phone backup, a virtual disk or a Git object store is one unit made of many files. Picking
//! single files out of it saves little and breaks the whole, so such places are reported with
//! the owning program's own way to shrink them, and their files are never cleanup candidates.

use crate::{model::Entry, query::Snap, Result};
use serde::Serialize;

struct Rule {
    /// Trailing folder names, lower case. `*` at the end of a part matches any rest.
    tail: &'static [&'static str],
    name: &'static str,
    advice: &'static str,
}

const RULES: &[Rule] = &[
    Rule {
        tail: &["mobilesync", "backup"],
        name: "iPhone and iPad backups",
        advice: "Remove old backups in iTunes or Apple Devices. Deleting single files makes a backup unusable.",
    },
    Rule {
        tail: &["itunes", "iphone temporary files*"],
        name: "iTunes temporary device files",
        advice: "Left by device updates and restores. Close iTunes, then remove the folder if no update is running.",
    },
    Rule {
        tail: &["local", "docker"],
        name: "Docker Desktop",
        advice: "Run “docker system prune” to drop unused images, then use Docker Desktop’s disk image settings to shrink the disk.",
    },
    Rule {
        tail: &["local", "wsl"],
        name: "WSL Linux disks",
        advice: "These virtual disks grow but do not shrink on their own. Free space inside Linux first, then compact the disk.",
    },
    Rule {
        tail: &["$recycle.bin"],
        name: "Recycle Bin",
        advice: "These files are already deleted. Empty the Recycle Bin to free the space.",
    },
    Rule {
        tail: &["windows", "winsxs"],
        name: "Windows component store",
        advice: "Windows manages it. Disk Cleanup can remove superseded updates. Never delete files here by hand.",
    },
    Rule {
        tail: &["windows", "installer"],
        name: "Windows Installer cache",
        advice: "Needed to repair and uninstall programs. Uninstalling unused programs is the safe way to shrink it.",
    },
    Rule {
        tail: &["windows.old"],
        name: "Previous Windows version",
        advice: "Remove it in Windows Settings, System, Storage, Temporary files. You can then no longer go back.",
    },
    Rule {
        tail: &["$winreagent"],
        name: "Windows recovery update files",
        advice: "Windows Settings, System, Storage, Temporary files.",
    },
    Rule {
        tail: &["$windows.~bt"],
        name: "Windows upgrade files",
        advice: "Windows Settings, System, Storage, Temporary files.",
    },
    Rule { tail: &["npm-cache"], name: "npm cache", advice: "Run “npm cache clean --force”. Packages download again when needed." },
    Rule { tail: &["uv", "cache"], name: "uv cache", advice: "Run “uv cache clean”. Packages download again when needed." },
    Rule { tail: &["pip", "cache"], name: "pip cache", advice: "Run “pip cache purge”. Packages download again when needed." },
    Rule {
        tail: &[".nuget", "packages"],
        name: "NuGet packages",
        advice: "Run “dotnet nuget locals all --clear”. Packages download again when needed.",
    },
    Rule { tail: &[".gradle", "caches"], name: "Gradle caches", advice: "Can be removed while Gradle is stopped; the next build downloads them again." },
    Rule { tail: &[".cargo", "registry"], name: "Cargo registry", advice: "Can be removed; Cargo downloads crates again when needed." },
    Rule { tail: &["android", "sdk"], name: "Android SDK", advice: "Remove unused platforms and system images in Android Studio’s SDK Manager." },
    Rule { tail: &["anaconda3", "pkgs"], name: "Conda packages", advice: "Run “conda clean --all”." },
    Rule { tail: &["miniconda3", "pkgs"], name: "Conda packages", advice: "Run “conda clean --all”." },
    Rule { tail: &[".cache", "huggingface"], name: "Hugging Face models", advice: "Remove models you no longer use with the Hugging Face command line tool." },
    Rule {
        tail: &[".git"],
        name: "Git repository history",
        advice: "Run “git gc” in the repository. Large files stay in the history until it is rewritten.",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Managed {
    pub path: Vec<String>,
    pub name: &'static str,
    pub advice: &'static str,
    pub logical: u64,
    pub allocated: u64,
    pub files: u64,
}

fn part(rule: &str, name: &str) -> bool {
    match rule.strip_suffix('*') {
        Some(p) => name.starts_with(p),
        None => name == rule,
    }
}

/// The rule that applies when `names` ends with one of the known locations.
fn at(names: &[String]) -> Option<&'static Rule> {
    RULES.iter().find(|r| {
        names.len() >= r.tail.len()
            && r.tail.iter().zip(&names[names.len() - r.tail.len()..]).all(|(t, n)| part(t, &n.to_lowercase()))
    })
}

/// The managed place that contains this path, if any.
pub fn owner(names: &[String]) -> Option<(&'static str, &'static str)> {
    (1..=names.len()).find_map(|i| at(&names[..i])).map(|r| (r.name, r.advice))
}

/// All names of an absolute path: a scan may start below or inside a managed place.
pub fn names_of(root: &str) -> Vec<String> {
    root.split(['/', '\\']).filter(|s| !s.is_empty() && !s.ends_with(':')).map(String::from).collect()
}

/// Managed places of at least `min` bytes on disk, largest first.
pub fn find(snap: &Snap, min: u64) -> Result<Vec<Managed>> {
    let prefix = names_of(&snap.root);
    let full = |p: &[String], e: &Entry| -> Vec<String> { prefix.iter().chain(p).chain([&e.name]).cloned().collect() };
    let mut out = Vec::new();
    let big = |e: &Entry| e.dir.is_some() && e.allocated.max(e.logical) >= min;
    snap.walk(
        &[],
        |e, p| big(e) && at(&full(p, e)).is_none(),
        |p, e| {
            if let Some(r) = big(e).then(|| at(&full(p, e))).flatten() {
                let mut path = p.to_vec();
                path.push(e.name.clone());
                out.push(Managed {
                    path,
                    name: r.name,
                    advice: r.advice,
                    logical: e.logical,
                    allocated: e.allocated,
                    files: e.dir.as_ref().map_or(0, |d| d.files),
                });
            }
            Ok(())
        },
    )?;
    out.sort_by_key(|m| std::cmp::Reverse(m.allocated.max(m.logical)));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn own(p: &str) -> Option<&'static str> {
        owner(&names_of(p)).map(|o| o.0)
    }
    #[test]
    fn recognises_units_that_must_stay_whole() {
        assert_eq!(own(r"C:\Users\x\Apple\MobileSync\Backup\0000-1\23\23d741"), Some("iPhone and iPad backups"));
        assert_eq!(own(r"C:\Users\x\AppData\Local\Docker\wsl\disk\docker_data.vhdx"), Some("Docker Desktop"));
        assert_eq!(own("/home/x/project/.git/objects/c9/ac17"), Some("Git repository history"));
        assert_eq!(
            own(r"C:\ProgramData\Apple Computer\iTunes\iPhone Temporary Files 1\a.dmg"),
            Some("iTunes temporary device files")
        );
    }
    #[test]
    fn suggestive_names_alone_do_not_match() {
        for p in ["/home/x/backup/film.mp4", "/home/x/docker/notes.txt", "/data/cache/a.bin", "/x/wsl/a"] {
            assert_eq!(own(p), None, "{p}");
        }
    }
}
