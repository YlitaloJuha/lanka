//! What `packages/core/src/git/` knows: the host kinds and their words, where items live on each host's web pages, repo
//! paths and links into a repo (`git-hosts.ts`, `repo-refs.ts`), and the texts of write-back (`git-write.ts`).

use regex::Regex;
use serde_json::{Value, json};
use std::sync::OnceLock;
use url::Url;

pub const GITHUB_WEB: &str = "https://github.com";

/// A linked repository as links see it.
#[derive(Debug, Clone, PartialEq)]
pub struct Spec {
    pub kind: String,
    pub web_base: String,
    pub path: String,
}

/// Gitea and Forgejo share one API and one set of pages.
pub fn family(kind: &str) -> &'static str {
    match kind {
        "forgejo" | "gitea" => "forgejo",
        "gitlab" => "gitlab",
        "git" => "git",
        _ => "github",
    }
}

pub fn words(kind: &str, name: Option<&str>) -> Value {
    let mut w = match family(kind) {
        "forgejo" => {
            json!({ "host": kind_label(kind), "request": "pull request", "requests": "pull requests", "requestShort": "PR", "requestMark": "#", "ci": "Actions", "ciRun": "run", "releases": "Releases", "token": "access token" })
        }
        "gitlab" => {
            json!({ "host": "GitLab", "request": "merge request", "requests": "merge requests", "requestShort": "MR", "requestMark": "!", "ci": "Pipelines", "ciRun": "pipeline", "releases": "Releases", "token": "project access token" })
        }
        "git" => {
            json!({ "host": "Git", "request": "pull request", "requests": "pull requests", "requestShort": "PR", "requestMark": "#", "ci": "CI", "ciRun": "run", "releases": "Tags", "token": "deploy key" })
        }
        _ => {
            json!({ "host": "GitHub", "request": "pull request", "requests": "pull requests", "requestShort": "PR", "requestMark": "#", "ci": "Actions", "ciRun": "run", "releases": "Releases", "token": "fine-grained token" })
        }
    };
    if let Some(n) = name.filter(|n| !n.is_empty()) {
        w["host"] = json!(n);
    }
    w
}

pub fn kind_label(kind: &str) -> &'static str {
    match kind {
        "forgejo" => "Forgejo",
        "gitea" => "Gitea",
        "gitlab" => "GitLab",
        "git" => "Plain Git",
        _ => "GitHub",
    }
}

pub fn github_host() -> Value {
    json!({ "kind": "github", "name": "GitHub", "webBase": GITHUB_WEB })
}

// --- Where items live ---

type Route = (&'static str, &'static [&'static str], bool);

fn routes(kind: &str) -> &'static [Route] {
    match family(kind) {
        "github" => &[
            ("pull", &["pull"], false),
            ("issue", &["issues"], false),
            ("commit", &["commit"], false),
            ("run", &["actions", "runs"], false),
            ("release", &["releases", "tag"], true),
        ],
        "forgejo" => &[
            ("pull", &["pulls"], false),
            ("issue", &["issues"], false),
            ("commit", &["commit"], false),
            ("run", &["actions", "runs"], false),
            ("release", &["releases", "tag"], true),
        ],
        "gitlab" => &[
            ("pull", &["-", "merge_requests"], false),
            ("issue", &["-", "issues"], false),
            ("commit", &["-", "commit"], false),
            ("run", &["-", "pipelines"], false),
            ("release", &["-", "releases"], true),
        ],
        _ => &[],
    }
}

pub fn route_of(kind: &str, rest: &[String]) -> Option<(String, String)> {
    for (k, at, tail) in routes(kind) {
        if rest.len() <= at.len() || at.iter().enumerate().any(|(i, s)| rest[i] != *s) {
            continue;
        }
        let id = if *tail { rest[at.len()..].join("/") } else { rest[at.len()].clone() };
        return if id.is_empty() { None } else { Some((k.to_string(), id)) };
    }
    None
}

/// `encodeURIComponent`.
pub fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn repo_web_url(s: &Spec) -> String {
    format!("{}/{}", s.web_base, s.path)
}

pub fn item_url(s: &Spec, kind: &str, id: &str) -> Option<String> {
    let (_, at, _) = routes(&s.kind).iter().find(|r| r.0 == kind)?;
    let id = if kind == "release" { enc(id) } else { id.to_string() };
    Some(format!("{}/{}/{}", repo_web_url(s), at.join("/"), id))
}

pub fn normalise_web_base(input: &str) -> Option<String> {
    let u = Url::parse(js_trim(input)).ok()?;
    if (u.scheme() != "https" && u.scheme() != "http") || !u.username().is_empty() || u.password().is_some() || u.query().is_some() || u.fragment().is_some() {
        return None;
    }
    let host = u.host_str()?.to_lowercase();
    let host = match u.port() {
        Some(p) => format!("{host}:{p}"),
        None => host,
    };
    Some(format!("{}://{}{}", u.scheme(), host, u.path().trim_end_matches('/')))
}

fn js_trim(s: &str) -> &str {
    crate::native::text::js_trim(s)
}

fn re(cell: &'static OnceLock<Regex>, p: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(p).expect("a pattern"))
}

pub fn clean_repo_path(kind: &str, path: &str) -> Option<String> {
    let t = js_trim(path).trim_matches('/');
    let t = if t.len() >= 4 && t.is_char_boundary(t.len() - 4) && t[t.len() - 4..].eq_ignore_ascii_case(".git") {
        &t[..t.len() - 4]
    } else {
        t
    };
    let parts: Vec<&str> = t.split('/').collect();
    if parts.iter().any(|s| *s == "." || *s == "..") {
        return None;
    }
    static GH0: OnceLock<Regex> = OnceLock::new();
    static GH1: OnceLock<Regex> = OnceLock::new();
    static FJ: OnceLock<Regex> = OnceLock::new();
    static SEG: OnceLock<Regex> = OnceLock::new();
    let seg = |s: &str| re(&SEG, "^[A-Za-z0-9._-]{1,255}$").is_match(s);
    let ok = match family(kind) {
        "github" => parts.len() == 2 && re(&GH0, "^[A-Za-z0-9-]{1,39}$").is_match(parts[0]) && re(&GH1, "^[A-Za-z0-9._-]{1,100}$").is_match(parts[1]),
        "forgejo" => parts.len() == 2 && parts.iter().all(|s| re(&FJ, "^[A-Za-z0-9._-]{1,100}$").is_match(s)),
        "gitlab" => parts.len() >= 2 && parts.len() <= 21 && parts.iter().all(|s| seg(s)),
        _ => !parts.is_empty() && parts.iter().all(|s| seg(s)),
    };
    ok.then(|| parts.join("/"))
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 3 <= b.len()
            && let Ok(v) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("x"), 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

pub fn path_segments(pathname: &str) -> Vec<String> {
    pathname.split('/').filter(|p| !p.is_empty()).map(decode).collect()
}

fn on_host(u: &Url, spec: &Spec) -> bool {
    if u.scheme() != "https" && u.scheme() != "http" {
        return false;
    }
    let Ok(base) = Url::parse(&spec.web_base) else { return false };
    let host = u.host_str().unwrap_or("").to_lowercase();
    let want = base.host_str().unwrap_or("").to_lowercase();
    let same = host == want || (spec.kind == "github" && want == "github.com" && host == "www.github.com");
    same && u.port() == base.port()
}

// --- Refs ---

#[derive(Debug, Clone, PartialEq)]
pub struct Ref {
    pub kind: String,
    pub id: String,
    pub key: String,
}

fn is_sha(s: &str) -> bool {
    (7..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn is_number(s: &str) -> bool {
    (1..=10).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()) && !s.starts_with('0')
}

pub fn parse_ref_key(key: &str) -> Option<Ref> {
    let i = key.find(':')?;
    let kind = &key[..i];
    let id = &key[i + 1..];
    if i < 1 || id.is_empty() || id.encode_utf16().count() > 200 {
        return None;
    }
    let make = |id: &str| Ref {
        kind: kind.into(),
        id: id.into(),
        key: format!("{kind}:{id}"),
    };
    match kind {
        "pull" | "issue" | "run" if is_number(id) => Some(Ref {
            kind: kind.into(),
            id: id.into(),
            key: key.into(),
        }),
        "commit" if is_sha(id) => Some(make(&id.to_lowercase())),
        "release" if !id.chars().any(char::is_whitespace) => Some(Ref {
            kind: kind.into(),
            id: id.into(),
            key: key.into(),
        }),
        _ => None,
    }
}

pub fn parse_ref(url: &str, spec: &Spec) -> Option<Ref> {
    let u = Url::parse(url).ok()?;
    if !on_host(&u, spec) {
        return None;
    }
    let parts = path_segments(u.path());
    let base = path_segments(Url::parse(&spec.web_base).ok()?.path());
    let repo: Vec<&str> = spec.path.split('/').collect();
    let at = |i: usize| parts.get(base.len() + i).cloned().unwrap_or_default();
    if base
        .iter()
        .enumerate()
        .any(|(i, s)| parts.get(i).map(|p| p.to_lowercase()) != Some(s.to_lowercase()))
    {
        return None;
    }
    let last = repo.len() - 1;
    for (i, s) in repo.iter().enumerate() {
        let got = at(i);
        let got = if i == last && got.len() >= 4 && got.is_char_boundary(got.len() - 4) && got[got.len() - 4..].eq_ignore_ascii_case(".git") {
            got[..got.len() - 4].to_string()
        } else {
            got
        };
        if got.to_lowercase() != s.to_lowercase() {
            return None;
        }
    }
    let rest: Vec<String> = parts.get(base.len() + repo.len()..).map(<[String]>::to_vec).unwrap_or_default();
    let (kind, id) = route_of(&spec.kind, &rest)?;
    parse_ref_key(&format!("{kind}:{id}"))
}

fn drop_trail(s: &str) -> &str {
    s.trim_end_matches(['.', ',', ';', ':', '!', '?'])
}

pub fn find_refs(text: &str, spec: &Spec) -> Vec<Ref> {
    let Ok(base) = Url::parse(&spec.web_base) else { return vec![] };
    let host = base.host_str().unwrap_or("");
    let name = if spec.kind == "github" && host == "github.com" {
        "(?:www\\.)?github\\.com".to_string()
    } else {
        regex::escape(host)
    };
    let port = base.port().map(|p| format!(":{p}")).unwrap_or_default();
    let Ok(found) = Regex::new(&format!("(?i)https?://{name}{port}/[^\\s<>()\\[\\]{{}}\"'`]+")) else {
        return vec![];
    };
    let mut out: Vec<Ref> = vec![];
    for m in found.find_iter(text) {
        if let Some(r) = parse_ref(drop_trail(m.as_str()), spec)
            && !out.iter().any(|o| o.key == r.key)
        {
            out.push(r);
        }
    }
    out
}

/// Links to Lanka notes in a text: `(canvasId, nodeId)`, at most 50.
pub fn find_note_links(text: &str) -> Vec<(String, String)> {
    static NOTE: OnceLock<Regex> = OnceLock::new();
    let r = re(&NOTE, "https?://[^\\s<>()\\[\\]{}\"'`]+?/c/([0-9A-Za-z-]{8,80})\\?node=([0-9A-Za-z-]{1,80})");
    let mut out: Vec<(String, String)> = vec![];
    for c in r.captures_iter(text) {
        let k = (c[1].to_string(), c[2].to_string());
        if !out.contains(&k) {
            out.push(k);
        }
    }
    out.truncate(50);
    out
}

pub fn same_ref(a: &Ref, b: &Ref) -> bool {
    if a.kind != b.kind {
        return false;
    }
    if a.kind == "commit" {
        a.id.starts_with(&b.id) || b.id.starts_with(&a.id)
    } else {
        a.id == b.id
    }
}

pub fn ref_url(spec: &Spec, kind: &str, id: &str) -> String {
    item_url(spec, kind, id).unwrap_or_default()
}

/// `branchNoteMark`.
pub fn branch_note_mark(branch: &str) -> Option<String> {
    static R: OnceLock<Regex> = OnceLock::new();
    let r = re(&R, "(?i)(?:^|[-_/])lk-([0-9a-f]{8,36})$");
    r.captures(js_trim(branch)).map(|c| c[1].to_lowercase())
}

// --- Pages for new things ---

pub fn new_issue_url(s: &Spec, title: &str, body: &str) -> Option<String> {
    let (at, t, b) = match family(&s.kind) {
        "github" | "forgejo" => ("issues/new", "title", "body"),
        "gitlab" => ("-/issues/new", "issue[title]", "issue[description]"),
        _ => return None,
    };
    let body: String = if body.encode_utf16().count() > 4000 {
        let cut: Vec<u16> = body.encode_utf16().take(4000).collect();
        format!("{}…", String::from_utf16_lossy(&cut))
    } else {
        body.to_string()
    };
    let q = url::form_urlencoded::Serializer::new(String::new())
        .append_pair(t, title)
        .append_pair(b, &body)
        .finish();
    Some(format!("{}/{}?{}", repo_web_url(s), at, q))
}

pub fn file_url(s: &Spec, path: &str, branch: &str) -> Option<String> {
    let (blob, tree) = match family(&s.kind) {
        "github" => ("blob", "tree"),
        "forgejo" => ("src/branch", "src/branch"),
        "gitlab" => ("-/blob", "-/tree"),
        _ => return None,
    };
    let folder = path.ends_with('/');
    let parts: Vec<String> = branch
        .split('/')
        .chain(path.trim_end_matches('/').split('/'))
        .filter(|p| !p.is_empty())
        .map(enc)
        .collect();
    (!parts.is_empty()).then(|| format!("{}/{}/{}", repo_web_url(s), if folder { tree } else { blob }, parts.join("/")))
}

pub fn branch_url(s: &Spec, name: &str) -> Option<String> {
    let page = match family(&s.kind) {
        "github" => "tree",
        "forgejo" => "src/branch",
        "gitlab" => "-/tree",
        _ => return None,
    };
    Some(format!(
        "{}/{}/{}",
        repo_web_url(s),
        page,
        name.split('/').map(enc).collect::<Vec<_>>().join("/")
    ))
}

// --- Write-back texts ---

pub const WRITE_TITLE: usize = 256;
pub const WRITE_BODY: usize = 8000;
pub const WRITE_BRANCH: usize = 100;
pub const WRITE_EXCERPT: usize = 600;

fn slice16(s: &str, n: usize) -> String {
    crate::native::text::slice16(s, n)
}

pub fn branch_slug(text: &str, max: usize) -> String {
    use unicode_normalization::UnicodeNormalization;
    let folded: String = text.nfkd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect::<String>().to_lowercase();
    let mut slug = String::new();
    for c in folded.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            slug.push(c);
        } else if !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug = slug.trim_matches('-').to_string();
    if slug.len() <= max {
        return slug;
    }
    let cut = &slug[..max];
    match cut.rfind('-') {
        Some(i) => cut[..i].trim_end_matches('-').to_string(),
        None => cut.trim_end_matches('-').to_string(),
    }
}

pub fn item_branch_name(label: &str, node_id: &str) -> String {
    let mark: String = node_id.chars().take(8).collect();
    let mark = (mark.len() == 8 && mark.bytes().all(|b| b.is_ascii_hexdigit())).then(|| mark.to_lowercase());
    let slug = branch_slug(label, 40);
    let words = if slug.is_empty() { "item".to_string() } else { slug };
    match mark {
        Some(m) => format!("{words}-lk-{m}"),
        None => words,
    }
}

pub fn clean_branch_name(input: &str) -> Option<String> {
    static OK: OnceLock<Regex> = OnceLock::new();
    static BAD: OnceLock<Regex> = OnceLock::new();
    let name = js_trim(input);
    if name.is_empty() || name.encode_utf16().count() > WRITE_BRANCH || !re(&OK, "^[A-Za-z0-9._/-]+$").is_match(name) {
        return None;
    }
    let bad = re(&BAD, r"(^|/)\.|\.\.|//|^/|/$|\.lock$|\.$|^-|^@$");
    if bad.is_match(name) || name.split('/').any(|p| p.ends_with(".lock")) {
        return None;
    }
    Some(name.to_string())
}

pub fn switch_line(name: &str, on_host: bool) -> String {
    if on_host {
        format!("git fetch origin && git switch {name}")
    } else {
        format!("git switch -c {name}")
    }
}

pub fn excerpt_of(text: &str, max: usize) -> String {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let units: Vec<u16> = t.encode_utf16().collect();
    if units.len() <= max {
        return t;
    }
    let cut = String::from_utf16_lossy(&units[..max]);
    let last = cut.rfind(' ').map(|b| cut[..b].encode_utf16().count());
    let at = match last {
        Some(i) if (i as f64) > max as f64 * 0.6 => i,
        _ => max,
    };
    format!("{}…", String::from_utf16_lossy(&units[..at]).trim_end())
}

pub fn issue_draft(label: &str, note: &str, canvas: &str, excerpt: &str, note_url: &str, shape: bool) -> (String, String) {
    let squeezed = label.split_whitespace().collect::<Vec<_>>().join(" ");
    let title = slice16(if squeezed.is_empty() { "Untitled" } else { &squeezed }, WRITE_TITLE);
    let where_ = if shape {
        format!("“{label}” in [{}]({note_url})", if note.is_empty() { "a note" } else { note })
    } else {
        format!("[{}]({note_url})", if note.is_empty() { &title } else { note })
    };
    let from = format!("From Lanka: {where_} on {}", if canvas.is_empty() { "a canvas" } else { canvas });
    let body = if excerpt.is_empty() {
        from
    } else {
        format!("{}\n\n{from}", excerpt_of(excerpt, WRITE_EXCERPT))
    };
    (title, slice16(&body, WRITE_BODY))
}

pub fn issue_line(url: &str) -> String {
    format!("Issue: {url}")
}

pub fn firstline(s: &str) -> String {
    slice16(js_trim(s.split('\n').next().unwrap_or("")), 300)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gh() -> Spec {
        Spec {
            kind: "github".into(),
            web_base: GITHUB_WEB.into(),
            path: "ann/demo".into(),
        }
    }

    #[test]
    fn refs_are_found_in_links_to_the_repo_only() {
        let t = "See https://github.com/ann/demo/pull/12, https://github.com/ann/demo/commit/A7662C0. And https://github.com/x/y/pull/3 or https://github.com/ann/demo/releases/tag/v1.0%2Fa";
        let keys: Vec<String> = find_refs(t, &gh()).into_iter().map(|r| r.key).collect();
        assert_eq!(keys, vec!["pull:12", "commit:a7662c0", "release:v1.0/a"]);
        assert_eq!(parse_ref_key("pull:0"), None);
    }

    fn spec(kind: &str, web_base: &str, path: &str) -> Spec {
        Spec {
            kind: kind.into(),
            web_base: web_base.into(),
            path: path.into(),
        }
    }

    fn key(url: &str, s: &Spec) -> Option<String> {
        parse_ref(url, s).map(|r| r.key)
    }

    #[test]
    fn a_ref_is_read_from_the_linked_repos_pages_and_nothing_else() {
        let r = spec("github", GITHUB_WEB, "Ann/Demo");
        assert_eq!(
            parse_ref("https://github.com/ann/demo/pull/12", &r),
            Some(Ref {
                kind: "pull".into(),
                id: "12".into(),
                key: "pull:12".into()
            })
        );
        assert_eq!(key("https://github.com/ann/demo/pull/12/files?diff=split#r1", &r).as_deref(), Some("pull:12"));
        assert_eq!(key("https://www.github.com/ANN/DEMO/issues/7", &r).as_deref(), Some("issue:7"));
        assert_eq!(key("https://github.com/ann/demo/commit/A7662C0D", &r).as_deref(), Some("commit:a7662c0d"));
        assert_eq!(key("https://github.com/ann/demo/actions/runs/103/job/9", &r).as_deref(), Some("run:103"));
        assert_eq!(key("https://github.com/ann/demo/releases/tag/v0.1.0", &r).as_deref(), Some("release:v0.1.0"));
        assert_eq!(key("https://github.com/ann/demo/releases/tag/web%2Fv2", &r).as_deref(), Some("release:web/v2"));
        for url in [
            "https://github.com/ann/other/pull/12",
            "https://github.com/bea/demo/pull/12",
            "https://gitlab.com/ann/demo/pull/12",
            "https://github.com.evil.test/ann/demo/pull/12",
            "https://github.com:8443/ann/demo/pull/12",
            "ftp://github.com/ann/demo/pull/12",
            "https://github.com/ann/demo",
            "https://github.com/ann/demo/pulls",
            "https://github.com/ann/demo/pull/0",
            "https://github.com/ann/demo/pull/x",
            "https://github.com/ann/demo/commit/zzzzzzz",
            "https://github.com/ann/demo/commit/abc12",
            "https://github.com/ann/demo/blob/main/README.md",
            "not a url",
        ] {
            assert_eq!(parse_ref(url, &r), None, "{url}");
        }
        assert_eq!(
            key("https://github.com/ann/demo.git/commit/abcdef0", &spec("github", GITHUB_WEB, "ann/demo")).as_deref(),
            Some("commit:abcdef0")
        );
    }

    #[test]
    fn each_host_kind_reads_its_own_addresses() {
        let forgejo = spec("forgejo", "https://git.example.lan", "team/lanka");
        let subpath = spec("forgejo", "https://example.lan/git", "team/lanka");
        let gitlab = spec("gitlab", "https://gitlab.example.lan:8443", "product/web/lanka");
        let plain = spec("git", "https://git.example.lan", "lanka");
        for (s, url, want) in [
            (&forgejo, "https://git.example.lan/team/lanka/pulls/12", "pull:12"),
            (&forgejo, "https://git.example.lan/Team/Lanka/issues/5", "issue:5"),
            (&forgejo, "https://git.example.lan/team/lanka/commit/a7662c0d", "commit:a7662c0d"),
            (&forgejo, "https://git.example.lan/team/lanka/actions/runs/7", "run:7"),
            (&forgejo, "https://git.example.lan/team/lanka/releases/tag/v1.0", "release:v1.0"),
            (&subpath, "https://example.lan/git/team/lanka/pulls/3/files", "pull:3"),
            (&gitlab, "https://gitlab.example.lan:8443/product/web/lanka/-/merge_requests/44", "pull:44"),
            (&gitlab, "https://gitlab.example.lan:8443/product/web/lanka/-/issues/9#note_1", "issue:9"),
            (&gitlab, "http://gitlab.example.lan:8443/product/web/lanka/-/commit/A7662C0", "commit:a7662c0"),
            (&gitlab, "https://gitlab.example.lan:8443/product/web/lanka/-/pipelines/1001", "run:1001"),
            (&gitlab, "https://gitlab.example.lan:8443/product/web/lanka/-/releases/v2.0", "release:v2.0"),
        ] {
            assert_eq!(key(url, s).as_deref(), Some(want), "{url}");
        }
        for (s, url) in [
            (&forgejo, "https://github.com/team/lanka/pull/12"),
            (&forgejo, "https://git.example.lan/team/lanka/pull/12"),
            (&forgejo, "https://git.example.lan:3000/team/lanka/pulls/12"),
            (&forgejo, "https://other.example.lan/team/lanka/pulls/12"),
            (&forgejo, "https://git.example.lan/team/other/pulls/12"),
            (&subpath, "https://example.lan/team/lanka/pulls/3"),
            (&gitlab, "https://gitlab.example.lan/product/web/lanka/-/merge_requests/44"),
            (&gitlab, "https://gitlab.example.lan:8443/product/lanka/-/merge_requests/44"),
            (&gitlab, "https://gitlab.example.lan:8443/product/web/lanka/merge_requests/44"),
            (&gitlab, "https://gitlab.example.lan:8443/product/web/lanka/-/tree/main"),
            (&plain, "https://git.example.lan/lanka/commit/a7662c0d"),
        ] {
            assert_eq!(parse_ref(url, s), None, "{url}");
        }
        assert_eq!(ref_url(&plain, "commit", "a7662c0"), "");
        assert_eq!(
            ref_url(&gitlab, "pull", "44"),
            "https://gitlab.example.lan:8443/product/web/lanka/-/merge_requests/44"
        );
        assert_eq!(
            ref_url(&subpath, "release", "web/v2"),
            "https://example.lan/git/team/lanka/releases/tag/web%2Fv2"
        );
        assert_eq!(
            ref_url(&spec("github", GITHUB_WEB, "ann/demo"), "run", "5"),
            "https://github.com/ann/demo/actions/runs/5"
        );
        for s in [&forgejo, &subpath, &gitlab, &spec("github", GITHUB_WEB, "ann/demo")] {
            for (kind, id) in [("pull", "12"), ("issue", "5"), ("commit", "a7662c0d"), ("run", "7"), ("release", "web/v2")] {
                assert_eq!(key(&ref_url(s, kind, id), s), Some(format!("{kind}:{id}")), "{} {kind}", s.kind);
            }
        }
    }

    #[test]
    fn refs_in_a_text_are_found_once_without_trailing_punctuation_and_note_links_in_a_description() {
        let r = spec("github", GITHUB_WEB, "Ann/Demo");
        let text = "See https://github.com/ann/demo/pull/12, and (https://github.com/ann/demo/pull/12).\nFixed in https://github.com/ann/demo/commit/a7662c0d. Not https://github.com/bea/demo/pull/1 or [x](https://github.com/ann/demo/actions/runs/5).";
        assert_eq!(
            find_refs(text, &r).into_iter().map(|r| r.key).collect::<Vec<_>>(),
            vec!["pull:12", "commit:a7662c0d", "run:5"]
        );
        let gitlab = spec("gitlab", "https://gitlab.example.lan:8443", "product/web/lanka");
        let text = "MR https://gitlab.example.lan:8443/product/web/lanka/-/merge_requests/44, see https://gitlab.example.lan:8443/product/web/lanka/-/pipelines/1001 (not https://github.com/product/web/pull/1)";
        assert_eq!(
            find_refs(text, &gitlab).into_iter().map(|r| r.key).collect::<Vec<_>>(),
            vec!["pull:44", "run:1001"]
        );
        assert_eq!(
            find_refs(
                "x https://example.com/a,https://github.com/ann/demo/pull/3",
                &spec("github", GITHUB_WEB, "ann/demo")
            )
            .into_iter()
            .map(|r| r.key)
            .collect::<Vec<_>>(),
            vec!["pull:3"]
        );
        let body = "Spec: https://lanka.lan/c/B2DD74BD-A2CC-4D4A-89B5-FF45C5B16A0E?node=EAD4C5F8-141B-4EE1-B773-A1DA82698AC8\n(also http://localhost:5173/c/C1C1C1C1?node=N1) and /c/NOPE?node=X";
        assert_eq!(
            find_note_links(body),
            vec![
                (
                    "B2DD74BD-A2CC-4D4A-89B5-FF45C5B16A0E".to_string(),
                    "EAD4C5F8-141B-4EE1-B773-A1DA82698AC8".to_string()
                ),
                ("C1C1C1C1".to_string(), "N1".to_string()),
            ]
        );
        let twice = "http://a.test/c/CANVAS001?node=N1 http://a.test/c/CANVAS002?node=N2 http://a.test/c/CANVAS001?node=N1";
        assert_eq!(find_note_links(twice).len(), 2);
        assert_eq!(find_note_links(twice)[0].0, "CANVAS001", "first seen stays first");
    }

    #[test]
    fn a_short_sha_names_the_same_commit_as_the_full_one() {
        let short = parse_ref_key("commit:a7662c0").unwrap();
        assert!(same_ref(&short, &parse_ref_key(&format!("commit:a7662c0{}", "1".repeat(33))).unwrap()));
        assert!(!same_ref(&short, &parse_ref_key("commit:b7662c0").unwrap()));
        assert!(!same_ref(&parse_ref_key("pull:1").unwrap(), &parse_ref_key("issue:1").unwrap()));
        assert_eq!(parse_ref_key("commit:ABCDEF0").unwrap().key, "commit:abcdef0");
        for bad in ["pull:", ":12", "pull:1x", "tree:main", "commit:xyz1234", "release:a b", "nothing"] {
            assert_eq!(parse_ref_key(bad), None, "{bad}");
        }
    }

    #[test]
    fn hosts_have_words_routes_and_pages() {
        let w = |k: &str| words(k, None);
        assert_eq!(
            (
                w("github")["host"].as_str(),
                w("github")["request"].as_str(),
                w("github")["requestMark"].as_str(),
                w("github")["ci"].as_str()
            ),
            (Some("GitHub"), Some("pull request"), Some("#"), Some("Actions"))
        );
        assert_eq!(
            (
                w("gitlab")["request"].as_str(),
                w("gitlab")["requestShort"].as_str(),
                w("gitlab")["requestMark"].as_str(),
                w("gitlab")["ci"].as_str()
            ),
            (Some("merge request"), Some("MR"), Some("!"), Some("Pipelines"))
        );
        assert_eq!(w("git")["releases"], "Tags");
        assert_eq!(words("forgejo", Some("Team Forgejo"))["host"], "Team Forgejo");
        assert_eq!(
            (
                w("gitea")["host"].as_str(),
                w("gitea")["request"].as_str(),
                kind_label("gitea"),
                kind_label("forgejo"),
                kind_label("gitlab")
            ),
            (Some("Gitea"), Some("pull request"), "Gitea", "Forgejo", "GitLab")
        );
        let seg = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(route_of("gitea", &seg(&["pulls", "3"])), Some(("pull".into(), "3".into())));
        assert_eq!(
            route_of("gitlab", &seg(&["-", "merge_requests", "7", "diffs"])),
            Some(("pull".into(), "7".into()))
        );
        assert_eq!(
            route_of("github", &seg(&["releases", "tag", "web", "v2"])),
            Some(("release".into(), "web/v2".into()))
        );
        assert_eq!(route_of("github", &seg(&["releases", "tag"])), None);
        assert_eq!(route_of("forgejo", &seg(&["pull", "1"])), None);
        assert_eq!(
            item_url(&spec("gitea", "https://g.lan", "a/b"), "issue", "4").as_deref(),
            Some("https://g.lan/a/b/issues/4")
        );
        assert_eq!(item_url(&spec("git", "https://g.lan", "x"), "commit", "abc1234"), None);
    }

    #[test]
    fn web_addresses_and_repo_paths_are_cleaned_per_host() {
        assert_eq!(
            normalise_web_base(" https://Git.Example.LAN/git/ ").as_deref(),
            Some("https://git.example.lan/git")
        );
        assert_eq!(normalise_web_base("http://gitlab.lan:8443").as_deref(), Some("http://gitlab.lan:8443"));
        for bad in [
            "ftp://git.lan",
            "https://user:pw@git.lan",
            "https://git.lan/?x=1",
            "https://git.lan/#a",
            "git.lan",
            "",
        ] {
            assert_eq!(normalise_web_base(bad), None, "{bad}");
        }
        let c = |k: &str, p: &str| clean_repo_path(k, p);
        assert_eq!(c("github", "/ann/demo.git/").as_deref(), Some("ann/demo"));
        assert_eq!(c("github", "group/sub/project"), None);
        assert_eq!(c("github", "ann_x/demo"), None);
        assert_eq!(c("gitlab", "group/sub/project").as_deref(), Some("group/sub/project"));
        assert_eq!(c("gitlab", "project"), None);
        assert_eq!(c("forgejo", "team/../lanka"), None);
        assert_eq!(c("git", "lanka").as_deref(), Some("lanka"));
        assert_eq!(c("gitea", "team/lanka.git").as_deref(), Some("team/lanka"));
        assert_eq!(c("gitea", "group/sub/project"), None);
    }

    #[test]
    fn branches_are_named_for_an_item_and_linked_on_each_host() {
        let node = "1A2B3C4D-5E6F-4A1B-8C9D-0E1F2A3B4C5D";
        assert_eq!(branch_slug("Login with SSO — Übersicht!", 40), "login-with-sso-ubersicht");
        assert_eq!(
            branch_slug("A very long title that goes on and on past forty characters", 40),
            "a-very-long-title-that-goes-on-and-on"
        );
        assert_eq!(item_branch_name("Login with SSO", node), "login-with-sso-lk-1a2b3c4d");
        assert_eq!(item_branch_name("…", node), "item-lk-1a2b3c4d");
        assert_eq!(branch_note_mark(&item_branch_name("Login", node)).as_deref(), Some("1a2b3c4d"));
        for ok in ["login-lk-1a2b3c4d", "feature/login", "v1.2_fix"] {
            assert_eq!(clean_branch_name(&format!(" {ok} ")).as_deref(), Some(ok));
        }
        for bad in [
            "",
            "../main",
            "a..b",
            "/a",
            "a/",
            "a//b",
            ".hidden",
            "a/.b",
            "x.lock",
            "x.lock/y",
            "end.",
            "-dash",
            "@",
            "has space",
            "a~b",
            "a^b",
            "a:b",
            "a?b",
            "a*b",
            "a[b",
            "a\\b",
            &"x".repeat(WRITE_BRANCH + 1),
        ] {
            assert_eq!(clean_branch_name(bad), None, "{bad}");
        }
        assert_eq!(switch_line("x", false), "git switch -c x");
        assert_eq!(switch_line("x", true), "git fetch origin && git switch x");
        assert_eq!(
            branch_url(&spec("github", GITHUB_WEB, "ann/demo"), "feature/login-lk-1a2b3c4d").as_deref(),
            Some("https://github.com/ann/demo/tree/feature/login-lk-1a2b3c4d")
        );
        assert_eq!(
            branch_url(&spec("gitlab", "https://lab.lan", "a/b"), "x").as_deref(),
            Some("https://lab.lan/a/b/-/tree/x")
        );
        assert_eq!(
            branch_url(&spec("forgejo", "https://git.lan", "a/b"), "x").as_deref(),
            Some("https://git.lan/a/b/src/branch/x")
        );
        assert_eq!(branch_url(&spec("git", "https://g.lan", "x"), "x"), None);
    }

    #[test]
    fn an_issue_is_drafted_from_the_item_and_filled_into_each_hosts_new_issue_page() {
        let note_url = format!("https://lanka.lan/c/C1?node={}", "1A2B3C4D");
        assert_eq!(
            issue_draft("Login  with\nSSO", "Login with SSO", "Spec", "People sign in.", &note_url, false),
            (
                "Login with SSO".to_string(),
                format!("People sign in.\n\nFrom Lanka: [Login with SSO]({note_url}) on Spec")
            )
        );
        assert_eq!(
            issue_draft("Index", "Search", "Spec", "", &note_url, true).1,
            format!("From Lanka: “Index” in [Search]({note_url}) on Spec")
        );
        assert_eq!(issue_draft(&"x".repeat(300), "", "", "", &note_url, false).0.len(), WRITE_TITLE);
        let long = excerpt_of(&"word ".repeat(300), WRITE_EXCERPT);
        assert!(long.encode_utf16().count() <= WRITE_EXCERPT + 1 && long.ends_with("word…"));
        assert_eq!(excerpt_of("  short\n\ntext ", WRITE_EXCERPT), "short text");
        assert_eq!(
            issue_line("https://github.com/ann/demo/issues/13"),
            "Issue: https://github.com/ann/demo/issues/13"
        );
        let (title, body) = ("Login & SSO", "Line one\nFrom Lanka");
        assert_eq!(
            new_issue_url(&spec("github", GITHUB_WEB, "ann/demo"), title, body).as_deref(),
            Some("https://github.com/ann/demo/issues/new?title=Login+%26+SSO&body=Line+one%0AFrom+Lanka")
        );
        assert_eq!(
            new_issue_url(&spec("gitlab", "https://lab.lan", "team/sub/app"), title, body).as_deref(),
            Some("https://lab.lan/team/sub/app/-/issues/new?issue%5Btitle%5D=Login+%26+SSO&issue%5Bdescription%5D=Line+one%0AFrom+Lanka")
        );
        assert!(
            new_issue_url(&spec("forgejo", "https://git.lan/git", "a/b"), title, body)
                .unwrap()
                .starts_with("https://git.lan/git/a/b/issues/new?title=")
        );
        assert_eq!(new_issue_url(&spec("git", "https://g.lan", "x"), title, body), None);
        let big = new_issue_url(&spec("github", GITHUB_WEB, "a/b"), "t", &"b".repeat(9000)).unwrap();
        let got = Url::parse(&big).unwrap().query_pairs().find(|(k, _)| k == "body").unwrap().1.to_string();
        assert_eq!(got.encode_utf16().count(), 4001);
    }

    #[test]
    fn branches_and_paths() {
        assert_eq!(item_branch_name("Login SSO!", "1a2b3c4d-0000"), "login-sso-lk-1a2b3c4d");
        assert_eq!(item_branch_name("", "N2"), "item");
        assert_eq!(clean_branch_name("a..b"), None);
        assert_eq!(clean_branch_name(" feature/x "), Some("feature/x".into()));
        assert_eq!(clean_repo_path("github", "/ann/demo.git/"), Some("ann/demo".into()));
        assert_eq!(clean_repo_path("github", "x"), None);
        assert_eq!(branch_note_mark("login-lk-1A2B3C4D"), Some("1a2b3c4d".into()));
        assert_eq!(branch_note_mark("feature/lk-0123abcd"), Some("0123abcd".into()));
        assert_eq!(branch_note_mark("lk-0123abcd"), Some("0123abcd".into()));
        assert_eq!(
            (branch_note_mark("blk-0123abcd"), branch_note_mark("lk-0123"), branch_note_mark("main")),
            (None, None, None)
        );
        assert_eq!(normalise_web_base("https://Git.Example.test/x/"), Some("https://git.example.test/x".into()));
        assert_eq!(enc("a b/é"), "a%20b%2F%C3%A9");
    }
}
