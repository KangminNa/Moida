// 창 그림: BGRA 픽셀 → JPEG(한도 안으로 줄여 가며) · 96x60 회색 썸네일(화면이 바뀌었는지, Freefall).
// OS와 상관없는 부분이라 Linux에서도 시험한다

use jpeg_encoder::{ColorType, Encoder};

pub const THUMB_W: u32 = 96;
pub const THUMB_H: u32 = 60;

/** BGRA(위에서 아래로, 한 줄 w*4) → JPEG. max 바이트를 넘으면 질 · 크기를 낮춰 다시. 끝내 넘으면 None */
pub fn jpeg_fit(bgra: &[u8], w: u32, h: u32, max: usize) -> Option<Vec<u8>> {
    if w == 0 || h == 0 || bgra.len() < (w * h * 4) as usize {
        return None;
    }
    for (scale, quality) in [
        (1.0, 70),
        (1.0, 50),
        (0.75, 45),
        (0.5, 40),
        (0.35, 35),
        (0.25, 30),
    ] {
        let (sw, sh) = (
            ((w as f32) * scale).max(1.0) as u32,
            ((h as f32) * scale).max(1.0) as u32,
        );
        let rgb = resize_rgb(bgra, w, h, sw, sh);
        let mut out = Vec::new();
        let encoder = Encoder::new(&mut out, quality);
        if encoder
            .encode(&rgb, sw as u16, sh as u16, ColorType::Rgb)
            .is_err()
        {
            return None;
        }
        if out.len() <= max {
            return Some(out);
        }
    }
    None
}

/** 96x60 회색 (칸마다 평균) */
pub fn gray_thumb(bgra: &[u8], w: u32, h: u32) -> Vec<u8> {
    let mut out = vec![0u8; (THUMB_W * THUMB_H) as usize];
    if w == 0 || h == 0 || bgra.len() < (w * h * 4) as usize {
        return out;
    }
    for ty in 0..THUMB_H {
        let (y0, y1) = (
            ty * h / THUMB_H,
            ((ty + 1) * h / THUMB_H).max(ty * h / THUMB_H + 1).min(h),
        );
        for tx in 0..THUMB_W {
            let (x0, x1) = (
                tx * w / THUMB_W,
                ((tx + 1) * w / THUMB_W).max(tx * w / THUMB_W + 1).min(w),
            );
            let (mut sum, mut n) = (0u64, 0u64);
            for y in y0..y1 {
                for x in x0..x1 {
                    let i = ((y * w + x) * 4) as usize;
                    let (b, g, r) = (bgra[i] as u64, bgra[i + 1] as u64, bgra[i + 2] as u64);
                    sum += (r * 299 + g * 587 + b * 114) / 1000;
                    n += 1;
                }
            }
            out[(ty * THUMB_W + tx) as usize] = (sum / n.max(1)) as u8;
        }
    }
    out
}

/** 가장 가까운 점으로 줄이며 BGRA → RGB */
fn resize_rgb(bgra: &[u8], w: u32, h: u32, sw: u32, sh: u32) -> Vec<u8> {
    let mut rgb = Vec::with_capacity((sw * sh * 3) as usize);
    for y in 0..sh {
        let src_y = (y as u64 * h as u64 / sh as u64) as u32;
        for x in 0..sw {
            let src_x = (x as u64 * w as u64 / sw as u64) as u32;
            let i = ((src_y * w + src_x) * 4) as usize;
            rgb.extend_from_slice(&[bgra[i + 2], bgra[i + 1], bgra[i]]);
        }
    }
    rgb
}

#[cfg(test)]
mod tests {
    use super::*;

    fn noise(w: u32, h: u32) -> Vec<u8> {
        let mut seed = 7u32;
        (0..w * h * 4)
            .map(|_| {
                seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
                (seed >> 16) as u8
            })
            .collect()
    }

    #[test]
    fn jpeg_fits_the_limit_by_shrinking() {
        let pixels = noise(800, 600);
        let small = jpeg_fit(&pixels, 800, 600, 40_000).expect("줄여서 들어가야 한다");
        assert!(small.len() <= 40_000);
        assert_eq!(&small[..2], &[0xFF, 0xD8]);
        assert!(jpeg_fit(&pixels, 800, 600, 100).is_none());
        assert!(jpeg_fit(&pixels, 0, 600, 40_000).is_none());
    }

    #[test]
    fn thumb_is_96_by_60_and_follows_brightness() {
        let white = vec![255u8; 200 * 100 * 4];
        let t = gray_thumb(&white, 200, 100);
        assert_eq!(t.len(), 96 * 60);
        assert!(t.iter().all(|&v| v == 255));
        let tiny = vec![0u8; 10 * 5 * 4];
        assert!(gray_thumb(&tiny, 10, 5).iter().all(|&v| v == 0));
    }
}
