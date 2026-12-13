//! AVIF pictures decoded (sharp's libheif in the earlier engine): the container by `avif-parse`, the AV1 picture by
//! rav1d (dav1d in Rust, through its dav1d API), then YUV to RGBA by the stream's matrix and range, with its alpha.

use image::RgbaImage;
use rav1d::include::dav1d::data::Dav1dData;
use rav1d::include::dav1d::dav1d::{Dav1dContext, Dav1dSettings};
use rav1d::include::dav1d::headers::{
    DAV1D_MC_BT709, DAV1D_MC_BT2020_CL, DAV1D_MC_BT2020_NCL, DAV1D_MC_IDENTITY, DAV1D_PIXEL_LAYOUT_I400, DAV1D_PIXEL_LAYOUT_I420, DAV1D_PIXEL_LAYOUT_I422,
};
use rav1d::include::dav1d::picture::Dav1dPicture;
use rav1d::src::lib::{dav1d_close, dav1d_data_create, dav1d_default_settings, dav1d_get_picture, dav1d_open, dav1d_picture_unref, dav1d_send_data};
use std::mem::MaybeUninit;
use std::ptr::NonNull;

/// True for an ISO-BMFF file branded AVIF.
pub fn is_avif(b: &[u8]) -> bool {
    b.len() >= 12 && &b[4..8] == b"ftyp" && (&b[8..12] == b"avif" || &b[8..12] == b"avis")
}

/// One decoded plane set: size, bit depth, layout, matrix, full range, and the planes as 16-bit samples.
struct Planes {
    w: usize,
    h: usize,
    depth: u32,
    layout: u32,
    matrix: u32,
    full: bool,
    y: Vec<u16>,
    u: Vec<u16>,
    v: Vec<u16>,
    cw: usize,
}

/// Decodes one AV1 still (its OBUs) with rav1d.
fn decode_av1(obus: &[u8], max_pixels: u64) -> Option<Planes> {
    // SAFETY: rav1d's dav1d API, used as dav1d's documentation says: settings defaulted before `open`, data created with
    // `data_create` and filled before `send_data`, every picture unreferenced and the context closed on every path.
    unsafe {
        let mut settings = MaybeUninit::<Dav1dSettings>::uninit();
        dav1d_default_settings(NonNull::new(settings.as_mut_ptr())?);
        let mut settings = settings.assume_init();
        settings.n_threads = 1;
        settings.max_frame_delay = 1;
        settings.frame_size_limit = u32::try_from(max_pixels).unwrap_or(u32::MAX);
        let mut ctx: Option<Dav1dContext> = None;
        if dav1d_open(NonNull::new(&mut ctx), NonNull::new(&mut settings)).0 != 0 {
            return None;
        }
        let out = (|| {
            let mut data = Dav1dData::default();
            let buf = dav1d_data_create(NonNull::new(&mut data), obus.len());
            if buf.is_null() {
                return None;
            }
            std::ptr::copy_nonoverlapping(obus.as_ptr(), buf, obus.len());
            let mut pic = Dav1dPicture::default();
            let mut sent = false;
            for _ in 0..64 {
                if !sent {
                    let r = dav1d_send_data(ctx, NonNull::new(&mut data)).0;
                    if r == 0 || data.sz == 0 {
                        sent = true;
                    } else if r != -libc::EAGAIN {
                        return None;
                    }
                }
                let r = dav1d_get_picture(ctx, NonNull::new(&mut pic)).0;
                if r == 0 {
                    let planes = read_planes(&pic);
                    dav1d_picture_unref(NonNull::new(&mut pic));
                    return planes;
                }
                if r != -libc::EAGAIN {
                    return None;
                }
            }
            None
        })();
        dav1d_close(NonNull::new(&mut ctx));
        out
    }
}

/// SAFETY: `pic` is a picture `dav1d_get_picture` just gave, not yet unreferenced.
unsafe fn read_planes(pic: &Dav1dPicture) -> Option<Planes> {
    let (w, h) = (usize::try_from(pic.p.w).ok()?, usize::try_from(pic.p.h).ok()?);
    let depth = u32::try_from(pic.p.bpc).ok()?;
    let layout = pic.p.layout;
    // SAFETY: the sequence header lives as long as the picture
    let (matrix, full) = pic.seq_hdr.map(|s| unsafe { (s.as_ref().mtrx, s.as_ref().color_range != 0) })?;
    let (cw, ch) = match layout {
        DAV1D_PIXEL_LAYOUT_I400 => (0, 0),
        DAV1D_PIXEL_LAYOUT_I420 => (w.div_ceil(2), h.div_ceil(2)),
        DAV1D_PIXEL_LAYOUT_I422 => (w.div_ceil(2), h),
        _ => (w, h),
    };
    let wide = depth > 8;
    let plane = |i: usize, pw: usize, ph: usize, stride: isize| -> Option<Vec<u16>> {
        let base = pic.data[i]?.as_ptr().cast::<u8>();
        let mut out = Vec::with_capacity(pw * ph);
        for row in 0..ph {
            // SAFETY: rows of `stride` bytes, each at least the plane's width of samples
            unsafe {
                let p = base.offset(stride * row as isize);
                if wide {
                    out.extend(std::slice::from_raw_parts(p.cast::<u16>(), pw));
                } else {
                    out.extend(std::slice::from_raw_parts(p, pw).iter().map(|&b| u16::from(b)));
                }
            }
        }
        Some(out)
    };
    let y = plane(0, w, h, pic.stride[0])?;
    let (u, v) = if cw == 0 {
        (vec![], vec![])
    } else {
        (plane(1, cw, ch, pic.stride[1])?, plane(2, cw, ch, pic.stride[1])?)
    };
    Some(Planes {
        w,
        h,
        depth,
        layout,
        matrix,
        full,
        y,
        u,
        v,
        cw,
    })
}

/// Kr and Kb of a matrix (BT.601 when unspecified).
fn coefficients(matrix: u32) -> (f32, f32) {
    match matrix {
        DAV1D_MC_BT709 => (0.2126, 0.0722),
        DAV1D_MC_BT2020_NCL | DAV1D_MC_BT2020_CL => (0.2627, 0.0593),
        _ => (0.299, 0.114),
    }
}

fn to_rgba(p: &Planes, alpha: Option<&Planes>, premultiplied: bool) -> RgbaImage {
    let max = ((1u32 << p.depth) - 1) as f32;
    let (kr, kb) = coefficients(p.matrix);
    let kg = 1.0 - kr - kb;
    let shift = 1u32 << (p.depth - 8);
    let (y_off, y_scale, c_scale) = if p.full {
        (0.0, 1.0 / max, 1.0 / max)
    } else {
        (16.0 * shift as f32, 1.0 / (219.0 * shift as f32), 1.0 / (224.0 * shift as f32))
    };
    let half = (1u32 << (p.depth - 1)) as f32;
    let (sx, sy) = match p.layout {
        DAV1D_PIXEL_LAYOUT_I420 => (1, 1),
        DAV1D_PIXEL_LAYOUT_I422 => (1, 0),
        _ => (0, 0),
    };
    let byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    let mut img = RgbaImage::new(p.w as u32, p.h as u32);
    for row in 0..p.h {
        for col in 0..p.w {
            let yv = (f32::from(p.y[row * p.w + col]) - y_off) * y_scale;
            let (r, g, b) = if p.u.is_empty() {
                (yv, yv, yv)
            } else {
                let at = (row >> sy) * p.cw + (col >> sx);
                let (u, v) = (f32::from(p.u[at]), f32::from(p.v[at]));
                if p.matrix == DAV1D_MC_IDENTITY {
                    // GBR in the Y, U and V planes
                    let c = |s: f32| (s - y_off) * y_scale;
                    (c(v), yv, c(u))
                } else {
                    let (cb, cr) = ((u - half) * c_scale, (v - half) * c_scale);
                    let r = yv + 2.0 * (1.0 - kr) * cr;
                    let b = yv + 2.0 * (1.0 - kb) * cb;
                    (r, (yv - kr * r - kb * b) / kg, b)
                }
            };
            let a = alpha.map_or(1.0, |a| {
                let amax = ((1u32 << a.depth) - 1) as f32;
                let s = f32::from(a.y.get(row * a.w + col).copied().unwrap_or(amax as u16));
                if a.full {
                    s / amax
                } else {
                    let sh = (1u32 << (a.depth - 8)) as f32;
                    (s - 16.0 * sh) / (219.0 * sh)
                }
            });
            let un = |c: f32| if premultiplied && a > 0.0 { c / a } else { c };
            img.put_pixel(col as u32, row as u32, image::Rgba([byte(un(r)), byte(un(g)), byte(un(b)), byte(a)]));
        }
    }
    img
}

/// An AVIF picture as RGBA, refused past `max_pixels`.
pub fn decode(bytes: &[u8], max_pixels: u64) -> Option<RgbaImage> {
    let data = avif_parse::read_avif(&mut std::io::Cursor::new(bytes)).ok()?;
    let meta = data.primary_item_metadata().ok()?;
    if u64::from(meta.max_frame_width.get()) * u64::from(meta.max_frame_height.get()) > max_pixels {
        return None;
    }
    let color = decode_av1(&data.primary_item, max_pixels)?;
    let alpha = data
        .alpha_item
        .as_ref()
        .and_then(|a| decode_av1(a, max_pixels))
        .filter(|a| a.w == color.w && a.h == color.h);
    Some(to_rgba(&color, alpha.as_ref(), data.premultiplied_alpha))
}

/// An AVIF picture's size, from its AV1 sequence header.
pub fn dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let data = avif_parse::read_avif(&mut std::io::Cursor::new(bytes)).ok()?;
    let meta = data.primary_item_metadata().ok()?;
    Some((meta.max_frame_width.get(), meta.max_frame_height.get()))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Made by sharp: 48×32, left half red, right half translucent blue (4:2:0, 8-bit, with alpha), and a 4:4:4 lossless one
    const LOSSY: &[u8] = include_bytes!("../../../tests/fixtures/split.avif");
    const LOSSLESS: &[u8] = include_bytes!("../../../tests/fixtures/split-lossless.avif");

    #[test]
    fn decodes_colour_and_alpha() {
        for (bytes, tolerance) in [(LOSSY, 24), (LOSSLESS, 2)] {
            assert!(is_avif(bytes));
            assert_eq!(dimensions(bytes), Some((48, 32)));
            let img = decode(bytes, 10_000).expect("decoded");
            assert_eq!(img.dimensions(), (48, 32));
            let near = |got: [u8; 4], want: [u8; 4]| got.iter().zip(want).all(|(g, w)| g.abs_diff(w) <= tolerance);
            assert!(near(img.get_pixel(6, 16).0, [255, 0, 0, 255]), "{:?}", img.get_pixel(6, 16));
            assert!(near(img.get_pixel(40, 16).0, [0, 0, 255, 128]), "{:?}", img.get_pixel(40, 16));
        }
        assert!(decode(LOSSY, 100).is_none());
        assert!(decode(b"not a picture", 100).is_none());
    }
}
