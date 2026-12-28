// Windows: 가상 데스크톱은 공개 API(IVirtualDesktopManager)로만 따라간다. "모든 데스크톱에 보이기"는 공개 API에 없다.
// 1초마다 창이 지금 데스크톱에 있는지 보고, 아니면 지금 데스크톱에 있는 다른 창의 데스크톱으로 옮긴다
use std::sync::atomic::{AtomicIsize, Ordering};

use tauri::{AppHandle, LogicalSize, WebviewWindow};
use windows::core::{BOOL, GUID};
use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::UI::Shell::{IVirtualDesktopManager, VirtualDesktopManager};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, IsWindow,
    IsWindowVisible, SetForegroundWindow, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
};

use crate::buddy::{HEIGHT, WIDTH};

/** 대화창이 키보드를 받기 전에 사람이 쓰던 창 */
static BEFORE: AtomicIsize = AtomicIsize::new(0);

pub fn show(win: &WebviewWindow) {
    // Windows는 화면보다 큰 창을 화면 높이로 줄인다. 그러면 O.D가 창 가운데에서 벗어난다: 가장 큰 크기를 정하면 줄이지 않는다
    let size = LogicalSize::new(WIDTH, HEIGHT);
    let _ = win.set_max_size(Some(size));
    let _ = win.set_size(size);
    let _ = win.show();
    dress(win);
}

pub fn hide(win: &WebviewWindow) {
    let _ = win.hide();
}

pub fn ignore(win: &WebviewWindow, on: bool) {
    // 마우스를 받기 시작할 때: 곧 누르면 이 창이 앞으로 오니 지금 앞의 창을 적어 둔다
    remember(win);
    let _ = win.set_ignore_cursor_events(on);
    // 창 라이브러리가 모양을 처음부터 다시 정하므로 도구 창 표시를 다시 단다
    dress(win);
}

fn remember(win: &WebviewWindow) {
    let Ok(hwnd) = win.hwnd() else { return };
    let front = unsafe { GetForegroundWindow() };
    if !front.is_invalid() && front != hwnd {
        BEFORE.store(front.0 as isize, Ordering::SeqCst);
    }
}

pub fn take_keys(win: &WebviewWindow) {
    remember(win);
    let _ = win.set_focusable(true);
    dress(win);
    let _ = win.set_focus();
}

/** 이 창이 앞에 있을 때만 쓰던 창을 앞으로. 사람이 이미 다른 창으로 갔으면 그대로 둔다 */
pub fn give_back(win: &WebviewWindow, open: bool) {
    if let Ok(hwnd) = win.hwnd() {
        let before = HWND(BEFORE.load(Ordering::SeqCst) as *mut _);
        unsafe {
            if GetForegroundWindow() == hwnd && IsWindow(Some(before)).as_bool() {
                let _ = SetForegroundWindow(before);
            }
        }
    }
    let _ = win.set_focusable(open);
    dress(win);
}

/** 도구 창으로: Alt+Tab · 작업 보기에 끼지 않는다 */
fn dress(win: &WebviewWindow) {
    let Ok(hwnd) = win.hwnd() else { return };
    unsafe {
        let now = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let want = now | WS_EX_TOOLWINDOW.0 as isize;
        if now != want {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, want);
        }
    }
}

pub fn follow_desktop(win: &WebviewWindow) {
    remember(win);
    let Ok(hwnd) = win.hwnd() else { return };
    unsafe {
        let Ok(desks) =
            CoCreateInstance::<_, IVirtualDesktopManager>(&VirtualDesktopManager, None, CLSCTX_ALL)
        else {
            return;
        };
        if !desks
            .IsWindowOnCurrentVirtualDesktop(hwnd)
            .is_ok_and(|here| !here.as_bool())
        {
            return;
        }
        let mut find = Find {
            desks: &desks,
            desktop: None,
        };
        let _ = EnumWindows(Some(on_window), LPARAM(&mut find as *mut Find as isize));
        // 빈 데스크톱이면 옮길 곳을 알 수 없다: 창이 하나라도 열리면 다음 번에 따라간다
        if let Some(id) = find.desktop {
            let _ = desks.MoveWindowToDesktop(hwnd, &id);
        }
    }
}

struct Find<'a> {
    desks: &'a IVirtualDesktopManager,
    desktop: Option<GUID>,
}

/** 지금 데스크톱에 있는 첫 창의 데스크톱 */
unsafe extern "system" fn on_window(hwnd: HWND, at: LPARAM) -> BOOL {
    let find = &mut *(at.0 as *mut Find);
    if !IsWindowVisible(hwnd).as_bool()
        || !find
            .desks
            .IsWindowOnCurrentVirtualDesktop(hwnd)
            .is_ok_and(|here| here.as_bool())
    {
        return true.into();
    }
    find.desktop = find
        .desks
        .GetWindowDesktopId(hwnd)
        .ok()
        .filter(|id| *id != GUID::zeroed());
    find.desktop.is_none().into()
}

/** 앞의 창이 모니터를 꽉 채웠나 (바탕 화면은 빼고) */
pub fn full_screen(_app: &AppHandle) -> bool {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_invalid() {
            return false;
        }
        let mut name = [0u16; 32];
        let len = GetClassNameW(hwnd, &mut name).max(0) as usize;
        if ["Progman", "WorkerW"].contains(&String::from_utf16_lossy(&name[..len]).as_str()) {
            return false;
        }
        let mut r = RECT::default();
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if GetWindowRect(hwnd, &mut r).is_err() || !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return false;
        }
        let m = info.rcMonitor;
        r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom
    }
}
