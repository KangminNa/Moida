// 키 · 글 보내기 (SendInput). 앞에 있는 창으로 간다: 앞 창이 맞는지는 core가 먼저 본다.
// 키에는 스캔 코드와 extended 표시를 함께 싣는다 (화살표 · Home · End · Delete는 없으면 NumLock이 켜진 숫자판 키로 읽힌다).
// 허브가 보낸 입력에는 dwExtraInfo에 표시를 남긴다 (H4c)

use serde_json::json;
use windows::Win32::Foundation::POINT;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetLastInputInfo, MapVirtualKeyW, SendInput, VkKeyScanW, INPUT, INPUT_0, INPUT_KEYBOARD,
    INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP,
    KEYEVENTF_UNICODE, LASTINPUTINFO, MAPVK_VK_TO_VSC, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
    MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, VK_BACK, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END,
    VK_ESCAPE, VK_F1, VK_HOME, VK_LEFT, VK_LWIN, VK_MENU, VK_NEXT, VK_PRIOR, VK_RETURN, VK_RIGHT,
    VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
};
use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, SetCursorPos};

use super::session;
use crate::glide;
use crate::keys::{Combo, Key, Modifier, Named};
use crate::proto::{DeskError, DeskResult};

const TEXT_MAX: usize = 4000;
/** 허브가 보낸 입력의 표시 ("MOID") */
const MARK: usize = 0x4D4F_4944;
/** 한 번에 보내는 글자 수: 길게 한 번에 보내면 앱이 놓친다 */
const TEXT_CHUNK: usize = 32;
/** 숫자판과 같은 스캔 코드를 쓰는 키: extended 표시가 있어야 그 키로 읽힌다 */
const EXTENDED: [VIRTUAL_KEY; 11] = [
    VK_UP,
    VK_DOWN,
    VK_LEFT,
    VK_RIGHT,
    VK_HOME,
    VK_END,
    VK_PRIOR,
    VK_NEXT,
    VK_DELETE,
    VK_LWIN,
    VIRTUAL_KEY(0x2D),
];

pub fn keys(text: &str) -> DeskResult {
    let combo = Combo::parse(text)
        .ok_or_else(|| DeskError::new("not_found", format!("모르는 키예요: {text}")))?;
    let (vk, shifted, altgr) = vk_of(combo.key)?;
    let mut mods: Vec<VIRTUAL_KEY> = combo
        .modifiers
        .iter()
        .map(|m| match m {
            Modifier::Ctrl => VK_CONTROL,
            Modifier::Shift => VK_SHIFT,
            Modifier::Alt => VK_MENU,
            Modifier::Win => VK_LWIN,
        })
        .collect();
    if shifted && !mods.contains(&VK_SHIFT) {
        mods.push(VK_SHIFT);
    }
    // AltGr로 치는 글자 (독일어 · 프랑스어 자판의 @ { [ 따위)
    if altgr {
        for m in [VK_CONTROL, VK_MENU] {
            if !mods.contains(&m) {
                mods.push(m);
            }
        }
    }
    let mut inputs = Vec::new();
    for m in &mods {
        inputs.push(key(*m, false));
    }
    inputs.push(key(vk, false));
    inputs.push(key(vk, true));
    for m in mods.iter().rev() {
        inputs.push(key(*m, true));
    }
    let out = send(&inputs);
    if out.is_err() {
        // 일부만 들어갔을 수 있다: 눌린 채 남은 조합 키를 뗀다
        let ups: Vec<INPUT> = mods.iter().map(|m| key(*m, true)).collect();
        let _ = send(&ups);
    }
    out
}

/** 글을 글자 그대로 (KEYEVENTF_UNICODE). 줄바꿈은 Enter: 보내기일 수 있어 core가 먼저 묻는다 */
pub fn text(text: &str) -> DeskResult {
    if text.chars().count() > TEXT_MAX {
        return Err(DeskError::new("too_large", "글이 너무 길어요 (4000자까지)"));
    }
    let text = text.replace("\r\n", "\n");
    let chars: Vec<char> = text.chars().collect();
    // 글자 단위로 끊는다 (이모지처럼 두 단위로 된 글자를 가르지 않는다)
    for (i, chunk) in chars.chunks(TEXT_CHUNK).enumerate() {
        if i > 0 {
            std::thread::sleep(std::time::Duration::from_millis(4));
        }
        let mut inputs = Vec::new();
        for c in chunk {
            if *c == '\n' {
                inputs.push(key(VK_RETURN, false));
                inputs.push(key(VK_RETURN, true));
                continue;
            }
            let mut buf = [0u16; 2];
            for unit in c.encode_utf16(&mut buf) {
                inputs.push(unicode(*unit, false));
                inputs.push(unicode(*unit, true));
            }
        }
        send(&inputs)?;
    }
    Ok(json!({}))
}

fn unicode(unit: u16, up: bool) -> INPUT {
    let flags = if up {
        KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
    } else {
        KEYEVENTF_UNICODE
    };
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(0),
                wScan: unit,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: MARK,
            },
        },
    }
}

/** SetForegroundWindow가 막힐 때의 마지막 길: Alt를 한 번 (옛 앱은 메뉴가 열리므로 다른 길이 안 될 때만) */
pub fn tap_alt() {
    let _ = send(&[key(VK_MENU, false), key(VK_MENU, true)]);
}

/** 커서를 (x, y)로 ms 동안 미끄러뜨린다 (보이는 손, H4e) */
pub fn glide(x: i32, y: i32, ms: i64) {
    let mut from = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut from);
    }
    for (px, py) in glide::path((from.x as f64, from.y as f64), (x as f64, y as f64), ms) {
        unsafe {
            let _ = SetCursorPos(px.round() as i32, py.round() as i32);
        }
        std::thread::sleep(std::time::Duration::from_millis(glide::TICK_MS));
    }
}

/** 사람(또는 이 손가락)이 마지막으로 키보드 · 마우스를 쓴 지 몇 초 (배경 창 모드의 auto) */
pub fn idle() -> DeskResult {
    let mut info = LASTINPUTINFO {
        cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
        return Err(DeskError::new("error", "마지막 입력 시각을 읽지 못했어요"));
    }
    let ms = unsafe { GetTickCount() }.wrapping_sub(info.dwTime);
    Ok(json!({ "idle_s": ms / 1000, "locked": session::locked() }))
}

/** 지금 커서 자리에서 왼쪽 누르기 */
pub fn click() -> DeskResult {
    send(&[mouse(MOUSEEVENTF_LEFTDOWN, 0), mouse(MOUSEEVENTF_LEFTUP, 0)])
}

/** 지금 커서 자리에서 굴리기 (아래로 dy > 0) */
pub fn wheel(dy: i64) -> DeskResult {
    send(&[mouse(MOUSEEVENTF_WHEEL, crate::keys::notches(dy) * 120)])
}

/** 조합 키 없는 키 하나의 가상 키 (그 창에만 보내기, post.rs) */
pub(super) fn vk(text: &str) -> Result<VIRTUAL_KEY, DeskError> {
    let combo = Combo::parse(text)
        .ok_or_else(|| DeskError::new("not_found", format!("모르는 키예요: {text}")))?;
    vk_of(combo.key).map(|(vk, _, _)| vk)
}

fn send(inputs: &[INPUT]) -> DeskResult {
    let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
    if sent as usize != inputs.len() {
        return Err(DeskError::new(
            "secure",
            "입력이 막혔어요 (관리자 권한 창이거나 잠금 화면)",
        ));
    }
    Ok(json!({}))
}

fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
    let mut flags = if up {
        KEYEVENTF_KEYUP
    } else {
        KEYBD_EVENT_FLAGS(0)
    };
    if EXTENDED.contains(&vk) {
        flags |= KEYEVENTF_EXTENDEDKEY;
    }
    let scan = unsafe { MapVirtualKeyW(u32::from(vk.0), MAPVK_VK_TO_VSC) } as u16;
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: MARK,
            },
        },
    }
}

fn mouse(
    flags: windows::Win32::UI::Input::KeyboardAndMouse::MOUSE_EVENT_FLAGS,
    data: i32,
) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: data as u32,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: MARK,
            },
        },
    }
}

/** 키 → (가상 키, Shift가 필요한가, AltGr가 필요한가). 글자는 지금 자판에서 찾는다 */
fn vk_of(key: Key) -> Result<(VIRTUAL_KEY, bool, bool), DeskError> {
    let named = match key {
        Key::Char(c) => {
            let scan = unsafe { VkKeyScanW(c as u16) };
            if scan == -1 {
                return Err(DeskError::new(
                    "not_found",
                    format!("이 자판에 없는 키예요: {c}"),
                ));
            }
            let state = (scan >> 8) & 0xFF;
            let shift = state & 1 == 1 && !c.is_ascii_alphabetic();
            return Ok((VIRTUAL_KEY((scan & 0xFF) as u16), shift, state & 6 == 6));
        }
        Key::Named(n) => n,
    };
    let vk = match named {
        Named::Enter => VK_RETURN,
        Named::Tab => VK_TAB,
        Named::Escape => VK_ESCAPE,
        Named::Backspace => VK_BACK,
        Named::Delete => VK_DELETE,
        Named::Space => VK_SPACE,
        Named::Up => VK_UP,
        Named::Down => VK_DOWN,
        Named::Left => VK_LEFT,
        Named::Right => VK_RIGHT,
        Named::Home => VK_HOME,
        Named::End => VK_END,
        Named::PageUp => VK_PRIOR,
        Named::PageDown => VK_NEXT,
        Named::F(n) => VIRTUAL_KEY(VK_F1.0 + u16::from(n) - 1),
    };
    Ok((vk, false, false))
}
