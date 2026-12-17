// Windows 손가락 (H4a): 창 목록(Win32) · 접근성 나무와 동작(UI Automation, uia.rs) · 창 캡처(capture.rs) · 키(input.rs).
// 좌표는 물리 픽셀로 맞춘다 (DPI 인식). 창 id는 HWND의 수를 글자로.
// 관리자 권한으로 도는 창은 UIPI 때문에 닿지 않는다: 거절은 secure로 답한다

mod capture;
mod input;
mod press;
mod uia;

use std::ffi::c_void;

use serde_json::{json, Value};
use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, POINT};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
use windows::Win32::System::Threading::{
    AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::HiDpi::{
    SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, EnumChildWindows, EnumWindows, GetAncestor, GetCursorPos,
    GetForegroundWindow, GetWindowLongW, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
    IsWindow, IsWindowVisible, SetForegroundWindow, ShowWindow, GA_ROOT, GWL_EXSTYLE, SW_RESTORE,
    SW_SHOWNORMAL, WS_EX_TOOLWINDOW,
};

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
            "windows" => Ok(json!({ "windows": windows(args.get("app").and_then(Value::as_str)) })),
            "front" => Ok(front()),
            "focus" => focus(window(args)?),
            "launch" => launch(proto::text(args, "app")?),
            "tree" => {
                let hwnd = window(args)?;
                let max = proto::number(args, "max", 400).clamp(1, 2000) as usize;
                self.uia()?.tree(hwnd, max)
            }
            "act" => {
                let r#ref = proto::text(args, "ref")?;
                let what = proto::text(args, "do")?;
                self.uia()?.act(r#ref, what, args)
            }
            "keys" => input::keys(proto::text(args, "keys")?),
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
                capture::shot(window(args)?, max)
            }
            "thumb" => capture::thumb(window(args)?),
            "cursor" => cursor(),
            _ => Err(DeskError::new("error", format!("모르는 동작이에요: {op}"))),
        }
    }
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

fn id(hwnd: HWND) -> String {
    (hwnd.0 as usize).to_string()
}

/** 보이는 맨 위 창들 (도구 창 빼고). app을 주면 그 앱의 것만 */
fn windows(app: Option<&str>) -> Vec<Value> {
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut all as *mut Vec<HWND> as isize));
    }
    let foreground = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
    let want = app.map(str::to_lowercase);
    all.into_iter()
        .filter_map(|hwnd| {
            let name = app_of(hwnd);
            if want.as_deref().is_some_and(|w| w != name) {
                return None;
            }
            Some(json!({
                "window": id(hwnd),
                "app": name,
                "title": proto::cut(&title(hwnd), 200),
                "front": hwnd == foreground,
            }))
        })
        .take(50)
        .collect()
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let list = &mut *(lparam.0 as *mut Vec<HWND>);
    let tool = (GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0) != 0;
    if IsWindowVisible(hwnd).as_bool() && !tool && !title(hwnd).is_empty() {
        list.push(hwnd);
    }
    BOOL(1)
}

fn title(hwnd: HWND) -> String {
    let mut buf = [0u16; 512];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/** 창의 앱 이름 = 실행 파일 이름(.exe 뺌, 소문자). UWP 앱은 껍데기(ApplicationFrameHost) 안의 진짜 프로세스 */
fn app_of(hwnd: HWND) -> String {
    let name = exe_of(pid_of(hwnd));
    if name != "applicationframehost" {
        return name;
    }
    let mut inner = (pid_of(hwnd), 0u32);
    unsafe {
        let _ = EnumChildWindows(
            Some(hwnd),
            Some(other_pid),
            LPARAM(&mut inner as *mut (u32, u32) as isize),
        );
    }
    if inner.1 != 0 {
        exe_of(inner.1)
    } else {
        name
    }
}

unsafe extern "system" fn other_pid(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let pair = &mut *(lparam.0 as *mut (u32, u32));
    let pid = pid_of(hwnd);
    if pid != pair.0 {
        pair.1 = pid;
        return BOOL(0);
    }
    BOOL(1)
}

fn pid_of(hwnd: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

fn exe_of(pid: u32) -> String {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(process);
        if !ok {
            return String::new();
        }
        let path = String::from_utf16_lossy(&buf[..size as usize]);
        let file = path.rsplit(['\\', '/']).next().unwrap_or("");
        let stem = file
            .strip_suffix(".exe")
            .or_else(|| file.strip_suffix(".EXE"))
            .unwrap_or(file);
        stem.to_lowercase()
    }
}

fn front() -> Value {
    let hwnd = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
    if hwnd.0.is_null() {
        return Value::Null;
    }
    json!({ "window": id(hwnd), "app": app_of(hwnd), "title": proto::cut(&title(hwnd), 200) })
}

/** 창을 앞으로. 이미 앞이면 아무것도 하지 않는다.
 * 다른 프로세스가 앞에 있으면 Windows가 막으므로 앞 창의 스레드에 입력을 붙여서 가져온다.
 * 그래도 안 되면 Alt를 한 번 누른다 (옛 앱은 메뉴가 열리므로 마지막 길) */
fn focus(hwnd: HWND) -> DeskResult {
    let front_is = || unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) } == hwnd;
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else if front_is() {
            return Ok(json!({ "front": true }));
        }
        let (me, other) = (
            GetCurrentThreadId(),
            GetWindowThreadProcessId(GetForegroundWindow(), None),
        );
        let attached = other != 0 && other != me && AttachThreadInput(me, other, true).as_bool();
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        if attached {
            let _ = AttachThreadInput(me, other, false);
        }
    }
    std::thread::sleep(std::time::Duration::from_millis(80));
    if !front_is() {
        input::tap_alt();
        unsafe {
            let _ = SetForegroundWindow(hwnd);
        }
        std::thread::sleep(std::time::Duration::from_millis(80));
    }
    Ok(json!({ "front": front_is() }))
}

/** 앱 띄우기: 이름으로 (App Paths · PATH). 이름은 core가 글자 · 숫자 · 공백 · _ - 만 보낸다 */
fn launch(app: &str) -> DeskResult {
    if app.is_empty()
        || !app
            .chars()
            .all(|c| c.is_alphanumeric() || " _-".contains(c))
    {
        return Err(DeskError::new("out_of_scope", "앱 이름만 띄워요"));
    }
    let file = HSTRING::from(app);
    let result = unsafe {
        ShellExecuteW(
            None,
            &HSTRING::from("open"),
            &file,
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (result.0 as isize) <= 32 {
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
