// Windows 손가락 (H4a): 창 목록(Win32) · 접근성 나무와 동작(UI Automation, uia.rs) · 창 캡처(capture.rs) · 키(input.rs).
// 좌표는 물리 픽셀로 맞춘다 (DPI 인식). 창 id는 HWND의 수를 글자로.
// 관리자 권한으로 도는 창은 UIPI 때문에 닿지 않는다: 거절은 secure로 답한다

mod apps;
mod capture;
mod desktops;
mod input;
mod point;
mod post;
mod press;
mod quiet;
mod screen;
mod seat;
mod session;
mod store;
mod tabs;
mod uia;
mod walk;
mod window;

use std::ffi::c_void;

use serde_json::{json, Value};
use windows::core::{HSTRING, PCWSTR};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, IsWindow, SW_SHOWNORMAL};

use crate::proto::{self, Desk, DeskError, DeskResult};

pub struct WinDesk {
    uia: Option<uia::Uia>,
}

impl WinDesk {
    pub fn open() -> Self {
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }
        Self {
            uia: uia::Uia::new().ok(),
        }
    }

    fn uia(&mut self) -> Result<&mut uia::Uia, DeskError> {
        self.uia
            .as_mut()
            .ok_or_else(|| DeskError::new("no_hand", "UI Automation을 열지 못했어요"))
    }
}

impl Desk for WinDesk {
    fn handle(&mut self, op: &str, args: &Value) -> DeskResult {
        match op {
            "perm" => Ok(json!({ "supported": self.uia.is_some() })),
            "windows" => {
                Ok(json!({ "windows": window::windows(args.get("app").and_then(Value::as_str)) }))
            }
            "front" => Ok(window::front()),
            "focus" => focus(window(args)?),
            "desktops" => {
                let desks = desktops::Desktops::read();
                let current = window::current_desktop(&desks);
                Ok(json!({ "desktops": desks.list(current), "current": current }))
            }
            "desktop_go" => {
                if let Some(dir) = args.get("dir").and_then(Value::as_str) {
                    return desktops::step(dir);
                }
                let desks = desktops::Desktops::read();
                let n = proto::number(args, "n", 0).max(0) as usize;
                desks.go(window::current_desktop(&desks), n)
            }
            "monitors" => Ok(json!({ "monitors": screen::monitors_json() })),
            "screen" => screen::screen(args),
            "apps" => Ok(
                json!({ "apps": apps::list(args.get("q").and_then(Value::as_str).unwrap_or("")) }),
            ),
            "launch" => launch(proto::text(args, "app")?, proto::url_arg(args)?),
            "url" => {
                let hwnd = window(args)?;
                self.uia()?.url(hwnd)
            }
            "tabs" => {
                let hwnd = window(args)?;
                self.uia()?.tabs(hwnd)
            }
            "tab" => {
                let hwnd = window(args)?;
                let n = proto::number(args, "n", 0).max(0) as usize;
                self.uia()?
                    .tab(hwnd, n, proto::text(args, "title")?, quiet(args))
            }
            "tree" => {
                let hwnd = window(args)?;
                let max = proto::number(args, "max", 400).clamp(1, 2000) as usize;
                self.uia()?.tree(hwnd, max)
            }
            "box" => self.uia()?.boxed(proto::text(args, "ref")?),
            "act" => {
                let r#ref = proto::text(args, "ref")?;
                let what = proto::text(args, "do")?;
                self.uia()?.act(r#ref, what, args)
            }
            "keys" if quiet(args) => {
                let hwnd = window(args)?;
                let dry = args.get("dry").and_then(Value::as_bool) == Some(true);
                self.uia()?
                    .quiet_keys(hwnd, proto::text(args, "keys")?, dry)
            }
            "keys" => input::keys(proto::text(args, "keys")?),
            "place" => seat::place(window(args)?, args),
            "place_back" => seat::back(window(args)?, args),
            "text" if quiet(args) => {
                let hwnd = window(args)?;
                self.uia()?.quiet_text(hwnd, proto::text(args, "text")?)
            }
            "text" => {
                // 글을 치는 사이 키보드가 비밀 칸으로 갔을 수 있다 (Tab · 자동 포커스)
                if self.uia.as_ref().is_some_and(uia::Uia::focused_secure) {
                    return Err(DeskError::new(
                        "secure",
                        "지금 비밀 칸에 있어요. 그 컴퓨터에서 사람이 넣어야 해요",
                    ));
                }
                input::text(proto::text(args, "text")?)
            }
            "shot" => {
                let max = proto::number(args, "max", 96_000).clamp(4_000, 2_000_000) as usize;
                let shot = if family(args) {
                    capture::family_shot
                } else {
                    capture::shot
                };
                shot(window(args)?, max, args)
            }
            "thumb" if args.get("monitor").is_some() => screen::thumb(args),
            "thumb" if family(args) => capture::family_thumb(window(args)?),
            "thumb" => capture::thumb(window(args)?),
            "at" if quiet(args) => {
                let hwnd = window(args)?;
                self.uia()?.quiet_at(hwnd, args)
            }
            "point" if quiet(args) => {
                let hwnd = window(args)?;
                self.uia()?.quiet_point(hwnd, args)
            }
            "at" => point::at(self.uia.as_ref(), args),
            "point" => point::point(args),
            "cursor" => cursor(),
            "idle" => input::idle(),
            "awake" => {
                session::awake();
                Ok(json!({}))
            }
            _ => Err(DeskError::new("error", format!("모르는 동작이에요: {op}"))),
        }
    }
}

/** 창을 앞으로. 다른 가상 데스크톱의 창이면 그 데스크톱으로 먼저 옮겨 간다 (H4e) */
fn focus(hwnd: HWND) -> DeskResult {
    let desks = desktops::Desktops::read();
    if let (Some(n), false) = desks.of(hwnd) {
        desks.go(window::current_desktop(&desks), n)?;
    }
    window::focus(hwnd)
}

/** 배경 창 모드인가 */
fn quiet(args: &Value) -> bool {
    args.get("quiet").and_then(Value::as_bool).unwrap_or(false)
}

/** 그 창이 띄운 메뉴 · 목록 · 묻는 창도 함께 찍는가 */
fn family(args: &Value) -> bool {
    args.get("family").and_then(Value::as_bool).unwrap_or(false)
}

/** args.window → 살아 있는 창 */
fn window(args: &Value) -> Result<HWND, DeskError> {
    let raw = proto::text(args, "window")?;
    let n: usize = raw
        .parse()
        .map_err(|_| DeskError::new("not_found", "창 id가 아니에요"))?;
    let hwnd = HWND(n as *mut c_void);
    if !unsafe { IsWindow(Some(hwnd)) }.as_bool() {
        return Err(DeskError::new("stale_target", "창이 닫혔어요"));
    }
    Ok(hwnd)
}

/** 앱 띄우기: 이름으로 (App Paths · PATH). 이름은 core가 글자 · 숫자 · 공백 · _ - 만 보낸다.
 * url이 있으면 그 주소를 인자로 준다: 브라우저가 그 사이트를 새 탭으로 연다 (H4f) */
fn launch(app: &str, url: Option<&str>) -> DeskResult {
    if app.is_empty()
        || !app
            .chars()
            .all(|c| c.is_alphanumeric() || " _-".contains(c))
    {
        return Err(DeskError::new("out_of_scope", "앱 이름만 띄워요"));
    }
    let file = HSTRING::from(app);
    let params = url.map(HSTRING::from);
    let params = params
        .as_ref()
        .map_or(PCWSTR::null(), |p| PCWSTR(p.as_ptr()));
    let result = unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &file,
            params,
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (result.0 as isize) <= 32 {
        return shortcut(app, params);
    }
    Ok(json!({}))
}

/** 이름으로 못 띄운 앱: 시작 메뉴 바로 가기 · 스토어 앱 가운데 실행 파일 이름이나 보이는 이름이 같은 것으로 (H4e) */
fn shortcut(app: &str, params: PCWSTR) -> DeskResult {
    let want = app.to_lowercase();
    let found = apps::shortcuts()
        .into_iter()
        .find(|s| s.app == want || s.name.to_lowercase() == want);
    let result = found.map(|s| unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &HSTRING::from(s.path.as_os_str()),
            params,
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    });
    if result.is_none_or(|r| (r.0 as isize) <= 32) {
        return Err(DeskError::new(
            "not_found",
            format!("{app}를 띄우지 못했어요"),
        ));
    }
    Ok(json!({}))
}

fn cursor() -> DeskResult {
    let mut p = POINT::default();
    unsafe { GetCursorPos(&mut p) }.map_err(|e| DeskError::new("error", e.message()))?;
    Ok(json!({ "x": p.x, "y": p.y }))
}
