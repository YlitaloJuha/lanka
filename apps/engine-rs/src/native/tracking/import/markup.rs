//! Other trackers' rich text as Markdown, well enough to read (core `tracking/markup.ts`): Jira's wiki markup and HTML.
//! Never HTML out; unknown markup falls back to its words.

use crate::native::text::js_trim;
use fancy_regex::Regex as Fancy;
use regex::Regex;
use std::sync::LazyLock;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Markup {
    Markdown,
    Jira,
    Html,
}

fn rx(p: &str) -> Regex {
    Regex::new(p).unwrap_or_else(|e| panic!("{p}: {e}"))
}

fn fx(p: &str) -> Fancy {
    Fancy::new(p).unwrap_or_else(|e| panic!("{p}: {e}"))
}

fn entity(name: &str) -> Option<&'static str> {
    Some(match name {
        "amp" => "&",
        "lt" => "<",
        "gt" => ">",
        "quot" => "\"",
        "apos" => "'",
        "nbsp" => " ",
        "ndash" => "–",
        "mdash" => "—",
        "hellip" => "…",
        "laquo" => "«",
        "raquo" => "»",
        "lsquo" => "‘",
        "rsquo" => "’",
        "ldquo" => "“",
        "rdquo" => "”",
        "bull" => "•",
        "middot" => "·",
        "copy" => "©",
        "reg" => "®",
        "trade" => "™",
        _ => return None,
    })
}

static ENTITY: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});"));

pub fn decode_entities(s: &str) -> String {
    ENTITY
        .replace_all(s, |c: &regex::Captures| {
            let (all, e) = (&c[0], &c[1]);
            if let Some(num) = e.strip_prefix('#') {
                let code = if matches!(num.as_bytes().first(), Some(b'x' | b'X')) {
                    u32::from_str_radix(&num[1..], 16)
                } else {
                    num.parse::<u32>()
                };
                return match code
                    .ok()
                    .filter(|c| *c > 0 && *c < 0x110000 && !(0xd800..0xe000).contains(c))
                    .and_then(char::from_u32)
                {
                    Some(ch) => ch.to_string(),
                    None => all.to_string(),
                };
            }
            entity(&e.to_lowercase()).unwrap_or(all).to_string()
        })
        .into_owned()
}

static HTTP_URL: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)^(https?://|mailto:)[^\s<>"]+$"#));

fn http_url(u: &str) -> Option<String> {
    let t = js_trim(u);
    HTTP_URL.is_match(t).then(|| t.to_string())
}

static HTML_HINT: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)<(p|div|br|ul|ol|li|h[1-6]|strong|em|table|span|a\s+href)\b[^<>]*>"));
static JIRA_HEAD: LazyLock<Regex> = LazyLock::new(|| rx(r"(?m)^h[1-6]\.\s"));
static JIRA_BLOCK: LazyLock<Regex> = LazyLock::new(|| rx(r"\{(code|noformat|quote|panel|color)[:}]"));
static JIRA_TABLE: LazyLock<Regex> = LazyLock::new(|| rx(r"(?m)^\|\|[^\n\r]+\|\|\s*$"));
static JIRA_LINK: LazyLock<Regex> = LazyLock::new(|| rx(r"\[[^\]|\n]+\|https?:[^\]\n]+\]"));

/// Which markup a text most likely is.
pub fn guess_markup(text: &str, fallback: Markup) -> Markup {
    if HTML_HINT.is_match(text) {
        return Markup::Html;
    }
    if JIRA_HEAD.is_match(text) || JIRA_BLOCK.is_match(text) || JIRA_TABLE.is_match(text) || JIRA_LINK.is_match(text) {
        return Markup::Jira;
    }
    fallback
}

static COMMENT: LazyLock<Regex> = LazyLock::new(|| rx(r"(?s)<!--.*?(?:-->|\z)"));
static BLANKS: LazyLock<Regex> = LazyLock::new(|| rx(r"\n{3,}"));
static LINE_ENDS: LazyLock<Regex> = LazyLock::new(|| rx(r"\r\n?"));

pub fn to_markdown(text: &str, markup: Markup) -> String {
    let plain = LINE_ENDS.replace_all(text, "\n").into_owned();
    let md = match markup {
        Markup::Jira => jira_to_markdown(&plain),
        Markup::Html => html_to_markdown(&plain),
        Markup::Markdown => plain,
    };
    let md = COMMENT.replace_all(&md, "");
    js_trim(&BLANKS.replace_all(&md, "\n\n")).to_string()
}

// --- Jira wiki markup ---

static JI_CODE: LazyLock<Regex> = LazyLock::new(|| rx(r"\{\{([^{}]+)\}\}"));
static JI_MENTION: LazyLock<Regex> = LazyLock::new(|| rx(r"\[~(?:accountid:)?([^\]]+)\]"));
static JI_LINK: LazyLock<Regex> = LazyLock::new(|| rx(r"\[([^\]|\n]*)\|([^\]\n]+)\]"));
static JI_BARE: LazyLock<Regex> = LazyLock::new(|| rx(r"\[(https?://[^\]\s]+)\]"));
static JI_IMAGE: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)!([^!\s|][^!|\n]*?\.[a-z0-9]{2,5}|https?:[^!|\s]+)(?:\|[^!\n]*)?!"));
static JI_COLOR: LazyLock<Regex> = LazyLock::new(|| rx(r"\{color(?::[^}]*)?\}"));
static JI_RESTORE_CODE: LazyLock<Regex> = LazyLock::new(|| rx("\u{0}([0-9]+)\u{0}"));
static JI_RESTORE_KEPT: LazyLock<Regex> = LazyLock::new(|| rx("\u{1}([0-9]+)\u{1}"));

fn span(mark: &str, stop: &str) -> Fancy {
    fx(&format!(r"(^|[\s(\[]){mark}(\S(?:[^{stop}\n]*?\S)?){mark}(?=$|[\s).,:;!?\]])"))
}

static SPANS: LazyLock<[Fancy; 5]> = LazyLock::new(|| [span(r"\*", "*"), span("_", "_"), span("-", "-"), span(r"\+", "+"), span(r"\?\?", "?")]);

fn spans(s: String, k: usize, wrap: &str) -> String {
    SPANS[k]
        .replace_all(&s, |c: &fancy_regex::Captures<str>| format!("{}{wrap}{}{wrap}", &c[1], &c[2]))
        .into_owned()
}

/// Inline Jira markup outside code: links, monospace, bold, italic, strike-through, underline, colours, mentions.
fn jira_inline(line: &str) -> String {
    let mut codes: Vec<String> = vec![];
    let mut kept: Vec<String> = vec![];
    let mut s = JI_CODE
        .replace_all(line, |c: &regex::Captures| {
            codes.push(c[1].to_string());
            format!("\u{0}{}\u{0}", codes.len() - 1)
        })
        .into_owned();
    s = JI_MENTION.replace_all(&s, "@$1").into_owned();
    s = JI_LINK
        .replace_all(&s, |c: &regex::Captures| match http_url(&c[2]) {
            Some(url) => {
                let label = js_trim(&c[1]);
                format!("[{}]({url})", if label.is_empty() { &url } else { label })
            }
            None => {
                if c[1].is_empty() {
                    c[0].to_string()
                } else {
                    c[1].to_string()
                }
            }
        })
        .into_owned();
    s = JI_BARE.replace_all(&s, "<$1>").into_owned();
    s = JI_IMAGE
        .replace_all(&s, |c: &regex::Captures| {
            let src = &c[1];
            kept.push(match http_url(src) {
                Some(url) => format!("![]({url})"),
                None => format!("*(picture: {})*", js_trim(src)),
            });
            format!("\u{1}{}\u{1}", kept.len() - 1)
        })
        .into_owned();
    s = JI_COLOR.replace_all(&s, "").into_owned();
    s = spans(s, 0, "**");
    s = spans(s, 1, "*");
    s = spans(s, 2, "~~");
    s = SPANS[3]
        .replace_all(&s, |c: &fancy_regex::Captures<str>| format!("{}{}", &c[1], &c[2]))
        .into_owned();
    s = spans(s, 4, "*");
    let s = JI_RESTORE_CODE.replace_all(&s, |c: &regex::Captures| format!("`{}`", codes[c[1].parse::<usize>().unwrap_or(0)]));
    JI_RESTORE_KEPT
        .replace_all(&s, |c: &regex::Captures| kept[c[1].parse::<usize>().unwrap_or(0)].clone())
        .into_owned()
}

static JI_OPEN: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*\{(code|noformat)(?::([^}]*))?\}(.*)$"));
static JI_QUOTE: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*\{quote\}\s*$"));
static JI_PANEL: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*\{panel(?::[^}]*)?\}\s*$"));
static JI_HEADING: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*h([1-6])\.\s+(.*)$"));
static JI_BULLET: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*([*#]+|-)\s+(.*)$"));
static JI_BQ: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*bq\.\s+"));
static JI_RULE: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*-{4,}\s*$"));
static JI_HEAD_ROW: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*\|\|"));
static JI_ROW: LazyLock<Regex> = LazyLock::new(|| rx(r"^\s*\|"));
static JI_LANG: LazyLock<Regex> = LazyLock::new(|| rx(r"^[0-9A-Za-z_+-]{1,20}$"));
static JI_BREAK: LazyLock<Regex> = LazyLock::new(|| rx(r"\\\\\s*$"));
static TRAILING_WS: LazyLock<Regex> = LazyLock::new(|| rx(r"\s+$"));

fn cells(line: &str, edge: &str, sep: &str) -> Vec<String> {
    let t = js_trim(line);
    let t = t.strip_prefix(edge).unwrap_or(t);
    let t = t.strip_suffix(edge).unwrap_or(t);
    t.split(sep).map(|c| jira_inline(js_trim(c))).collect()
}

/// A Jira text as Markdown: headings, lists, quotes, code and noformat blocks, tables, rules, links and spans.
pub fn jira_to_markdown(text: &str) -> String {
    let mut out: Vec<String> = vec![];
    let mut code: Option<&'static str> = None;
    let mut quote = false;
    let mut table_head = false;
    for raw in text.split('\n') {
        let line = TRAILING_WS.replace(raw, "").into_owned();
        if let Some(kind) = code {
            let close = format!("{{{kind}}}");
            if let Some(end) = line.find(&close) {
                if end > 0 {
                    out.push(line[..end].to_string());
                }
                out.push("```".into());
                let rest = js_trim(&line[end + close.len()..]).to_string();
                code = None;
                if !rest.is_empty() {
                    out.push(jira_inline(&rest));
                }
            } else {
                out.push(raw.to_string());
            }
            continue;
        }
        if let Some(open) = JI_OPEN.captures(&line) {
            let kind: &'static str = if &open[1] == "code" { "code" } else { "noformat" };
            let lang = if kind == "code" {
                let first = open.get(2).map_or("", |m| m.as_str()).split('|').next().unwrap_or("");
                js_trim(first.strip_prefix("language=").unwrap_or(first)).to_string()
            } else {
                String::new()
            };
            let rest = open.get(3).map_or("", |m| m.as_str());
            let close = rest.find(&format!("{{{kind}}}"));
            if out.last().is_some_and(|l| !l.is_empty()) {
                out.push(String::new());
            }
            out.push(format!("```{}", if JI_LANG.is_match(&lang) { lang.to_lowercase() } else { String::new() }));
            if let Some(c) = close {
                if c > 0 {
                    out.push(rest[..c].to_string());
                }
                out.push("```".into());
            } else {
                if !rest.is_empty() {
                    out.push(rest.to_string());
                }
                code = Some(kind);
            }
            continue;
        }
        if JI_QUOTE.is_match(&line) {
            quote = !quote;
            continue;
        }
        if JI_PANEL.is_match(&line) {
            continue;
        }
        let md: String;
        if let Some(h) = JI_HEADING.captures(&line) {
            md = format!("{} {}", "#".repeat(h[1].parse().unwrap_or(1)), jira_inline(&h[2]));
        } else if JI_BQ.is_match(&line) {
            md = format!("> {}", jira_inline(&JI_BQ.replace(&line, "")));
        } else if JI_RULE.is_match(&line) {
            md = "---".into();
        } else if JI_HEAD_ROW.is_match(&line) {
            let t = js_trim(&line);
            let t = t.strip_prefix("||").unwrap_or(t);
            let t = t.strip_suffix("||").unwrap_or(t);
            let cs: Vec<String> = t.split("||").map(|c| jira_inline(js_trim(c))).collect();
            md = format!("| {} |\n| {} |", cs.join(" | "), cs.iter().map(|_| "---").collect::<Vec<_>>().join(" | "));
            table_head = true;
        } else if JI_ROW.is_match(&line) {
            let cs = cells(&line, "|", "|");
            let row = format!("| {} |", cs.join(" | "));
            md = if table_head {
                row
            } else {
                format!(
                    "| {} |\n| {} |\n{row}",
                    cs.iter().map(|_| " ").collect::<Vec<_>>().join(" | "),
                    cs.iter().map(|_| "---").collect::<Vec<_>>().join(" | ")
                )
            };
            table_head = true;
        } else if let Some(b) = JI_BULLET.captures(&line) {
            let marks = &b[1];
            let depth = marks.chars().count() - 1;
            md = format!(
                "{}{} {}",
                "   ".repeat(depth),
                if marks.ends_with('#') { "1." } else { "-" },
                jira_inline(&b[2])
            );
        } else {
            md = jira_inline(&JI_BREAK.replace(&line, ""));
        }
        if !JI_ROW.is_match(&line) {
            table_head = false;
        }
        out.push(if quote && !md.is_empty() { format!("> {md}") } else { md });
    }
    if code.is_some() {
        out.push("```".into());
    }
    out.join("\n")
}

// --- HTML ---

const MAX_DEPTH: usize = 8;

const BLOCK: [&str; 19] = [
    "p",
    "div",
    "section",
    "article",
    "header",
    "footer",
    "blockquote",
    "pre",
    "table",
    "ul",
    "ol",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "hr",
    "tr",
];

static HEAD_BLOCK: LazyLock<Fancy> = LazyLock::new(|| fx(r"(?is)<head\b.*?(?:</head\s*>|$)"));
static HEAD_CLOSE: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)^</head\s*>"));
static SCRIPTS: LazyLock<Fancy> = LazyLock::new(|| fx(r"(?is)<(script|style|template)\b.*?(?:</\1\s*>|$)"));
static TOKENS: LazyLock<Regex> = LazyLock::new(|| rx(r"<(/?)([a-zA-Z][a-zA-Z0-9]*)\b([^<>]*)>|([^<]+)|<"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| rx(r"\s+"));
static ATTR_HREF: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#));
static ATTR_SRC: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#));
static ATTR_ALT: LazyLock<Regex> = LazyLock::new(|| rx(r#"(?i)\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#));
static LIST_START: LazyLock<Regex> = LazyLock::new(|| rx(r"^[ ]*(?:-|[0-9]+\.) $"));
static BRACKETS: LazyLock<Regex> = LazyLock::new(|| rx(r"[\[\]]"));
static TAIL_LINES: LazyLock<Regex> = LazyLock::new(|| rx(r"\n*\z"));
static LINE_TAIL: LazyLock<Regex> = LazyLock::new(|| rx(r"[ \t]+$"));

fn attr(re: &Regex, attrs: &str) -> Option<String> {
    re.captures(attrs)
        .map(|m| decode_entities(m.get(1).or(m.get(2)).or(m.get(3)).map_or("", |x| x.as_str())))
}

struct Html {
    out: String,
    lists: Vec<(bool, usize)>,
    links: Vec<Option<String>>,
    pre: usize,
    quote: usize,
    row: Option<Vec<String>>,
    rows_seen: usize,
    cell: Option<String>,
}

impl Html {
    fn write(&mut self, s: &str) {
        match &mut self.cell {
            Some(c) => c.push_str(s),
            None => self.out.push_str(s),
        }
    }

    fn break_line(&mut self, blank: bool) {
        if let Some(c) = &mut self.cell {
            c.push(' ');
            return;
        }
        let tail = &self.out[self.out.rfind('\n').map_or(0, |i| i + 1)..];
        if LIST_START.is_match(tail) {
            return;
        }
        let end = self.out.trim_end_matches([' ', '\t']).len();
        self.out.truncate(end);
        if self.out.is_empty() {
            return;
        }
        let want = if blank { "\n\n" } else { "\n" };
        if !self.out.ends_with(want) {
            self.out.push_str(if self.out.ends_with('\n') { &want[1..] } else { want });
        }
        if self.quote > 0 {
            self.out.push_str(&"> ".repeat(self.quote.min(MAX_DEPTH)));
        }
    }
}

/// HTML as Markdown: paragraphs, headings, lists (nested), links, pictures, emphasis, code, quotes and simple tables.
/// Scripts and styles go; every other tag leaves its words.
pub fn html_to_markdown(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let headless = match lower.rfind("</head") {
        None => html.to_string(),
        Some(end) => {
            let before = HEAD_BLOCK.replace_all(&html[..end], "").into_owned();
            format!("{before}{}", HEAD_CLOSE.replace(&html[end..], ""))
        }
    };
    let src = SCRIPTS.replace_all(&headless, "").into_owned();
    let src = COMMENT.replace_all(&src, "").into_owned();
    let mut h = Html {
        out: String::new(),
        lists: vec![],
        links: vec![],
        pre: 0,
        quote: 0,
        row: None,
        rows_seen: 0,
        cell: None,
    };
    for m in TOKENS.captures_iter(&src) {
        let words = m.get(4).map(|x| x.as_str());
        let raw_tag = m.get(2).map(|x| x.as_str());
        if words.is_some() || raw_tag.is_none() {
            let t = decode_entities(words.unwrap_or("<"));
            let w = if h.pre > 0 {
                t
            } else {
                let c = SPACES.replace_all(&t, " ").into_owned();
                if c.starts_with(' ') && (h.out.ends_with('\n') || h.out.ends_with("> ") || h.out.is_empty()) {
                    c[1..].to_string()
                } else {
                    c
                }
            };
            h.write(&w);
            continue;
        }
        let close = !m.get(1).map_or("", |x| x.as_str()).is_empty();
        let attrs = m.get(3).map_or("", |x| x.as_str());
        let tag = raw_tag.unwrap_or("").to_lowercase();
        let tag = tag.as_str();
        let heading = tag.len() == 2 && tag.starts_with('h') && matches!(tag.as_bytes()[1], b'1'..=b'6');
        if !close {
            if heading {
                h.break_line(true);
                h.write(&format!("{} ", "#".repeat((tag.as_bytes()[1] - b'0') as usize)));
            } else if tag == "br" {
                h.break_line(false);
            } else if tag == "hr" {
                h.break_line(true);
                h.write("---");
                h.break_line(true);
            } else if tag == "strong" || tag == "b" {
                h.write("**");
            } else if tag == "em" || tag == "i" {
                h.write("*");
            } else if tag == "s" || tag == "del" || tag == "strike" {
                h.write("~~");
            } else if tag == "code" && h.pre == 0 {
                h.write("`");
            } else if tag == "pre" {
                h.break_line(true);
                h.write("```\n");
                h.pre += 1;
            } else if tag == "blockquote" {
                h.quote += 1;
                h.break_line(true);
            } else if tag == "ul" || tag == "ol" {
                h.lists.push((tag == "ol", 0));
                let blank = h.lists.len() == 1;
                h.break_line(blank);
            } else if tag == "li" {
                h.break_line(false);
                let depth = h.lists.len().saturating_sub(1).min(MAX_DEPTH);
                let (ordered, n) = match h.lists.last_mut() {
                    Some(l) => {
                        l.1 += 1;
                        (l.0, l.1)
                    }
                    None => (false, 1),
                };
                h.write(&format!("{}{} ", "   ".repeat(depth), if ordered { format!("{n}.") } else { "-".to_string() }));
            } else if tag == "a" {
                let href = http_url(&attr(&ATTR_HREF, attrs).unwrap_or_default());
                h.links.push(href.clone());
                if href.is_some() {
                    h.write("[");
                }
            } else if tag == "img" {
                let url = http_url(&attr(&ATTR_SRC, attrs).unwrap_or_default());
                let alt = BRACKETS.replace_all(&attr(&ATTR_ALT, attrs).unwrap_or_default(), "").into_owned();
                let w = match url {
                    Some(u) => format!("![{alt}]({u})"),
                    None if !alt.is_empty() => format!("*(picture: {alt})*"),
                    None => String::new(),
                };
                h.write(&w);
            } else if tag == "tr" {
                h.row = Some(vec![]);
            } else if tag == "table" {
                h.rows_seen = 0;
                h.break_line(true);
            } else if tag == "td" || tag == "th" {
                h.cell = Some(String::new());
            } else if BLOCK.contains(&tag) {
                h.break_line(true);
            }
            continue;
        }
        if heading || matches!(tag, "p" | "div" | "section" | "article" | "table") {
            h.break_line(true);
        } else if tag == "strong" || tag == "b" {
            h.write("**");
        } else if tag == "em" || tag == "i" {
            h.write("*");
        } else if tag == "s" || tag == "del" || tag == "strike" {
            h.write("~~");
        } else if tag == "code" && h.pre == 0 {
            h.write("`");
        } else if tag == "pre" {
            h.pre = h.pre.saturating_sub(1);
            h.out = TAIL_LINES.replace(&h.out, "\n```").into_owned();
            h.break_line(true);
        } else if tag == "blockquote" {
            h.quote = h.quote.saturating_sub(1);
            h.break_line(true);
        } else if tag == "ul" || tag == "ol" {
            h.lists.pop();
            let blank = h.lists.is_empty();
            h.break_line(blank);
        } else if tag == "a" {
            if let Some(Some(href)) = h.links.pop() {
                h.write(&format!("]({href})"));
            }
        } else if (tag == "td" || tag == "th") && h.row.is_some() && h.cell.is_some() {
            let cell = h.cell.take().unwrap_or_default();
            if let Some(r) = &mut h.row {
                r.push(js_trim(&cell).replace('|', "\\|"));
            }
        } else if tag == "tr"
            && let Some(row) = h.row.take()
        {
            h.break_line(false);
            h.out.push_str(&format!("| {} |", row.join(" | ")));
            if h.rows_seen == 0 {
                h.out.push_str(&format!("\n| {} |", row.iter().map(|_| "---").collect::<Vec<_>>().join(" | ")));
            }
            h.rows_seen += 1;
        }
    }
    let lines: Vec<String> = h.out.split('\n').map(|l| LINE_TAIL.replace(l, "").into_owned()).collect();
    js_trim(&BLANKS.replace_all(&lines.join("\n"), "\n\n")).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jira_becomes_markdown() {
        let md = to_markdown(
            "h2. Title\n\n* one with *bold* and _it_\n** deeper\n# first\n{code:java}\nint x;\n{code}\nSee [docs|https://x.io] {{mono}}",
            Markup::Jira,
        );
        assert_eq!(
            md,
            "## Title\n\n- one with **bold** and *it*\n   - deeper\n1. first\n\n```java\nint x;\n```\nSee [docs](https://x.io) `mono`"
        );
        assert!(guess_markup("h1. A", Markup::Markdown) == Markup::Jira);
    }

    #[test]
    fn html_becomes_markdown() {
        let md = to_markdown(
            "<h1>Hi &amp; bye</h1><p>One <b>two</b> <a href=\"https://x.io\">link</a></p><ul><li>a</li><li>b<ul><li>c</li></ul></li></ul><!-- no --><script>x()</script>",
            Markup::Html,
        );
        assert_eq!(md, "# Hi & bye\n\nOne **two** [link](https://x.io)\n\n- a\n- b\n   - c");
    }

    #[test]
    fn jira_markup_in_full() {
        let src = [
            "h2. Goal",
            "Pay in *two* clicks, _fast_ and -never- +twice+.",
            "* one",
            "** nested",
            "# first",
            "See [the spec|https://example.com/spec], [~ann] and {{code()}}.",
            "{code:java}",
            "int *x* = 1;",
            "{code}",
            "||A||B||",
            "|1|2|",
            "bq. Quoted",
            "----",
            "!https://example.com/a.png!",
            "!shot.png|thumbnail!",
        ]
        .join("\n");
        let want = [
            "## Goal",
            "Pay in **two** clicks, *fast* and ~~never~~ twice.",
            "- one",
            "   - nested",
            "1. first",
            "See [the spec](https://example.com/spec), @ann and `code()`.",
            "",
            "```java",
            "int *x* = 1;",
            "```",
            "| A | B |",
            "| --- | --- |",
            "| 1 | 2 |",
            "> Quoted",
            "---",
            "![](https://example.com/a.png)",
            "*(picture: shot.png)*",
        ]
        .join("\n");
        assert_eq!(jira_to_markdown(&src), want);
        assert_eq!(jira_to_markdown("[bad|javascript:alert(1)] and well-known-thing"), "bad and well-known-thing");
    }

    #[test]
    fn html_in_full_leaves_no_html() {
        let md = html_to_markdown(
            "<h2>Plan</h2><p>First <b>bold</b> &amp; <a href=\"https://example.com\">a link</a>.<br>Next line</p><ul><li>one<ul><li>two</li></ul></li><li><p>three</p></li></ul><script>alert(1)</script><pre><code>x &lt; 1</code></pre><a href=\"javascript:x\">trap</a><img src=\"https://example.com/p.png\" alt=\"P\"><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>",
        );
        let want = [
            "## Plan",
            "",
            "First **bold** & [a link](https://example.com).",
            "Next line",
            "",
            "- one",
            "   - two",
            "- three",
            "",
            "```",
            "x < 1",
            "```",
            "",
            "trap![P](https://example.com/p.png)",
            "",
            "| A | B |",
            "| --- | --- |",
            "| 1 | 2 |",
        ]
        .join("\n");
        assert_eq!(md, want);
        assert!(!regex::Regex::new(r"(?i)</?[a-z]").unwrap().is_match(&md));
    }

    #[test]
    fn comments_scripts_and_the_head_are_dropped() {
        assert_eq!(to_markdown("one\n<!-- page -->\ntwo <!-- template hint -->", Markup::Markdown), "one\n\ntwo");
        assert_eq!(
            html_to_markdown("<html><head><title>T</title></head><body><p>a<!-- x --> b</p><script>y()</script></body>"),
            "a b"
        );
        assert_eq!(html_to_markdown("<p>a</p><!-- open"), "a");
    }

    #[test]
    fn hostile_text_with_openers_that_never_close_stays_quick() {
        let start = std::time::Instant::now();
        for s in [
            "<!--".repeat(40_000),
            "<script ".repeat(20_000),
            "<a".repeat(80_000),
            "{{a".repeat(50_000),
            "<ol><li>a".repeat(20_000),
            "<blockquote>a".repeat(20_000),
        ] {
            for m in [Markup::Html, Markup::Jira, Markup::Markdown] {
                to_markdown(&s, m);
            }
        }
        assert!(start.elapsed().as_secs() < 10, "{:?}", start.elapsed());
    }
}
