//! Plain tar.gz for backups (`host/plain-tar.ts`'s packing): files and folders (a backup also its links), long names as
//! PAX records, in name order; and a read through one, header by header, to check it.

use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use std::io::{Read, Write};
use std::path::Path;

const BLOCK: usize = 512;
const MAX_OCTAL_SIZE: u64 = 8u64.pow(11) - 1;
const MAX_OCTAL_ID: u64 = 8u64.pow(7) - 1;

pub struct Options<'a> {
    /// Packs only this folder inside the root, under its own name.
    pub only: Option<&'a str>,
    /// Leaves out files and folders by their path inside the root and whether it is a folder (never `only` itself).
    pub skip: &'a dyn Fn(&str, bool) -> bool,
    /// For a backup: links stay links, folders keep their modes, entries record their owner.
    pub backup: bool,
    /// The folder is in use: what goes away meanwhile is left out.
    pub live: bool,
}

struct Head<'a> {
    name: &'a str,
    size: u64,
    mode: u32,
    mtime: u64,
    kind: u8,
    link_to: &'a str,
    uid: u64,
    gid: u64,
}

fn octal(n: u64, width: usize) -> String {
    format!("{n:0w$o}\0", w = width - 1)
}

fn put(h: &mut [u8], at: usize, max: usize, s: &[u8]) {
    let n = s.len().min(max);
    h[at..at + n].copy_from_slice(&s[..n]);
}

fn header(head: &Head) -> [u8; BLOCK] {
    let mut h = [0u8; BLOCK];
    put(&mut h, 0, 100, head.name.as_bytes());
    put(&mut h, 100, 8, octal(u64::from(head.mode), 8).as_bytes());
    put(&mut h, 108, 8, octal(if head.uid > MAX_OCTAL_ID { 0 } else { head.uid }, 8).as_bytes());
    put(&mut h, 116, 8, octal(if head.gid > MAX_OCTAL_ID { 0 } else { head.gid }, 8).as_bytes());
    put(&mut h, 124, 12, octal(if head.size > MAX_OCTAL_SIZE { 0 } else { head.size }, 12).as_bytes());
    put(&mut h, 136, 12, octal(head.mtime, 12).as_bytes());
    h[156] = head.kind;
    put(&mut h, 157, 100, head.link_to.as_bytes());
    put(&mut h, 257, 8, b"ustar\x0000");
    let sum: u32 = h
        .iter()
        .enumerate()
        .map(|(i, b)| if (148..156).contains(&i) { 32 } else { u32::from(*b) })
        .sum();
    put(&mut h, 148, 8, format!("{sum:06o}\0 ").as_bytes());
    h
}

/// `<length> <key>=<value>\n`, where the length counts itself.
fn pax_record(key: &str, value: &str) -> Vec<u8> {
    let rest = format!(" {key}={value}\n").len();
    let mut length = rest;
    while length.to_string().len() + rest != length {
        length = length.to_string().len() + rest;
    }
    format!("{length} {key}={value}\n").into_bytes()
}

fn fits(s: &str) -> bool {
    s.len() <= 100 && s.bytes().all(|b| (0x20..=0x7e).contains(&b))
}

fn padding(size: u64) -> usize {
    ((BLOCK as u64 - size % BLOCK as u64) % BLOCK as u64) as usize
}

fn entry_head(w: &mut impl Write, head: &Head) -> std::io::Result<()> {
    let mut records = Vec::new();
    if !fits(head.name) {
        records.extend(pax_record("path", head.name));
    }
    if !head.link_to.is_empty() && !fits(head.link_to) {
        records.extend(pax_record("linkpath", head.link_to));
    }
    if head.size > MAX_OCTAL_SIZE {
        records.extend(pax_record("size", &head.size.to_string()));
    }
    if !records.is_empty() {
        let pax = Head {
            name: "PaxHeader",
            size: records.len() as u64,
            mode: 0o644,
            mtime: head.mtime,
            kind: b'x',
            link_to: "",
            uid: 0,
            gid: 0,
        };
        w.write_all(&header(&pax))?;
        w.write_all(&records)?;
        w.write_all(&vec![0u8; padding(records.len() as u64)])?;
    }
    w.write_all(&header(head))
}

#[cfg(unix)]
fn owner(meta: &std::fs::Metadata, o: &Options) -> (u64, u64) {
    use std::os::unix::fs::MetadataExt;
    if o.backup { (u64::from(meta.uid()), u64::from(meta.gid())) } else { (0, 0) }
}
#[cfg(not(unix))]
fn owner(_: &std::fs::Metadata, _: &Options) -> (u64, u64) {
    (0, 0)
}

#[cfg(unix)]
fn mode_of(meta: &std::fs::Metadata) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o777
}
#[cfg(not(unix))]
fn mode_of(_: &std::fs::Metadata) -> u32 {
    0o644
}

fn seconds(meta: &std::fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs())
}

fn folder(w: &mut impl Write, name: &str, meta: &std::fs::Metadata, o: &Options) -> std::io::Result<()> {
    let (uid, gid) = owner(meta, o);
    let mode = if o.backup && cfg!(unix) { mode_of(meta) } else { 0o755 };
    entry_head(
        w,
        &Head {
            name: &format!("{name}/"),
            size: 0,
            mode,
            mtime: seconds(meta),
            kind: b'5',
            link_to: "",
            uid,
            gid,
        },
    )
}

fn entries(w: &mut impl Write, root: &Path, rel: &str, o: &Options, top: bool) -> std::io::Result<()> {
    let dir = if rel.is_empty() { root.to_path_buf() } else { root.join(rel) };
    let read = match std::fs::read_dir(&dir) {
        Ok(r) => r,
        Err(e) if o.live && !top && e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    let mut items: Vec<(String, std::fs::FileType)> = read
        .flatten()
        .filter_map(|e| Some((e.file_name().into_string().ok()?, e.file_type().ok()?)))
        .collect();
    items.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    for (item, kind) in items {
        let name = if rel.is_empty() { item.clone() } else { format!("{rel}/{item}") };
        if (o.skip)(&name, kind.is_dir()) {
            continue;
        }
        let full = root.join(&name);
        if kind.is_file() {
            let file = match std::fs::File::open(&full) {
                Ok(f) => f,
                Err(e) if o.live && e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            let meta = file.metadata()?;
            let (uid, gid) = owner(&meta, o);
            let size = meta.len();
            let mode = if cfg!(unix) { mode_of(&meta) } else { 0o644 };
            entry_head(
                w,
                &Head {
                    name: &name,
                    size,
                    mode,
                    mtime: seconds(&meta),
                    kind: b'0',
                    link_to: "",
                    uid,
                    gid,
                },
            )?;
            let copied = std::io::copy(&mut file.take(size), w)?;
            // A file cut in place: zeros fill the gap, as GNU tar does
            w.write_all(&vec![0u8; (size - copied) as usize])?;
            w.write_all(&vec![0u8; padding(size)])?;
        } else if kind.is_dir() {
            let meta = match std::fs::metadata(&full) {
                Ok(m) => m,
                Err(e) if o.live && e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            folder(w, &name, &meta, o)?;
            entries(w, root, &name, o, false)?;
        } else if o.backup {
            if kind.is_symlink() {
                let (Ok(meta), Ok(to)) = (std::fs::symlink_metadata(&full), std::fs::read_link(&full)) else {
                    continue;
                };
                let (uid, gid) = owner(&meta, o);
                let to = to.to_string_lossy().into_owned();
                entry_head(
                    w,
                    &Head {
                        name: &name,
                        size: 0,
                        mode: 0o777,
                        mtime: seconds(&meta),
                        kind: b'2',
                        link_to: &to,
                        uid,
                        gid,
                    },
                )?;
            }
        } else {
            return Err(std::io::Error::other(format!("{name}: only files and folders can go in this archive")));
        }
    }
    Ok(())
}

/// The archive of `dir` (or its folder `only`) into `w`, gzipped.
pub fn pack(dir: &Path, w: impl Write, o: &Options) -> std::io::Result<()> {
    let mut gz = GzEncoder::new(w, Compression::default());
    if let Some(only) = o.only {
        folder(&mut gz, only, &std::fs::metadata(dir.join(only))?, o)?;
        entries(&mut gz, dir, only, o, true)?;
    } else {
        entries(&mut gz, dir, "", o, true)?;
    }
    gz.write_all(&[0u8; BLOCK * 2])?;
    gz.finish()?.flush()
}

/// Reads an archive through, header by header and every byte (`checkTar`); its entries' names.
pub fn check(file: &Path) -> std::io::Result<Vec<String>> {
    let mut r = GzDecoder::new(std::io::BufReader::new(std::fs::File::open(file)?));
    let mut names = Vec::new();
    let mut block = [0u8; BLOCK];
    let mut long: Option<String> = None;
    loop {
        r.read_exact(&mut block)?;
        if block.iter().all(|b| *b == 0) {
            return Ok(names);
        }
        let sum: u32 = block
            .iter()
            .enumerate()
            .map(|(i, b)| if (148..156).contains(&i) { 32 } else { u32::from(*b) })
            .sum();
        let field = |at: usize, n: usize| {
            String::from_utf8_lossy(&block[at..at + n])
                .trim_matches(|c: char| c == '\0' || c == ' ')
                .to_string()
        };
        if u32::from_str_radix(&field(148, 8), 8).ok() != Some(sum) {
            return Err(std::io::Error::other("a tar header failed its checksum"));
        }
        let mut size = u64::from_str_radix(&field(124, 12), 8).unwrap_or(0);
        let kind = block[156];
        let name = field(0, 100);
        let mut body = vec![0u8; size as usize];
        r.read_exact(&mut body)?;
        let mut pad = vec![0u8; padding(size)];
        r.read_exact(&mut pad)?;
        if kind == b'x' {
            let text = String::from_utf8_lossy(&body);
            for line in text.lines() {
                if let Some((_, kv)) = line.split_once(' ')
                    && let Some((k, v)) = kv.split_once('=')
                {
                    if k == "path" {
                        long = Some(v.to_string());
                    } else if k == "size" {
                        size = v.parse().unwrap_or(size);
                    }
                }
            }
            let _ = size;
            continue;
        }
        names.push(long.take().unwrap_or(name));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_and_reads_through() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("lib");
        std::fs::create_dir_all(root.join("Proj/Canvas/files")).unwrap();
        std::fs::write(root.join("Proj/Canvas/canvas.json"), "{}").unwrap();
        std::fs::write(root.join("Proj/Canvas/files/a.png"), "x").unwrap();
        let long = "n".repeat(120);
        std::fs::write(root.join(format!("Proj/{long}.md")), "long").unwrap();
        let out = d.path().join("a.tar.gz");
        let skip = |n: &str, dir: bool| dir && n == "lib/Proj/Canvas/files";
        pack(
            d.path(),
            std::fs::File::create(&out).unwrap(),
            &Options {
                only: Some("lib"),
                skip: &skip,
                backup: true,
                live: true,
            },
        )
        .unwrap();
        let names = check(&out).unwrap();
        assert_eq!(
            names,
            vec![
                "lib/".to_string(),
                "lib/Proj/".into(),
                "lib/Proj/Canvas/".into(),
                "lib/Proj/Canvas/canvas.json".into(),
                format!("lib/Proj/{long}.md")
            ]
        );
        assert_eq!(pax_record("path", "x"), b"9 path=x\n".to_vec());
    }
}
