// 웹 화면의 접근성을 전체로 켜기 (Moda 자리, docs/허브.md 5i-2장). Chrome은 간단히만 켰을 때 웹의 단추를 마우스 없이 누르는 길을 주지 않는다.
// 켜 두면 창을 옮길 때 움직임이 붙고 브라우저가 느려지므로 창을 돌려놓기 전에 끈다. 사람이 이미 켠 것(VoiceOver)은 건드리지 않는다

use std::collections::HashSet;
use std::sync::{Mutex, PoisonError};

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;

use super::ax::{app, attr, set, yes};
use super::{ffi, guard};

const NAME: &str = "AXEnhancedUserInterface";

/** 우리가 켠 앱 (pid) */
static OURS: Mutex<Option<HashSet<i32>>> = Mutex::new(None);

/** 그 요소의 앱을 전체로 켠다. 이번에 새로 켰으면 true */
pub(super) fn on(el: &CFType) -> bool {
    let Some(pid) = guard::pid_of(el) else {
        return false;
    };
    let app = app(pid);
    let full = || attr(&app, NAME).ok().flatten().and_then(|v| ffi::flag(&v)) == Some(true);
    if full() {
        return false;
    }
    // Chrome은 켜면서도 못 한다고(-25208) 답한다: 답이 아니라 다시 읽은 값으로 안다 (2026-12-28에 잰 것)
    let _ = set(&app, NAME, yes());
    if !full() {
        return false;
    }
    let mut ours = OURS.lock().unwrap_or_else(PoisonError::into_inner);
    ours.get_or_insert_with(HashSet::new).insert(pid);
    true
}

/** 우리가 켰으면 끈다 */
pub(super) fn off(pid: i32) {
    let mut ours = OURS.lock().unwrap_or_else(PoisonError::into_inner);
    if ours.as_mut().is_some_and(|o| o.remove(&pid)) {
        let _ = set(&app(pid), NAME, CFBoolean::false_value().as_CFType());
    }
}
