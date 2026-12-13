//! PDFs on comments (core's `pdf-read.ts`): the pages and the first page's size in points, as PDF.js reads them (the view
//! box, turned by the page's rotation) and, for agents, the text per page. The text comes from `lopdf` where TS uses
//! PDF.js: the same page cuts and whitespace rules, but words are joined as the content stream shows them (no inferred
//! spaces between positioned fragments), fonts without a usable encoding give no text, and there is no worker, memory
//! cap or time limit (a page's decompressed content is capped instead).

use lopdf::{Dictionary, Document, Object};

pub struct PdfFacts {
    pub pages: u32,
    pub width: i64,
    pub height: i64,
}

/// A PDF by its first bytes (never the browser's word).
pub fn is_pdf_bytes(b: &[u8]) -> bool {
    b.starts_with(b"%PDF-")
}

const UNREADABLE: &str = "That PDF couldn't be read";
const PASSWORD: &str = "That PDF has a password: send one without";

/// A page's inheritable entry: its own, else its ancestors'.
fn inherited<'a>(doc: &'a Document, mut dict: &'a Dictionary, key: &[u8]) -> Option<&'a Object> {
    for _ in 0..64 {
        if let Ok(v) = dict.get(key) {
            return doc.dereference(v).ok().map(|(_, o)| o);
        }
        let (_, parent) = doc.dereference(dict.get(b"Parent").ok()?).ok()?;
        dict = parent.as_dict().ok()?;
    }
    None
}

fn rect(doc: &Document, o: Option<&Object>) -> Option<[f64; 4]> {
    let a = o?.as_array().ok()?;
    if a.len() != 4 {
        return None;
    }
    let mut r = [0.0; 4];
    for (i, v) in a.iter().enumerate() {
        r[i] = f64::from(doc.dereference(v).ok()?.1.as_float().ok()?);
    }
    Some([r[0].min(r[2]), r[1].min(r[3]), r[0].max(r[2]), r[1].max(r[3])])
}

/// Pages and size; the errors are the messages the upload answers with.
pub fn read_pdf(data: &[u8]) -> Result<PdfFacts, String> {
    let doc = match Document::load_mem(data) {
        Ok(d) => d,
        Err(_) => {
            let encrypted = data.windows(8).any(|w| w == b"/Encrypt");
            return Err(if encrypted { PASSWORD.into() } else { UNREADABLE.into() });
        }
    };
    if doc.is_encrypted() {
        return Err(PASSWORD.into());
    }
    let pages = doc.get_pages();
    let first = pages.get(&1).ok_or(UNREADABLE)?;
    let page = doc.get_dictionary(*first).map_err(|_| UNREADABLE)?;
    let media = rect(&doc, inherited(&doc, page, b"MediaBox")).unwrap_or([0.0, 0.0, 612.0, 792.0]);
    let view = match rect(&doc, inherited(&doc, page, b"CropBox")) {
        Some(c) => [c[0].max(media[0]), c[1].max(media[1]), c[2].min(media[2]), c[3].min(media[3])],
        None => media,
    };
    let view = if view[2] > view[0] && view[3] > view[1] { view } else { media };
    let (mut w, mut h) = (view[2] - view[0], view[3] - view[1]);
    let turn = match inherited(&doc, page, b"Rotate").and_then(|r| r.as_float().ok()) {
        Some(r) => (r as i64).rem_euclid(360),
        None => 0,
    };
    if turn % 180 == 90 {
        std::mem::swap(&mut w, &mut h);
    }
    Ok(PdfFacts {
        pages: pages.len() as u32,
        width: w.round() as i64,
        height: h.round() as i64,
    })
}

pub struct PdfText {
    pub pages: u32,
    pub from: u32,
    pub text: Vec<String>,
}

const PAGES_PER_READ: u32 = 200;
const PAGE_CONTENT_MAX: usize = 64_000_000;

/// `readPdf` with `text`: the text of the pages from `from` on (at most 200), until about `chars` characters.
pub fn read_pdf_text(data: &[u8], from: u32, chars: usize) -> Result<PdfText, String> {
    read_pdf(data)?;
    let doc = Document::load_mem(data).map_err(|_| UNREADABLE.to_string())?;
    let pages = doc.get_pages().len() as u32;
    let from = from.clamp(1, pages.max(1));
    let mut text = vec![];
    let mut n = 0usize;
    let mut p = from;
    while p <= pages && p < from + PAGES_PER_READ && n < chars {
        let raw = doc.extract_text_with_limit(&[p], PAGE_CONTENT_MAX).unwrap_or_default();
        let t = tidy(&raw);
        n += t.encode_utf16().count();
        text.push(t);
        p += 1;
    }
    Ok(PdfText { pages, from, text })
}

/// Blanks collapsed, lines trimmed, at most one empty line between paragraphs (the worker's `replace` chain).
fn tidy(s: &str) -> String {
    let mut lines: Vec<String> = vec![];
    for l in s.replace('\r', "").split('\n') {
        let words: Vec<&str> = l.split([' ', '\t']).filter(|w| !w.is_empty()).collect();
        lines.push(words.join(" "));
    }
    let mut out = String::new();
    let mut blank = 0;
    for l in lines {
        if l.is_empty() {
            blank += 1;
            continue;
        }
        if !out.is_empty() {
            out.push_str(if blank > 0 { "\n\n" } else { "\n" });
        }
        blank = 0;
        out.push_str(&l);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny(w: u32, h: u32, rotate: &str) -> Vec<u8> {
        let mut out = String::from("%PDF-1.4\n");
        let objs = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] {rotate} >>"),
        ];
        let mut at = vec![];
        for (i, o) in objs.iter().enumerate() {
            at.push(out.len());
            out += &format!("{} 0 obj\n{o}\nendobj\n", i + 1);
        }
        let x = out.len();
        out += &format!(
            "xref\n0 4\n0000000000 65535 f \n{}",
            at.iter().map(|a| format!("{a:010} 00000 n \n")).collect::<String>()
        );
        out += &format!("trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n{x}\n%%EOF\n");
        out.into_bytes()
    }

    #[test]
    fn pages_and_the_first_pages_size() {
        let f = read_pdf(&tiny(300, 400, "")).unwrap();
        assert_eq!((f.pages, f.width, f.height), (1, 300, 400));
        let f = read_pdf(&tiny(300, 400, "/Rotate 90")).unwrap();
        assert_eq!((f.width, f.height), (400, 300));
        assert!(is_pdf_bytes(b"%PDF-1.7") && !is_pdf_bytes(b"<svg"));
        assert_eq!(read_pdf(b"%PDF-1.4 nothing").err().as_deref(), Some(UNREADABLE));
    }

    #[test]
    fn text_is_tidied_as_the_worker_does() {
        assert_eq!(tidy("  a  b \n\n\n\n c\t d\n"), "a b\n\nc d");
        assert_eq!(tidy("one\ntwo"), "one\ntwo");
    }
}
