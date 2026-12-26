// Linux: 창 관리자가 허락하는 만큼만 (데스크톱 따라가기 · 전체 화면 알아보기는 없다)
use tauri::{AppHandle, WebviewWindow};

pub fn show(win: &WebviewWindow) {
    let _ = win.show();
}

pub fn hide(win: &WebviewWindow) {
    let _ = win.hide();
}

pub fn ignore(win: &WebviewWindow, on: bool) {
    let _ = win.set_ignore_cursor_events(on);
}

pub fn take_keys(win: &WebviewWindow) {
    let _ = win.set_focusable(true);
    let _ = win.set_focus();
}

/** 쓰던 창으로 돌려주는 일은 창 관리자의 몫이다 */
pub fn give_back(win: &WebviewWindow, open: bool) {
    let _ = win.set_focusable(open);
}

pub fn follow_desktop(_win: &WebviewWindow) {}

pub fn full_screen(_app: &AppHandle) -> bool {
    false
}
