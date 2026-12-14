//! Files for agents (`agent.ts` `addFile`, `threadFiles`, `askPictures`): a file node from base64, the files of a comment
//! thread (pictures as bytes, PDFs as text), and the pictures of an ask or a chat.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::canvas::{files as canvas_files, layout};
use crate::native::comments::doc::NO_NAME;
use crate::native::comments::files::{self, PDF_MIME};
use crate::native::comments::pdf;
use crate::native::media::images;
use base64::Engine as _;
use serde_json::{Value, json};

const IMPORT_BYTES: u64 = 25_000_000;
const PER_CALL: usize = 4;
const PDF_CHARS: usize = 60_000;

/// Node's `Buffer.from(s, 'base64')`: both alphabets, anything else skipped, padding optional.
pub fn decode_base64(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    let (mut acc, mut bits) = (0u32, 0);
    for b in s.bytes() {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        acc = (acc << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    out
}

/// One of a thread's files for an agent: its number across the thread and whose it is.
pub struct ThreadFile {
    pub file: Value,
    pub n: usize,
    pub of: usize,
    pub author: String,
    pub agent: bool,
}

pub struct Looked {
    pub item: ThreadFile,
    pub data: Option<Vec<u8>>,
    pub text: Option<(u32, Vec<String>)>,
}

pub struct AskPicture {
    pub author: String,
    pub owner: bool,
    pub picture: Value,
    pub data: Vec<u8>,
}

fn reply_image(picture: &Value) -> R<Vec<u8>> {
    match (picture["base64"].as_str(), picture["svg"].as_str()) {
        (Some(data), None) => {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|_| ApiErr::bad("Send the picture as raw base64"))?;
            if images::picture_kind(&bytes).is_none() {
                return Err(ApiErr::new(415, "Send a PNG, JPEG, GIF or WebP picture"));
            }
            Ok(bytes)
        }
        (None, Some(svg)) if images::looks_like_svg(svg.as_bytes()) => {
            images::convert(svg.as_bytes()).map_err(|_| ApiErr::new(415, "Use a self-contained SVG drawing without scripts or external links"))
        }
        _ => Err(ApiErr::bad("Each picture needs either base64 image data or an SVG drawing")),
    }
}

impl Engine {
    /// Reply images belong to the private chat, even when the person has no canvas open.
    pub(super) fn save_reply_pictures(&self, chat: &str, uploader: &str, pictures: &[Value]) -> R<Vec<(String, Option<String>)>> {
        let mut saved = Vec::new();
        let mut remaining = files::PICTURE_BYTES;
        let dir = self.comment_dir();
        let mut save = |picture: &Value| {
            let bytes = reply_image(picture)?;
            remaining = remaining
                .checked_sub(bytes.len())
                .ok_or_else(|| ApiErr::new(413, "Reply pictures can total up to 10 MB"))?;
            let name = picture["name"].as_str().unwrap_or("picture");
            let file = files::upload(&self.db.lock().expect("db"), &dir, chat, uploader, name, &bytes).map_err(|e| ApiErr::new(e.0, e.1))?;
            Ok((file["id"].as_str().expect("upload id").to_string(), picture["alt"].as_str().map(str::to_string)))
        };
        for picture in pictures {
            match save(picture) {
                Ok(file) => saved.push(file),
                Err(e) => {
                    self.discard_reply_pictures(chat, &saved);
                    return Err(e);
                }
            }
        }
        Ok(saved)
    }

    pub(super) fn discard_reply_pictures(&self, chat: &str, saved: &[(String, Option<String>)]) {
        let dir = self.comment_dir();
        let db = self.db.lock().expect("db");
        for (id, _) in saved {
            files::remove(&db, &dir, chat, id);
        }
    }

    /// `addFile`: a file node from an agent, at a free spot (beside `near` when given).
    pub fn agent_add_file(&self, c: &Caller, id: &str, f: &Value) -> R<Value> {
        self.agent_editable(c, id)?;
        let who = self.agent_who(c);
        let folder = self.canvas_folder(id).ok_or_else(|| ApiErr::not_found(format!("Canvas {id} not found")))?;
        let data = decode_base64(f["base64"].as_str().unwrap_or(""));
        let configured = crate::native::settings::get(&self.db.lock().expect("db"), &self.config)["maxUploadMb"]
            .as_u64()
            .unwrap_or(100)
            * 1_000_000;
        let max = configured.min(IMPORT_BYTES);
        if data.is_empty() {
            return Err(ApiErr::bad("The file is empty (send its bytes as base64)"));
        }
        if data.len() as u64 > max {
            return Err(ApiErr::bad(format!("Files can be at most {} MB", (max as f64 / 1e6).round())));
        }
        let node = crate::native::text::new_id();
        let name = f["name"].as_str().unwrap_or("").to_string();
        let ext = canvas_files::extension_of(&name, None);
        let dir = self.config.library.join(&folder);
        let dir_files = dir.join("files");
        let cant = |_| ApiErr::new(500, "Can't write the file");
        std::fs::create_dir_all(&dir_files).map_err(cant)?;
        let tmp = dir_files.join(format!("{node}.{ext}.upload"));
        std::fs::write(&tmp, &data).map_err(cant)?;
        std::fs::rename(&tmp, dir_files.join(format!("{node}.{ext}"))).map_err(cant)?;
        let described = canvas_files::describe_file(&dir, &node, &ext, &name, data.len() as u64, true);
        let (content, file) = (described["content"].as_str().unwrap_or("").to_string(), described["file"].clone());
        self.run_write(id, |d| {
            let known = self.heights(id);
            let l = layout::layout_of(d, &known);
            let occupied = layout::boxes(d, &known);
            let w = layout::file_node_width(&file);
            let h = layout::js_round(w / file["thumbnailAspectRatio"].as_f64().unwrap_or(1.6)) + 50.0;
            let near = f["near"].as_str().and_then(|n| l.rects.iter().find(|r| r.id == n)).map(|r| r.b);
            let (x, y) = layout::free_spot_near(&occupied, w, h, near.as_ref(), f["side"] == "below");
            layout::add_file_node(d, &node, x, y, &file, &content, w);
        })?;
        self.edited_by(id, Some(&who.user_id), &who.name);
        self.touch_activity(id, &who.agent_id, &who.name);
        let mut out = json!({ "id": node, "name": file["fileName"], "size": file["fileSize"] });
        if let Some(m) = file["mime"].as_str().filter(|m| !m.is_empty()) {
            out["mime"] = json!(m);
        }
        Ok(out)
    }

    /// `threadFileList`: a canvas thread's pictures and PDFs, numbered across it.
    fn agent_thread_file_list(&self, c: &Caller, id: &str, thread: &str) -> R<Vec<ThreadFile>> {
        self.agent_role(c, id)?;
        let t = self
            .comment_thread(thread)
            .map(|(_, t)| t)
            .filter(|t| t.canvas_id == id)
            .ok_or_else(|| ApiErr::not_found("No such thread on this canvas: give a threadId from list_comments"))?;
        let live: Vec<_> = t.comments.iter().filter(|cm| !cm.deleted && !cm.files.is_empty()).collect();
        let of: usize = live.iter().map(|cm| cm.files.len()).sum();
        let mut n = 0;
        let mut out = vec![];
        for cm in live {
            for f in &cm.files {
                n += 1;
                out.push(ThreadFile {
                    file: Value::Object(f.clone()),
                    n,
                    of,
                    author: cm.name.clone().unwrap_or_else(|| NO_NAME.to_string()),
                    agent: cm.agent.is_some(),
                });
            }
        }
        Ok(out)
    }

    /// `threadFiles`: the files named (or the first ones): pictures with their bytes (at most four), PDFs with their text
    /// from `from_page` on (about 60,000 characters in all). Also how many files the thread holds.
    pub fn agent_thread_files(&self, c: &Caller, id: &str, thread: &str, ids: &[String], from_page: Option<u32>) -> R<(usize, Vec<Looked>)> {
        let all = self.agent_thread_file_list(c, id, thread)?;
        let total = all.len();
        let dir = self.comment_dir();
        let mut out = vec![];
        let (mut pictures, mut chars) = (0usize, PDF_CHARS as i64);
        for x in all {
            if !ids.is_empty() && !ids.iter().any(|i| x.file["id"] == i.as_str()) {
                continue;
            }
            let is_pdf = x.file["mime"] == PDF_MIME;
            if if is_pdf { chars <= 0 } else { pictures >= PER_CALL } {
                continue;
            }
            let (fid, mime) = (x.file["id"].as_str().unwrap_or(""), x.file["mime"].as_str().unwrap_or(""));
            let Some(data) = files::abs(&dir, id, fid, mime).ok().and_then(|p| std::fs::read(p).ok()) else {
                continue;
            };
            if !is_pdf {
                pictures += 1;
                out.push(Looked {
                    item: x,
                    data: Some(data),
                    text: None,
                });
                continue;
            }
            let read = pdf::read_pdf_text(&data, from_page.unwrap_or(1), chars as usize).map_err(ApiErr::bad)?;
            chars -= read.text.iter().map(|t| t.encode_utf16().count() as i64).sum::<i64>();
            out.push(Looked {
                item: x,
                data: None,
                text: Some((read.from, read.text)),
            });
        }
        Ok((total, out))
    }

    /// `askPictures`: an ask's or a chat's pictures with their bytes: the ones named, or the first four.
    pub fn agent_ask_pictures(&self, c: &Caller, request: &str, ids: &[String]) -> R<Vec<AskPicture>> {
        let agent = c.agent.as_ref().ok_or_else(|| ApiErr::forbidden("Only agents (API tokens) use this"))?;
        let dir = self.comment_dir();
        let picture = |f: &Value, n: usize, of: usize| {
            let mut p = json!({ "id": f["id"], "n": n, "of": of, "name": f["name"], "mime": f["mime"] });
            if let Some(a) = f["alt"].as_str().filter(|a| !a.is_empty()) {
                p["alt"] = json!(a);
            }
            for k in ["width", "height", "bytes"] {
                p[k] = f[k].clone();
            }
            p
        };
        let wanted = |p: &Value| ids.is_empty() || ids.iter().any(|i| p["id"] == i.as_str());
        let mut out = vec![];
        let chat = super::chats::request_chat(request);
        if let Some(info) = self.chat_info(chat).filter(|i| i.token_id == agent.token_id) {
            let rows = self.chat_messages(chat);
            let mids: Vec<String> = rows.iter().filter_map(|m| m["id"].as_str().map(str::to_string)).collect();
            let files = self.chat_files_for(&mids);
            let live: Vec<&Value> = rows
                .iter()
                .filter(|m| files.get(m["id"].as_str().unwrap_or("")).is_some_and(|f| !f.is_empty()))
                .collect();
            let of: usize = live.iter().map(|m| files[m["id"].as_str().unwrap_or("")].len()).sum();
            let (me, mut n) = (self.person_id(), 0);
            for m in live {
                for f in &files[m["id"].as_str().unwrap_or("")] {
                    n += 1;
                    let p = picture(f, n, of);
                    if !wanted(&p) || out.len() >= PER_CALL {
                        continue;
                    }
                    let found = files::get_file(
                        &self.db.lock().expect("db"),
                        &dir,
                        m["canvasId"].as_str().unwrap_or(chat),
                        f["id"].as_str().unwrap_or(""),
                        &me,
                    );
                    let Some(data) = found.and_then(|x| std::fs::read(x.abs).ok()) else {
                        continue;
                    };
                    let owner = m["byAgent"] != json!(true);
                    out.push(AskPicture {
                        author: if owner { self.me().1 } else { info.agent_name.clone() },
                        owner,
                        picture: p,
                        data,
                    });
                }
            }
            return Ok(out);
        }
        let (_, thread) = self.comment_thread(request).ok_or_else(|| ApiErr::not_found("No such request"))?;
        if thread.ask.as_ref().map(|a| a.agent.as_str()) != Some(agent.token_id.as_str()) {
            return Err(ApiErr::not_found("No such request"));
        }
        self.agent_role(c, &thread.canvas_id).map_err(|_| ApiErr::not_found("No such request"))?;
        let root = thread.comments.first().map(|r| r.by.clone());
        let live: Vec<_> = thread.comments.iter().filter(|cm| !cm.deleted && !cm.files.is_empty()).collect();
        let of: usize = live.iter().map(|cm| cm.files.len()).sum();
        let mut n = 0;
        for cm in live {
            for f in &cm.files {
                n += 1;
                let p = picture(&Value::Object(f.clone()), n, of);
                if !wanted(&p) || out.len() >= PER_CALL {
                    continue;
                }
                let (fid, mime) = (f["id"].as_str().unwrap_or(""), f["mime"].as_str().unwrap_or(""));
                let Some(data) = files::abs(&dir, &thread.canvas_id, fid, mime).ok().and_then(|p| std::fs::read(p).ok()) else {
                    continue;
                };
                out.push(AskPicture {
                    author: cm.name.clone().unwrap_or_else(|| NO_NAME.to_string()),
                    owner: root.as_deref() == Some(cm.by.as_str()) && cm.agent.is_none(),
                    picture: p,
                    data,
                });
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::{decode_base64, reply_image};
    use serde_json::json;

    #[test]
    fn reply_pictures_need_one_inline_image() {
        for picture in [
            json!({"name":"screenshot.png"}),
            json!({"base64":"not base64"}),
            json!({"base64":"JVBERi0xLjQ="}),
            json!({"base64":"YWJj", "svg":"<svg></svg>"}),
            json!({"svg":"<svg><script/></svg>"}),
            json!({"svg":"<svg><image href='file:///example.png'/></svg>"}),
        ] {
            assert!(reply_image(&picture).is_err());
        }
    }

    #[test]
    fn base64_as_node_reads_it() {
        assert_eq!(decode_base64("aGVsbG8="), b"hello");
        assert_eq!(decode_base64("aGVsbG8"), b"hello");
        assert_eq!(decode_base64("aGVs\nbG8="), b"hello");
        assert_eq!(decode_base64("-_-_"), decode_base64("+/+/"));
        assert!(decode_base64("=").is_empty());
    }
}
