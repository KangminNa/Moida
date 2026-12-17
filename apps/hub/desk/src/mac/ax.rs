// 손쉬운 사용(AX): 창 찾기 · 올리기 · 나무 · ref로 동작.
// 누르기는 AX 동작(AXPress 등)이 먼저고, 안 되면 그 요소 가운데를 마우스로 누른다 (Freefall과 같은 차례).
// 비밀 칸은 값을 넣지 않는다 (원칙 8)

use std::collections::{HashMap, HashSet};

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::string::CFString;
use serde_json::{json, Value};

use super::ffi::{self, AXError, CGRect, CGSize};
use super::press::{choose, click, open_or_close, scroll};
use super::tree::Walk;
use super::Win;
use crate::proto::{self, DeskError, DeskResult};

#[derive(Default)]
pub struct Ax {
    /** 마지막 나무의 ref → (요소, 비밀 칸인가) */
    refs: HashMap<String, (CFType, bool)>,
    /** AXManualAccessibility를 켠 앱 (Electron · Chromium은 켜야 나무를 낸다) */
    woke: HashSet<i32>,
}

/** 손쉬운 사용 권한 */
pub fn trusted() -> Result<(), DeskError> {
    if unsafe { ffi::AXIsProcessTrusted() } == 0 {
        return Err(DeskError::new(
            "os_permission",
            "손쉬운 사용 권한이 없어요. 허브 앱에서 권한을 켜 주세요",
        ));
    }
    Ok(())
}

impl Ax {
    pub fn title(&self, w: &Win) -> Option<String> {
        if unsafe { ffi::AXIsProcessTrusted() } == 0 {
            return None;
        }
        attr(&window_of(w)?, "AXTitle")
            .ok()
            .flatten()
            .and_then(|t| ffi::text(&t))
    }

    /** 앱을 앞으로, 창을 펴서 올린다 */
    pub fn raise(&self, w: &Win) {
        let app = app(w.pid);
        let _ = set(&app, "AXFrontmost", yes());
        if let Some(window) = window_of(w) {
            let _ = set(&window, "AXMinimized", CFBoolean::false_value().as_CFType());
            let _ = perform(&window, "AXRaise");
            let _ = set(&window, "AXMain", yes());
        }
    }

    pub fn tree(&mut self, w: &Win, max: usize) -> DeskResult {
        trusted()?;
        let window = window_of(w)
            .ok_or_else(|| DeskError::new("not_found", "창의 접근성 나무를 열지 못했어요"))?;
        let mut walk = Walk::new(max, w.bounds);
        walk.visit(&window, 0);
        if walk.nodes.len() < 5 && self.woke.insert(w.pid) {
            let _ = set(&app(w.pid), "AXManualAccessibility", yes());
            std::thread::sleep(std::time::Duration::from_millis(150));
            walk = Walk::new(max, w.bounds);
            walk.visit(&window, 0);
        }
        self.refs = walk
            .refs
            .into_iter()
            .map(|(r, el, secure)| (r, (el, secure)))
            .collect();
        Ok(json!({ "nodes": walk.nodes, "cut": walk.cut }))
    }

    /** ref 하나에 동작 하나 */
    pub fn act(&mut self, r#ref: &str, what: &str, args: &Value) -> DeskResult {
        let (el, secure) =
            self.refs.get(r#ref).cloned().ok_or_else(|| {
                DeskError::new("stale_target", format!("{ref}는 지난 나무에 없어요"))
            })?;
        trusted()?;
        let enabled = attr(&el, "AXEnabled").map_err(fail)?;
        if enabled.and_then(|e| ffi::flag(&e)) == Some(false) {
            return Err(DeskError::new("not_found", "꺼진(눌 수 없는) 요소예요"));
        }
        match what {
            "invoke" => invoke(&el),
            "toggle" => press(&el),
            "select" => set(&el, "AXSelected", yes())
                .or_else(|_| perform(&el, "AXPress"))
                .map_err(fail)
                .map(done),
            "expand" => open_or_close(&el, true),
            "collapse" => open_or_close(&el, false),
            "focus" => set(&el, "AXFocused", yes()).map_err(fail).map(done),
            "set" => {
                if secure {
                    return Err(DeskError::new(
                        "secure",
                        "비밀 칸이에요. 그 컴퓨터에서 사람이 넣어야 해요",
                    ));
                }
                let value = proto::text(args, "value")?;
                let mut settable = 0u8;
                let key = CFString::new("AXValue");
                unsafe {
                    ffi::AXUIElementIsAttributeSettable(
                        el.as_CFTypeRef(),
                        key.as_concrete_TypeRef(),
                        &mut settable,
                    )
                };
                if settable == 0 {
                    return Err(DeskError::new("not_found", "읽기만 되는 칸이에요"));
                }
                let _ = set(&el, "AXFocused", yes());
                set(&el, "AXValue", CFString::new(value).as_CFType())
                    .map_err(fail)
                    .map(done)
            }
            "choose" => choose(&el, proto::text(args, "value")?),
            "click" => click(&el),
            "scroll" => scroll(&el, proto::number(args, "value", 600)),
            _ => Err(DeskError::new(
                "error",
                format!("모르는 동작이에요: {what}"),
            )),
        }
    }
}

pub(super) fn app(pid: i32) -> CFType {
    unsafe { CFType::wrap_under_create_rule(ffi::AXUIElementCreateApplication(pid)) }
}

pub(super) fn yes() -> CFType {
    CFBoolean::true_value().as_CFType()
}

pub(super) fn done(_: ()) -> Value {
    json!({})
}

/** 칸 하나 읽기. 칸이 없으면 Ok(None) */
pub(super) fn attr(el: &CFType, name: &str) -> Result<Option<CFType>, AXError> {
    let key = CFString::new(name);
    let mut raw = std::ptr::null();
    let error = unsafe {
        ffi::AXUIElementCopyAttributeValue(el.as_CFTypeRef(), key.as_concrete_TypeRef(), &mut raw)
    };
    match error {
        0 => Ok(unsafe { ffi::take(raw) }),
        ffi::AX_ERR_NO_VALUE | ffi::AX_ERR_ATTR_UNSUPPORTED => Ok(None),
        e => Err(e),
    }
}

pub(super) fn set(el: &CFType, name: &str, value: CFType) -> Result<(), AXError> {
    let key = CFString::new(name);
    match unsafe {
        ffi::AXUIElementSetAttributeValue(
            el.as_CFTypeRef(),
            key.as_concrete_TypeRef(),
            value.as_CFTypeRef(),
        )
    } {
        0 => Ok(()),
        e => Err(e),
    }
}

pub(super) fn perform(el: &CFType, action: &str) -> Result<(), AXError> {
    let key = CFString::new(action);
    match unsafe { ffi::AXUIElementPerformAction(el.as_CFTypeRef(), key.as_concrete_TypeRef()) } {
        0 => Ok(()),
        e => Err(e),
    }
}

/** AX 오류 → 허브의 실패 code */
pub(super) fn fail(error: AXError) -> DeskError {
    match error {
        ffi::AX_ERR_INVALID => {
            DeskError::new("stale_target", "요소가 사라졌어요. 나무를 다시 읽어 주세요")
        }
        ffi::AX_ERR_API_DISABLED => DeskError::new("os_permission", "손쉬운 사용 권한이 없어요"),
        ffi::AX_ERR_CANNOT_COMPLETE => DeskError::new("timeout", "앱이 답하지 않아요"),
        ffi::AX_ERR_ATTR_UNSUPPORTED
        | ffi::AX_ERR_ACTION_UNSUPPORTED
        | ffi::AX_ERR_NOT_IMPLEMENTED => {
            DeskError::new("not_found", "이 요소는 그 동작을 받지 않아요")
        }
        e => DeskError::new("error", format!("손쉬운 사용 오류예요 ({e})")),
    }
}

/** 창 요소 찾기: 앱의 창들에서 틀이 같은 것, 없으면 주 창 · 초점 창 (다른 Space면 AXWindows가 비어 온다) */
fn window_of(w: &Win) -> Option<CFType> {
    let app = app(w.pid);
    let windows = attr(&app, "AXWindows")
        .ok()
        .flatten()
        .map(|v| ffi::items(&v))
        .unwrap_or_default();
    if let Some(found) = windows
        .iter()
        .find(|win| frame(win).is_some_and(|f| f.near(&w.bounds)))
    {
        return Some(found.clone());
    }
    if windows.len() == 1 {
        return windows.into_iter().next();
    }
    ["AXMainWindow", "AXFocusedWindow"]
        .into_iter()
        .find_map(|name| {
            attr(&app, name)
                .ok()
                .flatten()
                .filter(|v| frame(v).is_some_and(|f| f.near(&w.bounds)))
        })
}

pub(super) fn frame(el: &CFType) -> Option<CGRect> {
    let origin = attr(el, "AXPosition")
        .ok()
        .flatten()
        .and_then(|v| ffi::point(&v))?;
    let size = attr(el, "AXSize")
        .ok()
        .flatten()
        .and_then(|v| ffi::size(&v))?;
    Some(CGRect {
        origin,
        size: CGSize {
            width: size.width,
            height: size.height,
        },
    })
}

fn press(el: &CFType) -> DeskResult {
    perform(el, "AXPress").map_err(fail).map(done)
}

/** 누르기: AXPress → AXConfirm → AXPick → AXOpen → 마우스 */
pub(super) fn invoke(el: &CFType) -> DeskResult {
    for action in ["AXPress", "AXConfirm", "AXPick", "AXOpen"] {
        match perform(el, action) {
            Ok(()) => return Ok(json!({})),
            Err(ffi::AX_ERR_INVALID) => return Err(fail(ffi::AX_ERR_INVALID)),
            Err(_) => {}
        }
    }
    click(el)
}
