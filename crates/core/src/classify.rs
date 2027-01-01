//! File category rules. They are documented for users in `docs/CLASSIFICATION.md`; keep both in step.
//!
//! 1. Location first: everything below an operating-system folder is *System*, and everything
//!    below a tool-generated folder (`node_modules`, `.git`, ...) is *Development*.
//! 2. Otherwise the extension decides.
//! 3. Anything unknown is *Other*. Nothing is guessed from file contents.

use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum Category {
    Documents,
    Images,
    Videos,
    Audio,
    Archives,
    Applications,
    Development,
    System,
    Other,
}

pub const COUNT: usize = 9;
pub const ALL: [Category; COUNT] = [
    Category::Documents,
    Category::Images,
    Category::Videos,
    Category::Audio,
    Category::Archives,
    Category::Applications,
    Category::Development,
    Category::System,
    Category::Other,
];

impl Category {
    pub fn from_u8(n: u8) -> Self {
        ALL.get(n as usize).copied().unwrap_or(Category::Other)
    }
    pub fn label(self) -> &'static str {
        match self {
            Category::Documents => "Documents",
            Category::Images => "Images",
            Category::Videos => "Videos",
            Category::Audio => "Audio",
            Category::Archives => "Archives",
            Category::Applications => "Applications",
            Category::Development => "Development files",
            Category::System => "System files",
            Category::Other => "Other",
        }
    }
}

/// Classification inherited from a parent folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Context {
    #[default]
    None,
    System,
    Development,
    Backup,
}

const DEV_DIRS: &[&str] = &[
    "node_modules",
    ".git",
    ".hg",
    ".svn",
    "__pycache__",
    ".venv",
    "venv",
    ".gradle",
    ".m2",
    ".cargo",
    ".rustup",
    ".nuget",
    ".npm",
    ".yarn",
    ".pnpm-store",
    ".tox",
    ".mypy_cache",
    ".pytest_cache",
    ".next",
    ".terraform",
];

pub fn system_roots() -> &'static [&'static str] {
    if cfg!(windows) {
        &[
            "Windows",
            "Windows.old",
            "$Recycle.Bin",
            "System Volume Information",
            "Recovery",
            "$WinREAgent",
            "Boot",
            "EFI",
        ]
    } else if cfg!(target_os = "macos") {
        &["System", "private", "usr", "bin", "sbin", "Library", "cores"]
    } else {
        &["usr", "bin", "sbin", "lib", "lib32", "lib64", "boot", "etc", "var", "proc", "sys", "dev", "run", "snap"]
    }
}

/// Whether `path` is one of the operating system's own top-level folders.
pub fn is_system_root(path: &Path) -> bool {
    let mut names = path.components().filter_map(|c| match c {
        std::path::Component::Normal(n) => Some(n.to_string_lossy().into_owned()),
        _ => None,
    });
    let (Some(first), None) = (names.next(), names.next()) else { return false };
    if !path.is_absolute() {
        return false;
    }
    system_roots().iter().any(|r| crate::util::fold(r) == crate::util::fold(&first))
}

pub fn context(parent: Context, path: &Path, name: &str) -> Context {
    if parent != Context::None {
        return parent;
    }
    if is_system_root(path) {
        return Context::System;
    }
    // Phone backups are thousands of files without extensions; together they are one archive.
    if name.eq_ignore_ascii_case("backup")
        && path.parent().and_then(|p| p.file_name()).is_some_and(|p| p.eq_ignore_ascii_case("mobilesync"))
    {
        return Context::Backup;
    }
    if DEV_DIRS.contains(&name.to_ascii_lowercase().as_str()) {
        return Context::Development;
    }
    Context::None
}

pub fn extension(name: &str) -> &str {
    match name.rfind('.') {
        Some(i) if i > 0 && i + 1 < name.len() => &name[i + 1..],
        _ => "",
    }
}

pub fn classify(name: &str, ctx: Context) -> Category {
    use Category::*;
    match ctx {
        Context::System => return System,
        Context::Development => return Development,
        Context::Backup => return Archives,
        Context::None => {}
    }
    let ext = extension(name);
    if ext.is_empty() || ext.len() > 12 {
        return Other;
    }
    match ext.to_ascii_lowercase().as_str() {
        "pdf" | "doc" | "docx" | "docm" | "dot" | "dotx" | "xls" | "xlsx" | "xlsm" | "xlsb" | "ppt" | "pptx"
        | "pps" | "ppsx" | "odt" | "ods" | "odp" | "rtf" | "txt" | "md" | "markdown" | "csv" | "tsv" | "epub"
        | "mobi" | "azw3" | "djvu" | "tex" | "pages" | "numbers" | "key" | "one" | "vsdx" | "xps" | "eml" | "msg"
        | "pst" | "ost" | "ics" | "srt" | "log" => Documents,
        "jpg" | "jpeg" | "png" | "gif" | "bmp" | "tif" | "tiff" | "webp" | "heic" | "heif" | "avif" | "jxl" | "svg"
        | "ico" | "icns" | "psd" | "psb" | "ai" | "eps" | "raw" | "cr2" | "cr3" | "nef" | "arw" | "dng" | "orf"
        | "rw2" | "raf" | "xcf" | "kra" | "indd" | "sketch" | "fig" | "exr" | "hdr" | "tga" | "dds" => Images,
        "mp4" | "mkv" | "mov" | "avi" | "wmv" | "webm" | "m4v" | "mpg" | "mpeg" | "flv" | "3gp" | "mts" | "m2ts"
        | "vob" | "ogv" | "mxf" | "braw" | "r3d" | "prproj" | "aep" => Videos,
        "mp3" | "wav" | "flac" | "aac" | "m4a" | "ogg" | "opus" | "wma" | "aif" | "aiff" | "alac" | "mid" | "midi"
        | "ape" | "amr" | "flp" | "als" => Audio,
        "zip" | "rar" | "7z" | "tar" | "gz" | "tgz" | "bz2" | "tbz2" | "xz" | "txz" | "zst" | "lz4" | "lzma"
        | "cab" | "arj" | "iso" | "img" | "dmg" | "aea" | "ipsw" | "vhd" | "vhdx" | "vmdk" | "vdi" | "qcow2"
        | "wim" | "esd" | "bak" => Archives,
        "exe" | "msi" | "msix" | "msixbundle" | "appx" | "appxbundle" | "apk" | "aab" | "ipa" | "deb" | "rpm"
        | "pkg" | "appimage" | "flatpak" | "snap" | "dll" | "so" | "dylib" | "ocx" | "asar" | "pak" | "bin" | "dat"
        | "unity3d" | "uasset" | "ucas" | "utoc" | "vpk" | "jar" | "xll" | "scr" | "com" => Applications,
        "rs" | "js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" | "py" | "pyc" | "pyd" | "ipynb" | "java" | "class"
        | "kt" | "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "cs" | "go" | "rb" | "php" | "swift" | "m" | "mm"
        | "dart" | "lua" | "r" | "jl" | "scala" | "sh" | "bash" | "ps1" | "bat" | "cmd" | "sql" | "html" | "htm"
        | "css" | "scss" | "less" | "vue" | "svelte" | "json" | "yaml" | "yml" | "toml" | "xml" | "ini" | "lock"
        | "map" | "o" | "obj" | "a" | "lib" | "pdb" | "rlib" | "rmeta" | "wasm" | "whl" | "gem" | "crate" | "nupkg"
        | "sln" | "csproj" | "vcxproj" | "gradle" | "db" | "sqlite" | "sqlite3" | "parquet" | "onnx" | "pt" | "pth"
        | "safetensors" | "gguf" | "h5" | "pkl" | "npy" | "npz" => Development,
        "sys" | "drv" | "mui" | "cat" | "inf" | "etl" | "evtx" | "dmp" | "mdmp" | "reg" | "cpl" | "ttf" | "otf"
        | "ttc" | "woff" | "woff2" | "fon" | "swp" | "lnk" | "manifest" | "tmp" | "nls" => System,
        _ => Other,
    }
}

/// Files that run code when opened; DiskVerse reveals them but never launches them.
pub fn is_executable(name: &str) -> bool {
    matches!(
        extension(name).to_ascii_lowercase().as_str(),
        "exe"
            | "msi"
            | "msix"
            | "appx"
            | "com"
            | "scr"
            | "bat"
            | "cmd"
            | "ps1"
            | "vbs"
            | "vbe"
            | "js"
            | "jse"
            | "wsf"
            | "wsh"
            | "hta"
            | "cpl"
            | "msc"
            | "reg"
            | "lnk"
            | "url"
            | "jar"
            | "sh"
            | "command"
            | "app"
            | "appimage"
            | "deb"
            | "rpm"
            | "pkg"
            | "dmg"
            | "desktop"
            | "py"
            | "pif"
            | "inf"
            | "scf"
            | "application"
            | "gadget"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extension_rules() {
        assert_eq!(classify("a.MP4", Context::None), Category::Videos);
        assert_eq!(classify("report.final.pdf", Context::None), Category::Documents);
        assert_eq!(classify(".gitignore", Context::None), Category::Other);
        assert_eq!(classify("noext", Context::None), Category::Other);
        assert_eq!(classify("trailing.", Context::None), Category::Other);
        assert_eq!(classify("a.png", Context::Development), Category::Development);
        assert_eq!(classify("a.png", Context::System), Category::System);
    }
    #[test]
    fn dev_context_is_inherited() {
        let c = context(Context::None, Path::new("/home/x/node_modules"), "node_modules");
        assert_eq!(c, Context::Development);
        assert_eq!(context(c, Path::new("/home/x/node_modules/a"), "a"), Context::Development);
    }
    #[test]
    #[cfg(target_os = "linux")]
    fn only_top_level_system_folders_match() {
        assert!(is_system_root(Path::new("/usr")));
        assert!(!is_system_root(Path::new("/home/me/usr")));
        assert!(!is_system_root(Path::new("/")));
    }
}
