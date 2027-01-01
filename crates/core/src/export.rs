//! Snapshot export to CSV or JSON Lines. Rows are streamed, so size does not matter.

use crate::{model::Entry, query::Snap, Error, Result};
use serde_json::json;
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::Path,
};

/// Quotes a CSV field and defuses names a spreadsheet would run as a formula.
pub fn csv(s: &str) -> String {
    let risky = s.starts_with(['=', '+', '-', '@', '\t', '\r']);
    format!("\"{}{}\"", if risky { "'" } else { "" }, s.replace('"', "\"\""))
}

pub fn write(snap: &Snap, meta: &serde_json::Value, target: &Path) -> Result<u64> {
    if !target.is_absolute() {
        return Err(Error::Invalid("Choose a full path for the export.".into()));
    }
    let as_csv = match target.extension().and_then(|e| e.to_str()) {
        Some(e) if e.eq_ignore_ascii_case("csv") => true,
        Some(e) if e.eq_ignore_ascii_case("jsonl") => false,
        _ => return Err(Error::Invalid("Exports are saved as .csv or .jsonl files.".into())),
    };
    // Written next to the target and renamed, so an interrupted export leaves no partial file.
    let tmp = target.with_extension("diskverse-partial");
    let mut w = BufWriter::new(File::create(&tmp)?);
    if as_csv {
        writeln!(w, "path,type,category,logical_bytes,allocated_bytes,modified_unix_ms,files_below")?;
    } else {
        writeln!(w, "{}", json!({ "diskverseSnapshot": meta }))?;
    }
    let mut n = 0;
    let row = |w: &mut BufWriter<File>, p: &[String], e: &Entry| -> std::io::Result<()> {
        let path = p.iter().map(String::as_str).chain([e.name.as_str()]).collect::<Vec<_>>().join("/");
        let kind = if e.dir.is_some() { "folder" } else { "file" };
        let cat = crate::classify::Category::from_u8(e.cat).label();
        let files = e.dir.as_ref().map_or(0, |d| d.files);
        if as_csv {
            writeln!(w, "{},{kind},{cat},{},{},{},{files}", csv(&path), e.logical, e.allocated, e.modified)
        } else {
            let v = json!({ "path": path, "type": kind, "category": cat, "logical": e.logical,
                "allocated": e.allocated, "modified": e.modified, "files": files, "flags": e.attrs });
            writeln!(w, "{v}")
        }
    };
    let r = snap.walk(
        &[],
        |_, _| true,
        |p, e| {
            n += 1;
            Ok(row(&mut w, p, e)?)
        },
    );
    let r = r.and_then(|_| Ok(w.flush()?)).and_then(|_| Ok(std::fs::rename(&tmp, target)?));
    if r.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    r.map(|_| n)
}

#[cfg(test)]
mod tests {
    #[test]
    fn formulas_are_defused() {
        assert_eq!(super::csv("=cmd|'/c calc'!A1"), "\"'=cmd|'/c calc'!A1\"");
        assert_eq!(super::csv("a\"b"), "\"a\"\"b\"");
    }
}
