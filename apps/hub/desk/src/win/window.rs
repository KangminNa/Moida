// 창: 목록 · 앞 창 · 앞으로 가져오기 · 그 앱이 창 밖에 띄운 메뉴와 목록 (Win32).
// 창 id는 HWND의 수를 글자로, 앱 이름은 실행 파일 이름(.exe 뺌, 소문자)

use serde_json::{json, Value};
use windows::core::{BOOL, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::System::Threading::{
    AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, EnumChildWindows, EnumWindows, GetAncestor, GetClassNameW,
    GetForegroundWindow, GetWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, GA_ROOT,
    GWL_EXSTYLE, GW_OWNER, SW_RESTORE, WS_EX_TOOLWINDOW,
};

use super::desktops::Desktops;
use super::input;
use crate::proto::{self, DeskResult};

/** DWM_CLOAKED_SHELL: 셸이 숨긴 창 (다른 가상 데스크톱) */
const DWM_CLOAKED_SHELL: u32 = 2;

pub(super) fn id(hwnd: HWND) -> String {
    (hwnd.0 as usize).to_string()
}

/** 보이는 맨 위 창들 (도구 창 빼고, 위에서 아래로). app을 주면 그 앱의 것만.
 * 다른 가상 데스크톱의 창 · 최소화한 창도 나오고 desktop(번호) · here(지금 데스크톱) · minimized · rect가 붙는다 (H4e) */
pub(super) fn windows(app: Option<&str>) -> Vec<Value> {
    let desks = Desktops::read();
    let foreground = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
    let want = app.map(str::to_lowercase);
    let max = if app.is_some() { 50 } else { 80 };
    top()
        .into_iter()
        .filter_map(|hwnd| {
            let name = app_of(hwnd);
            if want.as_deref().is_some_and(|w| w != name) {
                return None;
            }
            let (desktop, here) = desks.of(hwnd);
            let r = rect(hwnd);
            Some(json!({
                "window": id(hwnd),
                "app": name,
                "title": proto::cut(&title(hwnd), 200),
                "front": hwnd == foreground,
                "owner": owner(hwnd).map(id),
                "minimized": unsafe { IsIconic(hwnd) }.as_bool(),
                "desktop": desktop,
                "here": here,
                "rect": { "x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top },
            }))
        })
        .take(max)
        .collect()
}

/** 창 목록에 나오는 맨 위 창 (위에서 아래로) */
pub(super) fn top() -> Vec<HWND> {
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut all as *mut Vec<HWND> as isize));
    }
    all
}

/** 지금 데스크톱의 번호: 지금 데스크톱에 있고 번호가 있는 창 하나에서 안다 */
pub(super) fn current_desktop(desks: &Desktops) -> Option<usize> {
    top().into_iter().find_map(|hwnd| match desks.of(hwnd) {
        (Some(n), true) => Some(n),
        _ => None,
    })
}

pub(super) fn rect(hwnd: HWND) -> RECT {
    let mut r = RECT::default();
    unsafe {
        let _ = GetWindowRect(hwnd, &mut r);
    }
    r
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let list = &mut *(lparam.0 as *mut Vec<HWND>);
    if IsWindowVisible(hwnd).as_bool() && listed(hwnd) && !hidden_by_app(hwnd) {
        list.push(hwnd);
    }
    BOOL(1)
}

/** 앱이 숨긴 창 (멈춘 UWP 앱 등, DWM cloaked). 다른 가상 데스크톱의 창(셸이 숨김)은 남긴다 */
fn hidden_by_app(hwnd: HWND) -> bool {
    let mut cloaked = 0u32;
    let read = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            std::mem::size_of::<u32>() as u32,
        )
    };
    read.is_ok() && cloaked != 0 && cloaked != DWM_CLOAKED_SHELL
}

pub(super) fn title(hwnd: HWND) -> String {
    let mut buf = [0u16; 512];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/** 창의 앱 이름 = 실행 파일 이름(.exe 뺌, 소문자). UWP 앱은 껍데기(ApplicationFrameHost) 안의 진짜 프로세스 */
pub(super) fn app_of(hwnd: HWND) -> String {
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

pub(super) fn pid_of(hwnd: HWND) -> u32 {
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

pub(super) fn front() -> Value {
    let hwnd = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
    if hwnd.0.is_null() {
        return Value::Null;
    }
    json!({ "window": id(hwnd), "app": app_of(hwnd), "title": proto::cut(&title(hwnd), 200) })
}

/** 창을 앞으로. 이미 앞이면 아무것도 하지 않는다.
 * 다른 프로세스가 앞에 있으면 Windows가 막으므로 앞 창의 스레드에 입력을 붙여서 가져온다.
 * 그래도 안 되면 Alt를 한 번 누른다 (옛 앱은 메뉴가 열리므로 마지막 길) */
pub(super) fn focus(hwnd: HWND) -> DeskResult {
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

/** 그 창을 띄운 창 (묻는 창 · 메뉴의 주인) */
fn owner(hwnd: HWND) -> Option<HWND> {
    unsafe { GetWindow(hwnd, GW_OWNER) }
        .ok()
        .filter(|w| !w.0.is_null())
}

/** 주인을 알 수 없는 메뉴(#32768)와 콤보 상자의 펼친 목록 */
fn floats(class: &str) -> bool {
    matches!(class, "#32768" | "ComboLBox")
}

/** 주인을 거슬러 올라가면 hwnd인가 (GA_ROOTOWNER는 WS_POPUP이 아닌 묻는 창의 주인을 모른다) */
fn owned(w: HWND, hwnd: HWND) -> bool {
    std::iter::successors(owner(w), |&up| owner(up))
        .take(8)
        .any(|up| up == hwnd)
}

/** 그 창의 앱이 창 밖에 띄운 메뉴 · 목록 (위에 있는 것부터): 같은 프로세스의 보이는 창 가운데
 * 창 목록에 나오지 않는 것(제목 없음 · 도구 창)이고, 메뉴 · 콤보 상자의 목록이거나 그 창이 주인인 것 */
pub(super) fn popups(hwnd: HWND) -> Vec<HWND> {
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(every), LPARAM(&mut all as *mut Vec<HWND> as isize));
    }
    let pid = pid_of(hwnd);
    all.into_iter()
        .filter(|&w| w != hwnd && pid_of(w) == pid && !listed(w))
        .filter(|&w| floats(&class(w)) || owned(w, hwnd))
        .collect()
}

/** 그 창과 그 창이 띄운 것 모두 (위에서 아래로): 메뉴 · 목록과, 제목이 있는 묻는 창까지 (Moda 자리) */
pub(super) fn family(hwnd: HWND) -> Vec<HWND> {
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(every), LPARAM(&mut all as *mut Vec<HWND> as isize));
    }
    let pid = pid_of(hwnd);
    all.into_iter()
        .filter(|&w| {
            w == hwnd
                || pid_of(w) == pid && !hidden_by_app(w) && (floats(&class(w)) || owned(w, hwnd))
        })
        .collect()
}

/** 다른 앱의 창이 그 창 위에 걸쳐 있는가 */
pub(super) fn covered(hwnd: HWND) -> bool {
    let mut all: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(every), LPARAM(&mut all as *mut Vec<HWND> as isize));
    }
    let (me, pid) = (rect(hwnd), pid_of(hwnd));
    all.into_iter()
        .take_while(|&w| w != hwnd)
        .filter(|&w| pid_of(w) != pid && !hidden_by_app(w) && !unsafe { IsIconic(w) }.as_bool())
        .map(rect)
        .any(|r| r.left < me.right && me.left < r.right && r.top < me.bottom && me.top < r.bottom)
}

unsafe extern "system" fn every(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let list = &mut *(lparam.0 as *mut Vec<HWND>);
    if IsWindowVisible(hwnd).as_bool() {
        list.push(hwnd);
    }
    BOOL(1)
}

/** 창 목록에 나오는 창인가 (도구 창이 아니고 제목이 있다) */
fn listed(hwnd: HWND) -> bool {
    let tool = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 } != 0;
    !tool && !title(hwnd).is_empty()
}

pub(super) fn class(hwnd: HWND) -> String {
    let mut buf = [0u16; 128];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}
