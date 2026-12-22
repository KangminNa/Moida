// 손대기 전의 확인 (H4c).
// - 키보드가 비밀 칸에 가 있으면 글을 치지 않는다 (원칙 8: Tab · 자동 포커스로 옮겨 갔을 수 있다)
// - 마우스를 보낼 자리를 다른 앱이 가리고 있으면 보내지 않는다
// - AX 창의 창 번호(CGWindowID)를 읽어 틀이 같은 창이 여럿이어도 맞는 창을 고른다.
//   번호를 주는 함수(_AXUIElementGetWindow)는 공개 머리말에 없어 실행할 때 찾고, 없으면 틀로 견준다

use std::ffi::c_void;
use std::sync::OnceLock;

use core_foundation::base::{CFType, TCFType};

use super::ax::attr;
use super::ffi::{self, AXError, AXUIElementRef, CGPoint};
use crate::proto::DeskError;

type WindowNumber = unsafe extern "C" fn(AXUIElementRef, *mut u32) -> AXError;

/** AX 창 요소 → 창 번호. 함수가 없거나 읽지 못하면 None */
pub fn window_number(window: &CFType) -> Option<u32> {
    static FOUND: OnceLock<Option<WindowNumber>> = OnceLock::new();
    let read = (*FOUND.get_or_init(|| unsafe {
        let symbol = libc::dlsym(libc::RTLD_DEFAULT, c"_AXUIElementGetWindow".as_ptr());
        (!symbol.is_null()).then(|| std::mem::transmute::<*mut c_void, WindowNumber>(symbol))
    }))?;
    let mut number = 0u32;
    (unsafe { read(window.as_CFTypeRef(), &mut number) } == 0 && number != 0).then_some(number)
}

/** 비밀 칸인가 (역할이나 하위 역할이 AXSecureTextField) */
pub fn is_secure(el: &CFType) -> bool {
    ["AXSubrole", "AXRole"].iter().any(|name| {
        attr(el, name)
            .ok()
            .flatten()
            .and_then(|v| ffi::text(&v))
            .is_some_and(|t| t == "AXSecureTextField")
    })
}

/** 글을 쳐도 되는가: 키보드가 비밀 칸에 있거나 시스템의 비밀 입력이 켜져 있으면 secure */
pub fn open_focus() -> Result<(), DeskError> {
    let focused = unsafe { ffi::take(ffi::AXUIElementCreateSystemWide()) }
        .and_then(|system| attr(&system, "AXFocusedUIElement").ok().flatten());
    if focused.is_some_and(|el| is_secure(&el)) || unsafe { ffi::IsSecureEventInputEnabled() } != 0
    {
        return Err(DeskError::new(
            "secure",
            "지금 비밀 칸에 있어요. 그 컴퓨터에서 사람이 넣어야 해요",
        ));
    }
    Ok(())
}

/** 그 점의 맨 위 요소가 이 요소의 앱 것인가. 다른 앱이 덮고 있으면 마우스를 보내지 않는다 */
pub fn uncovered(el: &CFType, at: CGPoint) -> Result<(), DeskError> {
    // 읽지 못한 것은 가린 것이 아니다 (앱이 바빠 답하지 않을 뿐일 수 있다)
    let (Some(own), Some(hit)) = (pid_of(el), hit(at)) else {
        return Ok(());
    };
    match pid_of(&hit) {
        Some(pid) if pid != own => Err(DeskError::new(
            "not_found",
            "다른 창이 그 자리를 가리고 있어요. window로 창을 다시 앞으로 가져오세요",
        )),
        _ => Ok(()),
    }
}

/** 그 점의 맨 위 요소. 못 읽으면 None */
pub fn hit(at: CGPoint) -> Option<CFType> {
    let system = unsafe { ffi::take(ffi::AXUIElementCreateSystemWide()) }?;
    let mut raw = std::ptr::null();
    let error = unsafe {
        ffi::AXUIElementCopyElementAtPosition(
            system.as_CFTypeRef(),
            at.x as f32,
            at.y as f32,
            &mut raw,
        )
    };
    (error == 0).then(|| unsafe { ffi::take(raw) }).flatten()
}

pub fn pid_of(el: &CFType) -> Option<i32> {
    let mut pid = 0i32;
    (unsafe { ffi::AXUIElementGetPid(el.as_CFTypeRef(), &mut pid) } == 0).then_some(pid)
}
