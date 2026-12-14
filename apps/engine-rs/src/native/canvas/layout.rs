//! The canvas's layout rules (core `canvases/layout.ts` and the placing helpers of `canvas.ts`), for what the engine
//! places itself (a restored note or file, loose files): moved notes held within reach, latched into frames, nudged off
//! what they land on, then what they cover settled below; free spots for new things; guessed heights.

use serde_json::Value;
use std::collections::{HashMap, HashSet};

pub const GRID: f64 = 26.0;
pub const STACK_GAP: f64 = GRID;
pub const GROUP_PADDING: f64 = 14.0;
pub const FRAME_LABEL_ROOM: f64 = 30.0;
pub const DEFAULT_NODE_WIDTH: f64 = 280.0;
pub const MAX_GAP: f64 = 2.0 * DEFAULT_NODE_WIDTH;
pub const CANVAS_NODE_HEIGHT: f64 = 230.0;
pub const PAGE_BREAK_ROOM: f64 = 34.0;

/// JavaScript's `Math.round`: halves go up.
pub fn js_round(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 { f + 1.0 } else { f }
}

/// V8's `Math.hypot` (a Kahan sum over the scaled values).
pub fn hypot(a: f64, b: f64) -> f64 {
    if a.is_infinite() || b.is_infinite() {
        return f64::INFINITY;
    }
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    let max = a.abs().max(b.abs());
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut comp) = (0.0f64, 0.0f64);
    for v in [a, b] {
        let n = v.abs() / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    sum.sqrt() * max
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bx {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Rect {
    pub id: String,
    pub b: Bx,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub id: String,
    pub members: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct Layout {
    pub rects: Vec<Rect>,
    pub frames: Vec<Frame>,
    pub locked: HashSet<String>,
}

#[derive(Default)]
pub struct Change {
    pub moved: Vec<String>,
    pub kept: Vec<String>,
    pub before: Option<HashMap<String, Bx>>,
    pub around: bool,
}

#[derive(Debug, Default, PartialEq)]
pub struct Arranged {
    pub points: Vec<(String, f64, f64)>,
    pub frames: Vec<Frame>,
}

fn hits(a: &Bx, b: &Bx) -> bool {
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

pub fn bounding_box(bs: &[Bx]) -> Option<Bx> {
    if bs.is_empty() {
        return None;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for b in bs {
        x0 = x0.min(b.x);
        y0 = y0.min(b.y);
        x1 = x1.max(b.x + b.w);
        y1 = y1.max(b.y + b.h);
    }
    Some(Bx {
        x: x0,
        y: y0,
        w: x1 - x0,
        h: y1 - y0,
    })
}

pub fn group_frame(members: &[Bx]) -> Option<Bx> {
    bounding_box(members).map(|b| Bx {
        x: b.x - GROUP_PADDING,
        y: b.y - GROUP_PADDING,
        w: b.w + 2.0 * GROUP_PADDING,
        h: b.h + 2.0 * GROUP_PADDING,
    })
}

pub fn frame_room(b: Bx) -> Bx {
    Bx {
        y: b.y - FRAME_LABEL_ROOM,
        h: b.h + FRAME_LABEL_ROOM,
        ..b
    }
}

fn reach_of(near: &Bx, gap: f64) -> Bx {
    Bx {
        x: near.x - gap,
        y: near.y - gap,
        w: near.w + 2.0 * gap,
        h: near.h + 2.0 * gap,
    }
}

/// Edge to edge, including diagonals. Empty space inside a frame or selection is not an anchor.
fn gap_vector(b: &Bx, o: &Bx) -> (f64, f64) {
    let into = |at: f64, size: f64, lo: f64, span: f64| {
        if at + size < lo {
            lo - at - size
        } else if at > lo + span {
            lo + span - at
        } else {
            0.0
        }
    };
    (into(b.x, b.w, o.x, o.w), into(b.y, b.h, o.y, o.h))
}

fn within_reach(moving: &[Bx], others: &[Bx]) -> Option<(f64, f64)> {
    let mut best: Option<(f64, f64, f64)> = None;
    for b in moving {
        for o in others {
            let (x, y) = gap_vector(b, o);
            let d = hypot(x, y);
            if d <= MAX_GAP {
                return None;
            }
            if best.is_none_or(|(_, _, bd)| d < bd) {
                best = Some((x, y, d));
            }
        }
    }
    best.map(|(x, y, d)| {
        let scale = (d - MAX_GAP) / d;
        (x * scale, y * scale)
    })
}

fn reached(b: &Bx, occupied: &[Bx]) -> bool {
    occupied.is_empty()
        || occupied.iter().any(|o| {
            let (x, y) = gap_vector(b, o);
            x * x + y * y <= MAX_GAP * MAX_GAP
        })
}

/// Each frame's box from the notes in it.
pub fn frame_boxes(l: &Layout) -> HashMap<String, Bx> {
    let by: HashMap<&str, Bx> = l.rects.iter().map(|r| (r.id.as_str(), r.b)).collect();
    l.frames
        .iter()
        .filter_map(|f| group_frame(&f.members.iter().filter_map(|m| by.get(m.as_str()).copied()).collect::<Vec<_>>()).map(|b| (f.id.clone(), b)))
        .collect()
}

/// The least move that takes `boxes` off `others`.
pub fn nudge(boxes: &[Bx], others: &[Bx]) -> (f64, f64) {
    let clear_at = |dx: f64, dy: f64| {
        !boxes.iter().any(|b| {
            others.iter().any(|o| {
                hits(
                    &Bx {
                        x: b.x + dx,
                        y: b.y + dy,
                        ..*b
                    },
                    o,
                )
            })
        })
    };
    if boxes.is_empty() || clear_at(0.0, 0.0) {
        return (0.0, 0.0);
    }
    let all = bounding_box(boxes).expect("boxes");
    let s = all.w + all.h;
    for r in [s, 4.0 * s, 16.0 * s, f64::INFINITY] {
        let near: Vec<&Bx> = if r.is_infinite() {
            others.iter().collect()
        } else {
            others.iter().filter(|o| hits(o, &reach_of(&all, r + STACK_GAP))).collect()
        };
        let mut xs = vec![0.0f64];
        let mut ys = vec![0.0f64];
        let add = |v: &mut Vec<f64>, n: f64| {
            if !v.contains(&n) {
                v.push(n);
            }
        };
        for b in boxes {
            for o in &near {
                add(&mut xs, o.x - b.w - STACK_GAP - b.x);
                add(&mut xs, o.x + o.w + STACK_GAP - b.x);
                add(&mut ys, o.y - b.h - STACK_GAP - b.y);
                add(&mut ys, o.y + o.h + STACK_GAP - b.y);
            }
        }
        let mut tries: Vec<(f64, f64, f64)> = Vec::new();
        for &x in &xs {
            for &y in &ys {
                let d = hypot(x, y);
                if d <= r {
                    tries.push((x, y, d));
                }
            }
        }
        tries.sort_by(|a, b| {
            (a.2 - b.2)
                .partial_cmp(&0.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then((a.0.abs() - b.0.abs()).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal))
        });
        if let Some(&(x, y, _)) = tries.iter().find(|(x, y, _)| clear_at(*x, *y)) {
            return (x, y);
        }
    }
    (0.0, 0.0)
}

struct Block {
    b: Bx,
    ids: Vec<String>,
    fixed: bool,
    moved: bool,
}

fn owner_of(at: &[Rect], frames: &[Frame]) -> HashMap<String, String> {
    let ids: HashSet<&str> = at.iter().map(|r| r.id.as_str()).collect();
    let mut owner = HashMap::new();
    for f in frames {
        for m in &f.members {
            if ids.contains(m.as_str()) && !owner.contains_key(m) {
                owner.insert(m.clone(), f.id.clone());
            }
        }
    }
    owner
}

fn get<'a>(at: &'a [Rect], id: &str) -> Option<&'a Rect> {
    at.iter().find(|r| r.id == id)
}

/// Inside each frame, the notes a changed note covers drop below it (and what they then cover), `STACK_GAP` apart.
fn push_within(at: &mut [Rect], frames: &[Frame], locked: &HashSet<String>, changed: &HashSet<String>) {
    let owner = owner_of(at, frames);
    for f in frames {
        let mut members: Vec<usize> = (0..at.len()).filter(|&i| owner.get(&at[i].id) == Some(&f.id)).collect();
        if !members.iter().any(|&i| changed.contains(&at[i].id)) {
            continue;
        }
        members.sort_by(|&p, &q| {
            (at[p].b.y - at[q].b.y)
                .partial_cmp(&0.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then((at[p].b.x - at[q].b.x).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal))
        });
        let mut placed: Vec<(Bx, bool)> = Vec::new();
        for i in members {
            let mut moved = changed.contains(&at[i].id);
            if !moved && !locked.contains(&at[i].id) {
                for _ in 0..1000 {
                    let over: Vec<&(Bx, bool)> = placed.iter().filter(|p| p.1 && hits(&at[i].b, &p.0)).collect();
                    if over.is_empty() {
                        break;
                    }
                    at[i].b.y = over.iter().map(|p| p.0.y + p.0.h).fold(f64::NEG_INFINITY, f64::max) + STACK_GAP;
                    moved = true;
                }
            }
            placed.push((at[i].b, moved));
        }
    }
}

fn settle(at: &mut [Rect], frames: &[Frame], locked: &HashSet<String>, changed: &HashSet<String>, around: bool) {
    push_within(at, frames, locked, changed);
    let owner = owner_of(at, frames);
    let mut blocks: Vec<Block> = Vec::new();
    for f in frames {
        let members: Vec<&Rect> = f.members.iter().filter(|m| owner.get(*m) == Some(&f.id)).filter_map(|m| get(at, m)).collect();
        if let Some(b) = group_frame(&members.iter().map(|r| r.b).collect::<Vec<_>>()) {
            blocks.push(Block {
                b: frame_room(b),
                ids: members.iter().map(|r| r.id.clone()).collect(),
                fixed: true,
                moved: members.iter().any(|r| changed.contains(&r.id)),
            });
        }
    }
    for r in at.iter() {
        if !owner.contains_key(&r.id) {
            blocks.push(Block {
                b: r.b,
                ids: vec![r.id.clone()],
                fixed: locked.contains(&r.id) || changed.contains(&r.id),
                moved: changed.contains(&r.id),
            });
        }
    }
    let (mut fixed, mut rest): (Vec<Block>, Vec<Block>) = blocks.into_iter().partition(|b| b.fixed);
    rest.sort_by(|p, q| {
        (p.b.y - q.b.y)
            .partial_cmp(&0.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then((p.b.x - q.b.x).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal))
    });
    fixed.extend(rest);
    let mut placed: Vec<Block> = Vec::new();
    let mut drops: Vec<(Vec<String>, f64)> = Vec::new();
    for mut b in fixed {
        let due = !b.fixed && (!around || b.moved || placed.iter().any(|p| p.moved && hits(&b.b, &p.b)));
        if due {
            let from = b.b.y;
            for _ in 0..1000 {
                let over: Vec<&Block> = placed.iter().filter(|p| hits(&b.b, &p.b)).collect();
                if over.is_empty() {
                    break;
                }
                b.b.y = over.iter().map(|p| p.b.y + p.b.h).fold(f64::NEG_INFINITY, f64::max) + STACK_GAP;
            }
            if b.b.y != from {
                drops.push((b.ids.clone(), b.b.y - from));
                b.moved = true;
            }
        }
        placed.push(b);
    }
    for (ids, dy) in drops {
        for id in ids {
            if let Some(r) = at.iter_mut().find(|r| r.id == id) {
                r.b.y += dy;
            }
        }
    }
}

/// `arrange`: the layout after a change.
pub fn arrange(layout: &Layout, change: &Change) -> Arranged {
    let mut at: Vec<Rect> = layout.rects.clone();
    let has = |id: &str, at: &[Rect]| at.iter().any(|r| r.id == id);
    let moved: Vec<String> = {
        let mut seen = Vec::new();
        for id in &change.moved {
            if has(id, &at) && !seen.contains(id) {
                seen.push(id.clone());
            }
        }
        seen
    };
    let present = |f: &Frame, at: &[Rect]| -> Vec<String> { f.members.iter().filter(|m| has(m, at)).cloned().collect() };
    let whole: HashSet<String> = layout
        .frames
        .iter()
        .filter(|f| {
            let here = present(f, &at);
            if here.is_empty() || !here.iter().any(|m| moved.contains(m)) {
                return false;
            }
            (here.len() > 1 && here.iter().all(|m| moved.contains(m))) || change.before.as_ref().is_some_and(|b| !b.contains_key(&f.id))
        })
        .map(|f| f.id.clone())
        .collect();
    let in_whole: HashSet<String> = layout.frames.iter().filter(|f| whole.contains(&f.id)).flat_map(|f| present(f, &at)).collect();
    let loose: Vec<String> = moved.iter().filter(|id| !in_whole.contains(*id)).cloned().collect();
    let mut out = Arranged::default();

    if !moved.is_empty() && moved.len() < at.len() {
        let moving: Vec<Bx> = at.iter().filter(|r| moved.contains(&r.id)).map(|r| r.b).collect();
        let others: Vec<Bx> = at.iter().filter(|r| !moved.contains(&r.id)).map(|r| r.b).collect();
        if let Some((sx, sy)) = within_reach(&moving, &others) {
            for r in at.iter_mut().filter(|r| moved.contains(&r.id)) {
                r.b.x += sx;
                r.b.y += sy;
            }
        }
    }

    let mut frames: Vec<Frame> = layout.frames.clone();
    if !loose.is_empty() {
        let lead = get(&at, &loose[0]).expect("lead").clone();
        let (cx, cy) = (lead.b.x + lead.b.w / 2.0, lead.b.y + lead.b.h / 2.0);
        let box_of = |f: &Frame| -> Option<Bx> {
            change.before.as_ref().and_then(|b| b.get(&f.id).copied()).or_else(|| {
                group_frame(
                    &present(f, &at)
                        .iter()
                        .filter(|m| !moved.contains(m))
                        .filter_map(|m| get(&at, m))
                        .map(|r| r.b)
                        .collect::<Vec<_>>(),
                )
            })
        };
        let into: Vec<&Frame> = layout
            .frames
            .iter()
            .filter(|f| !whole.contains(&f.id) && box_of(f).is_some_and(|b| cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h))
            .collect();
        let target = into.iter().find(|f| f.members.contains(&lead.id)).or(into.first()).map(|f| f.id.clone());
        frames = layout
            .frames
            .iter()
            .map(|f| {
                if whole.contains(&f.id) {
                    return f.clone();
                }
                let members: Vec<String> = if Some(&f.id) == target.as_ref() {
                    let mut m = f.members.clone();
                    m.extend(loose.iter().filter(|id| !f.members.contains(id)).cloned());
                    m
                } else {
                    f.members.iter().filter(|m| !loose.contains(m)).cloned().collect()
                };
                if members == f.members {
                    return f.clone();
                }
                let next = Frame { id: f.id.clone(), members };
                out.frames.push(next.clone());
                next
            })
            .collect();
    }

    let owner = owner_of(&at, &frames);
    let mut units: Vec<(Vec<String>, bool)> = frames.iter().filter(|f| whole.contains(&f.id)).map(|f| (present(f, &at), true)).collect();
    if !loose.is_empty() {
        units.push((loose.clone(), false));
    }
    for (ids, is_whole) in units {
        if ids.iter().any(|id| layout.locked.contains(id)) {
            continue;
        }
        let own: HashSet<String> = ids.iter().filter_map(|id| owner.get(id).cloned()).collect();
        let mut others: Vec<Bx> = Vec::new();
        for f in &frames {
            if own.contains(&f.id) {
                continue;
            }
            let ms: Vec<Bx> = f
                .members
                .iter()
                .filter(|m| owner.get(*m) == Some(&f.id) && !ids.contains(m))
                .filter_map(|m| get(&at, m))
                .map(|r| r.b)
                .collect();
            if let Some(b) = group_frame(&ms) {
                others.push(frame_room(b));
            }
        }
        for r in &at {
            if !ids.contains(&r.id) && (!owner.contains_key(&r.id) || (!is_whole && owner.get(&r.id).is_some_and(|o| own.contains(o)))) {
                others.push(r.b);
            }
        }
        let rects: Vec<Bx> = ids.iter().filter_map(|id| get(&at, id)).map(|r| r.b).collect();
        let boxes = if is_whole {
            vec![frame_room(group_frame(&rects).expect("members"))]
        } else {
            rects
        };
        let (dx, dy) = nudge(&boxes, &others);
        for r in at.iter_mut().filter(|r| ids.contains(&r.id)) {
            r.b.x += dx;
            r.b.y += dy;
        }
    }

    let changed: HashSet<String> = moved.iter().chain(change.kept.iter()).cloned().collect();
    settle(&mut at, &frames, &layout.locked, &changed, change.around);
    for (r, was) in at.iter().zip(layout.rects.iter()) {
        if moved.contains(&r.id) || r.b.x != was.b.x || r.b.y != was.b.y {
            out.points.push((r.id.clone(), r.b.x, r.b.y));
        }
    }
    out
}

/// `changeOf`: moved (or new) and resized notes.
pub fn change_of(before: &Layout, after: &Layout) -> (Vec<String>, Vec<String>) {
    let was: HashMap<&str, &Bx> = before.rects.iter().map(|r| (r.id.as_str(), &r.b)).collect();
    let (mut moved, mut kept) = (Vec::new(), Vec::new());
    for r in &after.rects {
        match was.get(r.id.as_str()) {
            Some(o) if o.x == r.b.x && o.y == r.b.y => {
                if o.w != r.b.w || o.h != r.b.h {
                    kept.push(r.id.clone());
                }
            }
            _ => moved.push(r.id.clone()),
        }
    }
    (moved, kept)
}

// --- Placing (canvas.ts) ---

fn snap_up(v: f64) -> f64 {
    (v / GRID).ceil() * GRID
}

/// `freeSpot`: the first place `w`×`h` fits `gap` clear of everything and within reach of it.
pub fn free_spot(occupied: &[Bx], w: f64, h: f64) -> (f64, f64) {
    free_spot_gap(occupied, w, h, 52.0)
}

/// `freeSpot` beside `near`: right of it first (or below it, with `below`), then down its column and the one to its right.
pub fn free_spot_near(occupied: &[Bx], w: f64, h: f64, near: Option<&Bx>, below: bool) -> (f64, f64) {
    let gap = 52.0;
    if let Some(n) = near {
        let fits = |x: f64, y: f64| {
            !occupied
                .iter()
                .any(|r| x < r.x + r.w + gap && x + w + gap > r.x && y < r.y + r.h + gap && y + h + gap > r.y)
                && reached(&Bx { x, y, w, h }, occupied)
        };
        let right = |dy: f64| (n.x + n.w + gap, n.y + dy);
        let under = |dy: f64| (n.x, n.y + n.h + gap + dy);
        #[allow(clippy::type_complexity)]
        let passes: Vec<Vec<&dyn Fn(f64) -> (f64, f64)>> = if below {
            vec![vec![&under], vec![&right]]
        } else {
            vec![vec![&right, &under]]
        };
        for pass in passes {
            let mut dy = 0.0;
            while dy <= 6000.0 {
                for at in &pass {
                    let t = at(dy);
                    let (x, y) = (snap_up(t.0), snap_up(t.1));
                    if fits(x, y) {
                        return (x, y);
                    }
                }
                dy += GRID;
            }
        }
    }
    free_spot_gap(occupied, w, h, gap)
}

/// `freeSpot` with its own `gap`.
pub fn free_spot_gap(occupied: &[Bx], w: f64, h: f64, gap: f64) -> (f64, f64) {
    let fits = |x: f64, y: f64| {
        reached(&Bx { x, y, w, h }, occupied)
            && !occupied
                .iter()
                .any(|r| x < r.x + r.w + gap && x + w + gap > r.x && y < r.y + r.h + gap && y + h + gap > r.y)
    };
    if occupied.is_empty() {
        return (0.0, 0.0);
    }
    let top = occupied.iter().map(|r| r.y).fold(f64::INFINITY, f64::min);
    let left = snap_up(occupied.iter().map(|r| r.x).fold(f64::INFINITY, f64::min));
    let right = occupied.iter().map(|r| r.x + r.w).fold(f64::NEG_INFINITY, f64::max);
    let t = (snap_up(right + gap), snap_up(top));
    if fits(t.0, t.1) {
        return t;
    }
    let mut y = snap_up(top);
    while y < top + 40_000.0 {
        let mut x = left;
        while x < left + 4000.0 {
            if fits(x, y) {
                return (x, y);
            }
            x += 104.0;
        }
        y += 104.0;
    }
    let mut lowest = occupied[0];
    for r in occupied {
        if r.y + r.h > lowest.y + lowest.h {
            lowest = *r;
        }
    }
    (snap_up(lowest.x), snap_up(lowest.y + lowest.h + gap))
}

/// `fileNodeWidth`.
pub fn file_node_width(file: &Value) -> f64 {
    if file["fileType"] == "pdf" {
        return 360.0;
    }
    let mime = file["mime"].as_str().unwrap_or("");
    if mime.starts_with("image/") || mime.starts_with("video/") {
        return if file["thumbnailAspectRatio"].as_f64().unwrap_or(1.0) < 0.8 {
            240.0
        } else {
            340.0
        };
    }
    260.0
}

pub(crate) fn diagram_height(body: &[&str]) -> f64 {
    let ls: Vec<&str> = body
        .iter()
        .map(|l| crate::native::text::js_trim(l))
        .filter(|l| !l.is_empty() && !l.starts_with("%%"))
        .collect();
    let head = ls.first().copied().unwrap_or("");
    let n = (ls.len() as f64 - 1.0).max(1.0);
    let flow = head.starts_with("flowchart") || head.starts_with("graph");
    if flow {
        let rest = head.trim_start_matches("flowchart").trim_start_matches("graph");
        let dir = crate::native::text::js_trim(rest);
        let vertical = rest.is_empty() || ((rest.starts_with(char::is_whitespace) || rest.trim().is_empty()) && ["", "TD", "TB", "BT"].contains(&dir));
        return if vertical { 80.0 + 90.0 * n } else { 120.0 + 30.0 * n };
    }
    if head.starts_with("sequenceDiagram") && head[15..].chars().next().is_none_or(|c| !(c.is_alphanumeric() || c == '_')) {
        let skip = [
            "participant",
            "actor",
            "create",
            "autonumber",
            "title",
            "box",
            "end",
            "activate",
            "deactivate",
            "destroy",
        ];
        let count = ls[1..]
            .iter()
            .filter(|l| {
                !skip
                    .iter()
                    .any(|w| l.starts_with(w) && l[w.len()..].chars().next().is_none_or(|c| !(c.is_alphanumeric() || c == '_')))
            })
            .count();
        return 160.0 + 44.0 * count as f64;
    }
    48.0 + 20.0 * body.len() as f64
}

fn has_picture(line: &str) -> bool {
    let u: Vec<u16> = line.encode_utf16().collect();
    let find = |pat: &[u16], from: usize| (from..u.len()).find(|&i| u[i..].starts_with(pat));
    let Some(open) = find(&[33, 91], 0) else { return false };
    let Some(mid) = find(&[93, 40], open) else { return false };
    find(&[41], mid + 3).is_some()
}

/// `estimateNoteHeight`.
pub fn estimate_note_height(text: &str, w: f64) -> f64 {
    let joined = super::format::split_pages(text).join("\n\u{0}page\n");
    let lines: Vec<&str> = joined.split('\n').collect();
    let per_line = (((w - 28.0) / 7.4).floor()).max(16.0);
    static TASK: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s").unwrap());
    let mut h = 44.0;
    let mut counted_tasks = false;
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let t = line.trim_start();
        if !counted_tasks && line.contains('[') && TASK.is_match(line) {
            h += 36.0;
            counted_tasks = true;
        }
        let fence = if t.starts_with("```") {
            Some("```")
        } else if t.starts_with("~~~") {
            Some("~~~")
        } else {
            None
        };
        if let Some(f) = fence {
            let info = t[3..].split_whitespace().next().unwrap_or("");
            let end = (i + 1..lines.len())
                .find(|&j| crate::native::text::js_trim(lines[j]).starts_with(f))
                .unwrap_or(lines.len());
            let body = &lines[(i + 1).min(lines.len())..end];
            h += if info == "mermaid" {
                diagram_height(body)
            } else {
                24.0 + 20.0 * body.len() as f64
            };
            i = end + 1;
            continue;
        }
        let trimmed = crate::native::text::js_trim(line);
        let rule = {
            let s = line.trim_start();
            let s = s.strip_prefix('|').unwrap_or(s).trim_start();
            let s = s.strip_prefix(':').unwrap_or(s);
            s.starts_with("---")
        };
        if line == "\u{0}page" {
            h += PAGE_BREAK_ROOM;
        } else if trimmed.is_empty() {
            h += 8.0;
        } else if rule {
        } else if line.trim_start().starts_with('|') {
            h += 37.0;
        } else if i == 0 && line.get(..8).is_some_and(|s| s.eq_ignore_ascii_case("![cover:")) && has_picture(line) {
            h += js_round(w * 0.4).min(220.0);
        } else if has_picture(line) {
            h += js_round((w - 28.0) * 0.6);
        } else {
            let hashes = line.chars().take_while(|c| *c == '#').count();
            let heading = (1..=6).contains(&hashes) && line[hashes..].starts_with(char::is_whitespace);
            h += ((line.encode_utf16().count() as f64 / per_line).ceil()).max(1.0) * if heading { 30.0 } else { 22.0 };
        }
        i += 1;
    }
    js_round(h).min(6000.0)
}

// --- On a canvas doc ---

use super::doc::{ORIGIN_SERVER, any_of, value_of};
use yrs::{Any, Array, Doc, GetString, Map, MapRef, Out, ReadTxn, Transact};

fn num_of(v: Option<Out>) -> f64 {
    match v {
        Some(Out::Any(Any::Number(n))) => {
            let f = match n {
                yrs::any::Number::Int(i) => i as f64,
                yrs::any::Number::Float(f) => f,
            };
            if f.is_nan() { 0.0 } else { f }
        }
        Some(Out::Any(Any::String(s))) => super::format::js_num(Some(&Value::from(s.to_string())))
            .filter(|n| n.is_finite())
            .unwrap_or(0.0),
        Some(Out::Any(Any::Bool(b))) => f64::from(u8::from(b)),
        _ => 0.0,
    }
}

fn plain<T: ReadTxn>(m: &MapRef, txn: &T, k: &str) -> Option<Value> {
    match m.get(txn, k)? {
        Out::Any(a) => Some(value_of(&a)),
        _ => None,
    }
}

/// `guessHeight`.
fn guess_height<T: ReadTxn>(node: &MapRef, txn: &T, w: f64) -> f64 {
    let ty = plain(node, txn, "type")
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_else(|| "smartNode".into());
    match ty.as_str() {
        "smartNode" => {
            let pages: Vec<String> = match node.get(txn, "pages") {
                Some(Out::YArray(a)) => a
                    .iter(txn)
                    .map(|p| if let Out::YText(t) = p { t.get_string(txn) } else { String::new() })
                    .collect(),
                _ => vec![],
            };
            estimate_note_height(&super::format::join_pages(&pages), w)
        }
        "file" => {
            let ratio = plain(node, txn, "file").and_then(|f| f["thumbnailAspectRatio"].as_f64()).unwrap_or(1.6);
            js_round(w / ratio) + 50.0
        }
        "canvas" => CANVAS_NODE_HEIGHT,
        _ => 200.0,
    }
}

/// `layoutOf` with `heightFrom`: drawn heights where known, else guessed.
pub fn layout_of(doc: &Doc, known: &HashMap<String, f64>) -> Layout {
    let nodes = doc.get_or_insert_map("nodes");
    let groups = doc.get_or_insert_map("groups");
    let txn = doc.transact();
    let mut l = Layout::default();
    let mut list: Vec<(String, MapRef)> = nodes
        .iter(&txn)
        .filter_map(|(k, v)| if let Out::YMap(m) = v { Some((k.to_string(), m)) } else { None })
        .collect();
    list.sort_by(|a, b| a.0.cmp(&b.0));
    for (id, n) in list {
        let w = Some(num_of(n.get(&txn, "w"))).filter(|w| *w != 0.0).unwrap_or(280.0);
        let h = known.get(&id).copied().unwrap_or_else(|| guess_height(&n, &txn, w));
        l.rects.push(Rect {
            id,
            b: Bx {
                x: num_of(n.get(&txn, "x")),
                y: num_of(n.get(&txn, "y")),
                w,
                h,
            },
        });
    }
    let mut frames: Vec<Frame> = groups
        .iter(&txn)
        .filter_map(|(k, v)| {
            let g = if let Out::Any(a) = v { value_of(&a) } else { return None };
            let members = g["memberIDs"]
                .as_array()
                .map(|a| a.iter().filter_map(|m| m.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            Some(Frame { id: k.to_string(), members })
        })
        .collect();
    frames.sort_by(|a, b| a.id.cmp(&b.id));
    l.frames = frames;
    l
}

/// `boxes`: every note, and every frame with its label.
pub fn boxes(doc: &Doc, known: &HashMap<String, f64>) -> Vec<Bx> {
    let l = layout_of(doc, known);
    let mut out: Vec<Bx> = l.rects.iter().map(|r| r.b).collect();
    let fb = frame_boxes(&l);
    let mut ids: Vec<&String> = fb.keys().collect();
    ids.sort();
    out.extend(ids.into_iter().map(|id| frame_room(fb[id])));
    out
}

/// `applyLayout`: places (to 2 decimals), then frames' notes (a frame with none left goes).
pub fn apply_layout(doc: &Doc, a: &Arranged) {
    if a.points.is_empty() && a.frames.is_empty() {
        return;
    }
    let nodes = doc.get_or_insert_map("nodes");
    let groups = doc.get_or_insert_map("groups");
    let mut txn = doc.transact_mut_with(ORIGIN_SERVER);
    let round2 = |v: f64| js_round(v * 100.0) / 100.0;
    for (id, x, y) in &a.points {
        if let Some(Out::YMap(n)) = nodes.get(&txn, id) {
            for (k, v) in [("x", round2(*x)), ("y", round2(*y))] {
                if num_of(n.get(&txn, k)) != v || n.get(&txn, k).is_none() {
                    n.insert(&mut txn, k, any_of(&super::format::jnum(v)));
                }
            }
        }
    }
    for f in &a.frames {
        let Some(Out::Any(g)) = groups.get(&txn, &f.id) else { continue };
        if !f.members.iter().any(|m| nodes.get(&txn, m).is_some()) {
            groups.remove(&mut txn, &f.id);
        } else {
            let mut v = value_of(&g);
            v["memberIDs"] = serde_json::json!(f.members);
            groups.insert(&mut txn, f.id.as_str(), any_of(&v));
        }
    }
}

/// `withLayout(…, {around: true})`: runs `act`, then the rules on what it moved or resized.
pub fn with_layout<T>(doc: &Doc, known: &HashMap<String, f64>, act: impl FnOnce() -> T) -> T {
    let before = layout_of(doc, known);
    let out = act();
    let after = layout_of(doc, known);
    let (moved, kept) = change_of(&before, &after);
    if !moved.is_empty() || !kept.is_empty() {
        apply_layout(
            doc,
            &arrange(
                &after,
                &Change {
                    moved,
                    kept,
                    before: Some(frame_boxes(&before)),
                    around: true,
                },
            ),
        );
    }
    out
}

/// The highest z on the canvas (0 when none).
pub fn max_z(doc: &Doc) -> f64 {
    let nodes = doc.get_or_insert_map("nodes");
    let txn = doc.transact();
    nodes
        .iter(&txn)
        .filter_map(|(_, v)| if let Out::YMap(m) = v { Some(num_of(m.get(&txn, "z"))) } else { None })
        .fold(0.0, f64::max)
}

/// `addFileNode`: a file node at `(x, y)` on top of the rest.
pub fn add_file_node(doc: &Doc, id: &str, x: f64, y: f64, file: &Value, content: &str, w: f64) {
    let now = super::format::iso_now_s();
    let raw = serde_json::json!({ "id": id, "type": "file", "x": js_round(x), "y": js_round(y), "w": w, "z": max_z(doc) + 1.0, "content": content, "file": file, "createdAt": now, "updatedAt": now });
    let block = super::format::decode_block(raw.as_object().expect("an object"), &now);
    super::doc::insert_node(doc, &block, "");
}

/// `createGroup`: a frame around two or more notes.
pub fn create_group(doc: &Doc, ids: &[String], title: &str) -> Option<String> {
    let nodes = doc.get_or_insert_map("nodes");
    let groups = doc.get_or_insert_map("groups");
    let mut members: Vec<String> = Vec::new();
    {
        let txn = doc.transact();
        for id in ids {
            if nodes.get(&txn, id).is_some() && !members.contains(id) {
                members.push(id.clone());
            }
        }
    }
    if members.len() < 2 {
        return None;
    }
    let id = crate::native::text::new_id();
    let v = serde_json::json!({ "title": title, "accentColorHex": "64748b", "createdAt": super::format::iso_now_s(), "memberIDs": members });
    groups.insert(&mut doc.transact_mut_with(ORIGIN_SERVER), id.as_str(), any_of(&v));
    Some(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(id: &str, x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect {
            id: id.into(),
            b: Bx { x, y, w, h },
        }
    }

    #[test]
    fn numbers_as_javascript_has_them() {
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(hypot(3.0, 4.0), 5.0);
    }

    #[test]
    fn a_note_dropped_on_another_is_nudged_off_it_and_a_covered_loose_note_drops() {
        let l = Layout {
            rects: vec![r("A", 0.0, 0.0, 280.0, 100.0), r("B", 10.0, 10.0, 280.0, 100.0)],
            ..Default::default()
        };
        let out = arrange(
            &l,
            &Change {
                moved: vec!["B".into()],
                around: true,
                ..Default::default()
            },
        );
        assert_eq!(out.points.len(), 1);
        let (_, x, y) = &out.points[0];
        assert!(!hits(
            &Bx {
                x: *x,
                y: *y,
                w: 280.0,
                h: 100.0
            },
            &Bx {
                x: 0.0,
                y: 0.0,
                w: 280.0,
                h: 100.0
            }
        ));
    }

    #[test]
    fn a_note_grown_in_a_frame_pushes_the_notes_below_it_in_that_frame() {
        let l = Layout {
            rects: vec![
                r("m1", 0.0, 0.0, 200.0, 200.0),
                r("m2", 0.0, 100.0, 200.0, 100.0),
                r("m3", 300.0, 0.0, 200.0, 50.0),
                r("below", 0.0, 300.0, 200.0, 100.0),
            ],
            frames: vec![Frame {
                id: "f".into(),
                members: vec!["m1".into(), "m2".into(), "m3".into()],
            }],
            ..Default::default()
        };
        let out = arrange(
            &l,
            &Change {
                kept: vec!["m1".into()],
                ..Default::default()
            },
        );
        let at = |id: &str| out.points.iter().find(|p| p.0 == id).map(|p| p.2);
        assert_eq!(at("m2"), Some(200.0 + STACK_GAP));
        assert_eq!(at("m3"), None);
        assert!(at("below").unwrap() > 200.0 + STACK_GAP + 100.0);
    }

    #[test]
    fn a_note_inside_a_frames_box_joins_it() {
        let l = Layout {
            rects: vec![
                r("A", 0.0, 0.0, 280.0, 100.0),
                r("C", 300.0, 0.0, 280.0, 100.0),
                r("N", 150.0, 30.0, 100.0, 20.0),
            ],
            frames: vec![Frame {
                id: "G".into(),
                members: vec!["A".into(), "C".into()],
            }],
            ..Default::default()
        };
        let before = frame_boxes(&Layout {
            rects: l.rects[..2].to_vec(),
            frames: l.frames.clone(),
            ..Default::default()
        });
        let out = arrange(
            &l,
            &Change {
                moved: vec!["N".into()],
                before: Some(before),
                around: true,
                ..Default::default()
            },
        );
        assert_eq!(
            out.frames,
            vec![Frame {
                id: "G".into(),
                members: vec!["A".into(), "C".into(), "N".into()]
            }]
        );
    }

    #[test]
    fn a_note_is_placed_near_the_one_it_names_even_when_the_spots_beside_it_are_taken() {
        let near = Bx {
            x: 0.0,
            y: 0.0,
            w: 300.0,
            h: 200.0,
        };
        let occupied = [
            Bx {
                x: 0.0,
                y: 0.0,
                w: 300.0,
                h: 200.0,
            },
            Bx {
                x: 352.0,
                y: 0.0,
                w: 300.0,
                h: 400.0,
            },
            Bx {
                x: 0.0,
                y: 252.0,
                w: 300.0,
                h: 300.0,
            },
        ];
        let (x, y) = free_spot_near(&occupied, 300.0, 100.0, Some(&near), false);
        assert!(x == 0.0 || x == 352.0);
        assert!(y < 1000.0);
    }

    #[test]
    fn reach_uses_the_closest_pair_and_a_round_corner() {
        let anchor = r("a", 0.0, 0.0, 200.0, 100.0).b;
        let diagonal = r("b", 620.0, 660.0, 200.0, 100.0).b;
        let far = r("c", -2000.0, 0.0, 200.0, 100.0).b;
        assert!(!reached(&diagonal, &[anchor]));
        assert_eq!(within_reach(&[far, diagonal], &[anchor]), Some((-84.0, -112.0)));
        assert!(reached(
            &Bx {
                x: 536.0,
                y: 548.0,
                ..diagonal
            },
            &[anchor]
        ));
    }

    #[test]
    fn free_spots_go_right_then_beside_a_given_note_then_below_and_stay_in_reach() {
        let bx = |x: f64, y: f64, w: f64, h: f64| Bx { x, y, w, h };
        let a = bx(-93.0, -205.0, 280.0, 88.0);
        let at = free_spot(&[bx(-93.0, -205.0, 280.0, 88.0)], 360.0, 154.0);
        assert_eq!(at, (260.0, -182.0));
        assert!(at.0 - (a.x + a.w) >= 52.0);
        assert_eq!(
            free_spot_near(&[bx(-93.0, -205.0, 280.0, 88.0)], 360.0, 154.0, Some(&a), false),
            (260.0, -182.0)
        );
        let right = bx(260.0, -182.0, 360.0, 154.0);
        assert_eq!(
            free_spot_near(&[bx(-93.0, -205.0, 280.0, 88.0), right], 280.0, 88.0, Some(&a), false),
            (-78.0, -52.0)
        );
        assert_eq!(free_spot_near(&[bx(-93.0, -205.0, 280.0, 88.0)], 360.0, 154.0, Some(&a), true), (-78.0, -52.0));
        let under = bx(-93.0, -52.0, 280.0, 200.0);
        assert_eq!(
            free_spot_near(&[bx(-93.0, -205.0, 280.0, 88.0), under], 360.0, 154.0, Some(&a), true),
            (-78.0, 208.0)
        );
        let far = bx(5000.0, 5000.0, 280.0, 100.0);
        let (x, y) = free_spot(&[bx(5000.0, 5000.0, 280.0, 100.0)], 300.0, 100.0);
        assert!((x - far.x).abs() <= far.w + MAX_GAP && (y - far.y).abs() <= far.h + MAX_GAP);
    }

    #[test]
    fn an_old_locked_style_pins_nothing() {
        let manifest = super::super::format::decode_manifest(
            &serde_json::json!({ "id": "C", "title": "Plan", "blocks": [ { "id": "N", "x": 10, "style": { "isLocked": true }, "text": { "title": "Hi" } } ] }),
            "2026-01-01T00:00:00Z",
        )
        .unwrap();
        let doc = Doc::new();
        let folder = super::super::format::FolderDoc {
            manifest,
            bodies: [("N".to_string(), "Hi".to_string())].into(),
        };
        super::super::doc::apply_folder_doc(&doc, &folder, "test");
        let l = layout_of(&doc, &HashMap::new());
        assert_eq!(l.rects.len(), 1);
        assert!(l.locked.is_empty());
    }

    #[test]
    fn free_spots_and_heights() {
        assert_eq!(free_spot(&[], 280.0, 100.0), (0.0, 0.0));
        assert_eq!(
            free_spot(
                &[Bx {
                    x: 0.0,
                    y: 0.0,
                    w: 280.0,
                    h: 100.0
                }],
                280.0,
                100.0
            ),
            (338.0, 0.0)
        );
        assert_eq!(estimate_note_height("# Title\n\nSome words", 280.0), 44.0 + 30.0 + 8.0 + 22.0);
        assert_eq!(estimate_note_height("a\n<!-- page -->\nb", 280.0), 44.0 + 22.0 + 34.0 + 22.0);
        assert_eq!(file_node_width(&serde_json::json!({ "fileType": "pdf" })), 360.0);
        assert_eq!(file_node_width(&serde_json::json!({ "mime": "image/png", "thumbnailAspectRatio": 0.5 })), 240.0);
    }
}
