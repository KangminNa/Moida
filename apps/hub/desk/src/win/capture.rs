// 창 하나만 찍는다 (PrintWindow, 화면 전체는 찍지 않는다). 가려져 있어도 그 창의 그림이 나온다.
// 최소화한 창은 찍지 않는다(그림이 쓰레기다). PrintWindow가 검은 그림을 주는 창(DirectComposition · UWP)은
// 그 창이 맨 앞일 때만 화면에서 그 창의 자리만 옮겨 찍는다 (H4c)

use base64::Engine;
use serde_json::{json, Value};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
    SRCCOPY,
};
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetForegroundWindow, GetWindowRect, IsIconic, IsWindowVisible, GA_ROOT,
};

use super::window;
use crate::picture::{self, Area, Layer};
use crate::proto::{DeskError, DeskResult};

/** PW_RENDERFULLCONTENT: 하드웨어로 그리는 창(브라우저 · 새 앱)도 */
const RENDER_FULL: PRINT_WINDOW_FLAGS = PRINT_WINDOW_FLAGS(2);

/** args의 area · crop이면 화면 사진처럼 그 크기로 (picture::sized) */
pub fn shot(hwnd: HWND, max: usize, args: &Value) -> DeskResult {
    let (pixels, w, h) = grab(hwnd)?;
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

pub fn thumb(hwnd: HWND) -> DeskResult {
    let (pixels, w, h) = grab(hwnd)?;
    let gray = picture::gray_thumb(&pixels, w, h);
    Ok(json!({ "gray": base64::engine::general_purpose::STANDARD.encode(gray) }))
}

/** 창과 그 창이 띄운 메뉴 · 목록 · 묻는 창을 한 장으로 (Moda 자리). monitor는 그림이 화면에서 차지하는 자리 */
pub fn family_shot(hwnd: HWND, max: usize, args: &Value) -> DeskResult {
    let (pixels, at) = family(hwnd)?;
    let (pixels, w, h) = picture::sized(pixels, at.w as u32, at.h as u32, args)?;
    let (jpeg, width, height) = picture::jpeg_fit(&pixels, w, h, max)
        .ok_or_else(|| DeskError::new("too_large", "창이 너무 커서 싣지 못했어요"))?;
    Ok(json!({
        "type": "image/jpeg",
        "image": base64::engine::general_purpose::STANDARD.encode(jpeg),
        "width": width,
        "height": height,
        "monitor": { "n": 0, "x": at.x, "y": at.y, "w": at.w, "h": at.h },
    }))
}

pub fn family_thumb(hwnd: HWND) -> DeskResult {
    let (pixels, at) = family(hwnd)?;
    let gray = picture::gray_thumb(&pixels, at.w as u32, at.h as u32);
    Ok(json!({ "gray": base64::engine::general_purpose::STANDARD.encode(gray) }))
}

fn family(hwnd: HWND) -> Result<(Vec<u8>, Area), DeskError> {
    let mut layers = Vec::new();
    for w in window::family(hwnd).into_iter().rev() {
        match grab(w) {
            Ok((pixels, width, height)) => {
                let r = window::rect(w);
                let area = Area {
                    x: r.left.into(),
                    y: r.top.into(),
                    w: width.into(),
                    h: height.into(),
                };
                layers.push(Layer { pixels, area });
            }
            Err(e) if w == hwnd => return Err(e),
            // 뜨는 중이거나 그림자만 있는 창
            Err(_) => {}
        }
    }
    picture::compose(&layers)
        .ok_or_else(|| DeskError::new("too_large", "창이 너무 커서 싣지 못했어요"))
}

/** 창의 BGRA 픽셀 (위에서 아래로) */
fn grab(hwnd: HWND) -> Result<(Vec<u8>, u32, u32), DeskError> {
    if unsafe { IsIconic(hwnd) }.as_bool() {
        return Err(DeskError::new(
            "not_found",
            "최소화한 창이에요. window로 다시 골라 앞으로 가져오세요",
        ));
    }
    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect) }.map_err(|e| DeskError::new("error", e.message()))?;
    let (w, h) = (
        (rect.right - rect.left).clamp(0, 8000),
        (rect.bottom - rect.top).clamp(0, 8000),
    );
    if w == 0 || h == 0 {
        return Err(DeskError::new(
            "not_found",
            "창이 보이지 않아요 (최소화했나요?)",
        ));
    }
    unsafe {
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bitmap = CreateCompatibleBitmap(screen, w, h);
        let old = SelectObject(dc, HGDIOBJ(bitmap.0));
        let printed = PrintWindow(hwnd, dc, RENDER_FULL).as_bool();
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut read = |pixels: &mut Vec<u8>| {
            GetDIBits(
                dc,
                bitmap,
                0,
                h as u32,
                Some(pixels.as_mut_ptr().cast()),
                &mut info,
                DIB_RGB_COLORS,
            )
        };
        let mut lines = read(&mut pixels);
        // 검은 그림: 맨 앞 창이거나 그 위를 덮은 창이 없으면(Moda 자리) 화면의 그 자리에서 옮겨 찍는다
        let mut blank = printed && lines != 0 && picture::blank(&pixels);
        let open = || {
            GetAncestor(GetForegroundWindow(), GA_ROOT) == hwnd
                || IsWindowVisible(hwnd).as_bool() && !window::covered(hwnd)
        };
        if blank && open() {
            let copied = BitBlt(dc, 0, 0, w, h, Some(screen), rect.left, rect.top, SRCCOPY).is_ok();
            if copied {
                lines = read(&mut pixels);
                blank = picture::blank(&pixels);
            }
        }
        SelectObject(dc, old);
        let _ = DeleteObject(HGDIOBJ(bitmap.0));
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        if !printed || lines == 0 {
            return Err(DeskError::new(
                "secure",
                "창을 찍지 못했어요 (캡처를 막은 창일 수 있어요)",
            )
            .whole());
        }
        if blank {
            return Err(DeskError::new(
                "secure",
                "창이 검게만 찍혀요 (캡처를 막았거나 뒤에 있는 창). tree로 읽거나 창을 앞으로 가져오세요",
            )
            .whole());
        }
        Ok((pixels, w as u32, h as u32))
    }
}
