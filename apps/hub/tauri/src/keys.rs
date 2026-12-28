// 전역 단축키 (H4h, docs/허브.md 5g장). 셋뿐이다:
//   멈춤  macOS ⌘⇧. · Windows · Linux Ctrl+Shift+.  → core에 halt (스크립트 · 오래 도는 명령을 멈추고 서버에 알린다)
//   대화창  macOS ⌥⌘Space · Windows · Linux Ctrl+Alt+Space → O.D 옆의 대화창을 열거나 닫는다 (5p-2, buddy.rs)
//   빠른 입력  macOS ⌥Space · Windows Alt+Space → 화면 가운데의 입력 바 (5p-5). 사람이 앱에서 고르고 core가 알려 준다 (buddyPrefs의 bar)
//     Windows에서 Alt+Space를 잡고 있는 동안은 창 메뉴가 그 키로 열리지 않는다. 잡지 못하면 대화창 단축키가 빠른 입력을 띄운다
// 잡지 못하면(다른 앱이 먼저 잡음) 앱 화면에 keys{ok, bar}를 알린다: 트레이가 같은 일을 한다.
// 단축키는 사람이 그 컴퓨터에서 누른 것이라 서버 · Moda는 이 길을 쓰지 못한다
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{
    Builder, Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState,
};

use crate::Core;

/** 빠른 입력의 단축키 */
#[derive(Default)]
pub struct BarKey {
    /** 지금 잡고 있는 것 */
    held: Mutex<Option<Shortcut>>,
    /** 고른 것을 잡지 못했다 */
    failed: AtomicBool,
}

fn bar_key(name: &str) -> Option<Shortcut> {
    let mods = match name {
        "alt-space" => Modifiers::ALT,
        "ctrl-shift-space" => Modifiers::CONTROL | Modifiers::SHIFT,
        _ => return None,
    };
    Some(Shortcut::new(Some(mods), Code::Space))
}

#[cfg(target_os = "macos")]
fn primary() -> Modifiers {
    Modifiers::SUPER
}
#[cfg(not(target_os = "macos"))]
fn primary() -> Modifiers {
    Modifiers::CONTROL
}

fn stop_key() -> Shortcut {
    Shortcut::new(Some(primary() | Modifiers::SHIFT), Code::Period)
}

#[cfg(target_os = "macos")]
fn chat_key() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SUPER), Code::Space)
}
#[cfg(not(target_os = "macos"))]
fn chat_key() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space)
}

/** 플러그인과 처리기. 누를 때(Pressed)만 */
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let core = app.state::<Arc<Core>>().inner().clone();
            if *shortcut == stop_key() {
                halt(&core, "hotkey");
            } else if *shortcut == chat_key() && !core.bar_key.failed.load(Ordering::SeqCst) {
                crate::buddy::toggle_chat(app, &core);
            } else {
                crate::buddy::toggle_bar(app, &core);
            }
        })
        .build()
}

/** 멈춤 · 대화창 단축키를 잡는다. 하나라도 못 잡으면 core.keys_failed를 켜고 앱 화면에 알린다 */
pub fn register(app: &AppHandle, core: &Core) {
    let keys = app.global_shortcut();
    let failed = keys.register(stop_key()).is_err() | keys.register(chat_key()).is_err();
    core.keys_failed.store(failed, Ordering::SeqCst);
    if failed {
        announce(app, core);
    }
}

/** 빠른 입력의 단축키를 사람이 고른 것으로 (core의 buddyPrefs). 같은 것을 이미 잡고 있으면 그대로 */
pub fn set_bar(app: &AppHandle, core: &Core, name: &str) {
    let want = bar_key(name);
    let keys = app.global_shortcut();
    {
        let mut held = core.bar_key.held.lock().unwrap();
        if *held != want {
            if let Some(old) = held.take() {
                let _ = keys.unregister(old);
            }
            *held = want.filter(|k| keys.register(*k).is_ok());
        }
        let failed = held.is_none() && want.is_some();
        core.bar_key.failed.store(failed, Ordering::SeqCst);
    }
    announce(app, core);
}

/** 단축키를 잡았는지 앱 화면에 알린다 (화면이 새로 그려질 때 hello마다 다시) */
pub fn announce(app: &AppHandle, core: &Core) {
    let ok = !core.keys_failed.load(Ordering::SeqCst);
    let bar = !core.bar_key.failed.load(Ordering::SeqCst);
    let line = json!({ "type": "keys", "ok": ok, "bar": bar }).to_string();
    let _ = app.emit("hub", line);
}

/** 멈춤: core에 한 줄. 트레이의 멈추기도 여기로 */
pub fn halt(core: &Core, reason: &str) {
    let line = if reason == "tray" {
        r#"{"type":"halt","reason":"tray"}"#
    } else {
        r#"{"type":"halt","reason":"hotkey"}"#
    };
    let _ = core.write(line);
}
