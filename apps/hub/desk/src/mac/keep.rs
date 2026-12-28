// 뒤에서 누른 앱이 스스로 앞으로 나오면 사람이 쓰던 앱을 되돌린다 (docs/허브.md 5i-3장).
// Chrome은 페이지가 alert를 띄우면 앞으로 나와 사람이 치던 글자를 받는다 (2026-12-28에 잰 것). 미리 알 길이 없어 나온 뒤에 바로 고친다.
// 사람이 그 창을 직접 눌렀거나 Cmd를 누르고 있었으면 (Cmd+Tab) 사람이 고른 것이니 두고 그만 본다

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use core_foundation::base::{CFType, TCFType};

use super::ax::{app, attr, set, yes};
use super::ffi;

/** 누른 뒤 이만큼 본다 */
const WATCH: Duration = Duration::from_millis(1500);
const EVERY: Duration = Duration::from_millis(8);
/** 사람의 누르기 · Cmd가 이 안에 있었으면 사람이 고른 것이다 (초) */
const PERSON: f64 = 0.5;
/** kCGEventSourceStateHIDSystemState · kCGEventLeftMouseDown · kCGEventFlagMaskCommand */
const HID: i32 = 1;
const MOUSE_DOWN: u32 = 1;
const CMD: u64 = 0x0010_0000;

/** 앞으로 가져와도 되는 동작이 시작되면 올라간다: 그 전의 지킴이는 그만둔다 */
static TURN: AtomicU64 = AtomicU64::new(0);

/** 보통 창의 앱들 (앞에서 뒤로) */
fn owners() -> Vec<i32> {
    let raw = unsafe { ffi::take(ffi::CGWindowListCopyWindowInfo(ffi::WINDOWS_ON_SCREEN, 0) as _) };
    let number = |d: &CFType, k: &str| ffi::entry(d, k).and_then(|v| ffi::number(&v));
    raw.map(|r| ffi::items(&r))
        .unwrap_or_default()
        .iter()
        .filter(|d| number(d, "kCGWindowLayer") == Some(0.0))
        .filter(|d| number(d, "kCGWindowAlpha") != Some(0.0))
        .filter_map(|d| number(d, "kCGWindowOwnerPID").map(|n| n as i32))
        .collect()
}

fn in_front(own: &CFType) -> bool {
    let now = attr(own, "AXFrontmost").ok().flatten();
    now.and_then(|v| ffi::flag(&v)) == Some(true)
}

/** 앞으로 가져와도 되는 동작이 시작된다 */
pub fn stop() {
    TURN.fetch_add(1, Ordering::SeqCst);
}

/** 이 요소를 누르기 직전에 부른다. 그 앱이 이미 앞이면 할 일이 없다 */
pub fn watch(el: &CFType) {
    let mut pid = 0;
    if unsafe { ffi::AXUIElementGetPid(el.as_CFTypeRef(), &mut pid) } != 0 || in_front(&app(pid)) {
        return;
    }
    let turn = TURN.load(Ordering::SeqCst);
    std::thread::spawn(move || guard(pid, turn));
}

fn guard(pid: i32, turn: u64) {
    let own = app(pid);
    let start = Instant::now();
    let mut cmd: Option<Instant> = None;
    while start.elapsed() < WATCH && TURN.load(Ordering::SeqCst) == turn {
        if unsafe { ffi::CGEventSourceFlagsState(HID) } & CMD != 0 {
            cmd = Some(Instant::now());
        }
        if in_front(&own) {
            let clicked = unsafe { ffi::CGEventSourceSecondsSinceLastEventType(HID, MOUSE_DOWN) };
            if clicked < PERSON || cmd.is_some_and(|t| t.elapsed().as_secs_f64() < PERSON) {
                return;
            }
            // 바로 전까지 앞이던 앱의 창이 그 앱의 창들 다음에 있다
            if let Some(was) = owners().into_iter().find(|p| *p != pid) {
                let _ = set(&app(was), "AXFrontmost", yes());
            }
        }
        std::thread::sleep(EVERY);
    }
}
