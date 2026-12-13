//! Icon search by plain words (`media/icon-search.ts`): each icon's name words, its pack's aliases ("user" → account) and
//! categories, everyday synonyms, plurals, word starts and one-letter typos. Icons matching every word come first, the
//! team's packs before the bundled ones, then by score. An empty search gives the common icons.

use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

pub struct IconIndex {
    pub prefix: String,
    pub title: String,
    pub team: bool,
    entries: Vec<IconEntry>,
    /// Every name and alias word, for typos.
    vocab: HashSet<String>,
}

struct IconEntry {
    name: String,
    words: Vec<String>,
    aliases: Vec<String>,
    /// Whole alias names: an alias equal to the search counts like the name.
    alias_names: Vec<String>,
    cats: Vec<String>,
    /// `-name-`, for synonyms that are whole word runs ("credit-card").
    joined: String,
}

fn split(s: &str) -> Vec<String> {
    s.to_lowercase()
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

/// Insertion-ordered set of words.
fn push_new(v: &mut Vec<String>, w: String) {
    if !v.contains(&w) {
        v.push(w);
    }
}

/// `indexPack`: `aliases` as (alias, parent) in the pack's order, `categories` as (category, members).
pub fn index_pack(prefix: &str, title: &str, team: bool, names: &[String], aliases: &[(String, String)], categories: &[(String, Vec<String>)]) -> IconIndex {
    let known: HashSet<&str> = names.iter().map(String::as_str).collect();
    let parent_of: HashMap<&str, &str> = aliases.iter().map(|(a, p)| (a.as_str(), p.as_str())).collect();
    let mut alias_words: HashMap<String, Vec<String>> = HashMap::new();
    let mut alias_names: HashMap<String, Vec<String>> = HashMap::new();
    for (alias, parent) in aliases {
        let mut p = parent.as_str();
        let mut hops = 0;
        while !known.contains(p)
            && let Some(next) = parent_of.get(p)
            && hops < 4
        {
            p = next;
            hops += 1;
        }
        if !known.contains(p) {
            continue;
        }
        let set = alias_words.entry(p.to_string()).or_default();
        for w in split(alias) {
            push_new(set, w);
        }
        alias_names.entry(p.to_string()).or_default().push(alias.clone());
    }
    let mut cat_words: HashMap<&str, Vec<String>> = HashMap::new();
    for (cat, members) in categories {
        for m in members {
            let set = cat_words.entry(m.as_str()).or_default();
            for w in split(cat) {
                push_new(set, w);
            }
        }
    }
    let mut vocab = HashSet::new();
    let entries = names
        .iter()
        .map(|name| {
            let words = split(name);
            let al: Vec<String> = alias_words.get(name).into_iter().flatten().filter(|w| !words.contains(w)).cloned().collect();
            for w in words.iter().chain(&al) {
                vocab.insert(w.clone());
            }
            IconEntry {
                name: name.clone(),
                aliases: al,
                alias_names: alias_names.get(name).cloned().unwrap_or_default(),
                cats: cat_words.get(name.as_str()).cloned().unwrap_or_default(),
                joined: format!("-{name}-"),
                words,
            }
        })
        .collect();
    IconIndex {
        prefix: prefix.into(),
        title: title.into(),
        team,
        entries,
        vocab,
    }
}

// --- Words people type, and the name words the packs use for them ---

const STOP: [&str; 14] = [
    "a", "an", "the", "of", "for", "and", "or", "with", "icon", "icons", "logo", "logos", "symbol", "picture",
];

const SYNONYMS: &[(&str, &[&str])] = &[
    ("user", &["account", "person"]),
    ("person", &["account", "user"]),
    ("people", &["account-group", "account-multiple", "user-multiple", "group"]),
    ("team", &["account-group", "user-multiple", "group"]),
    ("group", &["account-group", "user-multiple"]),
    ("customer", &["account", "user", "person"]),
    ("client", &["account", "monitor", "laptop", "cellphone"]),
    ("admin", &["account-tie", "shield-account", "user-admin"]),
    ("backend", &["server", "api", "database"]),
    ("frontend", &["web", "browser", "monitor", "application-web"]),
    ("website", &["web", "web-box", "earth", "application-web"]),
    ("browser", &["web", "google-chrome", "firefox", "application-web"]),
    ("app", &["application", "cellphone", "apps"]),
    ("mobile", &["cellphone", "tablet"]),
    ("smartphone", &["cellphone"]),
    ("phone", &["cellphone", "phone"]),
    ("iphone", &["cellphone", "apple"]),
    ("call", &["phone"]),
    ("computer", &["monitor", "desktop-classic", "laptop"]),
    ("desktop", &["monitor", "desktop-classic", "desktop-mac"]),
    ("pc", &["monitor", "desktop-classic"]),
    ("db", &["database"]),
    ("storage", &["database", "harddisk", "bucket", "folder"]),
    ("disk", &["harddisk"]),
    ("drive", &["harddisk", "google-drive"]),
    ("bucket", &["bucket", "aws-s3"]),
    ("queue", &["tray-full", "message-queue", "aws-sqs", "rabbitmq"]),
    ("pubsub", &["google-cloud", "broadcast", "message-queue"]),
    ("event", &["lightning-bolt", "broadcast", "calendar-star"]),
    ("stream", &["waves", "broadcast", "kafka"]),
    ("scheduler", &["calendar-clock", "clock", "timer"]),
    ("schedule", &["calendar-clock", "clock"]),
    ("cron", &["calendar-clock", "timer", "clock"]),
    ("job", &["briefcase", "cog", "timer"]),
    ("worker", &["cog", "engine", "hammer-wrench"]),
    ("stopwatch", &["timer"]),
    ("time", &["clock", "timer"]),
    ("date", &["calendar"]),
    ("mail", &["email"]),
    ("sms", &["message-text", "cellphone-message"]),
    ("text", &["message-text", "text"]),
    ("chat", &["message", "chat", "forum"]),
    ("notification", &["bell"]),
    ("alert", &["bell", "alert"]),
    ("padlock", &["lock"]),
    ("secure", &["lock", "shield"]),
    ("security", &["lock", "shield", "security"]),
    ("https", &["lock", "certificate"]),
    ("ssl", &["lock", "certificate"]),
    ("tls", &["lock", "certificate"]),
    ("auth", &["login", "key", "account-key", "lock"]),
    ("authentication", &["login", "key", "account-key"]),
    ("signin", &["login"]),
    ("password", &["key", "form-textbox-password", "password"]),
    ("secret", &["key", "safe", "secrets-manager"]),
    ("magnifier", &["magnify"]),
    ("find", &["magnify"]),
    ("search", &["magnify", "search"]),
    ("settings", &["cog"]),
    ("config", &["cog", "tune"]),
    ("configuration", &["cog", "tune"]),
    ("preferences", &["cog", "tune"]),
    ("gear", &["cog"]),
    ("world", &["earth", "web"]),
    ("global", &["earth", "web"]),
    ("globe", &["earth", "web"]),
    ("internet", &["web", "earth"]),
    ("money", &["cash", "currency-usd", "currency-eur", "wallet"]),
    ("payment", &["credit-card", "cash", "contactless-payment", "wallet"]),
    ("pay", &["credit-card", "cash", "wallet"]),
    ("price", &["tag", "currency-usd", "cash"]),
    ("card", &["credit-card"]),
    ("invoice", &["receipt", "invoice", "file-document"]),
    ("bill", &["receipt", "invoice"]),
    ("billing", &["receipt", "invoice", "credit-card"]),
    ("shop", &["store", "cart", "shopping"]),
    ("shopping", &["cart", "shopping", "store"]),
    ("checkout", &["cart", "cash-register", "credit-card"]),
    ("basket", &["basket", "cart"]),
    ("order", &["cart", "receipt", "clipboard-list"]),
    ("delivery", &["truck", "package-variant", "truck-delivery"]),
    ("shipping", &["truck", "package-variant", "truck-delivery"]),
    ("parcel", &["package-variant"]),
    ("inventory", &["warehouse", "package-variant"]),
    ("building", &["office-building", "domain"]),
    ("office", &["office-building", "domain"]),
    ("company", &["office-building", "domain", "enterprise"]),
    ("processor", &["cpu", "chip"]),
    ("ram", &["memory"]),
    ("network", &["lan", "network", "router"]),
    ("router", &["router", "router-network"]),
    ("code", &["code-braces", "code-tags", "xml"]),
    ("developer", &["code-braces", "code-tags"]),
    ("terminal", &["console", "terminal"]),
    ("cli", &["console", "terminal"]),
    ("shell", &["console", "terminal"]),
    ("repo", &["git", "source-repository", "github-icon"]),
    ("repository", &["git", "source-repository", "github-icon"]),
    ("version", &["git", "source-branch", "history"]),
    ("ci", &["pipe", "source-merge", "rocket-launch", "github-actions"]),
    ("pipeline", &["pipe", "source-merge", "flow"]),
    ("deploy", &["rocket-launch", "cloud-upload"]),
    ("release", &["rocket-launch", "tag"]),
    ("build", &["hammer-wrench", "hammer"]),
    ("issue", &["bug", "alert-circle"]),
    ("test", &["test-tube", "flask"]),
    ("help", &["help-circle", "lifebuoy"]),
    ("faq", &["help-circle", "frequently-asked-questions"]),
    ("support", &["lifebuoy", "face-agent", "help-circle"]),
    ("question", &["help-circle"]),
    ("more", &["dots-vertical", "dots-horizontal"]),
    ("kebab", &["dots-vertical"]),
    ("menu", &["menu", "dots-vertical"]),
    ("visible", &["eye"]),
    ("view", &["eye"]),
    ("show", &["eye"]),
    ("hidden", &["eye-off"]),
    ("hide", &["eye-off"]),
    ("favourite", &["heart", "star"]),
    ("favorite", &["heart", "star"]),
    ("like", &["thumb-up", "heart"]),
    ("colour", &["color", "palette"]),
    ("location", &["map-marker"]),
    ("address", &["map-marker", "home"]),
    ("place", &["map-marker"]),
    ("gps", &["map-marker", "crosshairs-gps"]),
    ("idea", &["lightbulb"]),
    ("ai", &["robot", "brain", "openai", "anthropic"]),
    ("llm", &["robot", "brain", "openai", "anthropic"]),
    ("gpt", &["openai", "robot"]),
    ("chatgpt", &["openai", "robot"]),
    ("model", &["brain", "robot"]),
    ("agent", &["robot", "face-agent"]),
    ("assistant", &["robot", "face-agent"]),
    ("bot", &["robot"]),
    ("function", &["lambda", "function", "aws-lambda", "google-cloud-functions"]),
    ("serverless", &["lambda", "aws-lambda", "google-cloud-functions"]),
    ("container", &["docker", "docker-icon", "container", "package"]),
    ("cluster", &["kubernetes", "server-network"]),
    ("vm", &["server", "virtual-machine"]),
    ("log", &["text-box", "file-document", "math-log"]),
    ("metric", &["chart-line", "chart-bar", "monitor-dashboard"]),
    ("monitoring", &["monitor-dashboard", "chart-line", "heart-pulse"]),
    ("analytics", &["chart-bar", "chart-line", "google-analytics"]),
    ("stats", &["chart-bar"]),
    ("statistics", &["chart-bar"]),
    ("dashboard", &["view-dashboard", "monitor-dashboard"]),
    ("report", &["file-chart", "chart-box"]),
    ("document", &["file-document"]),
    ("doc", &["file-document"]),
    ("docs", &["file-document"]),
    ("spreadsheet", &["file-excel", "table", "spreadsheet"]),
    ("excel", &["microsoft-excel", "file-excel"]),
    ("pdf", &["file-pdf-box"]),
    ("backup", &["backup-restore", "cloud-upload"]),
    ("cache", &["cached", "flash", "memory", "redis"]),
    ("balancer", &["load-balancer", "scale-balance"]),
    ("gateway", &["gateway", "api", "router"]),
    ("firewall", &["wall-fire", "firewall", "shield"]),
    ("plugin", &["puzzle", "toy-brick", "extension"]),
    ("extension", &["puzzle", "extension"]),
    ("addon", &["puzzle"]),
    ("integration", &["puzzle", "connection", "webhook"]),
    ("webhook", &["webhook"]),
    ("link", &["link", "link-variant"]),
    ("share", &["share-variant", "share"]),
    ("trash", &["delete"]),
    ("bin", &["delete"]),
    ("remove", &["delete", "minus"]),
    ("edit", &["pencil"]),
    ("pen", &["pencil"]),
    ("note", &["note-text", "notebook"]),
    ("star", &["star"]),
    ("sparkle", &["shimmer", "star-four-points", "auto-fix"]),
    ("magic", &["auto-fix", "magic-staff"]),
    ("power", &["power", "lightning-bolt"]),
    ("energy", &["lightning-bolt", "flash"]),
    ("car", &["car"]),
    ("plane", &["airplane"]),
    ("flight", &["airplane"]),
    ("ship", &["ferry", "ship-wheel"]),
    ("boat", &["ferry"]),
    ("bike", &["bicycle"]),
    ("weather", &["weather-sunny", "weather-cloudy"]),
    ("video", &["video"]),
    ("camera", &["camera"]),
    ("microphone", &["microphone"]),
    ("audio", &["volume-high", "microphone"]),
    ("sound", &["volume-high"]),
];

/// Shown before anyone types: everyday shapes of a software diagram.
const COMMON_ICONS: &[&str] = &[
    "mdi:account",
    "mdi:account-group",
    "mdi:web",
    "mdi:cellphone",
    "mdi:monitor",
    "mdi:server",
    "mdi:database",
    "mdi:cloud",
    "mdi:api",
    "mdi:cog",
    "mdi:email",
    "mdi:message-text",
    "mdi:bell",
    "mdi:lock",
    "mdi:key",
    "mdi:shield-check",
    "mdi:cart",
    "mdi:credit-card",
    "mdi:cash",
    "mdi:truck",
    "mdi:package-variant",
    "mdi:file-document",
    "mdi:folder",
    "mdi:chart-bar",
    "mdi:magnify",
    "mdi:clock-outline",
    "mdi:calendar",
    "mdi:robot",
    "mdi:earth",
    "mdi:office-building",
    "mdi:lightning-bolt",
    "mdi:puzzle",
    "logos:aws",
    "logos:google-cloud",
    "logos:github-icon",
    "logos:docker-icon",
    "logos:kubernetes",
    "logos:postgresql",
    "logos:react",
    "logos:nodejs-icon",
];

// --- Matching ---

fn query_words(q: &str) -> Vec<String> {
    let all = split(q);
    let kept: Vec<String> = all.iter().filter(|w| !STOP.contains(&w.as_str())).cloned().collect();
    let mut out = if kept.is_empty() { all } else { kept };
    out.truncate(6);
    out
}

/// The word and its singular ("databases" → "database", "policies" → "policy").
fn forms(w: &str) -> Vec<String> {
    let mut out = vec![w.to_string()];
    if w.len() > 4 && w.ends_with("ies") {
        push_new(&mut out, format!("{}y", &w[..w.len() - 3]));
    }
    if w.len() > 4 && ["ses", "xes", "ches", "shes"].iter().any(|e| w.ends_with(e)) {
        push_new(&mut out, w[..w.len() - 2].to_string());
    }
    if w.len() > 3 && w.ends_with('s') && !w.ends_with("ss") {
        push_new(&mut out, w[..w.len() - 1].to_string());
    }
    out
}

/// At most one letter added, dropped or changed.
fn one_edit(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len().abs_diff(b.len()) > 1 || a == b {
        return false;
    }
    let mut i = 0;
    while i < a.len() && i < b.len() && a[i] == b[i] {
        i += 1;
    }
    match a.len().cmp(&b.len()) {
        std::cmp::Ordering::Equal => a.get(i + 1..) == b.get(i + 1..),
        std::cmp::Ordering::Greater => a.get(i + 1..) == b.get(i..),
        std::cmp::Ordering::Less => a.get(i..) == b.get(i + 1..),
    }
}

struct WordQuery {
    forms: Vec<String>,
    synonyms: Vec<String>,
    near: HashSet<String>,
}

fn word_score(e: &IconEntry, w: &WordQuery) -> f64 {
    let mut s: f64 = 0.0;
    for f in &w.forms {
        for (k, x) in e.words.iter().enumerate() {
            if x == f {
                s = s.max(if k == 0 { 4.5 } else { 4.0 });
            } else if f.len() >= 2 && x.starts_with(f.as_str()) {
                s = s.max(2.5);
            } else if f.len() >= 4 && x.contains(f.as_str()) {
                s = s.max(1.0);
            }
        }
        for x in &e.aliases {
            if x == f {
                s = s.max(3.0);
            } else if f.len() >= 3 && x.starts_with(f.as_str()) {
                s = s.max(1.5);
            }
        }
        for x in &e.cats {
            if x == f {
                s = s.max(1.5);
            } else if f.len() >= 3 && x.starts_with(f.as_str()) {
                s = s.max(1.0);
            }
        }
    }
    if s < 2.6
        && let Some(k) = w.synonyms.iter().position(|frag| e.joined.contains(&format!("-{frag}-")))
    {
        s = s.max(if k == 0 { 2.6 } else { 2.5 });
    }
    if s < 1.5 && (e.words.iter().any(|x| w.near.contains(x)) || e.aliases.iter().any(|x| w.near.contains(x))) {
        s = 1.5;
    }
    s
}

/// `localeCompare` for icon names (a-z, 0-9, `-`, `_`, `:`): ICU puts punctuation first (`_` `-` `:`), then digits, then letters.
fn collate(a: &str, b: &str) -> std::cmp::Ordering {
    let key = |c: char| -> u32 {
        match c {
            '_' => 0,
            '-' => 1,
            ':' => 2,
            '0'..='9' => 10 + (c as u32 - '0' as u32),
            'a'..='z' => 30 + (c as u32 - 'a' as u32),
            _ => 100 + c as u32,
        }
    };
    a.chars().map(key).cmp(b.chars().map(key))
}

/// `searchIcons`: `{name, pack}` hits.
pub fn search_icons(indexes: &[&IconIndex], q: &str, limit: usize) -> Vec<Value> {
    let words = query_words(q);
    if words.is_empty() {
        let titles: HashMap<&str, &str> = indexes.iter().map(|i| (i.prefix.as_str(), i.title.as_str())).collect();
        return COMMON_ICONS
            .iter()
            .filter_map(|n| titles.get(n.split(':').next().unwrap_or("")).map(|t| json!({ "name": n, "pack": t })))
            .take(limit)
            .collect();
    }
    let queries: Vec<WordQuery> = words
        .iter()
        .map(|w| {
            let fs = forms(w);
            let long: Vec<&String> = fs.iter().filter(|f| f.len() >= 5).collect();
            let mut near = HashSet::new();
            if !long.is_empty() {
                for i in indexes {
                    for x in &i.vocab {
                        if x.len() >= 4 && long.iter().any(|f| one_edit(f, x)) {
                            near.insert(x.clone());
                        }
                    }
                }
            }
            let mut synonyms = vec![];
            for f in &fs {
                for s in SYNONYMS.iter().find(|(k, _)| k == f).map_or(&[][..], |(_, v)| v) {
                    push_new(&mut synonyms, (*s).to_string());
                }
            }
            WordQuery { forms: fs, synonyms, near }
        })
        .collect();
    let whole = words.join("-");
    struct Found<'a> {
        name: String,
        pack: &'a str,
        all: bool,
        team: bool,
        score: f64,
        len: usize,
        order: usize,
    }
    let mut found: Vec<Found> = vec![];
    for (order, i) in indexes.iter().enumerate() {
        for e in &i.entries {
            let mut score = 0.0;
            let mut matched = 0;
            for w in &queries {
                let s = word_score(e, w);
                if s > 0.0 {
                    matched += 1;
                }
                score += s;
            }
            if matched == 0 {
                continue;
            }
            if e.name == whole || e.alias_names.contains(&whole) {
                score += 3.0;
            }
            found.push(Found {
                name: format!("{}:{}", i.prefix, e.name),
                pack: &i.title,
                all: matched == queries.len(),
                team: i.team,
                score,
                len: e.name.encode_utf16().count(),
                order,
            });
        }
    }
    found.sort_by(|a, b| {
        b.all
            .cmp(&a.all)
            .then(b.team.cmp(&a.team))
            .then(b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal))
            .then(a.len.cmp(&b.len))
            .then(a.order.cmp(&b.order))
            .then_with(|| collate(&a.name, &b.name))
    });
    found.into_iter().take(limit).map(|f| json!({ "name": f.name, "pack": f.pack })).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pack() -> IconIndex {
        let names: Vec<String> = ["account", "account-group", "database", "database-outline", "credit-card", "server", "policy"]
            .map(String::from)
            .to_vec();
        index_pack(
            "mdi",
            "MDI",
            false,
            &names,
            &[("user".into(), "account".into()), ("person".into(), "user".into())],
            &[("Storage".into(), vec!["database".into()])],
        )
    }

    #[test]
    fn words_aliases_plurals_and_typos() {
        let p = pack();
        let names = |q: &str| {
            search_icons(&[&p], q, 3)
                .into_iter()
                .map(|h| h["name"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(names("user"), ["mdi:account", "mdi:account-group"]);
        assert_eq!(names("person"), ["mdi:account", "mdi:account-group"]);
        assert_eq!(names("databases"), ["mdi:database", "mdi:database-outline"]);
        assert_eq!(names("datbase"), ["mdi:database", "mdi:database-outline"]);
        assert_eq!(names("policies"), ["mdi:policy"]);
        assert_eq!(names("payment"), ["mdi:credit-card"]);
        assert_eq!(names("storage"), ["mdi:database", "mdi:database-outline"]);
        assert_eq!(names("the"), Vec::<String>::new());
        assert_eq!(
            search_icons(&[&p], "", 2),
            vec![
                json!({ "name": "mdi:account", "pack": "MDI" }),
                json!({ "name": "mdi:account-group", "pack": "MDI" })
            ]
        );
    }

    #[test]
    fn names_compare_as_icu_does() {
        let mut v = ["a-b", "ab", "a_b", "a:b", "a0", "aa", "a-0", "a_-"];
        v.sort_by(|a, b| collate(a, b));
        assert_eq!(v, ["a_-", "a_b", "a-0", "a-b", "a:b", "a0", "aa", "ab"]);
    }
}
