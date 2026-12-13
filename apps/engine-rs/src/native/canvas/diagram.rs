//! Flowcharts (core `diagrams/diagram.ts`): the parser, and of the model only what the indexes read: each shape's id
//! and label in Mermaid's order, then each subgraph's. Lenses and tracking key shapes by these.

/// JavaScript's `\s`.
fn ws(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

fn id_char(c: char) -> bool {
    c.is_alphabetic() || c.is_numeric() || c == '_'
}

fn word_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

fn trim(s: &[char]) -> &[char] {
    let a = s.iter().position(|c| !ws(*c)).unwrap_or(s.len());
    let b = s.iter().rposition(|c| !ws(*c)).map_or(a, |i| i + 1);
    &s[a..b.max(a)]
}

fn starts(s: &[char], at: usize, p: &str) -> bool {
    let p: Vec<char> = p.chars().collect();
    s.len() >= at + p.len() && s[at..at + p.len()] == p[..]
}

fn find(s: &[char], from: usize, p: &str) -> Option<usize> {
    (from..s.len()).find(|&i| starts(s, i, p))
}

fn text(s: &[char]) -> String {
    s.iter().collect()
}

// --- Lines ---

#[derive(Clone)]
struct Shape {
    label: String,
}

#[derive(Clone)]
struct Ref {
    id: String,
    start: usize,
    end: usize,
    shape: Option<Shape>,
}

#[derive(Clone)]
struct Link {
    start: usize,
    end: usize,
    id: Option<String>,
    label: Option<String>,
}

#[derive(Clone)]
struct Statement {
    refs: Vec<Ref>,
    links: Vec<Link>,
    groups: Vec<Vec<Ref>>,
}

#[derive(Clone)]
enum Line {
    Other,
    Header,
    Subgraph {
        id: Option<String>,
        title: Option<String>,
        key: String,
    },
    End,
    Stmt {
        indent: String,
        body: Vec<char>,
        trailing: String,
        stmt: Statement,
    },
}

const OPENERS: [(&str, &[&str]); 12] = [
    ("(((", &[")))"]),
    ("((", &["))"]),
    ("([", &["])"]),
    ("[[", &["]]"]),
    ("[(", &[")]"]),
    ("{{", &["}}"]),
    ("[/", &["/]", "\\]"]),
    ("[\\", &["\\]", "/]"]),
    (">", &["]"]),
    ("[", &["]"]),
    ("(", &[")"]),
    ("{", &["}"]),
];

fn strip_quotes(s: &str) -> String {
    let s = s.strip_prefix('"').unwrap_or(s);
    s.strip_suffix('"').unwrap_or(s).to_string()
}

/// `parseExpanded`: `@{ shape: cloud, label: "Internet" }`.
fn parse_expanded(s: &[char], at: usize) -> Option<(Shape, usize)> {
    if !starts(s, at, "@{") {
        return None;
    }
    let mut i = at + 2;
    let mut quote = false;
    let mut parts: Vec<String> = vec![];
    let mut cur = String::new();
    while i < s.len() {
        let ch = s[i];
        if ch == '"' {
            quote = !quote;
        }
        if !quote && ch == '}' {
            break;
        }
        if !quote && ch == ',' {
            parts.push(text(trim(&cur.chars().collect::<Vec<_>>())));
            cur.clear();
        } else {
            cur.push(ch);
        }
        i += 1;
    }
    if i >= s.len() {
        return None;
    }
    let last = text(trim(&cur.chars().collect::<Vec<_>>()));
    if !last.is_empty() {
        parts.push(last);
    }
    let mut label = None;
    for part in parts {
        let key_len = part.chars().take_while(|c| word_char(*c) || *c == '-').count();
        if key_len == 0 {
            return None;
        }
        let key: String = part.chars().take(key_len).collect();
        let rest: String = part.chars().skip(key_len).collect();
        let rest = rest.trim_start_matches(ws).strip_prefix(':')?.trim_start_matches(ws);
        if rest.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
            return None;
        }
        if key == "label" {
            label = Some(strip_quotes(rest));
        }
    }
    Some((
        Shape {
            label: label.unwrap_or_default(),
        },
        i + 1,
    ))
}

/// `parseShape`.
fn parse_shape(s: &[char], at: usize) -> Option<(Shape, usize)> {
    if let Some(e) = parse_expanded(s, at) {
        return Some(e);
    }
    for (open, closes) in OPENERS {
        if !starts(s, at, open) {
            continue;
        }
        let i = at + open.chars().count();
        if s.get(i) == Some(&'"') {
            let q = (i + 1..s.len()).find(|&k| s[k] == '"')?;
            let label = text(&s[i + 1..q]);
            let close = closes.iter().find(|c| starts(s, q + 1, c))?;
            return Some((Shape { label }, q + 1 + close.chars().count()));
        }
        let (best, close) = closes.iter().filter_map(|c| find(s, i, c).map(|k| (k, *c))).min_by_key(|(k, _)| *k)?;
        let label = &s[i..best];
        if open.chars().count() == 1 && label.iter().any(|c| "[](){}\"".contains(*c)) {
            return None;
        }
        return Some((Shape { label: text(label) }, best + close.chars().count()));
    }
    None
}

/// `parseRef`: an id, its shape, its `:::class`.
fn parse_ref(s: &[char], at: usize) -> Option<(Ref, usize)> {
    let n = s[at..].iter().take_while(|c| id_char(**c)).count();
    if n == 0 {
        return None;
    }
    let shape = parse_shape(s, at + n);
    let mut end = shape.as_ref().map_or(at + n, |(_, e)| *e);
    if starts(s, end, ":::") {
        let k = s[end + 3..].iter().take_while(|c| word_char(**c) || **c == '-').count();
        if k > 0 {
            end += 3 + k;
        }
    }
    Some((
        Ref {
            id: text(&s[at..at + n]),
            start: at,
            end,
            shape: shape.map(|(t, _)| t),
        },
        end,
    ))
}

fn run_of(s: &[char], at: usize, c: char) -> usize {
    s[at.min(s.len())..].iter().take_while(|x| **x == c).count()
}

/// `INLINE_LINK`'s end token at `at`: its length.
fn inline_end(s: &[char], at: usize) -> Option<usize> {
    let d = run_of(s, at, '-');
    if d >= 2 && s.get(at + d) == Some(&'>') {
        return Some(d + 1);
    }
    if d >= 3 {
        return Some(d);
    }
    let e = run_of(s, at, '=');
    if e >= 2 && s.get(at + e) == Some(&'>') {
        return Some(e + 1);
    }
    if e >= 3 {
        return Some(e);
    }
    if s.get(at) == Some(&'.') {
        let d = run_of(s, at + 1, '-');
        if d >= 1 && s.get(at + 1 + d) == Some(&'>') {
            return Some(d + 2);
        }
        if d >= 1 {
            return Some(d + 1);
        }
    }
    None
}

/// `INLINE_LINK`: `-- text -->`, `-. text .->`, `== text ==>`; its length and text.
fn inline_link(s: &[char], at: usize) -> Option<(usize, String)> {
    let mut i = at;
    if s.get(i) == Some(&'<') {
        i += 1;
    }
    if !(starts(s, i, "--") || starts(s, i, "==") || starts(s, i, "-.")) {
        return None;
    }
    i += 2;
    while i < s.len() && ws(s[i]) {
        i += 1;
    }
    let first = *s.get(i)?;
    if "|>-=.".contains(first) || ws(first) {
        return None;
    }
    let mut e = i + 1;
    loop {
        let mut k = e;
        while k < s.len() && ws(s[k]) {
            k += 1;
        }
        if let Some(n) = inline_end(s, k) {
            return Some((k + n - at, text(trim(&s[i..e]))));
        }
        if e >= s.len() || s[e] == '|' || s[e] == '>' {
            return None;
        }
        e += 1;
    }
}

/// `PLAIN_LINK`: its length.
fn plain_link(s: &[char], at: usize) -> Option<usize> {
    let main = |i: usize| -> Option<usize> {
        let d = run_of(s, i, '-');
        if d >= 2 {
            return Some(d);
        }
        let e = run_of(s, i, '=');
        if e >= 2 {
            return Some(e);
        }
        if s.get(i) == Some(&'-') {
            let dots = run_of(s, i + 1, '.');
            if dots >= 1 && s.get(i + 1 + dots) == Some(&'-') {
                return Some(dots + 2);
            }
        }
        let t = run_of(s, i, '~');
        (t >= 3).then_some(t)
    };
    let with = s.get(at).is_some_and(|c| "<ox".contains(*c)).then(|| main(at + 1).map(|n| n + 1)).flatten();
    let n = with.or_else(|| main(at))?;
    Some(n + usize::from(s.get(at + n).is_some_and(|c| ">ox".contains(*c))))
}

/// `parseLink`.
fn parse_link(s: &[char], at: usize) -> Option<(Link, usize)> {
    let n = s[at..].iter().take_while(|c| id_char(**c)).count();
    let named = n > 0 && s.get(at + n) == Some(&'@') && {
        let a = s.get(at + n + 1);
        let b = s.get(at + n + 2);
        a.is_some_and(|c| "-=~.".contains(*c)) || (a.is_some_and(|c| "<ox".contains(*c)) && b.is_some_and(|c| "-=~.".contains(*c)))
    };
    let from = if named { at + n + 1 } else { at };
    let id = named.then(|| text(&s[at..at + n]));
    if let Some((len, label)) = inline_link(s, from) {
        return Some((
            Link {
                start: at,
                end: from + len,
                id,
                label: Some(label),
            },
            from + len,
        ));
    }
    let mut end = from + plain_link(s, from)?;
    let mut k = end;
    while k < s.len() && ws(s[k]) {
        k += 1;
    }
    let mut label = None;
    if s.get(k) == Some(&'|')
        && let Some(close) = (k + 1..s.len()).find(|&j| s[j] == '|')
    {
        label = Some(text(trim(&s[k + 1..close])));
        end = close + 1;
    }
    Some((Link { start: at, end, id, label }, end))
}

/// `parseStatement`.
fn parse_statement(body: &[char]) -> Option<Statement> {
    let mut i = 0;
    let skip = |i: &mut usize| {
        while *i < body.len() && ws(body[*i]) {
            *i += 1;
        }
    };
    let group = |i: &mut usize| -> Option<Vec<Ref>> {
        let mut g = vec![];
        loop {
            let (r, end) = parse_ref(body, *i)?;
            g.push(r);
            *i = end;
            let mut j = *i;
            while j < body.len() && ws(body[j]) {
                j += 1;
            }
            if body.get(j) != Some(&'&') {
                return Some(g);
            }
            *i = j + 1;
            skip(i);
        }
    };
    let mut groups = vec![group(&mut i)?];
    let mut links = vec![];
    loop {
        skip(&mut i);
        if i >= body.len() {
            break;
        }
        let (l, end) = parse_link(body, i)?;
        links.push(l);
        i = end;
        skip(&mut i);
        groups.push(group(&mut i)?);
    }
    Some(Statement {
        refs: groups.iter().flatten().cloned().collect(),
        links,
        groups,
    })
}

/// `HEADER`: `graph`/`flowchart(-elk)`, a direction, `;`.
fn is_header(t: &[char]) -> bool {
    let tail_ok = |r: &[char]| {
        let r = trim(r);
        r.is_empty() || r == [';']
    };
    for kw in ["flowchart-elk", "flowchart", "graph"] {
        if !starts(t, 0, kw) {
            continue;
        }
        let rest = &t[kw.chars().count()..];
        if rest.first().is_some_and(|c| ws(*c)) {
            let r = &rest[rest.iter().position(|c| !ws(*c)).unwrap_or(rest.len())..];
            if ["TB", "TD", "BT", "RL", "LR"].iter().any(|d| starts(r, 0, d)) && tail_ok(&r[2..]) {
                return true;
            }
        }
        if tail_ok(rest) {
            return true;
        }
    }
    false
}

fn is_opaque(t: &[char]) -> bool {
    if starts(t, 0, "%%") {
        return true;
    }
    for kw in ["classDef", "class", "style", "linkStyle", "click", "direction"] {
        if starts(t, 0, kw) && t.get(kw.len()).is_some_and(|c| ws(*c)) {
            return true;
        }
    }
    if starts(t, 0, "accTitle") && t[8..].iter().find(|c| !ws(**c)) == Some(&':') {
        return true;
    }
    starts(t, 0, "accDescr") && !t.get(8).is_some_and(|c| word_char(*c))
}

/// `subgraphName`: `UI["Title"]`, `UI [Title]` or `UI`; a bare title with spaces or quotes has no id.
fn subgraph_name(rest: &[char]) -> (Option<String>, Option<String>) {
    let t = trim(rest);
    if t.is_empty() {
        return (None, None);
    }
    let n = t.iter().take_while(|c| id_char(**c)).count();
    let after = if n > 0 { trim(&t[n..]) } else { t };
    if n > 0 && (after.is_empty() || after[0] == '[') {
        let id = text(&t[..n]);
        let title = (after.first() == Some(&'[') && after.last() == Some(&']'))
            .then(|| {
                let inner = trim(&after[1..after.len() - 1]);
                let inner = inner.strip_prefix(&['"']).unwrap_or(inner);
                let inner = inner.strip_suffix(&['"']).unwrap_or(inner);
                text(inner)
            })
            .filter(|t| !t.is_empty());
        return (Some(id.clone()), Some(title.unwrap_or(id)));
    }
    let s = text(t);
    let title = if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') {
        s[1..s.len() - 1].to_string()
    } else {
        s
    };
    (None, Some(title))
}

/// `parseLine`.
fn parse_line(line: &str) -> Option<Line> {
    let chars: Vec<char> = line.chars().collect();
    let t = trim(&chars);
    if t.is_empty() {
        return Some(Line::Other);
    }
    if is_header(t) {
        return Some(Line::Header);
    }
    if is_opaque(t) {
        return Some(Line::Other);
    }
    if starts(t, 0, "subgraph") {
        let rest = &t[8..];
        let inner = if rest.is_empty() || rest == [';'] {
            Some(&rest[..0])
        } else if ws(rest[0]) {
            let r = rest.strip_suffix(&[';']).unwrap_or(rest);
            Some(trim(r))
        } else {
            None
        };
        if let Some(inner) = inner {
            let (id, title) = subgraph_name(inner);
            return Some(Line::Subgraph { id, title, key: String::new() });
        }
    }
    if starts(t, 0, "end") && t[3..].strip_suffix(&[';']).unwrap_or(&t[3..]).iter().all(|c| ws(*c)) {
        return Some(Line::End);
    }
    let indent_len = chars.iter().take_while(|c| ws(**c)).count();
    let rest = &chars[indent_len..];
    let mut b = rest.len();
    while b > 0 && ws(rest[b - 1]) {
        b -= 1;
    }
    if b > 0 && rest[b - 1] == ';' {
        b -= 1;
        while b > 0 && ws(rest[b - 1]) {
            b -= 1;
        }
    }
    let body = rest[..b].to_vec();
    let stmt = parse_statement(&body)?;
    Some(Line::Stmt {
        indent: text(&chars[..indent_len]),
        trailing: text(&rest[b..]),
        body,
        stmt,
    })
}

/// A quote or `@{` still open at the end.
fn unclosed(s: &[char]) -> bool {
    let mut quote = false;
    let mut depth = 0;
    let mut i = 0;
    while i < s.len() {
        let c = s[i];
        if c == '"' {
            quote = !quote;
        } else if !quote && c == '@' && s.get(i + 1) == Some(&'{') {
            depth += 1;
            i += 1;
        } else if !quote && c == '}' && depth > 0 {
            depth -= 1;
        }
        i += 1;
    }
    quote || depth > 0
}

/// `splitStatements`: `A-->B; B-->C`, each with the line's indent.
fn split_statements(s: &[char]) -> Vec<String> {
    let mut cuts = vec![];
    let mut quote = false;
    let mut depth = 0;
    for (i, &c) in s.iter().enumerate() {
        if c == '"' {
            quote = !quote;
        } else if quote {
            continue;
        } else if "[({".contains(c) {
            depth += 1;
        } else if "])}".contains(c) && depth > 0 {
            depth -= 1;
        } else if c == ';' && depth == 0 && !trim(&s[i + 1..]).is_empty() {
            cuts.push(i);
        }
    }
    if cuts.is_empty() {
        return vec![text(s)];
    }
    let indent = text(&s[..s.iter().take_while(|c| ws(**c)).count()]);
    let mut out = vec![text(&s[..cuts[0]])];
    for (k, &c) in cuts.iter().enumerate() {
        let end = cuts.get(k + 1).copied().unwrap_or(s.len());
        out.push(format!("{indent}{}", text(trim(&s[c + 1..end]))));
    }
    out
}

/// `logicalLines`: one statement each (front matter lines flagged).
fn logical_lines(code: &str) -> Vec<(String, bool)> {
    let raw: Vec<&str> = code.split('\n').collect();
    let t = |s: &str| crate::native::text::js_trim(s).to_string();
    let mut out = vec![];
    let mut i = 0;
    let mut first = 0;
    while first < raw.len() && t(raw[first]).is_empty() {
        first += 1;
    }
    if first < raw.len() && t(raw[first]) == "---" {
        let mut close = first + 1;
        while close < raw.len() && t(raw[close]) != "---" {
            close += 1;
        }
        if close < raw.len() {
            for line in &raw[..=close] {
                out.push((line.to_string(), true));
            }
            i = close + 1;
        }
    }
    while i < raw.len() {
        let mut line = raw[i].to_string();
        let tt = t(&line);
        if tt.starts_with("%%") {
            out.push((line, false));
            i += 1;
            continue;
        }
        if tt.starts_with("accDescr") && tt[8..].trim_start_matches(ws).starts_with('{') {
            while !raw[i].contains('}') && i + 1 < raw.len() {
                i += 1;
                line = format!("{line}\n{}", raw[i]);
            }
            out.push((line, false));
            i += 1;
            continue;
        }
        while unclosed(&line.chars().collect::<Vec<_>>()) && i + 1 < raw.len() {
            i += 1;
            line = format!("{line}\n{}", raw[i]);
        }
        for piece in split_statements(&line.chars().collect::<Vec<_>>()) {
            out.push((piece, false));
        }
        i += 1;
    }
    out
}

/// `parse`: the lines, or none when it isn't a flowchart Lanka can draw.
fn parse(code: &str) -> Option<(Vec<Line>, Vec<String>)> {
    let mut lines = vec![];
    let mut open = 0usize;
    let mut subgraphs = vec![];
    let mut header = false;
    let mut groups = 0;
    for (l, front) in logical_lines(code) {
        let mut line = if front { Line::Other } else { parse_line(&l)? };
        match &mut line {
            Line::Stmt { .. } | Line::Subgraph { .. } | Line::End if !header => return None,
            Line::Header if header => return None,
            Line::Header => header = true,
            Line::End => open = open.checked_sub(1)?,
            Line::Subgraph { id, key, .. } => {
                *key = id.clone().unwrap_or_else(|| format!("subGraph{groups}"));
                groups += 1;
                open += 1;
                if let Some(id) = id {
                    subgraphs.push(id.clone());
                }
            }
            _ => {}
        }
        lines.push(line);
    }
    (header && open == 0).then_some((lines, subgraphs))
}

fn compound(st: &Statement) -> bool {
    st.links.len() > 1 || st.groups.iter().any(|g| g.len() > 1)
}

/// `splitChains`: one arrow per line, in Mermaid's edge order; a shape stays at its first appearance.
fn split_chains(lines: &[Line], code_lines: &[String]) -> String {
    let mut out = vec![];
    for (l, raw) in lines.iter().zip(code_lines) {
        let Line::Stmt {
            indent, body, trailing, stmt, ..
        } = l
        else {
            out.push(raw.clone());
            continue;
        };
        if !compound(stmt) {
            out.push(raw.clone());
            continue;
        }
        let mut shown = std::collections::HashSet::new();
        let mut ref_text = |r: &Ref| {
            if r.shape.is_none() || shown.contains(&r.id) {
                return r.id.clone();
            }
            shown.insert(r.id.clone());
            text(&body[r.start..r.end])
        };
        if stmt.links.is_empty() {
            for r in &stmt.groups[0] {
                out.push(format!("{indent}{}{trailing}", ref_text(r)));
            }
        }
        for (k, link) in stmt.links.iter().enumerate() {
            let arrow = text(&body[link.start..link.end]);
            for a in &stmt.groups[k] {
                for b in &stmt.groups[k + 1] {
                    let (ta, tb) = (ref_text(a), ref_text(b));
                    out.push(format!("{indent}{ta} {arrow} {tb}{trailing}"));
                }
            }
        }
    }
    out.join("\n")
}

/// `trackShapes`: a flowchart's shapes, then its subgraphs, as (id, label); none when it isn't one Lanka draws.
pub fn shapes(code: &str) -> Option<Vec<(String, String)>> {
    let (mut lines, mut subgraphs) = parse(code)?;
    if lines.iter().any(|l| matches!(l, Line::Stmt { stmt, .. } if compound(stmt))) {
        let raw: Vec<String> = logical_lines(code).into_iter().map(|(l, _)| l).collect();
        let (l2, s2) = parse(&split_chains(&lines, &raw))?;
        lines = l2;
        subgraphs = s2;
    }
    let edge_ids: std::collections::HashSet<String> = lines
        .iter()
        .flat_map(|l| match l {
            Line::Stmt { stmt, .. } => stmt.links.iter().filter_map(|k| k.id.clone()).collect(),
            _ => vec![],
        })
        .collect();
    let mut order: Vec<String> = vec![];
    let mut labels: std::collections::HashMap<String, String> = Default::default();
    for l in &lines {
        let Line::Stmt { stmt, .. } = l else { continue };
        for r in &stmt.refs {
            if edge_ids.contains(&r.id) {
                continue;
            }
            if !order.contains(&r.id) && !subgraphs.contains(&r.id) {
                order.push(r.id.clone());
            }
            if let Some(s) = &r.shape {
                labels.insert(r.id.clone(), if s.label.is_empty() { r.id.clone() } else { s.label.clone() });
            }
        }
    }
    let mut out: Vec<(String, String)> = order
        .into_iter()
        .map(|id| {
            let label = labels.get(&id).cloned().unwrap_or_else(|| id.clone());
            (id, label)
        })
        .collect();
    for l in &lines {
        if let Line::Subgraph { title, key, .. } = l {
            out.push((key.clone(), title.clone().unwrap_or_else(|| key.clone())));
        }
    }
    Some(out)
}

/// A flowchart's shapes, subgraphs and arrows (from, to).
pub type Structure = (Vec<String>, Vec<String>, Vec<(String, String)>);

/// A flowchart's structure as `diagramModel` has it: its shapes, its subgraphs and its arrows (from, to), chains split.
pub fn structure(code: &str) -> Option<Structure> {
    let mut lines = parse(code)?.0;
    if lines.iter().any(|l| matches!(l, Line::Stmt { stmt, .. } if compound(stmt))) {
        let raw: Vec<String> = logical_lines(code).into_iter().map(|(l, _)| l).collect();
        lines = parse(&split_chains(&lines, &raw))?.0;
    }
    let shapes: Vec<String> = shapes(code)?.into_iter().map(|(id, _)| id).collect();
    let groups: Vec<String> = lines
        .iter()
        .filter_map(|l| if let Line::Subgraph { key, .. } = l { Some(key.clone()) } else { None })
        .collect();
    let nodes: Vec<String> = shapes.into_iter().filter(|s| !groups.contains(s)).collect();
    let mut edges = vec![];
    for l in &lines {
        let Line::Stmt { stmt, .. } = l else { continue };
        for k in 0..stmt.links.len() {
            for a in &stmt.groups[k] {
                for b in stmt.groups.get(k + 1).into_iter().flatten() {
                    edges.push((a.id.clone(), b.id.clone()));
                }
            }
        }
    }
    Some((nodes, groups, edges))
}

/// An arrow of a flowchart (`DiagramEdge`): its number in Mermaid's order, ends and label.
#[derive(Debug, Clone, PartialEq)]
pub struct Edge {
    pub index: usize,
    pub from: String,
    pub to: String,
    pub label: Option<String>,
}

/// `unquote`: a label in quotes without them.
fn unquote(s: &str) -> String {
    if s.len() >= 2 && s.starts_with('"') && s.ends_with('"') && !s.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        s[1..s.len() - 1].to_string()
    } else {
        s.to_string()
    }
}

/// `diagramModel(...).edges` of a flowchart: chains split, one per arrow in Mermaid's order; none when it isn't one Lanka draws.
pub fn edges(code: &str) -> Option<Vec<Edge>> {
    let mut lines = parse(code)?.0;
    if lines.iter().any(|l| matches!(l, Line::Stmt { stmt, .. } if compound(stmt))) {
        let raw: Vec<String> = logical_lines(code).into_iter().map(|(l, _)| l).collect();
        lines = parse(&split_chains(&lines, &raw))?.0;
    }
    let mut out: Vec<Edge> = vec![];
    for l in &lines {
        let Line::Stmt { stmt, .. } = l else { continue };
        for (k, link) in stmt.links.iter().enumerate() {
            for a in &stmt.groups[k] {
                for b in &stmt.groups[k + 1] {
                    out.push(Edge {
                        index: out.len(),
                        from: a.id.clone(),
                        to: b.id.clone(),
                        label: link.label.as_deref().map(unquote),
                    });
                }
            }
        }
    }
    Some(out)
}

/// `isFlowchart` (`drawnDiagram`): its first line after front matter and comments is `flowchart` or `graph`.
pub fn is_flowchart(code: &str) -> bool {
    let lines: Vec<&str> = code.split('\n').collect();
    let t = |s: &str| crate::native::text::js_trim(s).to_string();
    let mut i = 0;
    while i < lines.len() && t(lines[i]).is_empty() {
        i += 1;
    }
    if i < lines.len() && t(lines[i]) == "---" {
        i += 1;
        while i < lines.len() && t(lines[i]) != "---" {
            i += 1;
        }
        i += 1;
    }
    while i < lines.len() {
        let l = t(lines[i]);
        i += 1;
        if l.is_empty() || l.starts_with("%%") {
            continue;
        }
        let lower = l.to_lowercase();
        return ["flowchart", "graph"]
            .iter()
            .any(|k| lower.starts_with(k) && !lower[k.len()..].chars().next().is_some_and(word_char));
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(code: &str) -> Vec<(String, String)> {
        shapes(code).expect("a flowchart")
    }

    #[test]
    fn shapes_and_subgraphs_with_labels() {
        let code = "flowchart LR\n  A[Login page] --> B(\"Pay (card)\") & C{Ok?}\n  B -- yes --> D@{ shape: cloud, label: \"Internet\" }\n  subgraph UI [\"The UI\"]\n    E\n  end\n  subgraph \"Loose one\"\n  F; G-.->H\n  end";
        let got = ids(code);
        let want: Vec<(&str, &str)> = vec![
            ("A", "Login page"),
            ("B", "Pay (card)"),
            ("C", "Ok?"),
            ("D", "Internet"),
            ("E", "E"),
            ("F", "F"),
            ("G", "G"),
            ("H", "H"),
            ("UI", "The UI"),
            ("subGraph1", "Loose one"),
        ];
        assert_eq!(got.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect::<Vec<_>>(), want);
        // Core's answers: chains split in Mermaid's order, the last shape's label wins
        assert_eq!(ids("flowchart LR\n  A & B --> C[c] & D\n  C --> A[first?]")[0], ("A".into(), "first?".into()));
        assert_eq!(
            ids("flowchart TD\n  subgraph\n    A\n  end\n  subgraph X [\"\"]\n  B\n  end")[2..],
            [("subGraph0".into(), "subGraph0".into()), ("X".into(), "X".into())]
        );
    }

    #[test]
    fn not_flowcharts() {
        assert!(shapes("sequenceDiagram\n A->>B: hi").is_none());
        assert!(shapes("flowchart TD\n subgraph X\n A").is_none());
        assert!(is_flowchart("%% c\nGraph TD"));
        assert!(!is_flowchart("graphs"));
    }
}
