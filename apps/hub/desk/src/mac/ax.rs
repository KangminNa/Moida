// 손쉬운 사용(AX): 창 찾기 · 올리기 · 나무 · ref로 동작.
// 누르기는 AX 동작(AXPress 등)이 먼저고, 안 되면 그 요소 가운데를 마우스로 누른다 (Freefall과 같은 차례).
// 비밀 칸은 값을 넣지 않는다 (원칙 8). 값 넣기(fill) · 누르기 · 굴리기는 press.rs, 손대기 전의 확인은 guard.rs

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::string::CFString;
use core_foundation::url::CFURL;
use serde_json::{json, Value};

use super::ffi::{self, AXError, CGRect, CGSize};
use super::press::{boxed, choose, click, fill, in_web, open_or_close, scroll, show, tap};
use super::tree::Walk;
use super::Win;
use super::{full, guard, keep};
use crate::proto::{self, DeskError, DeskResult};

/** 깨운 뒤 다시 보기까지 기다리는 시간들 */
const WAKE_MS: [u64; 3] = [200, 450, 700];

#[derive(Default)]
pub struct Ax {
    /** 마지막 나무의 ref → (요소, 비밀 칸인가) */
    refs: HashMap<String, (CFType, bool)>,
    /** 접근성을 켜 달라고 한 앱 (wake). pid는 다시 쓰이므로 앱 이름과 함께 */
    woke: HashSet<(i32, String)>,
}

/** 손쉬운 사용 권한 */
pub fn trusted() -> Result<(), DeskError> {
    if unsafe { ffi::AXIsProcessTrusted() } == 0 {
        return Err(DeskError::new(
            "os_permission",
            "손쉬운 사용 권한이 없어요. Moida 앱의 설정 › 권한에서 '권한 켜기'를 눌러 주세요. 시스템 설정에 이미 켜져 있으면 옛 버전의 기록이니 그 아래 '다시 맞추기'를 눌러 주세요",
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

    /** 브라우저 창의 지금 주소: 웹 영역(AXWebArea)의 AXURL. 웹 영역이 잠들어 있으면 접근성을 켜고 한 번 더 (H4f) */
    pub fn url(&mut self, w: &Win) -> DeskResult {
        trusted()?;
        let window = window_of(w)
            .ok_or_else(|| DeskError::new("not_found", "창의 접근성 나무를 열지 못했어요"))?;
        let mut found = web_url(&window);
        if found.is_none() && self.wake(w) {
            for wait in WAKE_MS {
                std::thread::sleep(Duration::from_millis(wait));
                found = web_url(&window);
                if found.is_some() {
                    break;
                }
            }
        }
        let url = found.as_ref().filter(|u| proto::web_url(u));
        Ok(json!({ "url": url, "inner": url.is_none() && found.is_some() }))
    }

    /** 잠든 웹 영역을 깨운다. 앱마다 한 번만 하고, 했으면 true.
     * Chrome은 앱 요소의 AXRole을 물으면(Apple이 권한 길), Electron은 AXManualAccessibility를 켜면 페이지의 나무를 낸다 */
    fn wake(&mut self, w: &Win) -> bool {
        if !self.woke.insert((w.pid, w.app.clone())) {
            return false;
        }
        let app = app(w.pid);
        let asked = attr(&app, "AXRole").is_ok();
        let manual = set(&app, "AXManualAccessibility", yes()).is_ok();
        manual || (asked && proto::chromium(&w.app))
    }

    /** 창의 나무. menus면(앞에 있는 앱) 메뉴 막대도 뒤에 붙인다 */
    pub fn tree(&mut self, w: &Win, max: usize, menus: bool) -> DeskResult {
        trusted()?;
        let window = window_of(w)
            .ok_or_else(|| DeskError::new("not_found", "창의 접근성 나무를 열지 못했어요"))?;
        let mut walk = Walk::new(max, w.bounds);
        walk.visit(&window, 0);
        // 나무가 비었거나 웹 영역이 비었거나 브라우저인데 웹 영역이 없으면 접근성을 켜 달라고 하고 다시 걷는다 (켜지는 데 시간이 걸린다)
        let browser = proto::chromium(&w.app);
        let sparse = |walk: &Walk| walk.nodes.len() < 5 || walk.web_empty || (browser && !walk.web);
        if sparse(&walk) && self.wake(w) {
            for wait in WAKE_MS {
                std::thread::sleep(Duration::from_millis(wait));
                walk = Walk::new(max, w.bounds);
                walk.visit(&window, 0);
                if !sparse(&walk) {
                    break;
                }
            }
        }
        if menus {
            walk.menu_bar(&app(w.pid));
        }
        self.refs = walk
            .refs
            .into_iter()
            .map(|(r, el, secure)| (r, (el, secure)))
            .collect();
        Ok(json!({ "nodes": walk.nodes, "cut": walk.cut }))
    }

    /** ref 하나의 상자 */
    pub fn boxed(&self, r#ref: &str) -> DeskResult {
        let el = self
            .refs
            .get(r#ref)
            .ok_or_else(|| DeskError::new("stale_target", format!("{ref}는 지난 나무에 없어요")))?;
        boxed(&el.0)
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
        // 배경 창 모드(quiet): 마우스 · 키보드 · 앞 창이 있어야 하는 동작은 needs_front
        let quiet = args.get("quiet").and_then(Value::as_bool).unwrap_or(false);
        if quiet && matches!(what, "focus" | "click" | "show" | "scroll") {
            return Err(needs_front());
        }
        match what {
            "invoke" | "tap" | "toggle" if quiet => invoke_quiet(&el),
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
                fill(&el, proto::text(args, "value")?, quiet)
            }
            "choose" => choose(&el, proto::text(args, "value")?, quiet),
            "click" => click(&el),
            "show" => show(&el, proto::number(args, "ms", 450)),
            "tap" => tap(&el, proto::number(args, "ms", 450)),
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

/** 창 아래 첫 웹 영역의 주소 (너비 우선, 깊이 12 · 요소 400개까지) */
fn web_url(window: &CFType) -> Option<String> {
    let mut inner = None;
    let mut queue = std::collections::VecDeque::from([(window.clone(), 0)]);
    let mut seen = 0;
    while let Some((el, depth)) = queue.pop_front() {
        seen += 1;
        if seen > 400 {
            return inner;
        }
        let role = attr(&el, "AXRole")
            .ok()
            .flatten()
            .and_then(|v| ffi::text(&v));
        if role.as_deref() == Some("AXWebArea") {
            let url = attr(&el, "AXURL")
                .ok()
                .flatten()
                .and_then(|v| v.downcast::<CFURL>())
                .map(|u| u.get_string().to_string());
            if url.as_deref().is_some_and(proto::web_url) {
                return url;
            }
            // 앞의 웹 영역이 개발자 도구 · 옆 칸일 수 있다: 사이트를 더 찾는다
            inner = inner.or(url);
            continue;
        }
        if depth < 12 {
            let children = attr(&el, "AXChildren").ok().flatten();
            queue.extend(
                children
                    .map(|v| ffi::items(&v))
                    .unwrap_or_default()
                    .into_iter()
                    .map(|c| (c, depth + 1)),
            );
        }
    }
    inner
}

/** 창 요소 찾기: 앱의 창들(다른 Space면 비어 오므로 주 창 · 초점 창도)에서 창 번호가 같은 것.
 * 번호를 읽지 못하는 창만 틀로 견준다. 번호도 틀도 다르면 그 창이 아니다 (엉뚱한 창에 손대지 않는다) */
pub(super) fn window_of(w: &Win) -> Option<CFType> {
    let app = app(w.pid);
    let mut windows = attr(&app, "AXWindows")
        .ok()
        .flatten()
        .map(|v| ffi::items(&v))
        .unwrap_or_default();
    for name in ["AXMainWindow", "AXFocusedWindow"] {
        windows.extend(attr(&app, name).ok().flatten());
    }
    if let Some(found) = windows
        .iter()
        .find(|win| guard::window_number(win) == Some(w.number))
    {
        return Some(found.clone());
    }
    windows.into_iter().find(|win| {
        guard::window_number(win).is_none() && frame(win).is_some_and(|f| f.near(&w.bounds))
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

/** 받는다고 적은 동작들. 읽지 못하면 비어 있다 */
pub(super) fn actions(el: &CFType) -> Vec<String> {
    let mut raw = std::ptr::null();
    let error = unsafe { ffi::AXUIElementCopyActionNames(el.as_CFTypeRef(), &mut raw) };
    if error != 0 || raw.is_null() {
        return Vec::new();
    }
    let names = unsafe { CFType::wrap_under_create_rule(raw as _) };
    ffi::items(&names).iter().filter_map(ffi::text).collect()
}

/** 접근성 동작으로 누르기. 받는 동작이 없으면 false.
 * Chrome은 접근성을 간단히만 켰을 때 웹의 단추 · 상자를 누르지 않고도 됐다고 답한다 (AXPress를 목록에서 뺀다):
 * 목록이 있으면 거기 있는 동작만 한다 */
fn act(el: &CFType) -> Result<bool, DeskError> {
    let offered = actions(el);
    for action in ["AXPress", "AXConfirm", "AXPick", "AXOpen"] {
        if !offered.is_empty() && !offered.iter().any(|o| o == action) {
            continue;
        }
        match perform(el, action) {
            Ok(()) => return Ok(true),
            Err(ffi::AX_ERR_INVALID) => return Err(fail(ffi::AX_ERR_INVALID)),
            Err(_) => {}
        }
    }
    Ok(false)
}

/** 누르기: AXPress → AXConfirm → AXPick → AXOpen → 마우스 */
pub(super) fn invoke(el: &CFType) -> DeskResult {
    if act(el)? {
        return Ok(json!({}));
    }
    click(el)
}

/** 배경 창 모드의 누르기: AX 동작만. 웹의 단추가 받지 않으면 접근성을 전체로 켜고 5초까지 다시 본다 (Chrome은 2초쯤 뒤에 받는다). 마우스가 있어야 하면 needs_front */
pub(super) fn invoke_quiet(el: &CFType) -> DeskResult {
    // 메뉴가 떠 있는 동안은 앞에 있는 앱의 키보드도 그 메뉴로 간다: 사람이 치던 글자를 잃는다 (2026-12-28에 잰 것)
    let role = attr(el, "AXRole")
        .ok()
        .flatten()
        .and_then(|v| ffi::text(&v));
    if matches!(
        role.as_deref(),
        Some("AXPopUpButton" | "AXMenuButton" | "AXMenuBarItem")
    ) {
        return Err(DeskError::new(
            "needs_front",
            "고르는 목록 · 메뉴를 열면 사람의 키보드가 그리로 가요. 창을 앞으로 가져와야 해요 (배경 창 모드)",
        ));
    }
    keep::watch(el);
    if act(el)? {
        return Ok(json!({}));
    }
    if in_web(el) && full::on(el) {
        for _ in 0..25 {
            std::thread::sleep(Duration::from_millis(200));
            keep::watch(el);
            if act(el)? {
                return Ok(json!({}));
            }
        }
    }
    Err(needs_front())
}

/** 배경 창 모드에서 마우스 · 키보드가 있어야 하는 동작 */
pub(super) fn needs_front() -> DeskError {
    DeskError::new(
        "needs_front",
        "이 요소는 마우스 · 키보드로만 다뤄요. 창을 앞으로 가져와야 해요 (배경 창 모드)",
    )
}
