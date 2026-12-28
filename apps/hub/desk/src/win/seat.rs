// 창을 Moda 자리로 옮기고 돌려놓기 (docs/허브.md 5i-2장). 앞 창 · 포커스는 그대로 둔다 (SWP_NOACTIVATE).
// 최대화한 창은 크기만 바꾼다: 최대화를 풀었다 다시 하면 그때 창이 앞으로 나온다

use serde_json::{json, Value};
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowLongW, GetWindowPlacement, IsIconic, SetWindowPos, ShowWindow,
    GWL_EXSTYLE, GWL_STYLE, HWND_NOTOPMOST, HWND_TOPMOST, SET_WINDOW_POS_FLAGS, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_SHOWMINNOACTIVE, SW_SHOWNOACTIVATE, WINDOWPLACEMENT,
    WS_EX_TOPMOST, WS_THICKFRAME,
};

use super::window;
use crate::proto::{self, DeskError, DeskResult};

fn json_of(r: RECT) -> Value {
    json!({ "x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top })
}

fn spot(args: &Value) -> Result<RECT, DeskError> {
    let n = |k: &str| proto::number(args, k, 0).clamp(-100_000, 100_000) as i32;
    let (x, y, w, h) = (n("x"), n("y"), n("w"), n("h"));
    if w < 1 || h < 1 {
        return Err(DeskError::new("error", "창 크기가 없어요"));
    }
    Ok(RECT {
        left: x,
        top: y,
        right: x + w,
        bottom: y + h,
    })
}

fn put(hwnd: HWND, r: RECT, after: Option<HWND>) -> Result<(), DeskError> {
    let order = if after.is_some() {
        SET_WINDOW_POS_FLAGS(0)
    } else {
        SWP_NOZORDER
    };
    // 크기를 바꿀 수 없는 창(대화 상자)은 자리만 옮긴다
    let fixed = unsafe { GetWindowLongW(hwnd, GWL_STYLE) as u32 } & WS_THICKFRAME.0 == 0;
    let size = if fixed { SWP_NOSIZE } else { order };
    unsafe {
        SetWindowPos(
            hwnd,
            after,
            r.left,
            r.top,
            r.right - r.left,
            r.bottom - r.top,
            SWP_NOACTIVATE | order | size,
        )
    }
    .map_err(|_| DeskError::new("secure", "옮길 수 없는 창이에요 (관리자 권한으로 도는 앱)"))
}

/** 다른 창 위로 올린다 (앞 창은 그대로). 늘 위에 두는 창이면 그대로 둔다 */
fn lift(hwnd: HWND) {
    let top = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 } & WS_EX_TOPMOST.0 != 0;
    if top {
        return;
    }
    for level in [HWND_TOPMOST, HWND_NOTOPMOST] {
        unsafe {
            let _ = SetWindowPos(
                hwnd,
                Some(level),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

/** { window, x, y, w, h } → { was, now, minimized }: 옮기고 다른 창 위로 올린다. 돌려놓을 때 쓸 옛 자리를 준다 */
pub(super) fn place(hwnd: HWND, args: &Value) -> DeskResult {
    let to = spot(args)?;
    let minimized = unsafe { IsIconic(hwnd) }.as_bool();
    let mut was = window::rect(hwnd);
    if minimized {
        let mut p = WINDOWPLACEMENT {
            length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
            ..Default::default()
        };
        if unsafe { GetWindowPlacement(hwnd, &mut p) }.is_ok() {
            was = p.rcNormalPosition;
        }
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
    }
    put(hwnd, to, None)?;
    lift(hwnd);
    Ok(json!({ "was": json_of(was), "now": json_of(window::rect(hwnd)), "minimized": minimized }))
}

/** { window, x, y, w, h, minimized }: 옛 자리로. 사람이 쓰는 창 바로 뒤에 둔다 */
pub(super) fn back(hwnd: HWND, args: &Value) -> DeskResult {
    let front = unsafe { GetForegroundWindow() };
    let after = (!front.0.is_null() && front != hwnd).then_some(front);
    put(hwnd, spot(args)?, after)?;
    if args.get("minimized").and_then(Value::as_bool) == Some(true) {
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWMINNOACTIVE);
        }
    }
    Ok(json!({ "now": json_of(window::rect(hwnd)) }))
}
