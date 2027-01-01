//! Looks inside a file without opening another program. Nothing is executed or uploaded: text is
//! read as text, and media is handed to the interface under a fixed, harmless content type.

use crate::{classify::extension, Error, Result};
use serde::Serialize;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

const TEXT_MAX: u64 = 256 * 1024;
const IMAGE_MAX: u64 = 64 << 20;
/// Largest part of a media file sent at once.
const CHUNK: u64 = 2 << 20;

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Preview {
    Text { text: String, truncated: bool },
    Image { token: String },
    Audio { token: String },
    Video { token: String },
    None { reason: String },
}

/// Only these types are ever served, whatever a file claims to be. SVG is shown as a picture,
/// where scripts inside it do not run.
pub fn mime(name: &str) -> Option<&'static str> {
    Some(match extension(name).to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "ogg" | "opus" | "oga" => "audio/ogg",
        "mp4" | "m4v" | "mov" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        _ => return None,
    })
}

pub fn look(path: &Path, name: &str, size: u64, token: impl FnOnce() -> String) -> Result<Preview> {
    let none = |s: &str| Ok(Preview::None { reason: s.into() });
    if size == 0 {
        return none("The file is empty.");
    }
    match mime(name).map(|m| (m, m.split('/').next().unwrap_or(""))) {
        Some((_, "image")) if size > IMAGE_MAX => return none("The picture is larger than 64 MB."),
        Some((_, "image")) => return Ok(Preview::Image { token: token() }),
        Some((_, "audio")) => return Ok(Preview::Audio { token: token() }),
        Some((_, "video")) => return Ok(Preview::Video { token: token() }),
        _ => {}
    }
    let mut raw = Vec::new();
    File::open(path)?.take(TEXT_MAX).read_to_end(&mut raw)?;
    match text(&raw) {
        Some(text) => Ok(Preview::Text { text, truncated: size > TEXT_MAX }),
        None => none("There is no preview for this kind of file."),
    }
}

/// The content as text, or nothing if it does not look like any.
fn text(raw: &[u8]) -> Option<String> {
    let wide = |le: bool| {
        let u: Vec<u16> = raw[2..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| if le { u16::from_le_bytes(*c) } else { u16::from_be_bytes(*c) })
            .collect();
        Some(String::from_utf16_lossy(&u))
    };
    match raw {
        [0xFF, 0xFE, ..] => return wide(true),
        [0xFE, 0xFF, ..] => return wide(false),
        _ => {}
    }
    let raw = raw.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(raw);
    let control = raw.iter().filter(|b| **b < 9 || (14..32).contains(*b) && **b != 27).count();
    if control * 200 > raw.len() || raw.contains(&0) {
        return None;
    }
    match std::str::from_utf8(raw) {
        Ok(s) => Some(s.into()),
        // Cut in the middle of a character, or an old 8-bit encoding.
        Err(_) => {
            let s = String::from_utf8_lossy(raw);
            let odd = s.chars().filter(|c| *c == '\u{FFFD}').count();
            (odd * 20 <= s.chars().count()).then(|| s.into_owned())
        }
    }
}

pub struct Part {
    pub status: u16,
    pub range: Option<String>,
    pub body: Vec<u8>,
}
/// Answers one HTTP request for a media file, with `Range: bytes=from-to` if given.
pub fn part(path: &Path, range: Option<&str>) -> Result<Part> {
    let mut f = File::open(path)?;
    let len = f.metadata()?.len();
    let ask = range.and_then(|r| r.trim().strip_prefix("bytes=")).and_then(|r| r.split_once('-'));
    let (from, to) = match ask {
        None if len <= IMAGE_MAX => {
            let mut body = Vec::with_capacity(len as usize);
            f.read_to_end(&mut body)?;
            return Ok(Part { status: 200, range: None, body });
        }
        None => (0, len - 1),
        Some(("", n)) => (len.saturating_sub(n.parse().unwrap_or(0)), len.saturating_sub(1)),
        Some((a, b)) => (a.parse().unwrap_or(u64::MAX), b.parse().unwrap_or(u64::MAX)),
    };
    if from >= len {
        return Ok(Part { status: 416, range: Some(format!("bytes */{len}")), body: vec![] });
    }
    let to = to.min(len - 1).min(from + CHUNK - 1);
    if to < from {
        return Err(Error::Invalid("Impossible range.".into()));
    }
    f.seek(SeekFrom::Start(from))?;
    let mut body = Vec::with_capacity((to - from + 1) as usize);
    f.take(to - from + 1).read_to_end(&mut body)?;
    Ok(Part { status: 206, range: Some(format!("bytes {from}-{to}/{len}")), body })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tells_text_from_binary() {
        assert_eq!(text(b"hello\nworld").as_deref(), Some("hello\nworld"));
        assert_eq!(text(b"\xEF\xBB\xBFhi").as_deref(), Some("hi"));
        assert_eq!(text(&[0xFF, 0xFE, b'h', 0, b'i', 0]).as_deref(), Some("hi"));
        assert!(text(&[0x4D, 0x5A, 0x90, 0, 3, 0, 0, 0]).is_none());
        let cut = "naïve ".repeat(20);
        assert!(text(&cut.as_bytes()[..cut.find('ï').unwrap() + 1 + 60]).is_some());
    }
    #[test]
    fn serves_parts_and_never_web_pages() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.mp4");
        std::fs::write(&p, (0..=255u8).collect::<Vec<_>>()).unwrap();
        let r = part(&p, Some("bytes=10-19")).unwrap();
        assert_eq!((r.status, r.range.as_deref(), r.body.len()), (206, Some("bytes 10-19/256"), 10));
        assert_eq!(part(&p, Some("bytes=250-")).unwrap().body, [250, 251, 252, 253, 254, 255]);
        assert_eq!(part(&p, Some("bytes=-2")).unwrap().body, [254, 255]);
        assert_eq!(part(&p, Some("bytes=999-")).unwrap().status, 416);
        assert_eq!(part(&p, None).unwrap().body.len(), 256);
        assert_eq!((mime("x.html"), mime("x.js"), mime("x.exe"), mime("x.pdf")), (None, None, None, None));
    }
}
