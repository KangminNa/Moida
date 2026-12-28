// 그 창에만 보내는 입력 (Moda 자리, docs/허브.md 5i-2장). 사람의 마우스 · 키보드 · 앞 창을 건드리지 않는다.
// UIA의 Invoke · SetValue는 배경에서 불러도 앱이 앞으로 나와 사람이 치던 글자가 그 앱으로 들어갔다 (2026-12-28에 잰 결과).
// 그래서 창 메시지를 듣는 앱(Chrome · Electron · Win32 · WinForms)에는 메시지를 보내고, 듣지 않는 앱은 needs_front로 답한다.
// 가려진 자리에는 보내지 않는다: 다른 창이 덮고 있으면 앱마다 다르게 듣는다

use std::time::Duration;

use serde_json::json;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, WPARAM};
use windows::Win32::Graphics::Gdi::ScreenToClient;
use windows::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, MAPVK_VK_TO_VSC, VIRTUAL_KEY};
use windows::Win32::UI::WindowsAndMessaging::{
    ChildWindowFromPointEx, GetAncestor, IsWindow, PostMessageW, SendMessageTimeoutW,
    WindowFromPoint, CWP_SKIPINVISIBLE, GA_ROOT, SMTO_ABORTIFHUNG, WM_CHAR, WM_KEYDOWN, WM_KEYUP,
    WM_LBUTTONDBLCLK, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL,
};

use super::press::needs_front;
use super::window;
use crate::proto::{DeskError, DeskResult};

/** EM_SETSEL · EM_REPLACESEL (Win32 글 칸) */
const EM_SETSEL: u32 = 0x00B1;
const EM_REPLACESEL: u32 = 0x00C2;
/** 글자를 이만큼 보내고 잠깐 쉰다: 한꺼번에 쌓으면 앱이 놓친다 */
const CHUNK: usize = 32;
/** MK_LBUTTON */
const LEFT: usize = 1;

/** 창 메시지로 누르기 · 치기를 듣는 창인가 (창 클래스로 안다. 재 본 것만 넣는다) */
fn listens(class: &str) -> bool {
    let c = class.to_lowercase();
    c.starts_with("chrome_") || c.starts_with("windowsforms10.") || is_edit(&c) || is_control(&c)
}

fn is_control(class: &str) -> bool {
    matches!(class, "button" | "combobox" | "listbox" | "combolbox")
}

/** Win32의 글 칸 (WinForms의 글 칸도 이 창을 감싼 것이다) */
fn is_edit(class: &str) -> bool {
    class == "edit" || class.starts_with("richedit") || class.contains(".edit.")
}

/** 그 점의 맨 위 창 */
pub(super) unsafe fn top(p: POINT) -> HWND {
    GetAncestor(WindowFromPoint(p), GA_ROOT)
}

/** 맨 위 창 top이 owner나 owner가 띄운 메뉴 · 목록 · 묻는 창인가 */
pub(super) fn mine(owner: HWND, top: HWND) -> bool {
    top == owner || window::family(owner).contains(&top)
}

/** 그 점의 맨 안쪽 창. 맨 위 창이 owner(나 그 앱이 띄운 메뉴 · 목록)가 아니면 가려진 것이다 */
unsafe fn reach(owner: HWND, p: POINT) -> Result<HWND, DeskError> {
    let top = top(p);
    if !mine(owner, top) {
        return Err(DeskError::new(
            "needs_front",
            "다른 창이 그 자리를 가리고 있어요. 창을 앞으로 가져와야 해요 (배경 창 모드)",
        ));
    }
    let pid = window::pid_of(top);
    let mut at = top;
    loop {
        let mut q = p;
        let _ = ScreenToClient(at, &mut q);
        let next = ChildWindowFromPointEx(at, q, CWP_SKIPINVISIBLE);
        if next.0.is_null() || next == at || window::pid_of(next) != pid {
            break;
        }
        at = next;
    }
    if !listens(&window::class(at)) {
        return Err(needs_front().whole());
    }
    Ok(at)
}

/** 그 창(이나 그 창이 띄운 것) 안의 살아 있는 창인가 */
pub(super) fn inside(owner: HWND, at: HWND) -> bool {
    unsafe { IsWindow(Some(at)).as_bool() && mine(owner, GetAncestor(at, GA_ROOT)) }
}

/** 두 좌표를 한 칸에 (아래 16비트가 x) */
fn pack(x: i32, y: i32) -> LPARAM {
    LPARAM(((y << 16) | (x & 0xFFFF)) as isize)
}

unsafe fn post(to: HWND, msg: u32, w: usize, l: LPARAM) -> Result<(), DeskError> {
    PostMessageW(Some(to), msg, WPARAM(w), l)
        .map_err(|_| DeskError::new("secure", "닿을 수 없는 창이에요 (관리자 권한으로 도는 앱)"))
}

fn rest(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

/** 그 자리를 누른다. 돌려주는 것은 받은 창 (이어서 치는 글이 갈 곳) */
pub(super) unsafe fn click(owner: HWND, p: POINT) -> Result<HWND, DeskError> {
    let to = reach(owner, p)?;
    let mut q = p;
    let _ = ScreenToClient(to, &mut q);
    let l = pack(q.x, q.y);
    post(to, WM_MOUSEMOVE, 0, l)?;
    rest(20);
    post(to, WM_LBUTTONDOWN, LEFT, l)?;
    rest(40);
    post(to, WM_LBUTTONUP, 0, l)?;
    rest(20);
    Ok(to)
}

/** 두 번 누르기: 두 번째는 두 번 누름으로 보낸다 */
pub(super) unsafe fn double(owner: HWND, p: POINT) -> Result<HWND, DeskError> {
    let to = click(owner, p)?;
    let mut q = p;
    let _ = ScreenToClient(to, &mut q);
    post(to, WM_LBUTTONDBLCLK, LEFT, pack(q.x, q.y))?;
    rest(20);
    post(to, WM_LBUTTONUP, 0, pack(q.x, q.y))?;
    Ok(to)
}

/** 그 자리에서 굴린다 (아래로 dy > 0) */
pub(super) unsafe fn wheel(owner: HWND, p: POINT, dy: i64) -> DeskResult {
    let to = reach(owner, p)?;
    let delta = crate::keys::notches(dy) * 120;
    post(
        to,
        WM_MOUSEWHEEL,
        ((delta << 16) as u32) as usize,
        pack(p.x, p.y),
    )?;
    Ok(json!({}))
}

/** Win32 글 칸 창인가 */
pub(super) fn is_edit_window(at: HWND) -> bool {
    !at.0.is_null() && is_edit(&window::class(at).to_lowercase())
}

/** 그 앱 안에서 그 글 칸을 고른다. 다른 것이 그 자리를 덮고 있으면 누르지 않는다 */
pub(super) unsafe fn focus(owner: HWND, edit: HWND, p: POINT) -> Result<(), DeskError> {
    if reach(owner, p)? != edit {
        return Err(needs_front());
    }
    click(owner, p)?;
    // 누르기가 뒤늦게 닿으면 바꿔 넣을 때 골라 둔 글이 풀린다
    rest(80);
    Ok(())
}

/** Win32 글 칸의 글을 모두 고른다 */
pub(super) unsafe fn select_all(edit: HWND) -> Result<(), DeskError> {
    ask(edit, EM_SETSEL, 0, -1)
}

/** Win32 글 칸의 내용을 바꿔 넣는다 */
pub(super) unsafe fn replace(edit: HWND, value: &str) -> Result<(), DeskError> {
    let text = value.replace("\r\n", "\n").replace('\n', "\r\n");
    let wide: Vec<u16> = text.encode_utf16().chain([0]).collect();
    select_all(edit)?;
    ask(edit, EM_REPLACESEL, 1, wide.as_ptr() as isize)
}

unsafe fn ask(to: HWND, msg: u32, w: usize, l: isize) -> Result<(), DeskError> {
    let sent = SendMessageTimeoutW(to, msg, WPARAM(w), LPARAM(l), SMTO_ABORTIFHUNG, 3000, None);
    if sent.0 == 0 && windows::Win32::Foundation::GetLastError().is_err() {
        return Err(DeskError::new("timeout", "앱이 답하지 않아요"));
    }
    Ok(())
}

/** 글자들을 그 창에 (지금 그 창 안에서 골라 둔 자리에) */
pub(super) unsafe fn text(to: HWND, value: &str) -> Result<(), DeskError> {
    let value = value.replace("\r\n", "\n");
    for (i, c) in value.chars().enumerate() {
        if i > 0 && i % CHUNK == 0 {
            rest(8);
        }
        // 줄 바꿈도 글자로 보낸다: 키로 보내면 앱이 풀어 만든 글자가 뒤 글자보다 늦게 온다
        let c = if c == '\n' { '\r' } else { c };
        let mut buf = [0u16; 2];
        for unit in c.encode_utf16(&mut buf) {
            post(to, WM_CHAR, usize::from(*unit), LPARAM(1))?;
        }
    }
    Ok(())
}

/** 키 하나를 그 창에 (조합 키 없이) */
pub(super) unsafe fn key(to: HWND, vk: VIRTUAL_KEY) -> Result<(), DeskError> {
    let scan = MapVirtualKeyW(u32::from(vk.0), MAPVK_VK_TO_VSC) as isize;
    let down = 1 | (scan << 16);
    post(to, WM_KEYDOWN, usize::from(vk.0), LPARAM(down))?;
    post(to, WM_KEYUP, usize::from(vk.0), LPARAM(down | (3 << 30)))
}
