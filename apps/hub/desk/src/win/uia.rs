// UI Automation: 창의 접근성 나무를 [ref=dN]으로 내고, ref로 동작한다.
// 나무는 컨트롤 보기(ControlViewWalker)를 캐시와 함께 한 번에 걷는다 (요소마다 프로세스를 오가지 않게).
// 비밀 칸(IsPassword)은 값을 읽지 않고 secure로만 표시하며, 값을 넣는 동작은 거절한다 (원칙 8).
// 나무를 걷는 일은 walk.rs, 누르기 · 굴리기는 press.rs.
// 창 밖에 떠 있는 그 앱의 메뉴 · 목록(둘까지)은 나무 뒤에 popup으로 붙인다.
// 멈춘 앱에 묶이지 않게 UIA의 기다림을 줄인다 (연결 2초 · 부름 하나 5초, H4d)

use std::collections::HashMap;

use serde_json::{json, Value};
use windows::core::{Interface, BSTR};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;

use super::press::{boxed, click, invoke, needs_front, scroll, show, tap};
use super::walk::Walk;
use super::window;
use crate::proto::{self, DeskError, DeskResult};

/** 나무 뒤에 붙이는 떠 있는 창의 수 */
const POPUPS: usize = 2;
/** set 뒤에 다시 읽어 돌려주는 값의 한도 (글자) */
const VALUE_MAX: usize = 8000;

pub struct Uia {
    pub(super) auto: IUIAutomation,
    walker: IUIAutomationTreeWalker,
    pub(super) cache: IUIAutomationCacheRequest,
    /** 마지막 나무의 ref → 요소 */
    refs: HashMap<String, IUIAutomationElement>,
    /** 마지막으로 나무를 읽은 창 (고르기가 그 앱의 떠 있는 목록을 찾을 때) */
    pub(super) window: Option<HWND>,
    /** 배경 창 모드에서 마지막으로 누르거나 글을 넣은 창 안의 창 (이어서 보내는 키가 갈 곳) */
    pub(super) typed: Option<HWND>,
    /** 그때 누른 자리가 글을 칠 수 있는 곳이면 그 자리 (이어서 치는 글이 갈 곳) */
    pub(super) field: Option<POINT>,
}

impl Uia {
    pub fn new() -> windows::core::Result<Self> {
        unsafe {
            let auto: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            if let Ok(wait) = auto.cast::<IUIAutomation2>() {
                let _ = wait.SetConnectionTimeout(2000);
                let _ = wait.SetTransactionTimeout(5000);
            }
            let walker = auto.ControlViewWalker()?;
            let cache = auto.CreateCacheRequest()?;
            for p in [
                UIA_ControlTypePropertyId,
                UIA_NamePropertyId,
                UIA_IsPasswordPropertyId,
                UIA_IsEnabledPropertyId,
                UIA_HasKeyboardFocusPropertyId,
                UIA_IsOffscreenPropertyId,
                UIA_NativeWindowHandlePropertyId,
                UIA_AutomationIdPropertyId,
                UIA_HelpTextPropertyId,
                UIA_ValueValuePropertyId,
                UIA_ToggleToggleStatePropertyId,
                UIA_SelectionItemIsSelectedPropertyId,
                UIA_ExpandCollapseExpandCollapseStatePropertyId,
            ] {
                cache.AddProperty(p)?;
            }
            for p in [
                UIA_ValuePatternId,
                UIA_TogglePatternId,
                UIA_SelectionItemPatternId,
                UIA_ExpandCollapsePatternId,
            ] {
                cache.AddPattern(p)?;
            }
            Ok(Self {
                auto,
                walker,
                cache,
                refs: HashMap::new(),
                window: None,
                typed: None,
                field: None,
            })
        }
    }

    /** 창의 나무 (깊이 우선, max개까지). 화면 밖의 요소는 그 아래까지 뺀다.
     * 그 앱이 창 밖에 띄운 메뉴 · 목록이 있으면 남은 한도 안에서 뒤에 붙인다 */
    pub fn tree(&mut self, hwnd: HWND, max: usize) -> DeskResult {
        let root =
            unsafe { self.auto.ElementFromHandleBuildCache(hwnd, &self.cache) }.map_err(fail)?;
        let mut walk = Walk::new(max, &self.walker, &self.cache);
        walk.apart = window::popups(hwnd).into_iter().take(POPUPS).collect();
        walk.visit(&root, 0);
        walk.popup = true;
        for popup in walk.apart.clone() {
            if let Ok(root) = unsafe { self.auto.ElementFromHandleBuildCache(popup, &self.cache) } {
                walk.visit(&root, 0);
            }
        }
        walk.keys();
        let (nodes, cut) = (walk.nodes, walk.cut);
        self.refs = walk.refs;
        self.window = Some(hwnd);
        Ok(json!({ "nodes": nodes, "cut": cut }))
    }

    /** 브라우저 창의 지금 주소: 첫 문서 요소(Document)의 값. Chrome · Edge · Firefox가 문서의 값으로 주소를 낸다.
     * http · https가 아니면(새 탭 · 설정 화면) null (H4f). 그때는 창의 다른 문서도 보고(앞 문서가 개발자 도구 · 옆 칸일 수 있다),
     * 사이트가 하나도 없으면 inner: 읽지 못한 것과 가른다 */
    pub fn url(&self, hwnd: HWND) -> DeskResult {
        let value = |el: &IUIAutomationElement| unsafe {
            el.GetCurrentPropertyValue(UIA_ValueValuePropertyId)
                .ok()
                .and_then(|v| BSTR::try_from(&v).ok())
                .map(|b| b.to_string())
                .filter(|u| !u.is_empty())
        };
        unsafe {
            let root = self.auto.ElementFromHandle(hwnd).map_err(fail)?;
            let doc = VARIANT::from(UIA_DocumentControlTypeId.0);
            let cond = self
                .auto
                .CreatePropertyCondition(UIA_ControlTypePropertyId, &doc)
                .map_err(fail)?;
            let first = root
                .FindFirst(TreeScope_Descendants, &cond)
                .ok()
                .and_then(|el| value(&el));
            if first.as_deref().is_some_and(proto::web_url) {
                return Ok(json!({ "url": first }));
            }
            let all = root.FindAll(TreeScope_Descendants, &cond).map_err(fail)?;
            let urls: Vec<String> = (0..all.Length().unwrap_or(0))
                .filter_map(|i| all.GetElement(i).ok())
                .filter_map(|el| value(&el))
                .collect();
            let url = urls.iter().find(|u| proto::web_url(u));
            Ok(json!({ "url": url, "inner": url.is_none() && !urls.is_empty() }))
        }
    }

    /** 그 점의 요소: 이름 · 비밀 칸인가 (좌표로 누르기 전에 core가 위험한 이름을 본다, V1). 못 읽으면 None */
    pub fn at(&self, p: POINT) -> Option<(String, bool)> {
        unsafe {
            let el = self.auto.ElementFromPoint(p).ok()?;
            let name = el.CurrentName().map(|b| b.to_string()).unwrap_or_default();
            let secure = el.CurrentIsPassword().is_ok_and(|b| b.as_bool());
            Some((name, secure))
        }
    }

    /** 지금 키보드가 가 있는 칸이 비밀 칸인가 (글을 치기 직전에 본다, 원칙 8) */
    pub fn focused_secure(&self) -> bool {
        unsafe {
            self.auto
                .GetFocusedElement()
                .and_then(|el| el.CurrentIsPassword())
                .map(|b| b.as_bool())
                .unwrap_or(false)
        }
    }

    /** ref 하나의 상자 */
    pub fn boxed(&self, r#ref: &str) -> DeskResult {
        let el = self
            .refs
            .get(r#ref)
            .ok_or_else(|| DeskError::new("stale_target", format!("{ref}는 지난 나무에 없어요")))?;
        unsafe { boxed(el) }
    }

    /** ref 하나에 동작 하나. quiet(배경 창 모드)면 마우스 · 포커스를 건드리는 동작은 needs_front */
    pub fn act(&mut self, r#ref: &str, what: &str, args: &Value) -> DeskResult {
        let quiet = args.get("quiet").and_then(Value::as_bool).unwrap_or(false);
        let el =
            self.refs.get(r#ref).cloned().ok_or_else(|| {
                DeskError::new("stale_target", format!("{ref}는 지난 나무에 없어요"))
            })?;
        unsafe {
            let secret = el.CurrentIsPassword().map_err(fail)?.as_bool();
            if !el.CurrentIsEnabled().map_err(fail)?.as_bool() {
                return Err(DeskError::new("not_found", "꺼진(눌 수 없는) 요소예요"));
            }
            if quiet && matches!(what, "focus" | "click" | "show") {
                return Err(needs_front());
            }
            match what {
                "invoke" | "tap" if quiet => self.quiet_press(&el),
                "invoke" => invoke(&el),
                "toggle" => pattern::<IUIAutomationTogglePattern>(&el, UIA_TogglePatternId)?
                    .Toggle()
                    .map_err(fail)
                    .map(done),
                "select" => {
                    pattern::<IUIAutomationSelectionItemPattern>(&el, UIA_SelectionItemPatternId)?
                        .Select()
                        .map_err(fail)
                        .map(done)
                }
                "expand" => {
                    pattern::<IUIAutomationExpandCollapsePattern>(&el, UIA_ExpandCollapsePatternId)?
                        .Expand()
                        .map_err(fail)
                        .map(done)
                }
                "collapse" => {
                    pattern::<IUIAutomationExpandCollapsePattern>(&el, UIA_ExpandCollapsePatternId)?
                        .Collapse()
                        .map_err(fail)
                        .map(done)
                }
                "focus" => el.SetFocus().map_err(fail).map(done),
                "set" => {
                    if secret {
                        return Err(DeskError::new(
                            "secure",
                            "비밀 칸이에요. 그 컴퓨터에서 사람이 넣어야 해요",
                        ));
                    }
                    let value = proto::text(args, "value")?;
                    let p = pattern::<IUIAutomationValuePattern>(&el, UIA_ValuePatternId)?;
                    if p.CurrentIsReadOnly().map_err(fail)?.as_bool() {
                        return Err(DeskError::new("not_found", "읽기만 되는 칸이에요"));
                    }
                    if quiet {
                        self.quiet_fill(&el, value)?;
                        settle(&p, value);
                    } else {
                        p.SetValue(&BSTR::from(value)).map_err(fail)?;
                    }
                    // 다시 읽어 돌려준다: 앱이 받지 않았거나 고쳐 썼으면 core가 알린다
                    let now = p.CurrentValue().map(|v| v.to_string()).ok();
                    Ok(match now {
                        Some(v) if v.chars().count() <= VALUE_MAX => json!({ "value": v }),
                        _ => json!({}),
                    })
                }
                // 고르기는 UIA로만 되고 그때 앱이 앞으로 나온다 (2026-12-28에 잰 결과)
                "choose" if quiet => Err(needs_front()),
                "choose" => self.choose(&el, proto::text(args, "value")?),
                "click" => click(&el),
                "show" => show(&el, proto::number(args, "ms", 450)),
                "tap" => tap(&el, proto::number(args, "ms", 450)),
                "scroll" if quiet => self.quiet_scroll(&el, proto::number(args, "value", 600)),
                "scroll" => scroll(&el, proto::number(args, "value", 600)),
                _ => Err(DeskError::new(
                    "error",
                    format!("모르는 동작이에요: {what}"),
                )),
            }
        }
    }

    /** 펼쳐서 이름이 value인 항목을 고른다 (콤보 상자 · 목록).
     * 그 아래에 없으면 그 앱이 창 밖에 띄운 목록에서 찾는다 (새 앱의 콤보 상자는 목록을 따로 띄운다) */
    unsafe fn choose(&self, el: &IUIAutomationElement, value: &str) -> DeskResult {
        let fold =
            pattern::<IUIAutomationExpandCollapsePattern>(el, UIA_ExpandCollapsePatternId).ok();
        if let Some(p) = &fold {
            let _ = p.Expand();
            std::thread::sleep(std::time::Duration::from_millis(150));
        }
        let mut found = self.pick(el, value, false)?;
        if !found {
            let popups = self.window.map(window::popups).unwrap_or_default();
            for popup in popups.into_iter().take(POPUPS) {
                if let Ok(root) = self.auto.ElementFromHandle(popup) {
                    found = self.pick(&root, value, true)?;
                    if found {
                        break;
                    }
                }
            }
        }
        if let Some(p) = &fold {
            let _ = p.Collapse();
        }
        if found {
            return Ok(json!({}));
        }
        Err(DeskError::new(
            "not_found",
            format!("'{}' 항목을 찾지 못했어요", proto::cut(value, 40)),
        ))
    }

    /** root 아래(with_root면 root도)에서 이름이 value인 것을 고른다. 골랐으면 true */
    unsafe fn pick(
        &self,
        root: &IUIAutomationElement,
        value: &str,
        with_root: bool,
    ) -> Result<bool, DeskError> {
        let mut stack = vec![(root.clone(), 0usize)];
        let mut seen = 0;
        while let Some((node, depth)) = stack.pop() {
            seen += 1;
            if seen > 2000 {
                break;
            }
            if (depth > 0 || with_root) && node.CurrentName().map(|n| n == value).unwrap_or(false) {
                if let Ok(item) =
                    pattern::<IUIAutomationSelectionItemPattern>(&node, UIA_SelectionItemPatternId)
                {
                    item.Select().map_err(fail)?;
                } else {
                    invoke(&node)?;
                }
                return Ok(true);
            }
            if depth < 6 {
                let mut child = self.walker.GetFirstChildElement(&node).ok();
                while let Some(c) = child {
                    child = self.walker.GetNextSiblingElement(&c).ok();
                    stack.push((c, depth + 1));
                }
            }
        }
        Ok(false)
    }
}

/** 보낸 글을 앱이 다 받을 때까지 잠깐 기다린다 (메시지는 차례로 처리된다) */
unsafe fn settle(p: &IUIAutomationValuePattern, value: &str) {
    let plain = |s: &str| s.replace("\r\n", "\n").replace('\r', "\n");
    for _ in 0..25 {
        if p.CurrentValue()
            .is_ok_and(|v| plain(&v.to_string()) == plain(value))
        {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
}

pub(super) unsafe fn pattern<T: Interface>(
    el: &IUIAutomationElement,
    id: UIA_PATTERN_ID,
) -> Result<T, DeskError> {
    el.GetCurrentPatternAs::<T>(id)
        .map_err(|_| DeskError::new("not_found", "이 요소는 그 동작을 받지 않아요"))
}

pub(super) fn done(_: ()) -> Value {
    json!({})
}

/** UIA 오류 → 공통 실패 code */
pub(super) fn fail(e: windows::core::Error) -> DeskError {
    match e.code().0 as u32 {
        0x8004_0201 => DeskError::new("stale_target", "요소가 사라졌어요. tree로 다시 보세요"),
        0x8004_0200 => DeskError::new("not_found", "꺼진(눌 수 없는) 요소예요"),
        0x8007_0005 => DeskError::new("secure", "닿을 수 없는 창이에요 (관리자 권한으로 도는 앱)"),
        _ => DeskError::new("error", e.message()),
    }
}
