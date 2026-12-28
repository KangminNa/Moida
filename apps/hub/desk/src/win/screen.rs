// 화면 전체 찍기 (H4e, docs/허브.md 8k장). 모니터 하나의 지금 모습을 화면에서 그대로 옮겨 찍고(BitBlt),
// core가 가리라고 준 창(막는 앱 · 범위 밖 앱)의 자리는 검게 칠한다: 그 위에 올라온 창은 보이게 되돌린다 (picture::mask).
// 허브 앱의 작업 중 표시 · 커서 고리는 캡처에서 빠지게 만든 창이라 찍히지 않는다

use std::collections::HashSet;

use base64::Engine;
use serde_json::{json, Value};
use windows::core::BOOL;
use windows::Win32::Foundation::{LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject,
    EnumDisplayMonitors, GetDC, GetDIBits, GetMonitorInfoW, ReleaseDC, SelectObject, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC, HGDIOBJ, HMONITOR, MONITORINFO, SRCCOPY,
};
use windows::Win32::UI::WindowsAndMessaging::IsIconic;

use super::desktops::Desktops;
use super::window;
use crate::picture::{self, Area};
use crate::proto::{self, DeskError, DeskResult};

/** MONITORINFOF_PRIMARY */
const PRIMARY: u32 = 1;

/** 자리 · 주 모니터인가 · 작업 표시줄을 뺀 자리 */
type Monitor = (RECT, bool, RECT);

/** 모니터들 (주 모니터가 1번) */
pub(super) fn monitors() -> Vec<Monitor> {
    let mut list: Vec<Monitor> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(each),
            LPARAM(&mut list as *mut Vec<Monitor> as isize),
        );
    }
    list.sort_by_key(|m| !m.1);
    list
}

unsafe extern "system" fn each(m: HMONITOR, _: HDC, _: *mut RECT, lparam: LPARAM) -> BOOL {
    let list = &mut *(lparam.0 as *mut Vec<Monitor>);
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if GetMonitorInfoW(m, &mut info).as_bool() {
        list.push((info.rcMonitor, info.dwFlags & PRIMARY != 0, info.rcWork));
    }
    BOOL(1)
}

pub(super) fn monitors_json() -> Value {
    let list: Vec<Value> = monitors()
        .iter()
        .enumerate()
        .map(|(i, (r, primary, work))| {
            json!({ "work": { "x": work.left, "y": work.top, "w": work.right - work.left, "h": work.bottom - work.top }, "n": i + 1, "x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top, "primary": primary })
        })
        .collect();
    Value::Array(list)
}

/** args.monitor(1부터, 기본 1) → (번호, 자리, 가로, 세로) */
fn monitor(args: &Value) -> Result<(usize, RECT, i32, i32), DeskError> {
    let list = monitors();
    let n = proto::number(args, "monitor", 1).max(1) as usize;
    let (mon, _, _) = *list.get(n - 1).ok_or_else(|| {
        DeskError::new(
            "not_found",
            format!("{n}번 모니터가 없어요 (1~{})", list.len()),
        )
    })?;
    let side = |v: i32| v.clamp(1, 16_000);
    Ok((
        n,
        mon,
        side(mon.right - mon.left),
        side(mon.bottom - mon.top),
    ))
}

/** 모니터 하나의 96x60 회색: 화면이 멈췄는지 보는 데만 쓴다 (V1). core 밖으로 나가지 않아 창을 가리지 않는다 */
pub(super) fn thumb(args: &Value) -> DeskResult {
    let (_, mon, w, h) = monitor(args)?;
    let gray = picture::gray_thumb(&grab(mon, w, h)?, w as u32, h as u32);
    Ok(json!({ "gray": base64::engine::general_purpose::STANDARD.encode(gray) }))
}

/** args: monitor(1부터, 기본 1) · max(바이트) · hide(가릴 창 id 목록) ·
 * only(가리지 않을 창의 자리만 남긴다) · area(그림의 넓이 한도 px, V1) ·
 * crop([왼쪽, 위, 오른쪽, 아래] 0~1, 그 부분만 크게, V5a) */
pub(super) fn screen(args: &Value) -> DeskResult {
    let (n, mon, w, h) = monitor(args)?;
    let max = proto::number(args, "max", 240_000).clamp(20_000, 2_000_000) as usize;
    let hide: HashSet<&str> = args
        .get("hide")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let only = args.get("only").and_then(Value::as_bool).unwrap_or(false);
    let mut pixels = grab(mon, w, h)?;
    // 아래에서 위로: 지금 데스크톱에 떠 있는 창마다 (자리, 가릴까)
    let desks = Desktops::read();
    let layers: Vec<(Area, bool)> = window::top()
        .into_iter()
        .rev()
        .filter(|&hwnd| !unsafe { IsIconic(hwnd) }.as_bool() && desks.of(hwnd).1)
        .flat_map(|hwnd| {
            let hidden = hide.contains(window::id(hwnd).as_str());
            // 바탕까지 칠할 때는 보일 창이 띄운 메뉴 · 목록도 남긴다 (창 목록에는 나오지 않는 창)
            let menus = if only && !hidden {
                window::popups(hwnd)
            } else {
                Vec::new()
            };
            std::iter::once(hwnd)
                .chain(menus)
                .map(move |x| (area_in(window::rect(x), mon), hidden))
        })
        .collect();
    picture::mask(&mut pixels, w as u32, h as u32, &layers, only);
    let (pixels, sw, sh) = picture::sized(pixels, w as u32, h as u32, args)?;
    let (jpeg, width, height) = picture::jpeg_fit(&pixels, sw, sh, max)
        .ok_or_else(|| DeskError::new("too_large", "화면이 너무 커서 싣지 못했어요"))?;
    Ok(json!({
        "type": "image/jpeg",
        "image": base64::engine::general_purpose::STANDARD.encode(jpeg),
        "width": width,
        "height": height,
        "monitor": { "n": n, "x": mon.left, "y": mon.top, "w": w, "h": h },
    }))
}

/** 화면의 네모 → 그 모니터 그림 안의 자리 */
fn area_in(r: RECT, mon: RECT) -> Area {
    Area {
        x: (r.left - mon.left) as i64,
        y: (r.top - mon.top) as i64,
        w: (r.right - r.left) as i64,
        h: (r.bottom - r.top) as i64,
    }
}

/** 화면의 그 네모를 BGRA로 (위에서 아래로) */
fn grab(r: RECT, w: i32, h: i32) -> Result<Vec<u8>, DeskError> {
    unsafe {
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        let bitmap = CreateCompatibleBitmap(screen, w, h);
        let old = SelectObject(dc, HGDIOBJ(bitmap.0));
        let copied = BitBlt(dc, 0, 0, w, h, Some(screen), r.left, r.top, SRCCOPY).is_ok();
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
        let lines = GetDIBits(
            dc,
            bitmap,
            0,
            h as u32,
            Some(pixels.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        );
        SelectObject(dc, old);
        let _ = DeleteObject(HGDIOBJ(bitmap.0));
        let _ = DeleteDC(dc);
        ReleaseDC(None, screen);
        if !copied || lines == 0 {
            return Err(DeskError::new(
                "secure",
                "화면을 찍지 못했어요 (잠긴 화면 · 보안 화면일 수 있어요)",
            ));
        }
        Ok(pixels)
    }
}
