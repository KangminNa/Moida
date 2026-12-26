// O.D 창을 OS에 놓는 길 (V2, docs/허브.md 5p장). 셋이 같은 이름을 준다:
//   cursor · areas (아무 스레드) · place · show · hide · ignore · follow_desktop (창 스레드) · full_screen
//   take_keys (대화창이 키보드를 받는다) · give_back (쓰던 앱에 돌려준다. open이면 다시 누를 때 받을 수 있게 둔다) (창 스레드)
// macOS는 창을 우리가 만든 NSPanel에 옮겨 담는다: 앱을 앞으로 가져오지 않고 모든 데스크톱 · 전체 화면 위에 뜨는 것은 패널뿐이다
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
pub use mac::*;

#[cfg(windows)]
mod win;
#[cfg(windows)]
pub use win::*;

#[cfg(not(any(target_os = "macos", windows)))]
mod plain;
#[cfg(not(any(target_os = "macos", windows)))]
pub use plain::*;

#[cfg(not(target_os = "macos"))]
use {
    crate::glide::{Area, Rect},
    tauri::{AppHandle, PhysicalPosition, WebviewWindow},
};

/** 커서 (물리 px) */
#[cfg(not(target_os = "macos"))]
pub fn cursor(app: &AppHandle) -> Option<(f64, f64)> {
    app.cursor_position().ok().map(|p| (p.x, p.y))
}

/** 모니터들 (물리 px) */
#[cfg(not(target_os = "macos"))]
pub fn areas(app: &AppHandle) -> Vec<Area> {
    let all = app.available_monitors().unwrap_or_default();
    all.iter()
        .map(|m| {
            let (p, s, w) = (m.position(), m.size(), m.work_area());
            Area {
                full: Rect {
                    x: p.x as f64,
                    y: p.y as f64,
                    w: s.width as f64,
                    h: s.height as f64,
                },
                work: Rect {
                    x: w.position.x as f64,
                    y: w.position.y as f64,
                    w: w.size.width as f64,
                    h: w.size.height as f64,
                },
                u: m.scale_factor(),
            }
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
pub fn place(win: &WebviewWindow, x: f64, y: f64) {
    let _ = win.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
}
