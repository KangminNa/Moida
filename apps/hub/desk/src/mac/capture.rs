// 창 하나만 찍는다 (screencapture -l <창 id>, 화면 전체는 찍지 않는다). 가려져 있어도 그 창의 그림이 나온다.
// 받은 PNG는 ImageIO로 풀어 BGRA로 그려 Windows와 같은 picture 함수에 넘긴다.
// 화면 기록 권한은 허브 앱의 것이다 (screencapture는 허브의 자식이라 그 권한을 쓴다).
// 레티나 화면은 두 배로 찍힌다: 창의 점 크기로 줄여 그린다 (같은 바이트에 글자가 더 또렷하다, H4d)

use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::PathBuf;

use base64::Engine;
use core_foundation::base::TCFType;
use core_foundation::data::CFData;
use serde_json::{json, Value};

use super::ffi::{self, CGPoint, CGRect, CGSize};
use crate::picture;
use crate::proto::{DeskError, DeskResult};

/** kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little = BGRA */
const BGRA: u32 = 2 | (2 << 12);
const SIDE_MAX: usize = 8000;
/** screencapture를 기다리는 시간. 넘으면 끝낸다 (손가락이 묶이지 않게) */
const CAPTURE_MS: u64 = 5000;

/** args의 area · crop이면 화면 사진처럼 그 크기로 (picture::sized) */
pub fn shot(window: u32, bounds: CGRect, max: usize, args: &Value) -> DeskResult {
    let (pixels, w, h) = grab(window, Some(bounds.size))?;
    let (pixels, w, h) = picture::sized(pixels, w, h, args)?;
    let (jpeg, width, height) = picture::jpeg_fit(&pixels, w, h, max)
        .ok_or_else(|| DeskError::new("too_large", "창이 너무 커서 싣지 못했어요"))?;
    Ok(json!({
        "type": "image/jpeg",
        "image": base64::engine::general_purpose::STANDARD.encode(jpeg),
        "width": width,
        "height": height,
    }))
}

pub fn thumb(window: u32) -> DeskResult {
    let (pixels, w, h) = grab(window, None)?;
    let gray = picture::gray_thumb(&pixels, w, h);
    Ok(json!({ "gray": base64::engine::general_purpose::STANDARD.encode(gray) }))
}

/** 창의 BGRA 픽셀 (위에서 아래로) */
fn grab(window: u32, fit: Option<CGSize>) -> Result<(Vec<u8>, u32, u32), DeskError> {
    if !unsafe { ffi::CGPreflightScreenCaptureAccess() } {
        return Err(DeskError::new(
            "os_permission",
            "화면 기록 권한이 없어요. 허브 앱에서 권한을 켜 주세요",
        ));
    }
    let png = screencapture(
        &["-o".into(), "-l".into(), window.to_string()],
        &window.to_string(),
    )?;
    let (pixels, w, h) = decode(&png, fit)?;
    if picture::blank(&pixels) {
        return Err(DeskError::new(
            "secure",
            "창이 검게만 찍혀요 (캡처를 막은 창일 수 있어요). tree로 읽어 보세요",
        ));
    }
    Ok((pixels, w, h))
}

/** 나만 읽는 임시 폴더에 찍고 읽은 뒤 지운다. how: 창(-o -l id) · 화면(-D n) */
pub(super) fn screencapture(how: &[String], name: &str) -> Result<Vec<u8>, DeskError> {
    let dir = std::env::temp_dir().join(format!("moida-desk-{}", std::process::id()));
    let _ = std::fs::DirBuilder::new().mode(0o700).create(&dir);
    let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    let file: PathBuf = dir.join(format!("{name}.png"));
    let _ = std::fs::remove_file(&file);
    let mut child = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-x", "-t", "png"])
        .args(how)
        .arg(&file)
        .spawn()
        .map_err(|e| DeskError::new("error", format!("screencapture를 띄우지 못했어요: {e}")))?;
    let started = std::time::Instant::now();
    let ok = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if started.elapsed().as_millis() < u128::from(CAPTURE_MS) => {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = std::fs::remove_file(&file);
                return Err(DeskError::new("timeout", "창을 찍는 데 너무 오래 걸려요"));
            }
        }
    };
    let bytes = std::fs::read(&file);
    let _ = std::fs::remove_file(&file);
    match bytes {
        Ok(b) if ok && !b.is_empty() => Ok(b),
        _ => Err(DeskError::new(
            "not_found",
            "창이 보이지 않아요 (최소화했나요?)",
        )),
    }
}

/** PNG → BGRA (ImageIO · 비트맵 문맥). fit(창의 점 크기)보다 훨씬 크게 찍혔으면 그 크기로 줄여 그린다 */
pub(super) fn decode(png: &[u8], fit: Option<CGSize>) -> Result<(Vec<u8>, u32, u32), DeskError> {
    let fail = || DeskError::new("error", "창 그림을 읽지 못했어요");
    let data = CFData::from_buffer(png);
    unsafe {
        let source = ffi::take(ffi::CGImageSourceCreateWithData(
            data.as_concrete_TypeRef(),
            std::ptr::null(),
        ))
        .ok_or_else(fail)?;
        let image =
            ffi::CGImageSourceCreateImageAtIndex(source.as_CFTypeRef(), 0, std::ptr::null());
        if image.is_null() {
            return Err(fail());
        }
        let (w, h) = (ffi::CGImageGetWidth(image), ffi::CGImageGetHeight(image));
        if w == 0 || h == 0 || w > SIDE_MAX || h > SIDE_MAX {
            ffi::CGImageRelease(image);
            return Err(DeskError::new("too_large", "창 그림의 크기가 맞지 않아요"));
        }
        let (w, h) = match fit {
            Some(s) if s.width >= 1.0 && w as f64 >= s.width * 1.5 => {
                let scale = s.width / w as f64;
                (
                    s.width.round() as usize,
                    ((h as f64 * scale).round() as usize).max(1),
                )
            }
            _ => (w, h),
        };
        let mut pixels = vec![0u8; w * h * 4];
        let space = ffi::CGColorSpaceCreateDeviceRGB();
        let context =
            ffi::CGBitmapContextCreate(pixels.as_mut_ptr().cast(), w, h, 8, w * 4, space, BGRA);
        ffi::CGColorSpaceRelease(space);
        if context.is_null() {
            ffi::CGImageRelease(image);
            return Err(fail());
        }
        let rect = CGRect {
            origin: CGPoint::default(),
            size: CGSize {
                width: w as f64,
                height: h as f64,
            },
        };
        ffi::CGContextDrawImage(context, rect, image);
        ffi::CGContextRelease(context);
        ffi::CGImageRelease(image);
        Ok((pixels, w as u32, h as u32))
    }
}
