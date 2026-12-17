// 키 · 글 보내기 (SendInput). 앞에 있는 창으로 간다: 앞 창이 맞는지는 core가 먼저 본다

use serde_json::json;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, VkKeyScanW, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT,
    KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MOUSEEVENTF_LEFTDOWN,
    MOUSEEVENTF_LEFTUP, MOUSEEVENTF_WHEEL, MOUSEINPUT, VIRTUAL_KEY, VK_BACK, VK_CONTROL, VK_DELETE,
    VK_DOWN, VK_END, VK_ESCAPE, VK_F1, VK_HOME, VK_LEFT, VK_LWIN, VK_MENU, VK_NEXT, VK_PRIOR,
    VK_RETURN, VK_RIGHT, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
};

use crate::keys::{Combo, Key, Modifier, Named};
use crate::proto::{DeskError, DeskResult};

const TEXT_MAX: usize = 4000;

pub fn keys(text: &str) -> DeskResult {
    let combo = Combo::parse(text)
        .ok_or_else(|| DeskError::new("not_found", format!("모르는 키예요: {text}")))?;
    let (vk, shifted) = vk_of(combo.key)?;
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
    let mut inputs = Vec::new();
    for m in &mods {
        inputs.push(key(*m, false));
    }
    inputs.push(key(vk, false));
    inputs.push(key(vk, true));
    for m in mods.iter().rev() {
        inputs.push(key(*m, true));
    }
    send(&inputs)
}

/** 글을 글자 그대로 (KEYEVENTF_UNICODE). 줄바꿈은 Enter: 보내기일 수 있어 core가 먼저 묻는다 */
pub fn text(text: &str) -> DeskResult {
    if text.chars().count() > TEXT_MAX {
        return Err(DeskError::new("too_large", "글이 너무 길어요 (4000자까지)"));
    }
    let mut inputs = Vec::new();
    for unit in text.replace("\r\n", "\n").encode_utf16() {
        if unit == u16::from(b'\n') {
            inputs.push(key(VK_RETURN, false));
            inputs.push(key(VK_RETURN, true));
            continue;
        }
        for up in [false, true] {
            let flags = if up {
                KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
            } else {
                KEYEVENTF_UNICODE
            };
            inputs.push(INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(0),
                        wScan: unit,
                        dwFlags: flags,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            });
        }
    }
    send(&inputs)
}

/** SetForegroundWindow가 막히지 않게 Alt를 한 번 */
pub fn tap_alt() {
    let _ = send(&[key(VK_MENU, false), key(VK_MENU, true)]);
}

/** 지금 커서 자리에서 왼쪽 누르기 */
pub fn click() -> DeskResult {
    send(&[mouse(MOUSEEVENTF_LEFTDOWN, 0), mouse(MOUSEEVENTF_LEFTUP, 0)])
}

/** 지금 커서 자리에서 굴리기 (아래로 dy > 0) */
pub fn wheel(dy: i64) -> DeskResult {
    let notches = (-(dy / 100)).clamp(-30, 30) as i32;
    send(&[mouse(MOUSEEVENTF_WHEEL, notches * 120)])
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
    let flags = if up {
        KEYEVENTF_KEYUP
    } else {
        KEYBD_EVENT_FLAGS(0)
    };
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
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
                dwExtraInfo: 0,
            },
        },
    }
}

/** 키 → 가상 키 (글자는 지금 자판에서, Shift가 필요하면 true) */
fn vk_of(key: Key) -> Result<(VIRTUAL_KEY, bool), DeskError> {
    let named = match key {
        Key::Char(c) => {
            let scan = unsafe { VkKeyScanW(c as u16) };
            if scan == -1 {
                return Err(DeskError::new(
                    "not_found",
                    format!("이 자판에 없는 키예요: {c}"),
                ));
            }
            let shift = (scan >> 8) & 1 == 1 && !c.is_ascii_alphabetic();
            return Ok((VIRTUAL_KEY((scan & 0xFF) as u16), shift));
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
    Ok((vk, false))
}
