//! Quotes in note comments (core `syntax/quote.ts`): the words a thread is about, found again after edits. Everything works
//! on a page's plain text (`quotable_text`). Offsets count code points (core's count UTF-16 units: they differ only after
//! astral characters).

use crate::native::canvas::{format::split_pages, track_lines::shorthand_blocks};
use crate::native::text::js_trim;
use fancy_regex::{Captures, Regex};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::OnceLock;

pub const CONTEXT: usize = 32;

/// A quote's spot on a note now.
#[derive(Debug, Clone, PartialEq)]
pub struct Spot {
    pub same: bool,
    pub page: usize,
    pub start: usize,
    pub end: usize,
    pub text: String,
}

#[derive(Debug, Clone)]
pub struct Quote {
    pub text: String,
    pub prefix: String,
    pub suffix: String,
    pub page: usize,
    pub at: usize,
}

impl Quote {
    pub fn of(v: &Value) -> Option<Quote> {
        let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
        Some(Quote {
            text: s("text")?,
            prefix: s("prefix")?,
            suffix: s("suffix")?,
            page: v.get("page")?.as_u64()? as usize,
            at: v.get("at")?.as_u64()? as usize,
        })
    }

    /// `cleanQuote`: whitespace squashed, context kept short.
    pub fn cleaned(&self) -> Quote {
        let flat = |s: &str| ws().replace_all(s, " ").to_string();
        let prefix: Vec<char> = flat(&self.prefix).chars().collect();
        let suffix: Vec<char> = flat(&self.suffix).chars().collect();
        Quote {
            text: squash(&self.text),
            prefix: prefix[prefix.len().saturating_sub(CONTEXT)..].iter().collect(),
            suffix: suffix[..suffix.len().min(CONTEXT)].iter().collect(),
            page: self.page,
            at: self.at,
        }
    }

    pub fn json(&self) -> Value {
        json!({ "text": self.text, "prefix": self.prefix, "suffix": self.suffix, "page": self.page, "at": self.at })
    }
}

fn re(cell: &'static OnceLock<Regex>, pattern: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pattern).expect("a pattern"))
}

fn ws() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"\s+")
}

pub fn squash(s: &str) -> String {
    js_trim(&ws().replace_all(s, " ")).to_string()
}

// --- The words a reader sees ---

fn quote_marks() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^\s*(?:>\s?)*")
}

fn fence_open() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^\s*(?:>\s?)*(`{3,}|~{3,})\s*([^\s`]*)")
}

fn fence_close() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(&R, r"^(`{3,}|~{3,})\s*$")
}

fn marked_words() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    re(
        &R,
        r"(?<![A-Za-z0-9_=])==(?:(?:yellow|green|pink|blue):)?(?=[^\s=])(.+?)(?<=[^\s=])==(?![A-Za-z0-9_=])",
    )
}

fn g<'a>(c: &Captures<'a, str>, n: usize) -> &'a str {
    c.get(n).map_or("", |m| m.as_str())
}

/// Every match of `re` replaced by what `make` gives.
fn sub(s: &str, re: &Regex, make: impl FnMut(&Captures<str>) -> String) -> String {
    let mut make = make;
    let mut out = String::new();
    let mut last = 0;
    for c in re.captures_iter(s).flatten() {
        let m = c.get(0).expect("whole match");
        out.push_str(&s[last..m.start()]);
        out.push_str(&make(&c));
        last = m.end();
    }
    out.push_str(&s[last..]);
    out
}

fn drop_all(s: &str, re: &Regex) -> String {
    sub(s, re, |_| String::new())
}

fn keep(s: &str, re: &Regex, groups: &[usize]) -> String {
    sub(s, re, |c| groups.iter().map(|g| c.get(*g).map_or("", |m| m.as_str())).collect::<String>())
}

/// `findInlineMath`: `!(expr)` spans (byte start, end) with depth-matched parens; skips inline code, `\!(` and spans over a newline.
fn inline_math(text: &str) -> Vec<(usize, usize)> {
    let c: Vec<(usize, char)> = text.char_indices().collect();
    let at = |i: usize| c.get(i).map(|x| x.1);
    let byte = |i: usize| c.get(i).map_or(text.len(), |x| x.0);
    let mut spans = vec![];
    let mut i = 0;
    while i < c.len() {
        if c[i].1 == '`' {
            let mut k = i + 1;
            while k < c.len() && c[k].1 != '`' {
                k += 1;
            }
            i = if k < c.len() { k + 1 } else { k };
            continue;
        }
        if c[i].1 != '!' || at(i + 1) != Some('(') {
            i += 1;
            continue;
        }
        if i > 0 && c[i - 1].1 == '\\' {
            i += 2;
            continue;
        }
        let mut depth = 1;
        let mut close = None;
        for (j, &(_, ch)) in c.iter().enumerate().skip(i + 2) {
            if ch == '\n' {
                break;
            }
            if ch == '(' {
                depth += 1;
            } else if ch == ')' {
                depth -= 1;
                if depth == 0 {
                    close = Some(j);
                    break;
                }
            }
        }
        match close {
            Some(j) if j > i + 2 => {
                spans.push((byte(i), byte(j + 1)));
                i = j + 1;
            }
            _ => i += 1,
        }
    }
    spans
}

fn is_table_rule(line: &str) -> bool {
    let s = quote_marks().replace(line, "");
    let s = js_trim(&s);
    if !s.contains('|') {
        return false;
    }
    let s = s.strip_prefix('|').unwrap_or(s);
    let s = s.strip_suffix('|').unwrap_or(s);
    s.split('|').all(|cell| {
        let c = js_trim(cell);
        let c = c.strip_prefix(':').unwrap_or(c);
        let c = c.strip_suffix(':').unwrap_or(c);
        !c.is_empty() && c.bytes().all(|b| b == b'-')
    })
}

/// A page's Markdown as the words a reader sees: no marks, no diagrams, no computed values.
pub fn quotable_text(markdown: &str) -> String {
    static NL: OnceLock<Regex> = OnceLock::new();
    let nl = re(&NL, r"\r\n?|\n");
    let mut lines: Vec<&str> = vec![];
    let mut pos = 0;
    for m in nl.find_iter(markdown).flatten() {
        lines.push(&markdown[pos..m.start()]);
        pos = m.end();
    }
    lines.push(&markdown[pos..]);
    let shorthand: HashSet<usize> = shorthand_blocks(&lines).into_iter().flat_map(|(a, b)| a..=b).collect();
    let mut out = String::new();
    let mut fence: Option<(String, bool)> = None;
    let mut table = false;
    for (i, line) in lines.iter().enumerate() {
        if let Some((mark, picture)) = &fence {
            let stripped = quote_marks().replace(line, "").to_string();
            let closes = fence_close()
                .captures(stripped.as_str())
                .ok()
                .flatten()
                .is_some_and(|c| g(&c, 1).starts_with(&mark[..1]) && g(&c, 1).len() >= mark.len());
            if closes {
                fence = None;
            } else if !picture {
                out.push_str(&stripped);
                out.push('\n');
            }
            continue;
        }
        if let Some(open) = fence_open().captures(*line).ok().flatten() {
            fence = Some((g(&open, 1).to_string(), g(&open, 2).eq_ignore_ascii_case("mermaid")));
            continue;
        }
        if shorthand.contains(&i) {
            continue;
        }
        if is_table_rule(line) {
            table = true;
            continue;
        }
        if js_trim(line).is_empty() {
            table = false;
        }
        let opens_table = !table && line.contains('|') && is_table_rule(lines.get(i + 1).copied().unwrap_or(""));
        out.push_str(&words_of_line(line, table || opens_table));
        out.push('\n');
    }
    js_trim(&ws().replace_all(&out, " ")).to_string()
}

fn words_of_line(line: &str, cells: bool) -> String {
    static R: OnceLock<Vec<Regex>> = OnceLock::new();
    let r = R.get_or_init(|| {
        [
            r"^\s*(?:>\s?)+",
            r"^\[![A-Za-z]+\][ \t]*[+-]?[ \t]*",
            r"^\s{0,3}#{1,6}(?:\s+|$)",
            r"\s+#+\s*$",
            r"^\s*(?:[-*+]|\d{1,9}[.)])\s+",
            r"^\[[ xX]\]\s+",
            r"(`+)(.+?)\1(?!`)",
            r"<!--.*?-->",
            r"!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])",
            r"<((?:https?|mailto):[^>\s]+)>",
            r#"\[([^\]]*)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)"#,
            r"\[([^\]]+)\]\[[^\]]*\]",
            r"<\/?[A-Za-z][^>]*>",
            r"(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1",
            r"(^|[^A-Za-z0-9_*\\])([*_])(?=\S)(.+?)(?<=\S)\2(?![A-Za-z0-9_*])",
            r"(^|[^\\])(\|)",
            r"\\$",
            r"\\([!-/:-@\[-`{-~])",
            r"(?i)&(#x[0-9a-f]+|#\d+|[a-z]+);",
            r"\x01(\d+)\x02",
            r"^\s{0,3}\[[^\]]+\]:\s*\S",
            r"^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+)\s*$",
        ]
        .iter()
        .map(|p| Regex::new(p).expect("a pattern"))
        .collect()
    });
    let mut t = drop_all(&drop_all(line, &r[0]), &r[1]);
    if r[20].is_match(&t).unwrap_or(false) || r[21].is_match(&t).unwrap_or(false) {
        return String::new();
    }
    t = drop_all(&drop_all(&t, &r[2]), &r[3]);
    t = drop_all(&drop_all(&t, &r[4]), &r[5]);
    // Computed values aren't quoted: they change when other notes do
    for (a, b) in inline_math(&t).into_iter().rev() {
        t = format!("{} {}", &t[..a], &t[b..]);
    }
    // Inline code keeps its text as written
    let mut code: Vec<String> = vec![];
    t = sub(&t, &r[6], |c| {
        let body = c.get(2).map_or("", |m| m.as_str());
        code.push(if js_trim(body).is_empty() {
            body.to_string()
        } else {
            js_trim(body).to_string()
        });
        format!("\u{1}{}\u{2}", code.len() - 1)
    });
    t = drop_all(&t, &r[7]);
    t = drop_all(&t, &r[8]);
    t = keep(&t, &r[9], &[1]);
    t = keep(&t, &r[10], &[1]);
    t = keep(&t, &r[11], &[1]);
    t = drop_all(&t, &r[12]);
    for _ in 0..3 {
        t = keep(&t, marked_words(), &[1]);
        t = keep(&t, &r[13], &[2]);
        t = keep(&t, &r[14], &[1, 3]);
    }
    if cells {
        t = sub(&t, &r[15], |c| format!("{} ", c.get(1).map_or("", |m| m.as_str())));
    }
    t = drop_all(&t, &r[16]);
    t = keep(&t, &r[17], &[1]);
    t = sub(&t, &r[18], |c| {
        let e = g(c, 1);
        if let Some(num) = e.strip_prefix('#') {
            let n = match num.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok(),
                None => num.parse().ok(),
            };
            n.and_then(char::from_u32).map_or(g(c, 0).to_string(), |ch| ch.to_string())
        } else {
            match e.to_ascii_lowercase().as_str() {
                "amp" => "&".into(),
                "lt" => "<".into(),
                "gt" => ">".into(),
                "quot" => "\"".into(),
                "apos" => "'".into(),
                "nbsp" => " ".into(),
                _ => g(c, 0).to_string(),
            }
        }
    });
    sub(&t, &r[19], |c| code[g(c, 1).parse::<usize>().unwrap_or(0)].clone())
}

// --- Finding a quote again ---

type Chars<'a> = &'a [char];

fn s_of(c: Chars) -> String {
    c.iter().collect()
}

fn slice(t: Chars, a: usize, b: usize) -> String {
    let a = a.min(t.len());
    s_of(&t[a..b.min(t.len()).max(a)])
}

/// Starts of `needle` in `text`, at most `max`.
fn occurrences(text: Chars, needle: Chars, max: usize) -> Vec<usize> {
    let mut out = vec![];
    if needle.is_empty() || needle.len() > text.len() {
        return out;
    }
    for at in 0..=text.len() - needle.len() {
        if out.len() >= max {
            break;
        }
        if text[at..at + needle.len()] == *needle {
            out.push(at);
        }
    }
    out
}

fn shared_tail(a: &str, b: &str) -> usize {
    a.chars().rev().zip(b.chars().rev()).take_while(|(x, y)| x == y).count()
}

fn shared_head(a: &str, b: &str) -> usize {
    a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count()
}

fn words(s: &str) -> Vec<String> {
    static R: OnceLock<regex::Regex> = OnceLock::new();
    let r = R.get_or_init(|| regex::Regex::new(r"[\p{L}\p{N}]+").expect("a pattern"));
    r.find_iter(&s.to_lowercase()).map(|m| m.as_str().to_string()).collect()
}

/// How alike two passages are, by their words (0–1).
pub fn similarity(a: &str, b: &str) -> f64 {
    let (wa, wb) = (words(a), words(b));
    if wa.is_empty() || wb.is_empty() {
        return if squash(a) == squash(b) { 1.0 } else { 0.0 };
    }
    let mut left = std::collections::HashMap::<&str, i32>::new();
    for w in &wa {
        *left.entry(w).or_default() += 1;
    }
    let mut common = 0;
    for w in &wb {
        let n = left.entry(w).or_default();
        if *n > 0 {
            common += 1;
            *n -= 1;
        }
    }
    (2 * common) as f64 / (wa.len() + wb.len()) as f64
}

#[derive(Clone, Copy)]
struct Anchor {
    pos: usize,
    weight: usize,
    context: bool,
}

#[derive(Clone, Copy)]
pub struct Found {
    pub start: usize,
    pub end: usize,
    pub exact: bool,
}

/// Where a quote is in a page's plain text: its words where they still are (the best context, then nearest `at`), else where they were edited.
pub fn find_quote(text: Chars, q: &Quote, at: usize) -> Option<Found> {
    let exact: Vec<char> = squash(&q.text).chars().collect();
    if exact.is_empty() || text.is_empty() {
        return None;
    }
    let prefix = q.prefix.trim_start_matches(char::is_whitespace).to_string();
    let suffix = q.suffix.trim_end_matches(char::is_whitespace).to_string();
    let distance = |pos: usize| (pos as f64 - at as f64).abs() / 1f64.max(text.len() as f64).max(at as f64);
    let context_at = |s: usize, e: usize| {
        shared_tail(slice(text, s.saturating_sub(CONTEXT), s).trim_end(), prefix.trim_end())
            + shared_head(slice(text, e, e + CONTEXT).trim_start(), suffix.trim_start())
    };
    let hits = occurrences(text, &exact, 200);
    let mut best: Option<Found> = None;
    let mut context = 0;
    if !hits.is_empty() {
        let mut score = f64::NEG_INFINITY;
        for s in hits {
            let c = context_at(s, s + exact.len());
            let v = c as f64 - distance(s);
            if v > score {
                best = Some(Found {
                    start: s,
                    end: s + exact.len(),
                    exact: true,
                });
                score = v;
                context = c;
            }
        }
        let weak = exact.len() < 24 && context < 8.min(prefix.chars().count() + suffix.chars().count());
        if !weak {
            return best;
        }
    }
    match fuzzy(text, &exact, &prefix, &suffix, &distance) {
        Some((f, framed)) if best.is_none() || (framed && f.end > f.start) => Some(f),
        _ => best,
    }
}

fn sizes(n: usize) -> Vec<usize> {
    let mut out: Vec<usize> = vec![];
    for k in [32, 16, 8] {
        let k = k.min(n);
        if k > 0 && k >= 4.min(n) && !out.contains(&k) {
            out.push(k);
        }
    }
    out
}

fn near(list: Vec<Anchor>, distance: &dyn Fn(usize) -> f64) -> Vec<Anchor> {
    let mut best: Vec<Anchor> = vec![];
    for a in list {
        match best.iter_mut().find(|b| b.pos == a.pos) {
            Some(was) => {
                if was.weight < a.weight || (was.weight == a.weight && a.context) {
                    *was = a;
                }
            }
            None => best.push(a),
        }
    }
    best.sort_by(|a, b| distance(a.pos).partial_cmp(&distance(b.pos)).unwrap_or(std::cmp::Ordering::Equal));
    best.truncate(40);
    best
}

fn skip_space(t: Chars, i: usize) -> usize {
    if t.get(i) == Some(&' ') { i + 1 } else { i }
}

fn back_space(t: Chars, i: usize) -> usize {
    if i > 0 && t[i - 1] == ' ' { i - 1 } else { i }
}

fn word_end(t: Chars, i: usize) -> usize {
    let mut k = i.min(t.len());
    while k < t.len() && t[k].is_alphanumeric() {
        k += 1;
    }
    k
}

fn word_start(t: Chars, i: isize) -> usize {
    let mut k = i.clamp(0, t.len() as isize) as usize;
    while k > 0 && t[k - 1].is_alphanumeric() {
        k -= 1;
    }
    k
}

/// Where a quote's words were edited: anchors for its start and end.
fn fuzzy(text: Chars, exact: Chars, prefix: &str, suffix: &str, distance: &dyn Fn(usize) -> f64) -> Option<(Found, bool)> {
    let (prefix, suffix): (Vec<char>, Vec<char>) = (prefix.chars().collect(), suffix.chars().collect());
    let (mut starts, mut ends) = (vec![], vec![]);
    if prefix.is_empty() {
        starts.push(Anchor {
            pos: 0,
            weight: 8,
            context: true,
        });
    }
    if suffix.is_empty() {
        ends.push(Anchor {
            pos: text.len(),
            weight: 8,
            context: true,
        });
    }
    for k in sizes(prefix.len()) {
        for o in occurrences(text, &prefix[prefix.len() - k..], 50) {
            starts.push(Anchor {
                pos: skip_space(text, o + k),
                weight: k,
                context: true,
            });
        }
    }
    for k in sizes(suffix.len()) {
        for o in occurrences(text, &suffix[..k], 50) {
            ends.push(Anchor {
                pos: back_space(text, o),
                weight: k,
                context: true,
            });
        }
    }
    let own: Vec<usize> = sizes(exact.len() / 2).into_iter().filter(|k| *k >= 4).collect();
    for &k in &own {
        for o in occurrences(text, &exact[..k], 50) {
            starts.push(Anchor {
                pos: o,
                weight: k,
                context: false,
            });
        }
    }
    for &k in &own {
        for o in occurrences(text, &exact[exact.len() - k..], 50) {
            ends.push(Anchor {
                pos: o + k,
                weight: k,
                context: false,
            });
        }
    }
    let mut s0 = near(starts, distance);
    let mut e0 = near(ends, distance);
    // One end found: guess the other by the quote's length, at a word's edge
    for a in s0.iter().take(8).copied().collect::<Vec<_>>() {
        e0.push(Anchor {
            pos: word_end(text, a.pos + exact.len()),
            weight: 0,
            context: false,
        });
    }
    for a in e0.iter().take(8).copied().collect::<Vec<_>>() {
        s0.push(Anchor {
            pos: word_start(text, a.pos as isize - exact.len() as isize),
            weight: 0,
            context: false,
        });
    }
    let longest = exact.len() * 3 + 64;
    let exact_s = s_of(exact);
    let need = |own: usize| 8.min(if own == 0 { 8 } else { own });
    let mut found = None;
    let mut score = f64::NEG_INFINITY;
    for s in &s0 {
        for e in &e0 {
            if e.pos < s.pos || e.pos - s.pos > longest {
                continue;
            }
            let between = slice(text, s.pos, e.pos);
            let sim = similarity(&exact_s, &between);
            let framed = s.context && e.context && s.weight >= need(prefix.len()) && e.weight >= need(suffix.len());
            if sim < 0.5 && !(framed && between.chars().any(char::is_alphanumeric)) {
                continue;
            }
            let blen = between.chars().count() as f64;
            let v = sim * 2.0 + (s.weight + e.weight) as f64 / CONTEXT as f64 + if framed { 1.0 } else { 0.0 }
                - distance(s.pos)
                - (blen - exact.len() as f64).abs() / (exact.len() as f64 + 32.0) / 4.0;
            if v > score {
                score = v;
                found = Some((
                    Found {
                        start: s.pos,
                        end: e.pos,
                        exact: false,
                    },
                    framed,
                ));
            }
        }
    }
    found
}

/// `locateQuote`: where a quote is on a note now: its page first, then (word for word) the others, nearest first. None: removed.
pub fn locate_quote(pages: &[String], q: &Quote) -> Option<Spot> {
    let plain: Vec<Vec<char>> = pages.iter().map(|p| quotable_text(p).chars().collect()).collect();
    let spot = |page: usize, f: Found| Spot {
        same: f.exact,
        page,
        start: f.start,
        end: f.end,
        text: slice(&plain[page], f.start, f.end),
    };
    let own = plain.get(q.page).and_then(|t| find_quote(t, q, q.at));
    if let Some(f) = own.filter(|f| f.exact) {
        return Some(spot(q.page, f));
    }
    let mut others: Vec<usize> = (0..plain.len()).filter(|i| *i != q.page).collect();
    others.sort_by_key(|i| i.abs_diff(q.page));
    for i in others {
        if let Some(f) = find_quote(&plain[i], q, 0).filter(|f| f.exact) {
            return Some(spot(i, f));
        }
    }
    own.map(|f| spot(q.page, f))
}

/// Whether a quote is still in a note's Markdown (any page).
pub fn quote_in(markdown: &str, q: &Quote) -> bool {
    locate_quote(&split_pages(markdown), q).is_some()
}

/// `quoteAt`: a quote of `plain[start, end)` on a page, its context around it; long ones end at a word's edge within the limit.
fn quote_at(plain: Chars, start: usize, end: usize, page: usize) -> Option<Quote> {
    const MAX: usize = 2000;
    let (mut s, mut e) = (start.min(plain.len()), end.min(plain.len()));
    while s < e && plain[s].is_whitespace() {
        s += 1;
    }
    while e > s && plain[e - 1].is_whitespace() {
        e -= 1;
    }
    if e - s > MAX {
        let cut = plain[..(s + MAX + 1).min(plain.len())].iter().rposition(|c| *c == ' ');
        e = match cut {
            Some(c) if c > s + MAX / 2 => c,
            _ => s + MAX,
        };
    }
    (e > s).then(|| Quote {
        text: slice(plain, s, e),
        prefix: slice(plain, s.saturating_sub(CONTEXT), s),
        suffix: slice(plain, e, e + CONTEXT),
        page,
        at: s,
    })
}

/// `quoteWords`: words an agent quoted (Markdown marks are fine) on a note's pages: exactly one place, or why not.
pub fn quote_words(pages: &[String], words: &str) -> Result<Quote, &'static str> {
    let plain_want = quotable_text(words);
    let want: Vec<char> = if plain_want.is_empty() { squash(words) } else { plain_want }.chars().collect();
    if want.is_empty() {
        return Err("missing");
    }
    let mut found: Option<Quote> = None;
    for (page, md) in pages.iter().enumerate() {
        let plain: Vec<char> = quotable_text(md).chars().collect();
        let hits = occurrences(&plain, &want, 2);
        if hits.len() > 1 || (!hits.is_empty() && found.is_some()) {
            return Err("many");
        }
        if let Some(h) = hits.first() {
            found = quote_at(&plain, *h, *h + want.len(), page);
        }
    }
    found.ok_or("missing")
}

/// `quoteNow`: a quote's state on a note now, as agents and exports say it: `(state, page, text when changed)`.
pub fn quote_now(pages: Option<&[String]>, q: &Quote) -> (&'static str, Option<usize>, Option<String>) {
    match pages.and_then(|p| locate_quote(p, q)) {
        None => ("removed", None, None),
        Some(sp) if sp.same => ("same", Some(sp.page), None),
        Some(sp) => ("changed", Some(sp.page), Some(sp.text)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_words() {
        assert_eq!(
            quotable_text("# Title\n\n- **bold** and ==marked== [link](http://x) `code`\n"),
            "Title bold and marked link code"
        );
        assert_eq!(quotable_text("a !(1+2) b\n```mermaid\ngraph\n```\nc"), "a b c");
        assert_eq!(quotable_text("| a | b |\n|---|---|\n| c | d |"), "a b c d");
        assert_eq!(quotable_text("&amp; \\* x"), "& * x");
    }

    #[test]
    fn the_colour_comes_off_a_mark_for_readers_and_only_a_real_one() {
        assert_eq!(quotable_text("Keep ==pink:this== and ==blue:that one== here"), "Keep this and that one here");
        assert_eq!(quotable_text("==yellow:pink:rose=="), "pink:rose");
        assert_eq!(
            quotable_text("==green: a label== and ==purple:x== and ==pink:=="),
            "green: a label and purple:x and pink:"
        );
        assert_eq!(quotable_text("A ==pink:**big**== word"), "A big word");
        assert_eq!(quotable_text("A ==pink:the **hard** limit== and ==b=="), "A the hard limit and b");
        assert_eq!(quotable_text("**==bold mark==**"), "bold mark");
        for plain in ["a == b == c", "if x==y and z==w then", "=== not a mark ===", "x ==y z"] {
            assert_eq!(quotable_text(plain), plain);
        }
    }

    #[test]
    fn an_agents_words_are_found_with_markdown_marks_or_not_and_ambiguity_is_said() {
        let pages: Vec<String> = vec!["The **API** returns JSON.".into(), "Second page: retries.".into()];
        let got = quote_words(&pages, "API returns").unwrap();
        assert_eq!((got.text.as_str(), got.page), ("API returns", 0));
        let got = quote_words(&pages, "**API** returns").unwrap();
        assert_eq!((got.text.as_str(), got.page), ("API returns", 0));
        assert_eq!(quote_words(&pages, "retries").unwrap().page, 1);
        assert_eq!(quote_words(&pages, "nothing like it").unwrap_err(), "missing");
        assert_eq!(quote_words(&["a b a b".to_string()], "a b").unwrap_err(), "many");
        assert_eq!(quote_words(&["a b".to_string(), "a b".to_string()], "a b").unwrap_err(), "many");
        let marked = vec!["Stop at ==pink:the **hard** limit== of 40".to_string()];
        assert_eq!(quote_words(&marked, "==the **hard** limit==").unwrap().text, "the hard limit");
    }

    #[test]
    fn finds_and_follows_edits() {
        let md = "The API returns JSON over HTTP. Clients retry three times before giving up.";
        let q = Quote {
            text: "returns JSON over HTTP".into(),
            prefix: "The API ".into(),
            suffix: ". Clients retry three".into(),
            page: 0,
            at: 8,
        };
        assert!(locate_quote(&[md.into()], &q).unwrap().same);
        let edited = md.replace("JSON", "XML");
        let spot = locate_quote(&[edited], &q).unwrap();
        assert!(!spot.same);
        assert_eq!(spot.text, "returns XML over HTTP");
        assert!(locate_quote(&["Nothing alike here at all.".into()], &q).is_none());
    }
}
