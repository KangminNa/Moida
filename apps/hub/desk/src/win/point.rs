// 화면의 한 점 (V1, docs/허브.md 5m). 접근성 나무가 없는 앱도 그림의 좌표로 다룬다.
// at은 그 점에 무엇이 있는지(앱 · 창 · 요소 이름)만 읽고, point는 core가 본 앱이 아직 그 점에 있을 때만 손댄다.
// 사람이 그 사이 커서를 옮겼어도 누르기 직전에 자리를 다시 잡는다 (제어권은 멈춤으로만 넘긴다)

use serde_json::{json, Value};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::WindowsAndMessaging::{
    GetAncestor, SetCursorPos, WindowFromPoint, GA_ROOT,
};

use super::{input, uia::Uia, window};
use crate::proto::{self, DeskError, DeskResult};

fn spot(args: &Value) -> POINT {
    POINT {
        x: proto::number(args, "x", 0) as i32,
        y: proto::number(args, "y", 0) as i32,
    }
}

fn root(p: POINT) -> HWND {
    unsafe { GetAncestor(WindowFromPoint(p), GA_ROOT) }
}

/** { x, y } → 그 점의 앱 · 창 · 요소 이름 · 비밀 칸인가 */
pub(super) fn at(uia: Option<&Uia>, args: &Value) -> DeskResult {
    let p = spot(args);
    let hwnd = root(p);
    let (name, secure) = uia.and_then(|u| u.at(p)).unwrap_or_default();
    Ok(json!({
        "window": window::id(hwnd),
        "app": window::app_of(hwnd),
        "title": proto::cut(&window::title(hwnd), 200),
        "name": proto::cut(&name, 200),
        "secure": secure,
    }))
}

/** { x, y, app, do: click · double · scroll, ms, dy }: 미끄러져 가서 그 앱의 자리가 맞으면 한다 */
pub(super) fn point(args: &Value) -> DeskResult {
    let p = spot(args);
    let app = proto::text(args, "app")?;
    input::glide(p.x, p.y, proto::number(args, "ms", 0));
    if window::app_of(root(p)) != app {
        return Err(DeskError::new(
            "stale_target",
            "그 자리에 다른 창이 올라왔어요. 화면을 다시 보세요",
        ));
    }
    unsafe { SetCursorPos(p.x, p.y) }.map_err(|e| DeskError::new("error", e.message()))?;
    match proto::text(args, "do")? {
        "click" => input::click(),
        "double" => input::click().and_then(|_| input::click()),
        "scroll" => input::wheel(proto::number(args, "dy", 600)),
        other => Err(DeskError::new(
            "error",
            format!("모르는 동작이에요: {other}"),
        )),
    }
}
