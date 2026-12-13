//! Comment threads in the project doc (core `data/project-doc.ts`, "Comments"): `comments` maps a thread's id to a Y.Map
//! of `canvasId`, `nodeId`, `quote`, `ask`, `resolved` and `comments`, a Y.Array of plain comments. Writers check
//! their input and change the doc in one transaction with `ORIGIN_PROJECT`; readers skip what they can't read.

use crate::native::canvas::doc::{any_of, value_of};
use crate::native::projectdoc::{ORIGIN_PROJECT, canvas_entry};
use crate::native::text::{is_safe_id, js_trim, new_id};
use serde_json::{Map, Value, json};
use yrs::types::ToJson;
use yrs::{Array, ArrayPrelim, ArrayRef, Doc, Map as _, MapPrelim, MapRef, Out, ReadTxn, Transact};

pub const TEXT_MAX: usize = 8000;
pub const TITLE_MAX: usize = 200;
pub const QUOTE_MAX: usize = 2000;
pub const PER_MESSAGE: usize = 4;
pub const PER_THREAD: usize = 12;
pub const ALT_MAX: usize = 200;
/// The name shown when the doc kept none.
pub const NO_NAME: &str = "Former member";

/// A picture or PDF on a comment: a plain object (`id`, `sha256`, `name`, `mime`, `bytes`, `width`, `height`, `alt`, `pages`).
pub type DocFile = Map<String, Value>;

#[derive(Debug, Clone, PartialEq)]
pub struct DocComment {
    pub id: String,
    pub by: String,
    pub name: Option<String>,
    pub agent: Option<String>,
    pub at: String,
    pub edited_at: Option<String>,
    pub text: String,
    pub files: Vec<DocFile>,
    pub deleted: bool,
    pub area: Option<Value>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Stamp {
    pub by: String,
    pub at: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ThreadAsk {
    pub agent: String,
    pub name: Option<String>,
    pub area: Option<Value>,
    pub delivered: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DocThread {
    pub id: String,
    pub canvas_id: String,
    pub node_id: String,
    pub quote: Option<Value>,
    pub ask: Option<ThreadAsk>,
    pub resolved: Option<Stamp>,
    pub comments: Vec<DocComment>,
}

/// What a comment is written from; `id` kept when given.
#[derive(Debug, Clone, Default)]
pub struct CommentInput {
    pub id: Option<String>,
    pub by: String,
    pub name: Option<String>,
    pub agent: Option<String>,
    pub text: String,
    pub files: Vec<DocFile>,
    pub area: Option<Value>,
}

#[derive(Debug, Clone, Default)]
pub struct ThreadInput {
    pub comment: CommentInput,
    pub canvas_id: String,
    pub node_id: String,
    pub quote: Option<Value>,
    pub ask: Option<ThreadAsk>,
}

type Res<T> = Result<T, String>;

// --- Readers ---

fn st(r: &Map<String, Value>, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(str::to_string)
}

fn read_area(v: Option<&Value>) -> Option<Value> {
    let r = v?.as_object()?;
    let n = |k: &str| r.get(k).and_then(Value::as_f64).filter(|f| f.is_finite());
    let (x, y, w, h) = (n("x")?, n("y")?, n("w")?, n("h")?);
    let ids: Vec<Value> = r
        .get("nodeIds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter(|s| s.is_string()).cloned().collect())
        .unwrap_or_default();
    let num = |f: f64| crate::native::canvas::format::jnum(f);
    Some(json!({ "x": num(x), "y": num(y), "w": num(w), "h": num(h), "nodeIds": ids }))
}

fn read_stamp(v: Option<&Value>) -> Option<Stamp> {
    let r = v?.as_object()?;
    Some(Stamp {
        by: st(r, "by").filter(|s| !s.is_empty())?,
        at: st(r, "at").filter(|s| !s.is_empty())?,
        name: st(r, "name"),
    })
}

fn read_file(v: &Value) -> Option<DocFile> {
    let r = v.as_object()?;
    let s = |k: &str| st(r, k).filter(|s| !s.is_empty());
    let n = |k: &str| r.get(k).and_then(Value::as_f64).filter(|f| f.is_finite());
    let mut o = Map::new();
    o.insert("id".into(), json!(s("id")?));
    o.insert("sha256".into(), json!(s("sha256")?));
    o.insert("name".into(), json!(s("name")?));
    o.insert("mime".into(), json!(s("mime")?));
    for k in ["bytes", "width", "height"] {
        o.insert(k.into(), crate::native::canvas::format::jnum(n(k)?));
    }
    if let Some(a) = s("alt") {
        o.insert("alt".into(), json!(a));
    }
    if let Some(p) = n("pages").filter(|p| *p != 0.0) {
        o.insert("pages".into(), crate::native::canvas::format::jnum(p));
    }
    Some(o)
}

fn read_comment(v: &Value) -> Option<DocComment> {
    let r = v.as_object()?;
    let s = |k: &str| st(r, k).filter(|s| !s.is_empty());
    Some(DocComment {
        id: s("id")?,
        by: s("by")?,
        name: st(r, "name"),
        agent: st(r, "agent"),
        at: s("at")?,
        edited_at: st(r, "editedAt"),
        text: st(r, "text")?,
        files: r
            .get("files")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(read_file).collect())
            .unwrap_or_default(),
        deleted: r.get("deleted") == Some(&Value::Bool(true)),
        area: read_area(r.get("area")),
    })
}

fn read_quote(v: Option<&Value>) -> Option<Value> {
    let r = v?.as_object()?;
    let n = |k: &str| r.get(k).and_then(Value::as_f64).filter(|f| f.is_finite());
    Some(
        json!({ "text": st(r, "text")?, "prefix": st(r, "prefix")?, "suffix": st(r, "suffix")?, "page": crate::native::canvas::format::jnum(n("page")?), "at": crate::native::canvas::format::jnum(n("at")?) }),
    )
}

fn read_ask(v: Option<&Value>) -> Option<ThreadAsk> {
    let r = v?.as_object()?;
    Some(ThreadAsk {
        agent: st(r, "agent").filter(|a| !a.is_empty())?,
        name: st(r, "name"),
        area: read_area(r.get("area")),
        delivered: st(r, "delivered").filter(|d| !d.is_empty()),
    })
}

fn stamp_value(s: &Stamp) -> Value {
    let mut o = Map::new();
    o.insert("by".into(), json!(s.by));
    o.insert("at".into(), json!(s.at));
    if let Some(n) = &s.name {
        o.insert("name".into(), json!(n));
    }
    Value::Object(o)
}

fn any_value(out: Option<Out>) -> Option<Value> {
    match out? {
        Out::Any(a) => Some(value_of(&a)),
        _ => None,
    }
}

fn comment_items<T: ReadTxn>(t: &MapRef, txn: &T) -> Vec<Value> {
    match t.get(txn, "comments") {
        Some(Out::YArray(list)) => list.iter(txn).filter_map(|c| any_value(Some(c))).collect(),
        _ => vec![],
    }
}

fn read_thread<T: ReadTxn>(txn: &T, key: &str, v: Out) -> Option<DocThread> {
    let Out::YMap(t) = v else { return None };
    let canvas_id = match t.get(txn, "canvasId") {
        Some(Out::Any(yrs::Any::String(s))) if !s.is_empty() => s.to_string(),
        _ => return None,
    };
    let node_id = match t.get(txn, "nodeId") {
        Some(Out::Any(yrs::Any::String(s))) => s.to_string(),
        _ => return None,
    };
    let mut seen = std::collections::HashSet::new();
    let comments: Vec<DocComment> = comment_items(&t, txn)
        .iter()
        .filter_map(read_comment)
        .filter(|c| seen.insert(c.id.clone()))
        .collect();
    if comments.is_empty() {
        return None;
    }
    Some(DocThread {
        id: key.to_string(),
        canvas_id,
        node_id,
        quote: read_quote(any_value(t.get(txn, "quote")).as_ref()),
        ask: read_ask(any_value(t.get(txn, "ask")).as_ref()),
        resolved: read_stamp(any_value(t.get(txn, "resolved")).as_ref()),
        comments,
    })
}

/// `threadOf`.
pub fn thread_of(doc: &Doc, id: &str) -> Option<DocThread> {
    let map = doc.get_or_insert_map("comments");
    let txn = doc.transact();
    read_thread(&txn, id, map.get(&txn, id)?)
}

/// `threadsOf`: a canvas's threads (or the whole project's), oldest first.
pub fn threads_of(doc: &Doc, canvas: Option<&str>) -> Vec<DocThread> {
    let map = doc.get_or_insert_map("comments");
    let txn = doc.transact();
    let mut out: Vec<DocThread> = map
        .iter(&txn)
        .filter_map(|(k, v)| read_thread(&txn, k, v))
        .filter(|t| canvas.is_none_or(|c| t.canvas_id == c))
        .collect();
    out.sort_by(|a, b| a.comments[0].at.cmp(&b.comments[0].at).then_with(|| a.id.cmp(&b.id)));
    out
}

// --- Writers ---

fn count16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// core `text`: trimmed, within `max`; empty only when allowed.
fn text(v: &str, max: usize, what: &str, empty: bool) -> Res<String> {
    let t = js_trim(v);
    if t.is_empty() && !empty {
        return Err(format!("{what} is empty"));
    }
    if count16(t) > max {
        return Err(format!("{what} is longer than {max} characters"));
    }
    Ok(t.to_string())
}

fn id(v: &str, what: &str) -> Res<String> {
    if is_safe_id(v) {
        Ok(v.to_string())
    } else {
        Err(format!("{what} is not a valid id"))
    }
}

fn count(v: &Value, what: &str) -> Res<Value> {
    match v.as_f64() {
        Some(n) if n >= 0.0 && n.fract() == 0.0 => Ok(v.clone()),
        _ => Err(format!("{what} is a count")),
    }
}

/// `area`: x, y, w, h and note ids.
pub fn check_area(v: &Value) -> Res<Value> {
    let ok = v
        .get("nodeIds")
        .and_then(Value::as_array)
        .is_some_and(|a| a.iter().all(|i| i.as_str().is_some_and(is_safe_id)));
    match (read_area(Some(v)), ok) {
        (Some(a), true) => Ok(a),
        _ => Err("The area is x, y, w, h and note ids".into()),
    }
}

fn check_file(f: &DocFile) -> Res<DocFile> {
    let s = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or("");
    let sha = s("sha256");
    if sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err("Files are SHA-256 hashes".into());
    }
    let mut o = Map::new();
    o.insert("id".into(), json!(id(s("id"), "The file")?));
    o.insert("sha256".into(), json!(sha));
    o.insert("name".into(), json!(text(s("name"), 160, "The file name", false)?));
    o.insert("mime".into(), json!(text(s("mime"), 100, "The file type", false)?));
    for (k, what) in [("bytes", "The size"), ("width", "The width"), ("height", "The height")] {
        o.insert(k.into(), count(f.get(k).unwrap_or(&Value::Null), what)?);
    }
    if let Some(a) = f.get("alt") {
        let t = text(a.as_str().unwrap_or(""), ALT_MAX, "The description", true)?;
        if !t.is_empty() {
            o.insert("alt".into(), json!(t));
        }
    }
    if let Some(p) = f.get("pages") {
        let p = count(p, "The pages")?;
        if p.as_f64() != Some(0.0) {
            o.insert("pages".into(), p);
        }
    }
    Ok(o)
}

fn check_comment(input: &CommentInput, at: &str) -> Res<Map<String, Value>> {
    let files = input.files.iter().map(check_file).collect::<Res<Vec<_>>>()?;
    if files.len() > PER_MESSAGE {
        return Err(format!("At most {PER_MESSAGE} files"));
    }
    let mut o = Map::new();
    o.insert(
        "id".into(),
        json!(match &input.id {
            Some(i) => id(i, "The comment")?,
            None => new_id(),
        }),
    );
    o.insert("by".into(), json!(id(&input.by, "The person")?));
    if let Some(n) = &input.name {
        o.insert("name".into(), json!(text(n, TITLE_MAX, "The name", false)?));
    }
    if let Some(a) = &input.agent {
        o.insert("agent".into(), json!(id(a, "The agent")?));
    }
    o.insert("at".into(), json!(at));
    o.insert("text".into(), json!(text(&input.text, TEXT_MAX, "The comment", !files.is_empty())?));
    o.insert("files".into(), Value::Array(files.into_iter().map(Value::Object).collect()));
    if let Some(a) = &input.area {
        o.insert("area".into(), check_area(a)?);
    }
    Ok(o)
}

fn check_quote(q: &Value) -> Res<Value> {
    let words = |k: &str, what: &str| match q.get(k).and_then(Value::as_str) {
        Some(s) if count16(s) <= QUOTE_MAX => Ok(json!(s)),
        _ => Err(format!("{what} is text up to {QUOTE_MAX} characters")),
    };
    Ok(json!({
        "text": text(q.get("text").and_then(Value::as_str).unwrap_or(""), QUOTE_MAX, "The quote", false)?,
        "prefix": words("prefix", "The words before")?,
        "suffix": words("suffix", "The words after")?,
        "page": count(q.get("page").unwrap_or(&Value::Null), "The page")?,
        "at": count(q.get("at").unwrap_or(&Value::Null), "Where it begins")?,
    }))
}

fn check_ask(a: &ThreadAsk) -> Res<Value> {
    let mut o = Map::new();
    o.insert("agent".into(), json!(id(&a.agent, "The agent")?));
    if let Some(n) = &a.name {
        o.insert("name".into(), json!(text(n, TITLE_MAX, "The agent name", false)?));
    }
    if let Some(area) = &a.area {
        o.insert("area".into(), check_area(area)?);
    }
    Ok(Value::Object(o))
}

fn comment_taken(doc: &Doc, comment: &str) -> bool {
    threads_of(doc, None).iter().any(|t| t.comments.iter().any(|c| c.id == comment))
}

fn must_thread(doc: &Doc, thread: &str) -> Res<(MapRef, ArrayRef, DocThread)> {
    let map = doc.get_or_insert_map("comments");
    let t = thread_of(doc, thread);
    let found = match map.get(&doc.transact(), thread) {
        Some(Out::YMap(m)) => match m.get(&doc.transact(), "comments") {
            Some(Out::YArray(list)) => Some((m, list)),
            _ => None,
        },
        _ => None,
    };
    match (t, found) {
        (Some(t), Some((m, list))) => Ok((m, list, t)),
        _ => Err("The project has no such thread".into()),
    }
}

fn comment_value(c: &DocComment) -> Value {
    let mut o = Map::new();
    o.insert("id".into(), json!(c.id));
    o.insert("by".into(), json!(c.by));
    if let Some(n) = &c.name {
        o.insert("name".into(), json!(n));
    }
    if let Some(a) = &c.agent {
        o.insert("agent".into(), json!(a));
    }
    o.insert("at".into(), json!(c.at));
    if let Some(e) = &c.edited_at {
        o.insert("editedAt".into(), json!(e));
    }
    o.insert("text".into(), json!(c.text));
    o.insert("files".into(), Value::Array(c.files.iter().cloned().map(Value::Object).collect()));
    if c.deleted {
        o.insert("deleted".into(), json!(true));
    }
    if let Some(a) = &c.area {
        o.insert("area".into(), a.clone());
    }
    Value::Object(o)
}

fn index_of(thread: &DocThread, comment: &str) -> Res<usize> {
    thread
        .comments
        .iter()
        .position(|c| c.id == comment)
        .ok_or_else(|| "The thread has no such comment".to_string())
}

fn replace_at(doc: &Doc, list: &ArrayRef, at: usize, next: &DocComment) {
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    list.remove(&mut txn, at as u32);
    list.insert(&mut txn, at as u32, any_of(&comment_value(next)));
}

fn must_canvas(doc: &Doc, canvas: &str) -> Res<()> {
    canvas_entry(doc, canvas).map(|_| ()).ok_or_else(|| "The project has no such canvas".into())
}

/// `addThread`: a new thread with its first comment (the thread's id is the comment's).
pub fn add_thread(doc: &Doc, input: &ThreadInput, at: &str) -> Res<(String, String)> {
    must_canvas(doc, &input.canvas_id)?;
    let node = if input.node_id.is_empty() {
        String::new()
    } else {
        id(&input.node_id, "The note")?
    };
    let first = check_comment(&input.comment, at)?;
    let quote = input.quote.as_ref().map(check_quote).transpose()?;
    let ask = input.ask.as_ref().map(check_ask).transpose()?;
    let tid = first["id"].as_str().unwrap_or("").to_string();
    let map = doc.get_or_insert_map("comments");
    if map.contains_key(&doc.transact(), &tid) || comment_taken(doc, &tid) {
        return Err("The project already has this thread".into());
    }
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    let t: MapRef = map.insert(&mut txn, tid.as_str(), MapPrelim::default());
    t.insert(&mut txn, "canvasId", input.canvas_id.as_str());
    t.insert(&mut txn, "nodeId", node.as_str());
    for (k, v) in [("quote", quote), ("ask", ask)] {
        if let Some(v) = v {
            t.insert(&mut txn, k, any_of(&v));
        }
    }
    let list: ArrayRef = t.insert(&mut txn, "comments", ArrayPrelim::default());
    list.push_back(&mut txn, any_of(&Value::Object(first)));
    Ok((tid.clone(), tid))
}

/// `addComment`: a reply; a thread keeps at most `PER_THREAD` files.
pub fn add_comment(doc: &Doc, thread: &str, input: &CommentInput, at: &str) -> Res<String> {
    let (_, list, t) = must_thread(doc, thread)?;
    let c = check_comment(input, at)?;
    let cid = c["id"].as_str().unwrap_or("").to_string();
    if input.id.is_some() && comment_taken(doc, &cid) {
        return Err("The project already has this comment".into());
    }
    let held: usize = t.comments.iter().map(|x| x.files.len()).sum::<usize>() + c["files"].as_array().map_or(0, Vec::len);
    if held > PER_THREAD {
        return Err(format!("A thread keeps at most {PER_THREAD} files"));
    }
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    list.push_back(&mut txn, any_of(&Value::Object(c)));
    Ok(cid)
}

pub fn edit_comment(doc: &Doc, thread: &str, comment: &str, new_text: &str, at: &str) -> Res<()> {
    let (_, list, t) = must_thread(doc, thread)?;
    let i = index_of(&t, comment)?;
    let mut c = t.comments[i].clone();
    c.text = text(new_text, TEXT_MAX, "The comment", !c.files.is_empty())?;
    c.edited_at = Some(at.to_string());
    replace_at(doc, &list, i, &c);
    Ok(())
}

/// `blankComment`: takes it back but keeps its place: no text, no files, no area.
pub fn blank_comment(doc: &Doc, thread: &str, comment: &str) -> Res<()> {
    let (_, list, t) = must_thread(doc, thread)?;
    let i = index_of(&t, comment)?;
    let mut c = t.comments[i].clone();
    (c.text, c.files, c.deleted, c.area) = (String::new(), vec![], true, None);
    replace_at(doc, &list, i, &c);
    Ok(())
}

/// `dropCommentFile`.
pub fn drop_comment_file(doc: &Doc, thread: &str, comment: &str, file: &str) -> Res<()> {
    let (_, list, t) = must_thread(doc, thread)?;
    let i = index_of(&t, comment)?;
    let mut c = t.comments[i].clone();
    if !c.files.iter().any(|f| f.get("id").and_then(Value::as_str) == Some(file)) {
        return Err("The comment has no such file".into());
    }
    c.files.retain(|f| f.get("id").and_then(Value::as_str) != Some(file));
    replace_at(doc, &list, i, &c);
    Ok(())
}

/// `markAskDelivered`: '' clears it (the agent's run failed, so it waits again).
pub fn mark_ask_delivered(doc: &Doc, thread: &str, at: &str) -> Res<()> {
    let (map, _, t) = must_thread(doc, thread)?;
    let mut ask = t.ask.ok_or("The thread is not an ask")?;
    ask.delivered = (!at.is_empty()).then(|| at.to_string());
    let mut o = check_ask(&ask)?;
    if let (Some(d), Some(m)) = (&ask.delivered, o.as_object_mut()) {
        m.insert("delivered".into(), json!(d));
    }
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    map.insert(&mut txn, "ask", any_of(&o));
    Ok(())
}

/// `deleteComment`: a thread left with none goes too.
pub fn delete_comment(doc: &Doc, thread: &str, comment: &str) -> Res<()> {
    let (_, list, t) = must_thread(doc, thread)?;
    let i = index_of(&t, comment)?;
    let all = doc.get_or_insert_map("comments");
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    if t.comments.len() <= 1 {
        all.remove(&mut txn, thread);
    } else {
        list.remove(&mut txn, i as u32);
    }
    Ok(())
}

pub fn delete_thread(doc: &Doc, thread: &str) -> Res<()> {
    must_thread(doc, thread)?;
    let all = doc.get_or_insert_map("comments");
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    all.remove(&mut txn, thread);
    Ok(())
}

pub fn resolve_thread(doc: &Doc, thread: &str, by: (&str, &str), at: &str) -> Res<()> {
    let (map, _, _) = must_thread(doc, thread)?;
    let s = Stamp {
        by: id(by.0, "The person")?,
        at: at.to_string(),
        name: Some(by.1.to_string()).filter(|n| !n.is_empty()),
    };
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    map.insert(&mut txn, "resolved", any_of(&stamp_value(&s)));
    Ok(())
}

pub fn reopen_thread(doc: &Doc, thread: &str) -> Res<()> {
    let (map, _, _) = must_thread(doc, thread)?;
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    map.remove(&mut txn, "resolved");
    Ok(())
}

// --- Views (core `data/doc-views.ts`) ---

fn plain_file(f: &DocFile) -> Value {
    Value::Object(f.iter().filter(|(k, _)| k.as_str() != "sha256").map(|(k, v)| (k.clone(), v.clone())).collect())
}

/// `commentView`.
pub fn comment_view(t: &DocThread, c: &DocComment, first: bool) -> Value {
    let mut o = Map::new();
    o.insert("id".into(), json!(c.id));
    o.insert("threadId".into(), json!(t.id));
    o.insert("nodeId".into(), json!(t.node_id));
    o.insert("authorId".into(), json!(c.by));
    o.insert("authorName".into(), json!(c.name.as_deref().unwrap_or(NO_NAME)));
    o.insert("text".into(), json!(if c.deleted { "" } else { &c.text }));
    o.insert("at".into(), json!(c.at));
    if let Some(e) = &c.edited_at {
        o.insert("editedAt".into(), json!(e));
    }
    if c.deleted {
        o.insert("deleted".into(), json!(true));
    }
    if c.agent.is_some() {
        o.insert("agent".into(), json!(true));
    }
    if let (Some(a), false) = (&c.area, first) {
        o.insert("area".into(), a.clone());
    }
    if !c.files.is_empty() && !c.deleted {
        o.insert("files".into(), Value::Array(c.files.iter().map(plain_file).collect()));
    }
    Value::Object(o)
}

/// `askTimes`: the person's last word (the last comment `own` takes as theirs) and the agent's, in an ask.
pub fn ask_times(t: &DocThread, own: impl Fn(&DocComment) -> bool) -> (Option<String>, Option<String>) {
    let own = t.comments.iter().rfind(|c| own(c)).map(|c| c.at.clone());
    let agent = t
        .comments
        .iter()
        .rfind(|c| c.agent.is_some() && c.agent == t.ask.as_ref().map(|a| a.agent.clone()))
        .map(|c| c.at.clone());
    (own, agent)
}

/// `threadView` without the canvas id: what the API says of a thread.
pub fn thread_view(t: &DocThread) -> Value {
    let mut o = Map::new();
    o.insert("id".into(), json!(t.id));
    o.insert("nodeId".into(), json!(t.node_id));
    if let Some(r) = &t.resolved {
        o.insert("resolvedAt".into(), json!(r.at));
        o.insert("resolvedBy".into(), json!(r.name.as_deref().unwrap_or(&r.by)));
    }
    if let Some(q) = &t.quote {
        o.insert("quote".into(), q.clone());
    }
    o.insert(
        "comments".into(),
        Value::Array(t.comments.iter().enumerate().map(|(i, c)| comment_view(t, c, i == 0)).collect()),
    );
    if let Some(a) = &t.ask {
        let asker = &t.comments[0].by;
        let (own, agent) = ask_times(t, |c| c.by == *asker && c.agent.is_none());
        let own_at = own.unwrap_or_else(|| t.comments[0].at.clone());
        let answered = agent.is_some_and(|ag| ag >= own_at && !a.delivered.as_ref().is_some_and(|d| own_at > *d));
        let mut ask = Map::new();
        ask.insert("tokenId".into(), json!(a.agent));
        ask.insert("agentName".into(), json!(a.name.as_deref().unwrap_or("Agent")));
        if let Some(area) = &a.area {
            ask.insert("area".into(), area.clone());
        }
        ask.insert("state".into(), json!(if answered { "answered" } else { "waiting" }));
        ask.insert("pickedUp".into(), json!(a.delivered.as_ref().is_some_and(|d| *d >= own_at)));
        o.insert("ask".into(), Value::Object(ask));
    }
    Value::Object(o)
}

// --- A canvas's data moving (`moveCanvasData`) ---

type Fields = Vec<(String, yrs::Any)>;

/// What was said about a canvas (or one note on it): threads (id, fields, comments), votes, agreements and reviews (`<node>/<who>/<what>`, value).
#[derive(Default)]
struct CanvasData {
    threads: Vec<(String, Fields, Vec<yrs::Any>)>,
    votes: Fields,
    agreements: Fields,
    reviews: Fields,
}

fn key_parts(key: &str) -> Option<(&str, &str, &str)> {
    let mut it = key.splitn(4, '/');
    let (c, n, w, _) = (it.next()?, it.next()?, it.next()?, it.next()?);
    (is_safe_id(c) && is_safe_id(n) && is_safe_id(w)).then_some((c, n, w))
}

pub fn reviewed_notes(doc: &Doc) -> std::collections::HashSet<String> {
    let reviews = doc.get_or_insert_map("reviews");
    let txn = doc.transact();
    reviews.keys(&txn).filter_map(|k| key_parts(k).map(|(c, n, _)| format!("{c}/{n}"))).collect()
}

/// Removes and returns a canvas's threads, votes, agreements and reviews (only the note's, given `node`).
fn take_data(doc: &Doc, canvas: &str, node: Option<&str>) -> CanvasData {
    let mut out = CanvasData::default();
    let all = doc.get_or_insert_map("comments");
    let maps = [
        doc.get_or_insert_map("votes"),
        doc.get_or_insert_map("agreements"),
        doc.get_or_insert_map("reviews"),
    ];
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    let entries: Vec<(String, Out)> = all.iter(&txn).map(|(k, v)| (k.to_string(), v)).collect();
    for (key, t) in entries {
        let Out::YMap(t) = t else { continue };
        let is = |k: &str| match t.get(&txn, k) {
            Some(Out::Any(yrs::Any::String(s))) => Some(s.to_string()),
            _ => None,
        };
        if is("canvasId").as_deref() != Some(canvas) || node.is_some_and(|n| is("nodeId").as_deref() != Some(n)) {
            continue;
        }
        let fields: Fields = t
            .iter(&txn)
            .filter(|(k, _)| *k != "comments")
            .map(|(k, v)| (k.to_string(), v.to_json(&txn)))
            .collect();
        let list = match t.get(&txn, "comments") {
            Some(Out::YArray(a)) => a.iter(&txn).map(|v| v.to_json(&txn)).collect(),
            _ => vec![],
        };
        out.threads.push((key.clone(), fields, list));
        all.remove(&mut txn, &key);
    }
    for (map, list) in maps.into_iter().zip([&mut out.votes, &mut out.agreements, &mut out.reviews]) {
        let entries: Vec<(String, Out)> = map.iter(&txn).map(|(k, v)| (k.to_string(), v)).collect();
        for (key, v) in entries {
            let Some((c, n, _)) = key_parts(&key) else { continue };
            if c != canvas || node.is_some_and(|x| n != x) {
                continue;
            }
            list.push((key[c.len() + 1..].to_string(), v.to_json(&txn)));
            map.remove(&mut txn, &key);
        }
    }
    out
}

/// `dropCanvasData`: what was said about a canvas (its threads, votes, agreements and reviews) goes, entry or not. True when any did.
pub fn drop_canvas_data(doc: &Doc, canvas: &str) -> bool {
    let data = take_data(doc, canvas, None);
    !(data.threads.is_empty() && data.votes.is_empty() && data.agreements.is_empty() && data.reviews.is_empty())
}

fn put_data(doc: &Doc, canvas: &str, data: CanvasData) {
    let all = doc.get_or_insert_map("comments");
    let maps = [
        doc.get_or_insert_map("votes"),
        doc.get_or_insert_map("agreements"),
        doc.get_or_insert_map("reviews"),
    ];
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    for (id, fields, comments) in data.threads {
        if all.contains_key(&txn, &id) {
            continue;
        }
        let t: MapRef = all.insert(&mut txn, id.as_str(), MapPrelim::default());
        for (k, v) in fields {
            t.insert(&mut txn, k, v);
        }
        t.insert(&mut txn, "canvasId", canvas);
        let list: ArrayRef = t.insert(&mut txn, "comments", ArrayPrelim::default());
        for c in comments {
            list.push_back(&mut txn, c);
        }
    }
    for (map, list) in maps.into_iter().zip([data.votes, data.agreements, data.reviews]) {
        for (rest, v) in list {
            let key = format!("{canvas}/{rest}");
            if !map.contains_key(&txn, &key) {
                map.insert(&mut txn, key, v);
            }
        }
    }
}

/// `moveCanvasData`: a canvas's threads, votes, agreements and reviews (only one note's, given `node`) to `to_canvas`, within this
/// project doc (`to` None) or into another one.
pub fn move_canvas_data(from: &Doc, to: Option<&Doc>, canvas: &str, to_canvas: &str, node: Option<&str>) -> Res<()> {
    let canvas = id(canvas, "The canvas")?;
    let target = id(to_canvas, "The canvas")?;
    let node = node.map(|n| id(n, "The note")).transpose()?;
    if to.is_none() && canvas == target {
        return Ok(());
    }
    let data = take_data(from, &canvas, node.as_deref());
    put_data(to.unwrap_or(from), &target, data);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> Doc {
        let d = crate::native::canvas::doc::new_doc();
        let canvases = d.get_or_insert_map("canvases");
        let mut txn = d.transact_mut();
        canvases.insert(
            &mut txn,
            "C",
            any_of(&json!({ "title": "T", "folder": "t", "createdBy": "p", "createdAt": "2026-01-01T00:00:00Z" })),
        );
        drop(txn);
        d
    }

    fn input(text: &str) -> CommentInput {
        CommentInput {
            by: "p".into(),
            name: Some("Ann".into()),
            text: text.into(),
            ..Default::default()
        }
    }

    #[test]
    fn threads_replies_edits_and_deletes() {
        let d = doc();
        let at = "2026-01-01T00:00:00.000Z";
        let (t, _) = add_thread(
            &d,
            &ThreadInput {
                comment: input(" Hi "),
                canvas_id: "C".into(),
                node_id: "N1".into(),
                ..Default::default()
            },
            at,
        )
        .unwrap();
        let r = add_comment(&d, &t, &input("Yes"), "2026-01-01T00:00:01.000Z").unwrap();
        resolve_thread(&d, &t, ("p", "Ann"), at).unwrap();
        let got = thread_of(&d, &t).unwrap();
        assert_eq!(
            (got.comments.len(), got.comments[0].text.as_str(), got.resolved.unwrap().name.as_deref()),
            (2, "Hi", Some("Ann"))
        );
        edit_comment(&d, &t, &r, "Yes!", at).unwrap();
        blank_comment(&d, &t, &t).unwrap();
        let got = thread_of(&d, &t).unwrap();
        assert!(got.comments[0].deleted && got.comments[0].text.is_empty());
        assert_eq!(comment_view(&got, &got.comments[1], false)["text"], "Yes!");
        delete_comment(&d, &t, &r).unwrap();
        delete_comment(&d, &t, &t).unwrap();
        assert!(thread_of(&d, &t).is_none());
        assert!(
            add_thread(
                &d,
                &ThreadInput {
                    comment: input(""),
                    canvas_id: "C".into(),
                    node_id: "N1".into(),
                    ..Default::default()
                },
                at
            )
            .is_err()
        );
        assert!(
            add_thread(
                &d,
                &ThreadInput {
                    comment: input("x"),
                    canvas_id: "nope".into(),
                    node_id: "N1".into(),
                    ..Default::default()
                },
                at
            )
            .is_err()
        );
    }

    fn file(id: &str, sha: char, name: &str, mime: &str) -> DocFile {
        json!({ "id": id, "sha256": sha.to_string().repeat(64), "name": name, "mime": mime, "bytes": 10, "width": 4, "height": 3 })
            .as_object()
            .unwrap()
            .clone()
    }

    fn thread_in(d: &Doc, canvas: &str, comment: CommentInput, ask: Option<ThreadAsk>) -> String {
        add_thread(
            d,
            &ThreadInput {
                comment,
                canvas_id: canvas.into(),
                node_id: "N1".into(),
                ask,
                ..Default::default()
            },
            "2026-01-01T00:00:00.000Z",
        )
        .unwrap()
        .0
    }

    #[test]
    fn given_ids_names_the_writing_agent_and_a_follow_up_focus_are_kept_and_a_taken_id_is_refused() {
        let d = doc();
        let (t0, t1, t2) = ("2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z", "2026-01-03T00:00:00.000Z");
        let area = json!({ "x": 1, "y": 2, "w": 3, "h": 4, "nodeIds": ["N1"] });
        let ask = ThreadAsk {
            agent: "tok1".into(),
            name: Some("Claude".into()),
            area: Some(area.clone()),
            delivered: None,
        };
        let first = CommentInput {
            id: Some("T1".into()),
            ..input("Draw")
        };
        let (thread, comment) = add_thread(
            &d,
            &ThreadInput {
                comment: first,
                canvas_id: "C".into(),
                node_id: String::new(),
                ask: Some(ask.clone()),
                ..Default::default()
            },
            t0,
        )
        .unwrap();
        assert_eq!((thread.as_str(), comment.as_str()), ("T1", "T1"));
        let reply = add_comment(
            &d,
            &thread,
            &CommentInput {
                id: Some("R1".into()),
                agent: Some("tok1".into()),
                ..input("Done")
            },
            t1,
        )
        .unwrap();
        let follow = add_comment(
            &d,
            &thread,
            &CommentInput {
                area: Some(area.clone()),
                ..input("And this")
            },
            t2,
        )
        .unwrap();
        assert_eq!(reply, "R1");
        let t = thread_of(&d, &thread).unwrap();
        assert_eq!(t.ask.unwrap().area, Some(area.clone()));
        let got: Vec<(String, Option<String>, Option<Value>)> = t.comments.iter().map(|c| (c.id.clone(), c.agent.clone(), c.area.clone())).collect();
        assert_eq!(
            got,
            vec![("T1".into(), None, None), ("R1".into(), Some("tok1".into()), None), (follow, None, Some(area))]
        );
        assert!(
            add_thread(
                &d,
                &ThreadInput {
                    comment: CommentInput {
                        id: Some("T1".into()),
                        ..input("Again")
                    },
                    canvas_id: "C".into(),
                    node_id: "N1".into(),
                    ..Default::default()
                },
                t0
            )
            .is_err()
        );
        assert!(
            add_comment(
                &d,
                &thread,
                &CommentInput {
                    id: Some("R1".into()),
                    ..input("Again")
                },
                t0
            )
            .is_err()
        );
    }

    #[test]
    fn files_say_what_they_are_a_bad_one_is_refused_and_one_can_be_dropped() {
        let d = doc();
        let (fa, fb) = (file("F1", 'a', "a.webp", "image/webp"), file("F2", 'b', "b.pdf", "application/pdf"));
        let t = thread_in(
            &d,
            "C",
            CommentInput {
                files: vec![fa.clone(), fb.clone()],
                ..input("")
            },
            None,
        );
        assert_eq!(thread_of(&d, &t).unwrap().comments[0].files, vec![fa.clone(), fb.clone()]);
        drop_comment_file(&d, &t, &t, "F1").unwrap();
        assert_eq!(thread_of(&d, &t).unwrap().comments[0].files, vec![fb]);
        assert!(drop_comment_file(&d, &t, &t, "F1").is_err());
        let with = |k: &str, v: Value| {
            let mut f = fa.clone();
            f.insert(k.into(), v);
            f
        };
        for bad in [
            with("id", json!("a/b")),
            with("mime", json!("")),
            with("bytes", json!(-1)),
            with("name", json!("x".repeat(200))),
        ] {
            let input = CommentInput {
                files: vec![bad],
                ..input("x")
            };
            assert!(
                add_thread(
                    &d,
                    &ThreadInput {
                        comment: input,
                        canvas_id: "C".into(),
                        node_id: "N1".into(),
                        ..Default::default()
                    },
                    "2026-01-01T00:00:00.000Z"
                )
                .is_err()
            );
        }
    }

    #[test]
    fn an_ask_remembers_when_its_agent_last_picked_it_up_and_a_plain_thread_has_none() {
        let d = doc();
        let ask = ThreadAsk {
            agent: "tok1".into(),
            name: None,
            area: None,
            delivered: None,
        };
        let t = thread_in(&d, "C", input("Do it"), Some(ask));
        mark_ask_delivered(&d, &t, "2026-01-01T00:00:06.000Z").unwrap();
        assert_eq!(thread_of(&d, &t).unwrap().ask.unwrap().delivered.as_deref(), Some("2026-01-01T00:00:06.000Z"));
        mark_ask_delivered(&d, &t, "").unwrap();
        assert_eq!(thread_of(&d, &t).unwrap().ask.unwrap().delivered, None);
        let plain = thread_in(&d, "C", input("No ask"), None);
        assert!(mark_ask_delivered(&d, &plain, "2026-01-01T00:00:06.000Z").is_err());
    }

    #[test]
    fn editing_marks_the_time_and_a_blanked_comment_keeps_its_place() {
        let d = doc();
        let t = thread_in(
            &d,
            "C",
            CommentInput {
                files: vec![file("F1", 'a', "a.webp", "image/webp")],
                ..input("One")
            },
            None,
        );
        add_comment(
            &d,
            &t,
            &CommentInput {
                by: "bea".into(),
                ..input("Two")
            },
            "2026-01-01T00:00:01.000Z",
        )
        .unwrap();
        edit_comment(&d, &t, &t, "One again", "2026-01-02T00:00:00.000Z").unwrap();
        let c = thread_of(&d, &t).unwrap().comments[0].clone();
        assert_eq!((c.text.as_str(), c.edited_at.as_deref()), ("One again", Some("2026-01-02T00:00:00.000Z")));
        blank_comment(&d, &t, &t).unwrap();
        let got = thread_of(&d, &t).unwrap();
        assert_eq!(got.comments.len(), 2);
        assert!(got.comments[0].deleted && got.comments[0].text.is_empty() && got.comments[0].files.is_empty());
        assert_eq!(got.comments[0].edited_at.as_deref(), Some("2026-01-02T00:00:00.000Z"));
    }

    #[test]
    fn asks_know_when_they_wait() {
        let d = doc();
        let ask = ThreadAsk {
            agent: "tok".into(),
            name: Some("Claude".into()),
            area: None,
            delivered: None,
        };
        let (t, _) = add_thread(
            &d,
            &ThreadInput {
                comment: input("Look"),
                canvas_id: "C".into(),
                node_id: String::new(),
                ask: Some(ask),
                ..Default::default()
            },
            "2026-01-01T00:00:00.000Z",
        )
        .unwrap();
        assert_eq!(thread_view(&thread_of(&d, &t).unwrap())["ask"]["state"], "waiting");
        add_comment(
            &d,
            &t,
            &CommentInput {
                agent: Some("tok".into()),
                ..input("Done")
            },
            "2026-01-01T00:00:05.000Z",
        )
        .unwrap();
        assert_eq!(thread_view(&thread_of(&d, &t).unwrap())["ask"]["state"], "answered");
        mark_ask_delivered(&d, &t, "2026-01-01T00:00:06.000Z").unwrap();
        assert_eq!(thread_of(&d, &t).unwrap().ask.unwrap().delivered.as_deref(), Some("2026-01-01T00:00:06.000Z"));
    }

    #[test]
    fn a_notes_data_moves_to_another_canvas_and_doc() {
        let (a, b) = (doc(), doc());
        let at = "2026-01-01T00:00:00.000Z";
        for node in ["N1", "N2"] {
            add_thread(
                &a,
                &ThreadInput {
                    comment: input(node),
                    canvas_id: "C".into(),
                    node_id: node.into(),
                    ..Default::default()
                },
                at,
            )
            .unwrap();
        }
        {
            let votes = a.get_or_insert_map("votes");
            let reviews = a.get_or_insert_map("reviews");
            let mut txn = a.transact_mut();
            votes.insert(&mut txn, "C/N1/p/accept", any_of(&json!({ "at": at })));
            votes.insert(&mut txn, "C/N2/p/accept", any_of(&json!({ "at": at })));
            reviews.insert(&mut txn, "C/N1/p/r1", any_of(&json!({ "at": at, "checked": 2 })));
        }
        move_canvas_data(&a, Some(&b), "C", "D", Some("N1")).unwrap();
        assert_eq!(threads_of(&a, None).iter().map(|t| t.node_id.as_str()).collect::<Vec<_>>(), ["N2"]);
        let moved = threads_of(&b, None);
        assert_eq!(
            (moved[0].canvas_id.as_str(), moved[0].node_id.as_str(), moved[0].comments[0].text.as_str()),
            ("D", "N1", "N1")
        );
        let keys = |d: &Doc| {
            let m = d.get_or_insert_map("votes");
            let txn = d.transact();
            let mut k: Vec<String> = m.iter(&txn).map(|(k, _)| k.to_string()).collect();
            k.sort();
            k
        };
        assert_eq!(keys(&a), ["C/N2/p/accept"]);
        assert_eq!(keys(&b), ["D/N1/p/accept"]);
        let reviews = b.get_or_insert_map("reviews");
        assert!(reviews.contains_key(&b.transact(), "D/N1/p/r1"));
        assert_eq!(a.get_or_insert_map("reviews").len(&a.transact()), 0);
        assert!(drop_canvas_data(&b, "D"));
        assert_eq!(reviews.len(&b.transact()), 0);
    }
}
