// 전역 단축키 (H4h, docs/허브.md 5g장). 둘뿐이다:
//   멈춤  macOS ⌘⇧. · Windows · Linux Ctrl+Shift+.  → core에 halt (스크립트 · 오래 도는 명령을 멈추고 서버에 알린다)
//   입력 바  macOS ⌥⌘Space · Windows · Linux Ctrl+Alt+Space → 떠 있는 입력 바 창을 띄우거나 숨긴다
// 잡지 못하면(다른 앱이 먼저 잡음) 앱 화면에 keys{ok: false}를 알린다: 트레이의 "멈추기"가 같은 일을 한다.
// 단축키는 사람이 그 컴퓨터에서 누른 것이라 서버 · Moda는 이 길을 쓰지 못한다
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};
use tauri_plugin_global_shortcut::{
    Builder, Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState,
};

use crate::Core;

/** 멈춘 뒤 알약에 "멈췄어요"를 두는 시간 */
const HALTED_HOLD: Duration = Duration::from_secs(2);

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
fn bar_key() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SUPER), Code::Space)
}
#[cfg(not(target_os = "macos"))]
fn bar_key() -> Shortcut {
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
            } else if *shortcut == bar_key() {
                toggle_bar(app);
            }
        })
        .build()
}

/** 두 단축키를 잡는다. 하나라도 못 잡으면 core.keys_failed를 켜고 앱 화면에 알린다 */
pub fn register(app: &AppHandle, core: &Core) {
    let keys = app.global_shortcut();
    let failed = keys.register(stop_key()).is_err() | keys.register(bar_key()).is_err();
    core.keys_failed.store(failed, Ordering::SeqCst);
    if failed {
        announce(app, core);
    }
}

/** 단축키를 잡지 못했으면 앱 화면에 알린다 (화면이 새로 그려질 때 hello마다 다시) */
pub fn announce(app: &AppHandle, core: &Core) {
    if core.keys_failed.load(Ordering::SeqCst) {
        let _ = app.emit("hub", r#"{"type":"keys","ok":false}"#);
    }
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

/** core가 멈췄다고 알리면(halted): 알약을 2초 띄운다. 그사이 새 일이 시작되면 그대로 둔다 */
pub fn halted(app: &AppHandle, core: Arc<Core>) {
    let Some(pill) = app.get_webview_window("pill") else {
        return;
    };
    let _ = pill.show();
    thread::spawn(move || {
        thread::sleep(HALTED_HOLD);
        if !core.acting.load(Ordering::SeqCst) {
            let _ = pill.hide();
        }
    });
}

/** 입력 바: 보이면 숨기고, 숨어 있으면 화면 위쪽 3분의 1 자리에 띄워 입력 칸에 커서를 둔다 */
pub fn toggle_bar(app: &AppHandle) {
    let Some(bar) = app.get_webview_window("bar") else {
        return;
    };
    if bar.is_visible().unwrap_or(false) {
        let _ = bar.hide();
        return;
    }
    if let (Ok(Some(m)), Ok(size)) = (bar.current_monitor(), bar.outer_size()) {
        let (at, screen) = (m.position(), m.size());
        let x = at.x + (screen.width as i32 - size.width as i32) / 2;
        let y = at.y + screen.height as i32 / 4;
        let _ = bar.set_position(PhysicalPosition::new(x, y));
    }
    let _ = bar.show();
    let _ = bar.set_focus();
    let _ = app.emit_to("bar", "bar", "focus");
}
