//! Tracked items of a canvas (core `tracking/track.ts`): notes with facts and flowchart shapes with a `%% lanka` line,
//! the highlighter's marks, owners, item refs and links between items (`item-links.ts`), and what changed between two
//! versions of a canvas (`trackDiff`).

use crate::native::canvas::diagram;
use crate::native::canvas::format::{self, FILE_NODE, FolderDoc, TEXT_NODE};
use crate::native::canvas::history::display_title;
use crate::native::canvas::track_lines::{self, TrackLine};
use crate::native::text::js_trim;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};

pub const MARKER_COLOURS: [&str; 4] = ["yellow", "green", "pink", "blue"];
pub const TRACK_PRIORITIES: [&str; 5] = ["very-high", "high", "medium", "low", "very-low"];

/// `TrackItem`: a note (`key` '') or a shape (`<diagram>:<id>`) with its facts.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Item {
    pub node_id: String,
    pub key: String,
    pub label: String,
    pub state: Option<String>,
    pub start: Option<String>,
    pub due: Option<String>,
    pub owner: Option<String>,
    pub priority: Option<String>,
    pub estimate: Option<f64>,
    pub labels: Vec<String>,
    pub milestones: Vec<String>,
    pub parent: Option<String>,
    pub blocked_by: Vec<String>,
    pub files: Vec<String>,
    pub links: Vec<String>,
    /// The shape's id, when it is one.
    pub shape: Option<String>,
    pub missing: bool,
    pub marks: Vec<String>,
}

impl Item {
    fn has_facts(&self) -> bool {
        self.state.is_some()
            || self.priority.is_some()
            || self.start.is_some()
            || self.due.is_some()
            || self.estimate.is_some()
            || self.owner.is_some()
            || !self.labels.is_empty()
            || !self.milestones.is_empty()
            || self.parent.is_some()
            || !self.blocked_by.is_empty()
            || !self.files.is_empty()
    }
}

fn s(b: &Map<String, Value>, k: &str) -> Option<String> {
    b.get(k).and_then(Value::as_str).filter(|v| !v.is_empty()).map(str::to_string)
}

fn list(b: &Map<String, Value>, k: &str) -> Vec<String> {
    b.get(k)
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default()
}

/// A block's facts (`trackFactsOf`), as an item with no place yet.
pub(crate) fn block_facts(b: &Map<String, Value>) -> Item {
    Item {
        state: s(b, "state"),
        start: s(b, "start"),
        due: s(b, "due"),
        owner: s(b, "owner"),
        priority: s(b, "priority"),
        estimate: b.get("estimate").and_then(Value::as_f64),
        labels: list(b, "labels"),
        milestones: list(b, "milestones"),
        parent: s(b, "parent"),
        blocked_by: list(b, "blockedBy"),
        files: list(b, "files"),
        ..Item::default()
    }
}

fn line_facts(l: &TrackLine) -> Item {
    Item {
        state: l.state.clone(),
        start: l.start.clone(),
        due: l.due.clone(),
        owner: l.owner.clone(),
        priority: l.priority.clone(),
        estimate: l.estimate,
        labels: l.labels.clone(),
        milestones: l.milestones.clone(),
        parent: l.parent.clone(),
        blocked_by: l.blocked_by.clone(),
        files: l.files.clone(),
        links: l.links.clone(),
        ..Item::default()
    }
}

fn block_label(b: &Map<String, Value>, body: Option<&str>) -> String {
    if b.get("type").and_then(Value::as_str) == Some(FILE_NODE) {
        let name = b.get("file").and_then(|f| f.get("fileName")).and_then(Value::as_str).unwrap_or("");
        return if name.is_empty() { "File".into() } else { name.to_string() };
    }
    let title = b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("");
    let t = display_title(title, body.unwrap_or(""));
    if t.is_empty() { "Untitled".into() } else { t }
}

/// Each Mermaid diagram of a note (counted from 1 across its pages, shorthand blocks too): its number and body.
pub(crate) fn diagrams(body: &str) -> Vec<(usize, bool, String)> {
    let mut out = vec![];
    let mut n = 0;
    for page in format::split_pages(body) {
        let lines: Vec<&str> = page.split('\n').collect();
        for (mermaid, start, end) in track_lines::diagram_blocks(&lines) {
            n += 1;
            let block = lines[(start + 1).min(end).min(lines.len())..end.min(lines.len())].join("\n");
            out.push((n, mermaid, block));
        }
    }
    out
}

fn shape_items(node: &str, body: &str) -> Vec<Item> {
    let mut out = vec![];
    for (n, mermaid, block) in diagrams(body) {
        if !mermaid {
            continue;
        }
        let code = track_lines::code_of(&block);
        let lines = track_lines::lines_of(&block);
        if !diagram::is_flowchart(&code) || lines.is_empty() {
            continue;
        }
        let info = diagram::shapes(&code);
        let mut by_id: Vec<&TrackLine> = vec![];
        for l in &lines {
            if !by_id.iter().any(|x| x.id == l.id) {
                by_id.push(l);
            }
        }
        let counts = |l: &TrackLine| line_facts(l).has_facts() || !l.links.is_empty();
        let item = |id: &str, label: &str, l: &TrackLine| Item {
            node_id: node.to_string(),
            key: format!("{n}:{id}"),
            label: if label.is_empty() { id.to_string() } else { label.to_string() },
            shape: Some(id.to_string()),
            ..line_facts(l)
        };
        let mut seen = HashSet::new();
        for (id, label) in info.iter().flatten() {
            if let Some(l) = by_id.iter().find(|l| l.id == *id)
                && counts(l)
            {
                out.push(item(id, label, l));
            }
            seen.insert(id.clone());
        }
        for l in by_id {
            if seen.contains(&l.id) || !counts(l) {
                continue;
            }
            let mut i = item(&l.id, &l.id, l);
            i.missing = info.is_some();
            out.push(i);
        }
    }
    out
}

/// `itemsOf`: every tracked note and shape, in block order.
pub fn items_of(doc: &FolderDoc) -> Vec<Item> {
    let mut items = vec![];
    for b in format::blocks(&doc.manifest) {
        let id = b.get("id").and_then(Value::as_str).unwrap_or("");
        let text = b.get("type").and_then(Value::as_str) == Some(TEXT_NODE);
        let body = text.then(|| doc.bodies.get(id).map(String::as_str).unwrap_or(""));
        let mut found = vec![];
        let facts = block_facts(b);
        if facts.has_facts() {
            found.push(Item {
                node_id: id.to_string(),
                key: String::new(),
                label: block_label(b, body),
                links: body.map(http_links).unwrap_or_default(),
                ..facts
            });
        }
        if let Some(body) = body {
            found.extend(shape_items(id, body));
        }
        let marks = match body {
            Some(body) if !found.is_empty() && !body.is_empty() => note_marks(body),
            _ => vec![],
        };
        for mut i in found {
            if let Some((_, m)) = marks.iter().find(|(k, _)| *k == i.key) {
                i.marks = m.colours.clone();
            }
            items.push(i);
        }
    }
    items
}

/// `untrackedMarks`: what is highlighted without being an item, as items with no facts.
pub fn untracked_marks(doc: &FolderDoc, items: &[Item]) -> Vec<Item> {
    let tracked: HashSet<String> = items.iter().map(|i| format!("{}/{}", i.node_id, i.key)).collect();
    let mut out = vec![];
    for b in format::blocks(&doc.manifest) {
        if b.get("type").and_then(Value::as_str) != Some(TEXT_NODE) {
            continue;
        }
        let id = b.get("id").and_then(Value::as_str).unwrap_or("");
        let body = doc.bodies.get(id).map(String::as_str).unwrap_or("");
        for (key, m) in note_marks(body) {
            if tracked.contains(&format!("{id}/{key}")) {
                continue;
            }
            out.push(Item {
                node_id: id.to_string(),
                label: m.label.clone().unwrap_or_else(|| block_label(b, Some(body))),
                marks: m.colours.clone(),
                shape: m.shape.clone(),
                key,
                ..Item::default()
            });
        }
    }
    out
}

pub struct NoteMark {
    pub colours: Vec<String>,
    pub shape: Option<String>,
    pub label: Option<String>,
}

/// `noteMarks`: '' for highlighted words, `<diagram>:<id>` for a shape's `mark`, in that order.
pub fn note_marks(body: &str) -> Vec<(String, NoteMark)> {
    let mut out: Vec<(String, NoteMark)> = vec![];
    let words = marked_colours(body);
    if !words.is_empty() {
        out.push((
            String::new(),
            NoteMark {
                colours: words,
                shape: None,
                label: None,
            },
        ));
    }
    for (n, mermaid, block) in diagrams(body) {
        if !mermaid || !block.contains("mark") {
            continue;
        }
        let labels: Vec<(String, String)> = diagram::shapes(&track_lines::code_of(&block)).unwrap_or_default();
        for l in track_lines::lines_of(&block) {
            let (Some(mark), Some((_, label))) = (&l.mark, labels.iter().find(|(id, _)| *id == l.id)) else {
                continue;
            };
            let key = format!("{n}:{}", l.id);
            if out.iter().any(|(k, _)| *k == key) {
                continue;
            }
            out.push((
                key,
                NoteMark {
                    colours: vec![mark.clone()],
                    shape: Some(l.id.clone()),
                    label: Some(if label.is_empty() { l.id.clone() } else { label.clone() }),
                },
            ));
        }
    }
    out
}

// --- Highlighted words and links in text ---

fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Code spans, pictures, wiki links, angle links and bare addresses blanked, as the highlighter skips them.
fn masked(line: &str) -> Vec<char> {
    let c: Vec<char> = line.chars().collect();
    let mut out = c.clone();
    let blank = |out: &mut Vec<char>, a: usize, b: usize| out[a..b.min(c.len())].iter_mut().for_each(|x| *x = '\u{1}');
    let mut i = 0;
    while i < c.len() {
        match c[i] {
            '\\' => i += 2,
            '`' => {
                let mut n = 1;
                while c.get(i + n) == Some(&'`') {
                    n += 1;
                }
                let run: String = "`".repeat(n);
                let rest: String = c[i + n..].iter().collect();
                let mut close = None;
                let mut from = 0;
                while let Some(k) = rest[from..].find(&run) {
                    let at = from + k;
                    let ch: Vec<char> = rest[..at].chars().collect();
                    let at_c = ch.len();
                    let after = rest[at + n..].starts_with('`');
                    let before = at_c > 0 && ch[at_c - 1] == '`';
                    if !after && !before {
                        close = Some(i + n + at_c);
                        break;
                    }
                    from = at + 1;
                }
                match close {
                    Some(k) => {
                        blank(&mut out, i, k + n);
                        i = k + n;
                    }
                    None => i += n,
                }
            }
            '!' | '[' | '<' => {
                let end = atom_end(&c, i);
                if end > i {
                    blank(&mut out, i, end);
                    i = end;
                } else {
                    i += 1;
                }
            }
            'h' if i == 0 || !c[i - 1].is_ascii_alphabetic() => {
                let rest: String = c[i..].iter().collect();
                let lower = rest.to_lowercase();
                let start = if lower.starts_with("https://") {
                    8
                } else if lower.starts_with("http://") {
                    7
                } else {
                    0
                };
                if start == 0 {
                    i += 1;
                    continue;
                }
                let mut end = i + start;
                while end < c.len() && !c[end].is_whitespace() && c[end] != '<' {
                    end += 1;
                }
                while end > i + start && "!\"'*,.:;?_~)]".contains(c[end - 1]) {
                    end -= 1;
                }
                if end > i + start {
                    blank(&mut out, i, end);
                    i = end;
                } else {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    out
}

fn atom_end(c: &[char], i: usize) -> usize {
    let find = |from: usize, ch: char| (from..c.len()).find(|&k| c[k] == ch || c[k] == '\n');
    if c[i] == '!' && c.get(i + 1) == Some(&'[') {
        if let Some(k) = find(i + 2, ']').filter(|&k| c[k] == ']') {
            let (open, close) = match c.get(k + 1) {
                Some('(') => ('(', ')'),
                Some('[') => ('[', ']'),
                _ => return i,
            };
            let _ = open;
            if let Some(e) = find(k + 2, close).filter(|&e| c[e] == close) {
                return e + 1;
            }
        }
        return i;
    }
    if c[i] == '[' && c.get(i + 1) == Some(&'[') {
        let mut k = i + 2;
        while k < c.len() && !matches!(c[k], '[' | ']' | '\n') {
            k += 1;
        }
        if k > i + 2 && c.get(k) == Some(&']') && c.get(k + 1) == Some(&']') {
            return k + 2;
        }
        return i;
    }
    if c[i] == '<'
        && let Some(e) = find(i + 1, '>').filter(|&e| c[e] == '>')
    {
        let inner: String = c[i + 1..e].iter().collect();
        let l = inner.to_lowercase();
        let link = (l.starts_with("http:") || l.starts_with("https:") || l.starts_with("mailto:")) && !inner.chars().any(char::is_whitespace);
        let tag = inner.trim_start_matches('/').chars().next().is_some_and(|x| x.is_ascii_alphabetic());
        let comment = inner.starts_with("!--") && inner.ends_with("--");
        if link || tag || comment {
            return e + 1;
        }
    }
    i
}

/// The colours highlighted on one line, not counting anything in code.
fn line_marks(line: &str, found: &mut HashSet<String>) {
    let chars = masked(line);
    let mut i = 0;
    'outer: while i + 1 < chars.len() {
        if chars[i] == '=' && chars[i + 1] == '=' && (i == 0 || !(word(chars[i - 1]) || chars[i - 1] == '=')) {
            let mut tries: Vec<(usize, &str)> = vec![];
            for colour in MARKER_COLOURS {
                let c: Vec<char> = format!("{colour}:").chars().collect();
                if chars[i + 2..].starts_with(&c) {
                    tries.push((i + 2 + c.len(), colour));
                }
            }
            tries.push((i + 2, "yellow"));
            for (start, colour) in tries {
                if !chars.get(start).is_some_and(|x| !x.is_whitespace() && *x != '=') {
                    continue;
                }
                let mut j = start + 1;
                while j + 1 < chars.len() {
                    let last = chars[j - 1];
                    if chars[j] == '='
                        && chars[j + 1] == '='
                        && !last.is_whitespace()
                        && last != '='
                        && chars.get(j + 2).is_none_or(|x| !(word(*x) || *x == '='))
                    {
                        found.insert(colour.to_string());
                        i = j + 2;
                        continue 'outer;
                    }
                    j += 1;
                }
            }
        }
        i += 1;
    }
}

/// `markedColours`: the colours highlighted on a page's words, outside code, in the markers' order.
pub fn marked_colours(md: &str) -> Vec<String> {
    if !md.contains("==") {
        return vec![];
    }
    let mut found = HashSet::new();
    let mut fence: Option<String> = None;
    for line in md.split("\r\n").flat_map(|l| l.split(['\r', '\n'])) {
        let open = fence_open(line);
        if let Some(f) = &fence {
            if let Some((o, info)) = &open
                && o.starts_with(&f[..1])
                && o.len() >= f.len()
                && info.is_empty()
            {
                fence = None;
            }
            continue;
        }
        if let Some((o, _)) = open {
            fence = Some(o);
            continue;
        }
        if line.contains("==") {
            line_marks(line, &mut found);
        }
    }
    MARKER_COLOURS.iter().filter(|c| found.contains(**c)).map(|c| c.to_string()).collect()
}

/// `FENCE`: `^\s*(?:>\s?)*(`{3,}|~{3,})\s*(\S*)`.
fn fence_open(line: &str) -> Option<(String, String)> {
    let mut t = line.trim_start();
    while let Some(r) = t.strip_prefix('>') {
        t = r.strip_prefix(char::is_whitespace).unwrap_or(r);
    }
    let ch = t.chars().next()?;
    if ch != '`' && ch != '~' {
        return None;
    }
    let n = t.chars().take_while(|c| *c == ch).count();
    if n < 3 {
        return None;
    }
    let rest = t[n..].trim_start();
    let info: String = rest.chars().take_while(|c| !c.is_whitespace()).collect();
    Some((ch.to_string().repeat(n), info))
}

/// `httpLinks`: every distinct http(s) address in a text, in order, at most 50.
pub fn http_links(text: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let lower = text.to_ascii_lowercase();
    let mut i = 0;
    while let Some(k) = lower[i..].find("http") {
        let at = i + k;
        let rest = &lower[at..];
        let skip = if rest.starts_with("https://") {
            8
        } else if rest.starts_with("http://") {
            7
        } else {
            i = at + 4;
            continue;
        };
        let end = text[at + skip..]
            .find(|c: char| c.is_whitespace() || "<>()[]{}\"'`".contains(c))
            .map_or(text.len(), |e| at + skip + e);
        if end == at + skip {
            i = at + skip;
            continue;
        }
        let url = text[at..end].trim_end_matches(['.', ',', ';', ':', '!', '?']);
        if !out.iter().any(|u| u == url) {
            out.push(url.to_string());
        }
        i = end;
    }
    out.truncate(50);
    out
}

// --- Owners ---

/// `MENTION` whole: `@[Name](user:<id>)` as (name, id).
fn mention(t: &str) -> Option<(String, String)> {
    let rest = t.strip_prefix("@[")?;
    let close = rest.find("](user:")?;
    let name = &rest[..close];
    let id = rest[close + 7..].strip_suffix(')')?;
    let ok_name = (1..=80).contains(&name.chars().count()) && !name.contains([']', '\n']);
    let ok_id = (1..=80).contains(&id.chars().count()) && !id.contains(|c: char| c == ')' || c.is_whitespace());
    (ok_name && ok_id).then(|| (name.to_string(), id.to_string()))
}

/// `ownerOf`: a token's account id and name, else the text as the name.
pub fn owner_of(text: Option<&str>) -> Option<(Option<String>, String)> {
    let text = text.filter(|t| !t.is_empty())?;
    let t = js_trim(text);
    Some(match mention(t) {
        Some((name, id)) => (Some(id), name),
        None => (None, t.to_string()),
    })
}

/// Someone Lanka can name: id, name, email.
#[derive(Clone)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub email: String,
}

/// `resolvePerson`: a token's id, a bare id, an email, or a name only one person has.
pub fn resolve_person<'a>(text: Option<&str>, people: &'a [Person]) -> Option<&'a Person> {
    let (id, name) = owner_of(text)?;
    if let Some(id) = id {
        return people.iter().find(|p| p.id == id);
    }
    if let Some(p) = people.iter().find(|p| p.id == name || format!("user:{}", p.id) == name) {
        return Some(p);
    }
    let key = name.to_lowercase();
    if let Some(p) = people.iter().find(|p| !p.email.is_empty() && p.email.to_lowercase() == key) {
        return Some(p);
    }
    let named: Vec<&Person> = people.iter().filter(|p| js_trim(&p.name).to_lowercase() == key).collect();
    (named.len() == 1).then(|| named[0])
}

/// The id an owner text names: its token's, else the person it resolves to.
pub fn owner_id(owner: Option<&str>, people: &[Person]) -> Option<String> {
    owner_of(owner)?.0.or_else(|| resolve_person(owner, people).map(|p| p.id.clone()))
}

// --- Item refs and links ---

/// `itemRefParts`: (note, diagram, shape) of `<note>`, `#<shape>`, `#<n>:<shape>` or `<note>#<shape>`.
pub fn item_ref_parts(r: &str) -> Option<(Option<String>, Option<u32>, Option<String>)> {
    let t = js_trim(r);
    let (note, rest) = match t.find('#') {
        Some(i) => (&t[..i], Some(&t[i + 1..])),
        None => (t, None),
    };
    let note_ok = note.is_empty() || (note.len() <= 80 && note.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'));
    if !note_ok {
        return None;
    }
    let (diagram, shape) = match rest {
        None => (None, None),
        Some(r) => {
            let (d, s) = match r.split_once(':') {
                Some((d, s)) if (1..=4).contains(&d.len()) && d.bytes().all(|c| c.is_ascii_digit()) => (d.parse().ok(), s),
                Some(_) => return None,
                None => (None, r),
            };
            let ok = (1..=80).contains(&s.chars().count()) && !s.chars().any(|c| c.is_whitespace() || ",#:".contains(c));
            if !ok {
                return None;
            }
            (d, Some(s.to_string()))
        }
    };
    if note.is_empty() && shape.is_none() {
        return None;
    }
    Some(((!note.is_empty()).then(|| note.to_string()), diagram, shape))
}

/// What links need of an item; `canvas` '' for one canvas alone.
#[derive(Debug, Clone, Default)]
pub struct LinkItem {
    pub canvas: String,
    pub node: String,
    pub key: String,
    pub label: String,
    pub state: Option<String>,
    pub parent: Option<String>,
    pub blocked_by: Vec<String>,
}

impl LinkItem {
    pub fn of(canvas: &str, i: &Item) -> LinkItem {
        LinkItem {
            canvas: canvas.to_string(),
            node: i.node_id.clone(),
            key: i.key.clone(),
            label: i.label.clone(),
            state: i.state.clone(),
            parent: i.parent.clone(),
            blocked_by: i.blocked_by.clone(),
        }
    }
    /// `linkKey`.
    pub fn link_key(&self) -> String {
        format!("{}/{}/{}", self.canvas, self.node, self.key)
    }
}

fn shape_of(key: &str) -> &str {
    &key[key.find(':').map_or(0, |i| i + 1)..]
}

fn diagram_of(key: &str) -> u32 {
    key.split(':').next().and_then(|d| d.parse().ok()).unwrap_or(0)
}

/// `ItemIndex`: items by note, to find what refs name.
pub struct ItemIndex<'a> {
    by_node: HashMap<&'a str, Vec<usize>>,
    items: &'a [LinkItem],
}

impl<'a> ItemIndex<'a> {
    pub fn new(items: &'a [LinkItem]) -> ItemIndex<'a> {
        let mut by_node: HashMap<&str, Vec<usize>> = HashMap::new();
        for (k, i) in items.iter().enumerate() {
            by_node.entry(i.node.as_str()).or_default().push(k);
        }
        ItemIndex { by_node, items }
    }

    /// `resolve`: the item `r` names, written on `from` (canvas, note, key): the same canvas first, never `from` itself.
    pub fn resolve(&self, r: &str, from: (&str, &str, &str)) -> Option<usize> {
        let (note, diagram, shape) = item_ref_parts(r)?;
        let mut node = note.clone().unwrap_or_else(|| from.1.to_string());
        let mut shape = shape;
        if let Some(n) = &note
            && shape.is_none()
            && !self.by_node.contains_key(n.as_str())
        {
            node = from.1.to_string();
            shape = Some(n.clone());
        }
        let found: Vec<usize> = self
            .by_node
            .get(node.as_str())
            .into_iter()
            .flatten()
            .copied()
            .filter(|&k| {
                let i = &self.items[k];
                let me = i.canvas == from.0 && i.node == from.1 && i.key == from.2;
                !me && match &shape {
                    Some(s) => !i.key.is_empty() && shape_of(&i.key) == s && diagram.is_none_or(|d| diagram_of(&i.key) == d),
                    None => i.key.is_empty(),
                }
            })
            .collect();
        if found.len() < 2 {
            return found.first().copied();
        }
        let here = |k: usize| u32::from(self.items[k].canvas != from.0);
        let dg = |k: usize| if self.items[k].key.is_empty() { 0 } else { diagram_of(&self.items[k].key) };
        found.into_iter().min_by(|a, b| here(*a).cmp(&here(*b)).then(dg(*a).cmp(&dg(*b))))
    }
}

/// `ItemRelations`, by index into the items.
#[derive(Default, Clone)]
pub struct Relations {
    pub parent: Option<(String, Option<usize>)>,
    pub blocked_by: Vec<(String, Option<usize>)>,
    pub blocked: bool,
    pub children: Vec<usize>,
}

/// `relate`: each item's parent, blockers and children among `items`.
pub fn relate(items: &[LinkItem], index: &ItemIndex) -> Vec<Relations> {
    let mut out = vec![Relations::default(); items.len()];
    for (k, i) in items.iter().enumerate() {
        let from = (i.canvas.as_str(), i.node.as_str(), i.key.as_str());
        if let Some(p) = &i.parent {
            let found = index.resolve(p, from);
            out[k].parent = Some((p.clone(), found));
            if let Some(f) = found {
                out[f].children.push(k);
            }
        }
        for r in &i.blocked_by {
            let b = index.resolve(r, from);
            out[k].blocked_by.push((r.clone(), b));
            if let Some(b) = b
                && items[b].state.as_deref() != Some("done")
                && i.state.as_deref() != Some("done")
            {
                out[k].blocked = true;
            }
        }
    }
    out
}

/// `rebaseRef`: a ref written on `from`, read from `to`.
pub fn rebase_ref(r: &str, from: &str, to: &str) -> String {
    let Some((note, diagram, shape)) = item_ref_parts(r) else {
        return r.to_string();
    };
    let node = note.unwrap_or_else(|| from.to_string());
    let shape = shape.map_or(String::new(), |s| format!("#{}{s}", diagram.map_or(String::new(), |d| format!("{d}:"))));
    if node == to && !shape.is_empty() { shape } else { format!("{node}{shape}") }
}

/// `itemRefFor`: the ref Lanka writes for a target from note `from`.
pub fn item_ref_for(node: &str, key: &str, from: &str, ambiguous: bool) -> String {
    if key.is_empty() {
        return node.to_string();
    }
    let shape = if ambiguous { key } else { shape_of(key) };
    format!("{}#{shape}", if node == from { "" } else { node })
}

/// `shapeIdShared`.
pub fn shape_id_shared(items: &[Item], node: &str, key: &str) -> bool {
    !key.is_empty()
        && items
            .iter()
            .any(|i| i.node_id == node && !i.key.is_empty() && i.key != key && shape_of(&i.key) == shape_of(key))
}

// --- What changed ---

/// `TrackChange`.
#[derive(Debug, Clone, PartialEq)]
pub struct Change {
    pub kind: &'static str,
    pub node_id: String,
    pub key: String,
    pub label: String,
    pub from: Option<String>,
    pub to: Option<String>,
}

fn num(n: Option<f64>) -> Option<String> {
    n.map(crate::native::text::js_number)
}

/// `trackDiff`: what changed in tracked items from `prev` to `next`.
pub fn track_diff(prev: &FolderDoc, next: &FolderDoc, same_owner: &dyn Fn(&str, &str) -> bool, label_of: &dyn Fn(&str, &str) -> Option<String>) -> Vec<Change> {
    let was = items_of(prev);
    let now = items_of(next);
    let links: [Vec<LinkItem>; 2] = [
        was.iter().map(|i| LinkItem::of("", i)).collect(),
        now.iter().map(|i| LinkItem::of("", i)).collect(),
    ];
    let indexes = [ItemIndex::new(&links[0]), ItemIndex::new(&links[1])];
    let lists = [&was, &now];
    let target = |r: &str, from: &Item, at: usize| -> (String, String) {
        match indexes[at].resolve(r, ("", &from.node_id, &from.key)) {
            Some(k) => {
                let t = &lists[at][k];
                (format!("{}/{}", t.node_id, t.key), t.label.clone())
            }
            None => (
                format!("?{}", rebase_ref(r, &from.node_id, "")),
                label_of(r, &from.node_id).unwrap_or_else(|| r.to_string()),
            ),
        }
    };
    let mut before: Vec<(String, &Item)> = was.iter().map(|i| (format!("{}/{}", i.node_id, i.key), i)).collect();
    let mut out = vec![];
    for i in &now {
        let id = format!("{}/{}", i.node_id, i.key);
        let old = before.iter().position(|(k, _)| *k == id).map(|p| before.remove(p).1);
        let base = |kind: &'static str, from: Option<String>, to: Option<String>| Change {
            kind,
            node_id: i.node_id.clone(),
            key: i.key.clone(),
            label: i.label.clone(),
            from: from.filter(|v| !v.is_empty()),
            to: to.filter(|v| !v.is_empty()),
        };
        let Some(old) = old else {
            out.push(base("added", None, None));
            continue;
        };
        let facts = |x: &Item| -> [(&'static str, String); 6] {
            [
                ("state", x.state.clone().unwrap_or_default()),
                ("priority", x.priority.clone().unwrap_or_default()),
                ("start", x.start.clone().unwrap_or_default()),
                ("due", x.due.clone().unwrap_or_default()),
                ("estimate", num(x.estimate).unwrap_or_default()),
                ("owner", x.owner.clone().unwrap_or_default()),
            ]
        };
        for ((f, a), (_, b)) in facts(old).into_iter().zip(facts(i)) {
            if a == b {
                continue;
            }
            if f == "start" && old.start.is_none() && i.state.as_deref() == Some("in-progress") && old.state.as_deref() != Some("in-progress") {
                continue;
            }
            if f == "owner" && !a.is_empty() && !b.is_empty() && same_owner(&a, &b) {
                continue;
            }
            out.push(base(f, Some(a), Some(b)));
        }
        let (la, lb) = (old.labels.join(", "), i.labels.join(", "));
        if la != lb {
            out.push(base("labels", Some(la), Some(lb)));
        }
        let (ma, mb) = (old.milestones.join(", "), i.milestones.join(", "));
        if ma.to_lowercase() != mb.to_lowercase() {
            out.push(base("milestone", Some(ma), Some(mb)));
        }
        let pa = old.parent.as_ref().map(|p| target(p, old, 0));
        let pb = i.parent.as_ref().map(|p| target(p, i, 1));
        if pa.as_ref().map(|p| &p.0) != pb.as_ref().map(|p| &p.0) && pa.as_ref().map(|p| &p.1) != pb.as_ref().map(|p| &p.1) {
            out.push(base("parent", pa.map(|p| p.1), pb.map(|p| p.1)));
        }
        let had: Vec<(String, String)> = dedupe(old.blocked_by.iter().map(|r| target(r, old, 0)).collect());
        let has: Vec<(String, String)> = dedupe(i.blocked_by.iter().map(|r| target(r, i, 1)).collect());
        for (k, label) in &has {
            if !had.iter().any(|(x, _)| x == k) && !had.iter().any(|(_, l)| l == label) {
                out.push(base("blocker", None, Some(label.clone())));
            }
        }
        for (k, label) in &had {
            if !has.iter().any(|(x, _)| x == k) && !has.iter().any(|(_, l)| l == label) {
                out.push(base("blocker", Some(label.clone()), None));
            }
        }
        let (fa, fb) = (old.files.join("\n"), i.files.join("\n"));
        if fa != fb {
            out.push(base("files", Some(fa), Some(fb)));
        }
    }
    for (_, i) in before {
        out.push(Change {
            kind: "removed",
            node_id: i.node_id.clone(),
            key: i.key.clone(),
            label: i.label.clone(),
            from: None,
            to: None,
        });
    }
    out
}

/// A `Map` by key as JS builds it: the last value wins, the first place stays.
fn dedupe(list: Vec<(String, String)>) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vec![];
    for (k, v) in list {
        match out.iter_mut().find(|(x, _)| *x == k) {
            Some(e) => e.1 = v,
            None => out.push((k, v)),
        }
    }
    out
}

/// `isLate`: due before today while planned or in progress.
pub fn is_late(state: Option<&str>, due: Option<&str>, today: &str) -> bool {
    due.is_some_and(|d| d < today) && matches!(state, Some("planned" | "in-progress"))
}

/// `priorityRank`: most first; none last.
pub fn priority_rank(p: Option<&str>) -> usize {
    p.and_then(|p| TRACK_PRIORITIES.iter().position(|x| *x == p)).unwrap_or(TRACK_PRIORITIES.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc(blocks: Value, bodies: &[(&str, &str)]) -> FolderDoc {
        let m = format::decode_manifest(&json!({ "id": "C", "title": "T", "blocks": blocks }), "2026-01-01T00:00:00Z").unwrap();
        FolderDoc {
            manifest: m,
            bodies: bodies.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
        }
    }

    #[test]
    fn notes_and_shapes_are_items() {
        let d = doc(
            json!([{ "id": "N", "state": "planned", "owner": "Ann" }, { "id": "M" }]),
            &[
                ("N", "# Pay\nhttps://a.example/x. and ==green:go=="),
                (
                    "M",
                    "```mermaid\nflowchart LR\n  A[Build] --> B\n  %% lanka A: done\n  %% lanka Q: planned\n  %% lanka B: mark pink\n```",
                ),
            ],
        );
        let items = items_of(&d);
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].label, "Pay");
        assert_eq!(items[0].links, vec!["https://a.example/x"]);
        assert_eq!(items[0].marks, vec!["green"]);
        assert_eq!((items[1].key.as_str(), items[1].label.as_str()), ("1:A", "Build"));
        assert!(items[2].missing);
        let marks = untracked_marks(&d, &items);
        assert_eq!((marks[0].key.as_str(), marks[0].marks[0].as_str()), ("1:B", "pink"));
    }

    #[test]
    fn a_person_is_found_by_a_bare_id_or_user_id() {
        let people = [Person {
            id: "u1".into(),
            name: "Ann".into(),
            email: "ann@x.test".into(),
        }];
        assert_eq!(resolve_person(Some("u1"), &people).map(|p| p.name.as_str()), Some("Ann"));
        assert_eq!(resolve_person(Some("user:u1"), &people).map(|p| p.name.as_str()), Some("Ann"));
    }

    #[test]
    fn highlights_skip_code() {
        assert_eq!(marked_colours("`==x==` and ==blue:y=="), vec!["blue"]);
        assert!(marked_colours("```\n==x==\n```").is_empty());
        assert!(marked_colours("a==b==c").is_empty());
    }

    #[test]
    fn refs_resolve_on_the_same_canvas_first() {
        let items = vec![
            LinkItem {
                canvas: "A".into(),
                node: "N".into(),
                label: "a".into(),
                ..Default::default()
            },
            LinkItem {
                canvas: "B".into(),
                node: "N".into(),
                label: "b".into(),
                ..Default::default()
            },
            LinkItem {
                canvas: "B".into(),
                node: "M".into(),
                key: "1:X".into(),
                ..Default::default()
            },
        ];
        let ix = ItemIndex::new(&items);
        assert_eq!(ix.resolve("N", ("B", "Z", "")), Some(1));
        assert_eq!(ix.resolve("#X", ("B", "M", "")), Some(2));
        assert_eq!(ix.resolve("X", ("B", "M", "")), Some(2));
        assert_eq!(item_ref_parts("N#2:X"), Some((Some("N".into()), Some(2), Some("X".into()))));
        assert_eq!(item_ref_parts("#a:b:c"), None);
        assert_eq!(rebase_ref("#X", "M", ""), "M#X");
        assert_eq!(rebase_ref("#A", "N1", "N2"), "N1#A");
        assert_eq!(rebase_ref("N2#A", "N1", "N2"), "#A");
        assert_eq!(rebase_ref("N2", "N1", "N2"), "N2");
    }

    #[test]
    fn an_owner_text_names_its_people() {
        use crate::native::canvas::doc::owner_names as names;
        assert!(names("  ").is_empty());
        assert_eq!(names("Ann"), vec!["Ann"]);
        assert_eq!(names("@[Ann Admin](user:a1)"), vec!["@[Ann Admin](user:a1)"]);
        assert_eq!(names("@[Ann](user:a1) @[Bea](user:b1)"), vec!["@[Ann](user:a1)", "@[Bea](user:b1)"]);
        assert_eq!(names("Ann, Bea; Cal & Dan and Eve"), vec!["Ann", "Bea", "Cal", "Dan", "Eve"]);
        assert_eq!(names("@[Smith, Ann](user:a1), Bea"), vec!["@[Smith, Ann](user:a1)", "Bea"]);
        assert_eq!(names("Andersson"), vec!["Andersson"]);
    }

    type Row = (String, String, String, String, Option<String>, Option<String>);

    fn diff(a: &FolderDoc, b: &FolderDoc) -> Vec<Row> {
        track_diff(a, b, &|x, y| x == y, &|_, _| None)
            .into_iter()
            .map(|c| (c.kind.to_string(), c.node_id, c.key, c.label, c.from, c.to))
            .collect()
    }

    #[test]
    fn a_diff_reports_what_changed_between_two_versions() {
        let ann = "@[Ann Admin](user:a1)";
        let flow = "# Architecture\n```mermaid\nflowchart LR\n  A[Search] --> B[Billing]\n  %% lanka A: done, https://github.com/acme/app/pull/44\n  %% lanka Z: planned\n  %% lanka B: blocked\n```";
        let a = doc(
            json!([
                { "id": "N1", "type": "smartNode", "text": { "title": "Notifications" }, "state": "in-progress", "due": "2026-11-20", "owner": ann },
                { "id": "N2", "type": "smartNode" },
                { "id": "F1", "type": "file", "owner": "Bea", "file": { "fileName": "plan.pdf" } }
            ]),
            &[("N1", "Push to browsers"), ("N2", flow)],
        );
        let b = doc(
            json!([
                { "id": "N1", "type": "smartNode", "text": { "title": "Notifications" }, "state": "done", "due": "2026-11-20" },
                { "id": "N3", "type": "smartNode", "state": "not-planned" }
            ]),
            &[("N1", "Push to browsers"), ("N3", "Dark mode")],
        );
        let s = |v: &str| Some(v.to_string());
        let row =
            |k: &str, n: &str, key: &str, l: &str, f: Option<String>, t: Option<String>| (k.to_string(), n.to_string(), key.to_string(), l.to_string(), f, t);
        assert_eq!(
            diff(&a, &b),
            vec![
                row("state", "N1", "", "Notifications", s("in-progress"), s("done")),
                row("owner", "N1", "", "Notifications", s(ann), None),
                row("added", "N3", "", "Dark mode", None, None),
                row("removed", "N2", "1:A", "Search", None, None),
                row("removed", "N2", "1:Z", "Z", None, None),
                row("removed", "F1", "", "plan.pdf", None, None),
            ]
        );
    }

    #[test]
    fn a_start_date_change_is_logged_but_not_the_one_set_as_an_item_goes_in_progress() {
        let at = |state: &str, start: Option<&str>| {
            let mut b = json!({ "id": "N1", "type": "smartNode", "state": state });
            if let Some(s) = start {
                b["start"] = json!(s);
            }
            doc(json!([b]), &[("N1", "Search")])
        };
        let kinds = |a: &FolderDoc, b: &FolderDoc| diff(a, b).into_iter().map(|c| c.0).collect::<Vec<_>>();
        assert_eq!(kinds(&at("planned", None), &at("in-progress", Some("2026-11-02"))), vec!["state"]);
        assert_eq!(
            diff(&at("in-progress", Some("2026-11-02")), &at("in-progress", Some("2026-11-05"))),
            vec![(
                "start".to_string(),
                "N1".to_string(),
                String::new(),
                "Search".to_string(),
                Some("2026-11-02".to_string()),
                Some("2026-11-05".to_string())
            )]
        );
    }

    #[test]
    fn a_mark_is_no_change_not_on_an_item_and_not_on_what_has_nothing_else() {
        let flow = |line: &str| format!("```mermaid\nflowchart LR\n  A --> B\n  %% lanka A: planned{line}\n```");
        let make = |n1: &str, n2: &str| doc(json!([{ "id": "N1", "state": "planned" }, { "id": "N2" }]), &[("N1", n1), ("N2", n2)]);
        let a = make("Plan", &flow(""));
        let b = make("==Plan==", &format!("{}\n\n==Words==", flow(", mark pink")));
        assert!(diff(&a, &b).is_empty());
    }

    #[test]
    fn a_diff_logs_readable_changes_labels_as_one_change_and_a_blocker_each() {
        let at = |f: Value| {
            let mut n = json!({ "id": "N", "type": "smartNode" });
            for (k, v) in f.as_object().unwrap() {
                n[k] = v.clone();
            }
            doc(
                json!([
                    { "id": "E", "type": "smartNode", "text": { "title": "Checkout" }, "state": "planned" },
                    { "id": "L", "type": "smartNode", "text": { "title": "Login" }, "state": "done" },
                    n
                ]),
                &[("E", "x"), ("L", "y"), ("N", "Pay")],
            )
        };
        let a = at(json!({ "state": "planned", "priority": "medium", "estimate": 3, "labels": ["api"], "blockedBy": ["L"] }));
        let b = at(json!({ "state": "planned", "priority": "high", "estimate": 5, "labels": ["api", "ui"], "parent": "E", "blockedBy": ["Gone"] }));
        let out = track_diff(&a, &b, &|x, y| x == y, &|r, _| (r == "Gone").then(|| "Old task".to_string()));
        let rows: Vec<(&str, Option<&str>, Option<&str>)> = out.iter().map(|c| (c.kind, c.from.as_deref(), c.to.as_deref())).collect();
        assert_eq!(
            rows,
            vec![
                ("priority", Some("medium"), Some("high")),
                ("estimate", Some("3"), Some("5")),
                ("labels", Some("api"), Some("api, ui")),
                ("parent", None, Some("Checkout")),
                ("blocker", None, Some("Old task")),
                ("blocker", Some("Login"), None),
            ]
        );
        use super::super::changes::track_change_text as words;
        assert_eq!(words("priority", Some("medium"), Some("high")), "priority Medium → High");
        assert_eq!(words("labels", Some("api, old"), Some("api, ui")), "labels +ui −old");
        assert_eq!(words("parent", None, Some("Checkout")), "parent none → Checkout");
        assert_eq!(words("blocker", Some("Login"), None), "no longer blocked by Login");
        assert_eq!(words("blocker", None, Some("Login")), "blocked by Login");
    }

    #[test]
    fn a_milestone_change_is_logged_by_name_without_case() {
        let at = |m: &[&str]| {
            doc(
                json!([{ "id": "N", "type": "smartNode", "state": "planned", "milestones": m }]),
                &[("N", "Pay")],
            )
        };
        let rows = |a: &[&str], b: &[&str]| diff(&at(a), &at(b)).into_iter().map(|c| (c.0, c.4, c.5)).collect::<Vec<_>>();
        let s = |v: &str| Some(v.to_string());
        assert_eq!(rows(&[], &["Sprint 14"]), vec![("milestone".to_string(), None, s("Sprint 14"))]);
        assert_eq!(
            rows(&["Sprint 14", "1.2"], &["Sprint 15", "1.2"]),
            vec![("milestone".to_string(), s("Sprint 14, 1.2"), s("Sprint 15, 1.2"))]
        );
        assert!(rows(&["Sprint 14"], &["sprint 14"]).is_empty());
        assert_eq!(
            super::super::changes::track_change_text("milestone", None, Some("Sprint 14")),
            "milestone none → Sprint 14"
        );
        assert_eq!(
            super::super::changes::track_change_text("milestone", Some("Sprint 14, 1.2"), Some("Sprint 15, 1.2")),
            "milestone Sprint 14 → Sprint 15"
        );
    }

    #[test]
    fn a_files_change_is_logged_as_the_paths_added_and_removed() {
        let at = |files: &[&str]| {
            doc(
                json!([{ "id": "N", "type": "smartNode", "state": "planned", "files": files }]),
                &[("N", "Cart")],
            )
        };
        let out = diff(&at(&["src/cart.ts", "src/old.ts"]), &at(&["src/cart.ts", "docs/Board guide.md"]));
        assert_eq!(out.len(), 1);
        assert_eq!(
            (out[0].0.as_str(), out[0].4.as_deref(), out[0].5.as_deref()),
            ("files", Some("src/cart.ts\nsrc/old.ts"), Some("src/cart.ts\ndocs/Board guide.md"))
        );
        assert_eq!(
            super::super::changes::track_change_text("files", out[0].4.as_deref(), out[0].5.as_deref()),
            "files +docs/Board guide.md −src/old.ts"
        );
        assert_eq!(
            super::super::changes::track_change_text("files", None, Some("src/a, b.ts")),
            "files +src/a, b.ts"
        );
        let none = doc(json!([{ "id": "N", "type": "smartNode", "state": "planned" }]), &[("N", "Cart")]);
        assert_eq!(diff(&none, &at(&["src/"]))[0].0, "files");
        assert_eq!(diff(&none, &at(&["src/"]))[0].5.as_deref(), Some("src/"));
        assert!(diff(&at(&["src/"]), &at(&["src/"])).is_empty());
    }

    #[test]
    fn diffs_name_what_changed() {
        let a = doc(
            json!([{ "id": "N", "state": "planned", "labels": ["a"] }, { "id": "G", "state": "done" }]),
            &[("N", "x"), ("G", "g")],
        );
        let b = doc(
            json!([{ "id": "N", "state": "in-progress", "start": "2026-01-01", "labels": ["b"], "blockedBy": ["G"] }]),
            &[("N", "x")],
        );
        let c = track_diff(&a, &b, &|_, _| false, &|_, _| None);
        let kinds: Vec<&str> = c.iter().map(|c| c.kind).collect();
        assert_eq!(kinds, vec!["state", "labels", "blocker", "removed"]);
        assert_eq!(c[2].to.as_deref(), Some("G"));
    }
}
