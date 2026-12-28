// 창 그림: BGRA 픽셀 → JPEG(한도 안으로 줄여 가며) · 96x60 회색 썸네일(화면이 바뀌었는지, Freefall).
// OS와 상관없는 부분이라 Linux에서도 시험한다

use jpeg_encoder::{ColorType, Encoder};
use serde_json::Value;

use crate::proto::{self, DeskError};

pub const THUMB_W: u32 = 96;
pub const THUMB_H: u32 = 60;
/** 보내는 사진의 긴 변 (px). 넘으면 모델이 스스로 줄여 본다 */
const LONG: f64 = 1500.0;
/** 크게 볼 자리의 가장 짧은 변 (px) */
const CROP_MIN: u32 = 16;

/** BGRA(위에서 아래로, 한 줄 w*4) → (JPEG, 그 그림의 가로, 세로). max 바이트를 넘으면 질 · 크기를 낮춰 다시. 끝내 넘으면 None */
pub fn jpeg_fit(bgra: &[u8], w: u32, h: u32, max: usize) -> Option<(Vec<u8>, u32, u32)> {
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
            return Some((out, sw, sh));
        }
    }
    None
}

/** 거의 다 검은 그림인가 (200분의 199 넘게). 찍기를 막은 창 · 최소화한 창 · 화면 밖에 그리는 창은 검게 나온다 */
pub fn blank(bgra: &[u8]) -> bool {
    let (mut dark, mut all) = (0usize, 0usize);
    // 네 점에 하나씩만 본다 (큰 창도 빨리)
    for px in bgra.as_chunks::<4>().0.iter().step_by(4) {
        all += 1;
        if px[0] < 8 && px[1] < 8 && px[2] < 8 {
            dark += 1;
        }
    }
    all > 0 && dark * 200 >= all * 199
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

/** 그림 안의 네모 (픽셀, 왼쪽 위 0) */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
}

/** 창 하나의 그림과 화면에서의 자리 */
pub struct Layer {
    pub pixels: Vec<u8>,
    pub area: Area,
}

/** 아래에서 위로 겹쳐 한 장으로 (Moda 자리: 창과 그 창이 띄운 메뉴 · 묻는 창). 빈 곳은 칠한다. 돌려주는 자리는 모두를 담는 네모 */
pub fn compose(layers: &[Layer]) -> Option<(Vec<u8>, Area)> {
    let first = layers.first()?.area;
    let (mut x0, mut y0) = (first.x, first.y);
    let (mut x1, mut y1) = (first.x + first.w, first.y + first.h);
    for Layer { area, .. } in layers {
        (x0, y0) = (x0.min(area.x), y0.min(area.y));
        (x1, y1) = (x1.max(area.x + area.w), y1.max(area.y + area.h));
    }
    let (w, h) = (x1 - x0, y1 - y0);
    if !(1..=SIDE_MAX).contains(&w) || !(1..=SIDE_MAX).contains(&h) {
        return None;
    }
    let mut out = PAINT.repeat((w * h) as usize);
    for Layer { pixels, area } in layers {
        let row = (area.w.max(0) * 4) as usize;
        if row == 0 || pixels.len() < row * area.h.max(0) as usize {
            continue;
        }
        for (y, line) in pixels.chunks_exact(row).take(area.h as usize).enumerate() {
            let at = (((area.y - y0 + y as i64) * w + area.x - x0) * 4) as usize;
            out[at..at + row].copy_from_slice(line);
        }
    }
    Some((out, Area { x: x0, y: y0, w, h }))
}

/** 겹친 그림의 한 변 한도 (px) */
const SIDE_MAX: i64 = 8000;

/** 칠하는 색 (BGRA) */
const PAINT: [u8; 4] = [40, 40, 40, 255];

/**
 * 화면 전체 그림에서 가릴 창을 검게 칠한다 (H4e). layers는 아래에서 위로 (창, 가릴까).
 * 가릴 창은 그 자리를 칠하고, 가리지 않을 창은 찍은 그림으로 되돌린다: 가릴 창 위에 올라온 창은 보이고,
 * 그 위에 또 가릴 창이 있으면 다시 칠해진다 (맨 위 것이 이긴다).
 * only면 바탕부터 칠한다: 가리지 않을 창의 자리만 남는다 (앱 하나의 권한으로 볼 때, V1)
 */
pub fn mask(bgra: &mut [u8], w: u32, h: u32, layers: &[(Area, bool)], only: bool) {
    let nothing = !only && !layers.iter().any(|l| l.1);
    if w == 0 || h == 0 || bgra.len() < (w * h * 4) as usize || nothing {
        return;
    }
    let shot = bgra.to_vec();
    if only {
        for px in bgra.as_chunks_mut::<4>().0 {
            *px = PAINT;
        }
    }
    for (area, hide) in layers {
        let (x0, y0) = (
            area.x.clamp(0, w as i64) as usize,
            area.y.clamp(0, h as i64) as usize,
        );
        let x1 = (area.x + area.w).clamp(0, w as i64) as usize;
        let y1 = (area.y + area.h).clamp(0, h as i64) as usize;
        if x1 <= x0 || y1 <= y0 {
            continue;
        }
        for y in y0..y1 {
            let (a, b) = ((y * w as usize + x0) * 4, (y * w as usize + x1) * 4);
            if *hide {
                for px in bgra[a..b].chunks_mut(4) {
                    px.copy_from_slice(&PAINT);
                }
            } else {
                bgra[a..b].copy_from_slice(&shot[a..b]);
            }
        }
    }
}

/** 넓이가 area(px) · 긴 변이 LONG을 넘으면 칸마다 평균 내어 줄인다 (V1). 모델은 큰 그림을 스스로 줄여 보므로
 * 미리 줄여야 모델이 말한 좌표가 이 그림의 좌표다. 평균이라 작은 글자도 읽힌다. area 0이면 그대로 */
pub fn shrink(bgra: Vec<u8>, w: u32, h: u32, area: u64) -> (Vec<u8>, u32, u32) {
    let fits = (w as u64) * (h as u64) <= area && f64::from(w.max(h)) <= LONG;
    if area == 0 || w == 0 || h == 0 || fits || bgra.len() < (w * h * 4) as usize {
        return (bgra, w, h);
    }
    let by_area = (area as f64 / (f64::from(w) * f64::from(h))).sqrt();
    let scale = by_area.min(LONG / f64::from(w.max(h))).min(1.0);
    let to = |v: u32| ((f64::from(v) * scale).round() as u32).max(1);
    let (sw, sh) = (to(w), to(h));
    // 이 칸이 덮는 원래 점들 (적어도 하나)
    let span = |i: u32, from: u32, small: u32| {
        let a = (u64::from(i) * u64::from(from) / u64::from(small)) as u32;
        let b = (u64::from(i + 1) * u64::from(from)).div_ceil(u64::from(small)) as u32;
        (a, b.min(from).max(a + 1))
    };
    let mut out = Vec::with_capacity((sw * sh * 4) as usize);
    for y in 0..sh {
        let (y0, y1) = span(y, h, sh);
        for x in 0..sw {
            let (x0, x1) = span(x, w, sw);
            let mut sum = [0u32; 3];
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = ((sy * w + sx) * 4) as usize;
                    for (c, s) in sum.iter_mut().enumerate() {
                        *s += u32::from(bgra[i + c]);
                    }
                }
            }
            let n = (y1 - y0) * (x1 - x0);
            out.extend(sum.iter().map(|s| (s / n) as u8));
            out.push(255);
        }
    }
    (out, sw, sh)
}

/** 그림의 한 부분만 크게 (V5a). crop은 [왼쪽, 위, 오른쪽, 아래]를 0~1로. 줄이지 않고 잘라 두 배까지 키우되
 * area · LONG 안이다: 화면 전체를 줄인 사진에서는 작은 글자를 잘못 읽는다. 너무 작은 자리면 None */
pub fn close_up(
    bgra: &[u8],
    w: u32,
    h: u32,
    crop: [f64; 4],
    area: u64,
) -> Option<(Vec<u8>, u32, u32)> {
    if bgra.len() < (w as usize) * (h as usize) * 4 || crop.iter().any(|v| !v.is_finite()) {
        return None;
    }
    let at = |v: f64, size: u32| (v.clamp(0.0, 1.0) * f64::from(size)).round() as u32;
    let (x0, y0, x1, y1) = (
        at(crop[0], w),
        at(crop[1], h),
        at(crop[2], w),
        at(crop[3], h),
    );
    if x1 < x0 + CROP_MIN || y1 < y0 + CROP_MIN {
        return None;
    }
    let (cw, ch) = (x1 - x0, y1 - y0);
    let mut cut = Vec::with_capacity((cw * ch * 4) as usize);
    for y in y0..y1 {
        let from = ((y * w + x0) * 4) as usize;
        cut.extend_from_slice(&bgra[from..from + (cw * 4) as usize]);
    }
    let by_area = (area as f64 / (f64::from(cw) * f64::from(ch))).sqrt();
    let scale = by_area.min(LONG / f64::from(cw.max(ch))).min(2.0);
    if scale <= 1.0 {
        return Some(shrink(cut, cw, ch, area));
    }
    let to = |v: u32| (f64::from(v) * scale).round() as u32;
    let (sw, sh) = (to(cw), to(ch));
    Some((enlarge(&cut, cw, ch, sw, sh), sw, sh))
}

/** 네 점 사이를 섞어 키운다 */
fn enlarge(bgra: &[u8], w: u32, h: u32, sw: u32, sh: u32) -> Vec<u8> {
    // 새 점이 놓이는 원래 두 점과 섞는 몫
    let between = |i: u32, small: u32, big: u32| {
        let at = ((f64::from(i) + 0.5) * f64::from(small) / f64::from(big) - 0.5)
            .clamp(0.0, f64::from(small - 1));
        let a = at.floor() as u32;
        (a, (a + 1).min(small - 1), at - at.floor())
    };
    let mut out = Vec::with_capacity((sw * sh * 4) as usize);
    for y in 0..sh {
        let (y0, y1, fy) = between(y, h, sh);
        for x in 0..sw {
            let (x0, x1, fx) = between(x, w, sw);
            for c in 0..3u32 {
                let px = |x: u32, y: u32| f64::from(bgra[((y * w + x) * 4 + c) as usize]);
                let top = px(x0, y0) * (1.0 - fx) + px(x1, y0) * fx;
                let low = px(x0, y1) * (1.0 - fx) + px(x1, y1) * fx;
                out.push((top * (1.0 - fy) + low * fy).round() as u8);
            }
            out.push(255);
        }
    }
    out
}

/** 찍은 화면 → 보낼 크기: crop이 있으면 그 부분만 크게, 없으면 전체를 area까지 줄여서 */
pub fn sized(
    bgra: Vec<u8>,
    w: u32,
    h: u32,
    args: &Value,
) -> Result<(Vec<u8>, u32, u32), DeskError> {
    let area = proto::number(args, "area", 0).max(0) as u64;
    let Some(list) = args.get("crop").and_then(Value::as_array) else {
        return Ok(shrink(bgra, w, h, area));
    };
    let v: Vec<f64> = list.iter().filter_map(Value::as_f64).collect();
    <[f64; 4]>::try_from(v)
        .ok()
        .and_then(|crop| close_up(&bgra, w, h, crop, area))
        .ok_or_else(|| DeskError::new("not_found", "크게 볼 자리가 너무 작거나 화면 밖이에요"))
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

    #[test]
    fn 창과_그_창이_띄운_메뉴를_한_장으로_겹친다() {
        let one = |v: u8, x, y, w: i64, h: i64| Layer {
            pixels: vec![v; (w * h * 4) as usize],
            area: Area { x, y, w, h },
        };
        // 창(4x2, 왼쪽 위 10 · 10) 위에 오른쪽 아래로 삐져나온 메뉴(2x2)
        let (px, area) = compose(&[one(1, 10, 10, 4, 2), one(2, 13, 11, 2, 2)]).unwrap();
        assert_eq!((area.x, area.y, area.w, area.h), (10, 10, 5, 3));
        let at = |x: usize, y: usize| px[(y * 5 + x) * 4];
        assert_eq!([at(0, 0), at(3, 0), at(4, 0)], [1, 1, PAINT[0]]);
        assert_eq!([at(2, 1), at(3, 1), at(4, 2)], [1, 2, 2]);
        assert!(compose(&[]).is_none());
        assert!(compose(&[one(1, 0, 0, 1, 1), one(1, 9000, 0, 1, 1)]).is_none());
    }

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
        let (small, w, h) = jpeg_fit(&pixels, 800, 600, 40_000).expect("줄여서 들어가야 한다");
        assert!(small.len() <= 40_000);
        assert_eq!(&small[..2], &[0xFF, 0xD8]);
        // 돌려준 크기는 줄인 그림의 것이다 (찍은 창의 크기가 아니다)
        assert!(w < 800 && h < 600 && w * 3 == h * 4);
        assert!(jpeg_fit(&pixels, 800, 600, 100).is_none());
        assert!(jpeg_fit(&pixels, 0, 600, 40_000).is_none());
    }

    #[test]
    fn blank_means_almost_all_black() {
        assert!(blank(&vec![0u8; 64 * 64 * 4]));
        assert!(!blank(&noise(64, 64)));
        let mut one = vec![0u8; 64 * 64 * 4];
        one[..64 * 4 * 8].fill(200);
        assert!(!blank(&one));
        assert!(!blank(&[]));
    }

    #[test]
    fn mask_paints_hidden_and_keeps_windows_above() {
        let (w, h) = (10u32, 4u32);
        let mut px = vec![200u8; (w * h * 4) as usize];
        let area = |x, w| Area { x, y: 0, w, h: 4 };
        // 아래: 가릴 창 0~6, 그 위: 보일 창 4~8, 맨 위: 가릴 창 7~9
        mask(
            &mut px,
            w,
            h,
            &[(area(0, 6), true), (area(4, 4), false), (area(7, 3), true)],
            false,
        );
        let at = |x: usize| px[x * 4];
        assert_eq!((at(0), at(3)), (40, 40));
        assert_eq!((at(4), at(6)), (200, 200));
        assert_eq!((at(7), at(9)), (40, 40));
        // 가릴 창이 없으면 그대로, 그림 밖 네모는 잘라 낸다
        let mut same = vec![9u8; (w * h * 4) as usize];
        mask(&mut same, w, h, &[(area(-5, 30), false)], false);
        assert!(same.iter().all(|&v| v == 9));
        mask(&mut same, w, h, &[(area(-5, 7), true)], false);
        assert_eq!(same[0], 40);
        assert_eq!(same[2 * 4], 9);
        // only: 가리지 않을 창의 자리만 남고 바탕은 칠한다
        let mut one = vec![9u8; (w * h * 4) as usize];
        mask(&mut one, w, h, &[(area(2, 3), false)], true);
        assert_eq!((one[0], one[2 * 4], one[4 * 4], one[5 * 4]), (40, 9, 9, 40));
    }

    #[test]
    fn close_up_cuts_and_enlarges() {
        // 왼쪽 절반은 검고 오른쪽 절반은 흰 200x100
        let px: Vec<u8> = (0..200u32 * 100)
            .flat_map(|i| [if i % 200 < 100 { 0 } else { 250 }; 4])
            .collect();
        let (out, w, h) = close_up(&px, 200, 100, [0.5, 0.0, 1.0, 1.0], 1_000_000).unwrap();
        assert_eq!((w, h, out.len()), (200, 200, 200 * 200 * 4));
        assert!(out.as_chunks::<4>().0.iter().all(|p| p[0] == 250));
        // 넓은 자리는 두 배보다 덜 키우고, 한도를 넘으면 줄인다
        let big = vec![9u8; 1920 * 1080 * 4];
        let (_, w, h) = close_up(&big, 1920, 1080, [0.0, 0.0, 0.4, 0.8], 1_000_000).unwrap();
        assert!(w > 768 && h > 864 && w * h <= 1_002_000);
        let (_, w, h) = close_up(&big, 1920, 1080, [-1.0, 0.0, 2.0, 1.0], 1_000_000).unwrap();
        assert!(w * h <= 1_002_000);
        // 너무 작은 자리 · 뒤집힌 자리
        assert!(close_up(&big, 1920, 1080, [0.5, 0.5, 0.501, 0.9], 1_000_000).is_none());
        assert!(close_up(&big, 1920, 1080, [0.9, 0.0, 0.1, 1.0], 1_000_000).is_none());
        assert!(close_up(&big, 1920, 1080, [f64::NAN, 0.0, 0.1, 1.0], 1_000_000).is_none());
    }

    #[test]
    fn sized_reads_the_crop_from_args() {
        let px = vec![9u8; 400 * 200 * 4];
        let of = |args| sized(px.clone(), 400, 200, &args).map(|(_, w, h)| (w, h));
        assert_eq!(
            of(serde_json::json!({ "area": 1_000_000 })).ok(),
            Some((400, 200))
        );
        let crop = serde_json::json!({ "area": 1_000_000, "crop": [0, 0, 0.5, 0.5] });
        assert_eq!(of(crop).ok(), Some((400, 200)));
        assert!(of(serde_json::json!({ "area": 1_000_000, "crop": [0, 0, 1] })).is_err());
    }

    #[test]
    fn shrink_averages_down_to_the_area() {
        let (px, w, h) = shrink(vec![100u8; 1920 * 1080 * 4], 1920, 1080, 1_000_000);
        assert_eq!((w, h), (1333, 750));
        assert_eq!(px.len(), (w * h * 4) as usize);
        assert_eq!(&px[..4], &[100, 100, 100, 255]);
        // 가로로 긴 화면은 긴 변도 본다
        let (_, w, h) = shrink(vec![0u8; 3000 * 100 * 4], 3000, 100, 1_000_000);
        assert_eq!((w, h), (1500, 50));
        // 작으면 그대로, 0이면 줄이지 않는다
        assert_eq!(shrink(vec![1u8; 40], 5, 2, 1_000_000).1, 5);
        assert_eq!(shrink(vec![1u8; 1920 * 1080 * 4], 1920, 1080, 0).1, 1920);
        // 흑백 줄무늬는 회색이 된다
        let stripes: Vec<u8> = (0..4u32 * 4)
            .flat_map(|i| [if i % 2 == 0 { 0 } else { 200 }; 4])
            .collect();
        assert_eq!(shrink(stripes, 4, 4, 4).0[0], 100);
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
