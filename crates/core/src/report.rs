//! Storage reports as CSV (every figure, exact bytes) or PDF (for reading and printing).

use crate::{
    analytics::Analytics, classify::Category, duplicates::GroupView, engine::SnapshotInfo, export::csv, planner::Plan,
    query::Item, timemachine::Diff, util, Error, Result,
};
use pdf_writer::{types::*, Content, Finish, Name, Pdf, Rect, Ref, Str, TextStr};
use std::{collections::BTreeMap, path::Path};

pub struct Data<'a> {
    pub info: &'a SnapshotInfo,
    pub plan: &'a Plan,
    pub growth: Option<(&'a SnapshotInfo, &'a Diff)>,
    pub files: &'a [Item],
    pub groups: Option<&'a [GroupView]>,
    pub analytics: &'a Analytics,
    pub binary: bool,
    pub now: i64,
}

struct Row {
    label: String,
    count: Option<u64>,
    logical: u64,
    allocated: u64,
    note: String,
}
struct Section {
    title: &'static str,
    about: String,
    rows: Vec<Row>,
}

/// `2026-12-31 14:05 UTC`, without a calendar dependency (Howard Hinnant's civil-from-days).
pub fn stamp(ms: i64) -> String {
    let (days, sec) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000) / 1000);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + (m <= 2) as i64;
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02} UTC", sec / 3600, sec / 60 % 60)
}

fn kind_label(k: &str) -> &str {
    match k {
        "duplicate" => "Verified duplicates",
        "large" => "Large files",
        "old" => "Old files",
        "archive" => "Archives and disk images",
        "media" => "Large media files",
        "repeatedDownload" => "Likely repeated downloads",
        "temporary" => "Temporary folders",
        other => other,
    }
}

fn sections(d: &Data) -> Vec<Section> {
    let i = d.info;
    let row = |label: String, count, logical, allocated, note: String| Row { label, count, logical, allocated, note };
    let mut v = Vec::new();

    let unique = i.allocated.saturating_sub(i.hardlink_shared);
    let mut facts = vec![row("Files found by the scan".into(), Some(i.files), i.logical, i.allocated, String::new())];
    if i.hardlink_shared > 0 {
        facts.push(row(
            "Of that, the same data under several names".into(),
            None,
            0,
            i.hardlink_shared,
            "Hard links. Folder sizes include it each time, the disk stores it once".into(),
        ));
        facts.push(row("Space those files really occupy".into(), None, 0, unique, String::new()));
    }
    // The system only reports whole drives, so the comparison needs a scan of a whole drive.
    if let Some(used) = i.os_used.filter(|_| i.volume["mount"] == i.root.as_str()) {
        facts.push(row("Used according to the operating system".into(), None, 0, used, String::new()));
        let (n, note) = if used >= unique {
            (used - unique, "Reported as used, but not part of any file the scan could see. The cause is not known")
        } else {
            (
                unique - used,
                "Found by the scan beyond what the system reports, for example after changes during the scan",
            )
        };
        facts.push(row("Difference".into(), None, 0, n, note.into()));
    }
    if i.unread > 0 {
        facts.push(row("Folders that could not be read".into(), Some(i.unread), 0, 0, "Size unknown".into()));
    }
    v.push(Section { title: "Accounting", about: "What was measured, and what was not.".into(), rows: facts });

    let mut cats: Vec<Row> = i
        .cats
        .iter()
        .enumerate()
        .map(|(n, s)| (Category::from_u8(n as u8), s))
        .filter(|(_, s)| s.files > 0)
        .map(|(c, s)| row(c.label().into(), Some(s.files), s.logical, s.allocated, String::new()))
        .collect();
    cats.sort_by_key(|r| std::cmp::Reverse(r.allocated.max(r.logical)));
    v.push(Section { title: "Categories", about: "By file type and location.".into(), rows: cats });

    v.push(Section {
        title: "Largest folders",
        about: "Directly inside the scanned place.".into(),
        rows: i
            .largest
            .iter()
            .take(15)
            .map(|x| row(x.name.clone(), Some(x.files), x.logical, x.allocated, String::new()))
            .collect(),
    });
    v.push(Section {
        title: "Largest files",
        about: "By space on disk.".into(),
        rows: d
            .files
            .iter()
            .map(|f| row(f.path.join("/"), None, f.logical, f.allocated, f.cat.label().into()))
            .collect(),
    });
    if let Some((before, diff)) = d.growth {
        let side = |t: &crate::timemachine::Tally, l: &str, s: &str| {
            row(l.into(), Some(t.count), t.logical, t.allocated, s.into())
        };
        let mut rows = vec![
            side(&diff.added, "Added files", ""),
            side(&diff.removed, "Removed files", ""),
            side(&diff.modified, "Changed files", "Absolute size change"),
        ];
        rows.extend(diff.growing.iter().take(10).map(|g| {
            row(
                g.path.join("/"),
                None,
                g.after_logical.saturating_sub(g.before_logical),
                g.after_allocated.saturating_sub(g.before_allocated),
                "Folder growth".into(),
            )
        }));
        v.push(Section { title: "Growth", about: format!("Since the scan of {}.", stamp(before.started)), rows });
    }
    if let Some(gs) = d.groups {
        v.push(Section {
            title: "Verified duplicates",
            about: "Compared byte by byte. The amount is what removing the extra copies would free.".into(),
            rows: gs
                .iter()
                .take(30)
                .filter(|g| g.reclaimable > 0)
                .map(|g| {
                    row(
                        g.files[g.keep].path.join("/"),
                        Some(g.files.iter().filter(|f| !f.trashed).count() as u64),
                        g.size,
                        g.reclaimable,
                        "Suggested copy to keep".into(),
                    )
                })
                .collect(),
        });
    }
    v.push(Section {
        title: "File age",
        about: format!(
            "Files of {} or more, by last trustworthy change on this disk.",
            util::bytes(d.analytics.threshold, d.binary)
        ),
        rows: d
            .analytics
            .ages
            .iter()
            .map(|b| row(b.label.clone(), Some(b.count), b.logical, b.allocated, String::new()))
            .chain((d.analytics.undated.count > 0).then(|| {
                let u = &d.analytics.undated;
                row(
                    "No trustworthy date".into(),
                    Some(u.count),
                    u.logical,
                    u.allocated,
                    "Placeholder dates such as 1980. Not treated as old".into(),
                )
            }))
            .collect(),
    });
    let p = d.plan;
    let mut rows = vec![
        row(
            "Confirmed: extra verified copies".into(),
            Some(p.confirmed.count),
            p.confirmed.logical,
            p.confirmed.allocated,
            "Another identical copy stays".into(),
        ),
        row(
            "Needs your review".into(),
            Some(p.review.count),
            p.review.logical,
            p.review.allocated,
            "Candidates only. Nothing says they are unneeded".into(),
        ),
    ];
    rows.extend(
        p.impact.iter().map(|(k, s)| {
            row(kind_label(k).into(), Some(s.count), s.logical, s.allocated, "By strongest reason".into())
        }),
    );
    rows.extend(p.managed.iter().map(|m| row(m.name.into(), Some(m.files), m.logical, m.allocated, m.advice.into())));
    v.push(Section { title: "Cleanup", about: "Nothing is removed by this report.".into(), rows });
    v.retain(|s| !s.rows.is_empty());
    v
}

pub fn write(d: &Data, target: &Path) -> Result<()> {
    if !target.is_absolute() {
        return Err(Error::Invalid("Choose a full path for the report.".into()));
    }
    let bytes = match target.extension().and_then(|e| e.to_str()).map(str::to_lowercase).as_deref() {
        Some("csv") => as_csv(d),
        Some("pdf") => as_pdf(d)?,
        _ => return Err(Error::Invalid("Reports are saved as .csv or .pdf files.".into())),
    };
    let tmp = target.with_extension("diskverse-partial");
    let r = std::fs::write(&tmp, bytes).and_then(|_| std::fs::rename(&tmp, target));
    if r.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(r?)
}

fn as_csv(d: &Data) -> Vec<u8> {
    // The byte order mark makes Excel read UTF-8.
    let mut s = String::from("\u{feff}section,item,count,logical_bytes,allocated_bytes,note\r\n");
    for sec in sections(d) {
        for r in &sec.rows {
            let n = r.count.map(|n| n.to_string()).unwrap_or_default();
            s +=
                &format!("{},{},{n},{},{},{}\r\n", csv(sec.title), csv(&r.label), r.logical, r.allocated, csv(&r.note));
        }
    }
    s.into_bytes()
}

struct Font {
    data: &'static [u8],
    name: &'static str,
    /// Characters used, by their glyph.
    used: BTreeMap<u16, char>,
}
impl Font {
    fn face(&self) -> ttf_parser::Face<'static> {
        ttf_parser::Face::parse(self.data, 0).expect("the bundled font is valid")
    }
}

/// Text layout over pages; glyph numbers are the original ones until the fonts are subset.
struct Doc {
    fonts: [Font; 2],
    faces: [ttf_parser::Face<'static>; 2],
    pages: Vec<Vec<Op>>,
    y: f32,
    missing: bool,
}
enum Op {
    Text { font: usize, size: f32, x: f32, y: f32, gray: f32, glyphs: Vec<u16> },
    Bar { x: f32, y: f32, w: f32, h: f32, rgb: [f32; 3] },
}

const W: f32 = 595.0;
const H: f32 = 842.0;
const M: f32 = 48.0;

impl Doc {
    fn new() -> Doc {
        let fonts = [
            Font { data: include_bytes!("../assets/Geist-Regular.ttf"), name: "DVGEIS+Geist", used: BTreeMap::new() },
            Font {
                data: include_bytes!("../assets/Geist-SemiBold.ttf"),
                name: "DVGEIB+GeistSemiBold",
                used: BTreeMap::new(),
            },
        ];
        let faces = [fonts[0].face(), fonts[1].face()];
        Doc { fonts, faces, pages: vec![vec![]], y: H - M, missing: false }
    }
    fn need(&mut self, h: f32) {
        if self.y - h < M + 14.0 {
            self.pages.push(vec![]);
            self.y = H - M;
        }
    }
    fn shape(&mut self, font: usize, s: &str) -> Vec<u16> {
        s.chars()
            .map(|c| {
                let c = if c.is_control() { ' ' } else { c };
                let (g, c) = match self.faces[font].glyph_index(c) {
                    Some(g) => (g.0, c),
                    None => {
                        self.missing = true;
                        (self.faces[font].glyph_index('?').map_or(0, |g| g.0), '?')
                    }
                };
                self.fonts[font].used.insert(g, c);
                g
            })
            .collect()
    }
    fn width(&self, font: usize, size: f32, glyphs: &[u16]) -> f32 {
        let upem = self.faces[font].units_per_em() as f32;
        let w = |g: &u16| self.faces[font].glyph_hor_advance(ttf_parser::GlyphId(*g)).unwrap_or(0) as f32;
        glyphs.iter().map(w).sum::<f32>() * size / upem
    }
    /// Draws one line; text wider than `max` keeps its end, where names differ most.
    #[allow(clippy::too_many_arguments)]
    fn text(&mut self, font: usize, size: f32, x: f32, max: f32, gray: f32, right: bool, s: &str) {
        let mut g = self.shape(font, s);
        if self.width(font, size, &g) > max {
            let dots = self.shape(font, "…");
            let room = max - self.width(font, size, &dots);
            let mut from = 0;
            while from < g.len() && self.width(font, size, &g[from..]) > room {
                from += 1;
            }
            g = dots.into_iter().chain(g[from..].iter().copied()).collect();
        }
        let x = if right { x + max - self.width(font, size, &g) } else { x };
        let y = self.y;
        self.pages.last_mut().expect("one page").push(Op::Text { font, size, x, y, gray, glyphs: g });
    }
    fn bar(&mut self, x: f32, y: f32, w: f32, h: f32, rgb: [f32; 3]) {
        self.pages.last_mut().expect("one page").push(Op::Bar { x, y, w, h, rgb });
    }
}

fn as_pdf(d: &Data) -> Result<Vec<u8>> {
    let fmt = |n: u64| if n == 0 { "–".to_string() } else { util::bytes(n, d.binary) };
    let mut doc = Doc::new();
    doc.text(1, 20.0, M, W - 2.0 * M, 0.08, false, "Storage report");
    doc.y -= 18.0;
    doc.text(0, 10.0, M, W - 2.0 * M, 0.35, false, &d.info.root);
    doc.y -= 14.0;
    let line = format!("Scanned {}. Report made {} by DiskVerse.", stamp(d.info.started), stamp(d.now));
    doc.text(0, 10.0, M, W - 2.0 * M, 0.35, false, &line);
    doc.y -= 14.0;
    if d.info.status != "complete" {
        doc.text(0, 10.0, M, W - 2.0 * M, 0.35, false, "This scan did not cover everything, so totals can be too low.");
        doc.y -= 14.0;
    }
    let inner = W - 2.0 * M;
    let (c_alloc, c_log, c_count) = (76.0, 76.0, 66.0);
    let left = inner - c_alloc - c_log - c_count - 12.0;
    for s in sections(d) {
        doc.need(76.0);
        doc.y -= 18.0;
        doc.text(1, 13.0, M, inner, 0.08, false, s.title);
        doc.y -= 13.0;
        doc.text(0, 9.0, M, inner, 0.4, false, &s.about);
        doc.y -= 15.0;
        for (x, w, t) in [
            (M + left + 12.0, c_count, "Files"),
            (M + left + 12.0 + c_count, c_log, "File size"),
            (M + inner - c_alloc, c_alloc, "On disk"),
        ] {
            doc.text(1, 8.0, x, w, 0.35, true, t);
        }
        doc.y -= 5.0;
        let top = s.rows.iter().map(|r| r.allocated).max().unwrap_or(0).max(1) as f32;
        let bars = matches!(s.title, "Categories" | "Largest folders" | "File age");
        for r in &s.rows {
            let h = 13.0 + if bars { 5.0 } else { 0.0 } + if r.note.is_empty() { 0.0 } else { 10.0 };
            doc.need(h);
            doc.y -= 12.0;
            doc.text(0, 9.0, M, left, 0.1, false, &r.label);
            let n = r.count.map(util::count).unwrap_or_default();
            doc.text(0, 9.0, M + left + 12.0, c_count, 0.25, true, &n);
            doc.text(0, 9.0, M + left + 12.0 + c_count, c_log, 0.25, true, &fmt(r.logical));
            doc.text(1, 9.0, M + inner - c_alloc, c_alloc, 0.1, true, &fmt(r.allocated));
            if !r.note.is_empty() {
                doc.y -= 10.0;
                doc.text(0, 7.5, M, inner, 0.45, false, &r.note);
            }
            if bars {
                doc.y -= 5.0;
                let y = doc.y;
                doc.bar(M, y, left, 2.0, [0.9, 0.92, 0.94]);
                doc.bar(M, y, left * r.allocated as f32 / top, 2.0, [0.18, 0.42, 0.72]);
            }
            doc.y -= 2.0;
        }
    }
    if doc.missing {
        doc.need(30.0);
        doc.y -= 20.0;
        let t = "Characters this font does not contain are shown as “?”. The CSV report has every name in full.";
        doc.text(0, 8.0, M, inner, 0.4, false, t);
    }
    let total = doc.pages.len();
    for i in 0..total {
        let g = doc.shape(0, &format!("Page {} of {total}", i + 1));
        doc.pages[i].push(Op::Text { font: 0, size: 8.0, x: M, y: M - 12.0, gray: 0.45, glyphs: g });
    }
    build(doc)
}

fn build(doc: Doc) -> Result<Vec<u8>> {
    let bad = |_| Error::Corrupt("the report font could not be embedded".into());
    let mut next = 1;
    let mut id = || {
        next += 1;
        Ref::new(next - 1)
    };
    let (catalog, tree, info) = (id(), id(), id());
    let mut pdf = Pdf::new();
    pdf.catalog(catalog).pages(tree).lang(TextStr("en"));
    pdf.document_info(info).title(TextStr("Storage report")).producer(TextStr("DiskVerse"));

    let mut maps = Vec::new();
    let mut font_refs = Vec::new();
    for (i, f) in doc.fonts.iter().enumerate() {
        let (font, cid, desc, file, cmap) = (id(), id(), id(), id(), id());
        let face = &doc.faces[i];
        let glyphs: Vec<u16> = f.used.keys().copied().collect();
        let map = subsetter::GlyphRemapper::new_from_glyphs_sorted(&glyphs);
        let data = subsetter::subset(f.data, 0, &map).map_err(bad)?;
        let k = 1000.0 / face.units_per_em() as f32;
        let name = Name(f.name.as_bytes());
        pdf.type0_font(font)
            .base_font(name)
            .encoding_predefined(Name(b"Identity-H"))
            .descendant_font(cid)
            .to_unicode(cmap);
        let sys = SystemInfo { registry: Str(b"Adobe"), ordering: Str(b"Identity"), supplement: 0 };
        let mut c = pdf.cid_font(cid);
        c.subtype(CidFontType::Type2).base_font(name).system_info(sys).font_descriptor(desc);
        c.default_width(0.0).cid_to_gid_map_predefined(Name(b"Identity"));
        let widths = map
            .remapped_gids()
            .map(|g| face.glyph_hor_advance(ttf_parser::GlyphId(g)).unwrap_or(0) as f32 * k)
            .collect::<Vec<_>>();
        c.widths().consecutive(0, widths);
        c.finish();
        let b = face.global_bounding_box();
        pdf.font_descriptor(desc)
            .name(name)
            .flags(FontFlags::NON_SYMBOLIC)
            .bbox(Rect::new(b.x_min as f32 * k, b.y_min as f32 * k, b.x_max as f32 * k, b.y_max as f32 * k))
            .italic_angle(0.0)
            .ascent(face.ascender() as f32 * k)
            .descent(face.descender() as f32 * k)
            .cap_height(face.capital_height().unwrap_or(700) as f32 * k)
            .stem_v(if i == 0 { 80.0 } else { 110.0 })
            .font_file2(file);
        pdf.stream(file, &data).pair(Name(b"Length1"), data.len() as i32);
        let mut u = UnicodeCmap::new(Name(b"Custom"), sys);
        for (g, ch) in &f.used {
            u.pair(map.get(*g).unwrap_or(0), *ch);
        }
        pdf.cmap(cmap, &u.finish());
        maps.push(map);
        font_refs.push(font);
    }
    let names = [Name(b"F0"), Name(b"F1")];
    let mut kids = Vec::new();
    for ops in &doc.pages {
        let (page, body) = (id(), id());
        kids.push(page);
        let mut c = Content::new();
        for op in ops {
            match op {
                Op::Bar { x, y, w, h, rgb } => {
                    c.set_fill_rgb(rgb[0], rgb[1], rgb[2]).rect(*x, *y, *w, *h).fill_nonzero();
                }
                Op::Text { font, size, x, y, gray, glyphs } => {
                    let b: Vec<u8> =
                        glyphs.iter().flat_map(|g| maps[*font].get(*g).unwrap_or(0).to_be_bytes()).collect();
                    c.begin_text().set_fill_gray(*gray).set_font(names[*font], *size);
                    c.next_line(*x, *y).show(Str(&b)).end_text();
                }
            }
        }
        pdf.stream(body, &c.finish());
        let mut p = pdf.page(page);
        p.parent(tree).media_box(Rect::new(0.0, 0.0, W, H)).contents(body);
        let mut res = p.resources();
        let mut fs = res.fonts();
        for (n, r) in names.iter().zip(&font_refs) {
            fs.pair(*n, *r);
        }
    }
    pdf.pages(tree).count(kids.len() as i32).kids(kids);
    Ok(pdf.finish())
}

#[cfg(test)]
mod tests {
    use super::stamp;
    #[test]
    fn dates() {
        assert_eq!(stamp(0), "1970-01-01 00:00 UTC");
        assert_eq!(stamp(1_798_675_500_000), "2026-12-31 00:05 UTC");
        assert_eq!(stamp(951_782_400_000), "2000-02-29 00:00 UTC");
    }
}
