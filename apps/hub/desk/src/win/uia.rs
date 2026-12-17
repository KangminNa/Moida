// UI Automation: 창의 접근성 나무를 [ref=dN]으로 내고, ref로 동작한다.
// 나무는 컨트롤 보기(ControlViewWalker)를 캐시와 함께 한 번에 걷는다 (요소마다 프로세스를 오가지 않게).
// 비밀 칸(IsPassword)은 값을 읽지 않고 secure로만 표시하며, 값을 넣는 동작은 거절한다 (원칙 8)

use std::collections::HashMap;

use serde_json::{json, Value};
use windows::core::{Interface, BSTR};
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::WindowsAndMessaging::{GetCursorPos, SetCursorPos};

use super::input;
use crate::proto::{self, DeskError, DeskResult};

const DEPTH_MAX: usize = 30;
const NAME_MAX: usize = 200;

pub struct Uia {
    auto: IUIAutomation,
    walker: IUIAutomationTreeWalker,
    cache: IUIAutomationCacheRequest,
    /** 마지막 나무의 ref → 요소 */
    refs: HashMap<String, IUIAutomationElement>,
}

struct Walk<'a> {
    nodes: Vec<Value>,
    refs: HashMap<String, IUIAutomationElement>,
    max: usize,
    cut: bool,
    walker: &'a IUIAutomationTreeWalker,
    cache: &'a IUIAutomationCacheRequest,
}

impl Uia {
    pub fn new() -> windows::core::Result<Self> {
        unsafe {
            let auto: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let walker = auto.ControlViewWalker()?;
            let cache = auto.CreateCacheRequest()?;
            for p in [
                UIA_ControlTypePropertyId,
                UIA_NamePropertyId,
                UIA_IsPasswordPropertyId,
                UIA_IsEnabledPropertyId,
                UIA_HasKeyboardFocusPropertyId,
                UIA_IsOffscreenPropertyId,
            ] {
                cache.AddProperty(p)?;
            }
            Ok(Self {
                auto,
                walker,
                cache,
                refs: HashMap::new(),
            })
        }
    }

    /** 창의 나무 (깊이 우선, max개까지). 화면 밖의 요소는 그 아래까지 뺀다 */
    pub fn tree(&mut self, hwnd: HWND, max: usize) -> DeskResult {
        let root =
            unsafe { self.auto.ElementFromHandleBuildCache(hwnd, &self.cache) }.map_err(fail)?;
        let mut walk = Walk {
            nodes: Vec::new(),
            refs: HashMap::new(),
            max,
            cut: false,
            walker: &self.walker,
            cache: &self.cache,
        };
        walk.visit(&root, 0);
        let (nodes, cut) = (walk.nodes, walk.cut);
        self.refs = walk.refs;
        Ok(json!({ "nodes": nodes, "cut": cut }))
    }

    /** ref 하나에 동작 하나 */
    pub fn act(&mut self, r#ref: &str, what: &str, args: &Value) -> DeskResult {
        let el =
            self.refs.get(r#ref).cloned().ok_or_else(|| {
                DeskError::new("stale_target", format!("{ref}는 지난 나무에 없어요"))
            })?;
        unsafe {
            let secret = el.CurrentIsPassword().map_err(fail)?.as_bool();
            if !el.CurrentIsEnabled().map_err(fail)?.as_bool() {
                return Err(DeskError::new("not_found", "꺼진(눌 수 없는) 요소예요"));
            }
            match what {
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
                    p.SetValue(&BSTR::from(value)).map_err(fail).map(done)
                }
                "choose" => self.choose(&el, proto::text(args, "value")?),
                "click" => click(&el),
                "scroll" => scroll(&el, proto::number(args, "value", 600)),
                _ => Err(DeskError::new(
                    "error",
                    format!("모르는 동작이에요: {what}"),
                )),
            }
        }
    }

    /** 펼쳐서 그 아래의 이름이 value인 항목을 고른다 (콤보 상자 · 목록) */
    unsafe fn choose(&self, el: &IUIAutomationElement, value: &str) -> DeskResult {
        if let Ok(p) =
            pattern::<IUIAutomationExpandCollapsePattern>(el, UIA_ExpandCollapsePatternId)
        {
            let _ = p.Expand();
            std::thread::sleep(std::time::Duration::from_millis(150));
        }
        let mut stack = vec![(el.clone(), 0usize)];
        let mut seen = 0;
        while let Some((node, depth)) = stack.pop() {
            seen += 1;
            if seen > 2000 {
                break;
            }
            if depth > 0 && node.CurrentName().map(|n| n == value).unwrap_or(false) {
                if let Ok(item) =
                    pattern::<IUIAutomationSelectionItemPattern>(&node, UIA_SelectionItemPatternId)
                {
                    item.Select().map_err(fail)?;
                } else {
                    invoke(&node)?;
                }
                if let Ok(p) =
                    pattern::<IUIAutomationExpandCollapsePattern>(el, UIA_ExpandCollapsePatternId)
                {
                    let _ = p.Collapse();
                }
                return Ok(json!({}));
            }
            if depth < 6 {
                let mut child = self.walker.GetFirstChildElement(&node).ok();
                while let Some(c) = child {
                    child = self.walker.GetNextSiblingElement(&c).ok();
                    stack.push((c, depth + 1));
                }
            }
        }
        Err(DeskError::new(
            "not_found",
            format!("'{}' 항목을 찾지 못했어요", proto::cut(value, 40)),
        ))
    }
}

impl Walk<'_> {
    fn visit(&mut self, el: &IUIAutomationElement, depth: usize) {
        if self.nodes.len() >= self.max {
            self.cut = true;
            return;
        }
        unsafe {
            if depth > 0 && el.CachedIsOffscreen().map(|b| b.as_bool()).unwrap_or(false) {
                return;
            }
            let role = role_of(el.CachedControlType().map(|t| t.0).unwrap_or(0));
            let secure = el.CachedIsPassword().map(|b| b.as_bool()).unwrap_or(false);
            let r#ref = format!("d{}", self.nodes.len() + 1);
            let mut node = json!({
                "ref": r#ref,
                "depth": depth,
                "role": role,
                "name": proto::cut(&el.CachedName().map(|n| n.to_string()).unwrap_or_default(), NAME_MAX),
                "enabled": el.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(true),
                "focus": el.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
                "secure": secure,
            });
            if !secure && matches!(role, "textbox" | "combobox" | "spinbutton") {
                if let Ok(value) = pattern::<IUIAutomationValuePattern>(el, UIA_ValuePatternId)
                    .and_then(|p| p.CurrentValue().map_err(fail))
                {
                    node["value"] = json!(proto::cut(&value.to_string(), NAME_MAX));
                }
            }
            self.nodes.push(node);
            self.refs.insert(r#ref, el.clone());
            if depth >= DEPTH_MAX {
                return;
            }
            let mut child = self
                .walker
                .GetFirstChildElementBuildCache(el, self.cache)
                .ok();
            while let Some(c) = child {
                if self.nodes.len() >= self.max {
                    self.cut = true;
                    return;
                }
                self.visit(&c, depth + 1);
                child = self
                    .walker
                    .GetNextSiblingElementBuildCache(&c, self.cache)
                    .ok();
            }
        }
    }
}

unsafe fn pattern<T: Interface>(
    el: &IUIAutomationElement,
    id: UIA_PATTERN_ID,
) -> Result<T, DeskError> {
    el.GetCurrentPatternAs::<T>(id)
        .map_err(|_| DeskError::new("not_found", "이 요소는 그 동작을 받지 않아요"))
}

/** 누르기: Invoke → Toggle → 고르기 → 펼치기 → 기본 동작 → 마우스 */
unsafe fn invoke(el: &IUIAutomationElement) -> DeskResult {
    if let Ok(p) = pattern::<IUIAutomationInvokePattern>(el, UIA_InvokePatternId) {
        return p.Invoke().map_err(fail).map(done);
    }
    if let Ok(p) = pattern::<IUIAutomationTogglePattern>(el, UIA_TogglePatternId) {
        return p.Toggle().map_err(fail).map(done);
    }
    if let Ok(p) = pattern::<IUIAutomationSelectionItemPattern>(el, UIA_SelectionItemPatternId) {
        return p.Select().map_err(fail).map(done);
    }
    if let Ok(p) = pattern::<IUIAutomationExpandCollapsePattern>(el, UIA_ExpandCollapsePatternId) {
        return p.Expand().map_err(fail).map(done);
    }
    if let Ok(p) =
        pattern::<IUIAutomationLegacyIAccessiblePattern>(el, UIA_LegacyIAccessiblePatternId)
    {
        if p.DoDefaultAction().is_ok() {
            return Ok(json!({}));
        }
    }
    click(el)
}

/** 요소 가운데에 마우스를 두고 누른다. 커서가 움직이므로 그 자리를 돌려준다 (core의 사람 손 감지) */
unsafe fn click(el: &IUIAutomationElement) -> DeskResult {
    let p = center(el)?;
    SetCursorPos(p.x, p.y).map_err(|e| DeskError::new("error", e.message()))?;
    input::click()?;
    Ok(json!({ "cursor": { "x": p.x, "y": p.y } }))
}

/** 굴리기: 스크롤 패턴이 있으면 그것으로, 없으면 그 요소 위에서 휠 */
unsafe fn scroll(el: &IUIAutomationElement, dy: i64) -> DeskResult {
    if let Ok(p) = pattern::<IUIAutomationScrollPattern>(el, UIA_ScrollPatternId) {
        let amount = if dy >= 0 {
            ScrollAmount_LargeIncrement
        } else {
            ScrollAmount_LargeDecrement
        };
        return p
            .Scroll(ScrollAmount_NoAmount, amount)
            .map_err(fail)
            .map(done);
    }
    let p = center(el)?;
    SetCursorPos(p.x, p.y).map_err(|e| DeskError::new("error", e.message()))?;
    input::wheel(dy)?;
    let mut now = POINT::default();
    let _ = GetCursorPos(&mut now);
    Ok(json!({ "cursor": { "x": now.x, "y": now.y } }))
}

unsafe fn center(el: &IUIAutomationElement) -> Result<POINT, DeskError> {
    let r = el.CurrentBoundingRectangle().map_err(fail)?;
    if r.right <= r.left || r.bottom <= r.top {
        return Err(DeskError::new("not_found", "화면에 보이지 않는 요소예요"));
    }
    Ok(POINT {
        x: (r.left + r.right) / 2,
        y: (r.top + r.bottom) / 2,
    })
}

fn done(_: ()) -> Value {
    json!({})
}

/** UIA 오류 → 공통 실패 code */
fn fail(e: windows::core::Error) -> DeskError {
    match e.code().0 as u32 {
        0x8004_0201 => DeskError::new("stale_target", "요소가 사라졌어요. tree로 다시 보세요"),
        0x8004_0200 => DeskError::new("not_found", "꺼진(눌 수 없는) 요소예요"),
        0x8007_0005 => DeskError::new("secure", "닿을 수 없는 창이에요 (관리자 권한으로 도는 앱)"),
        _ => DeskError::new("error", e.message()),
    }
}

/** 컨트롤 종류 → 역할 이름 (브라우저의 aria 역할과 맞춰 Moda가 같은 말로 고른다) */
fn role_of(control: i32) -> &'static str {
    match control {
        50000 => "button",
        50001 => "calendar",
        50002 => "checkbox",
        50003 => "combobox",
        50004 => "textbox",
        50005 => "link",
        50006 => "image",
        50007 => "listitem",
        50008 => "list",
        50009 => "menu",
        50010 => "menubar",
        50011 => "menuitem",
        50012 => "progressbar",
        50013 => "radio",
        50014 => "scrollbar",
        50015 => "slider",
        50016 => "spinbutton",
        50017 => "statusbar",
        50018 => "tablist",
        50019 => "tab",
        50020 => "text",
        50021 => "toolbar",
        50022 => "tooltip",
        50023 => "tree",
        50024 => "treeitem",
        50026 => "group",
        50027 => "thumb",
        50028 => "grid",
        50029 => "row",
        50030 => "document",
        50031 => "splitbutton",
        50032 => "window",
        50033 => "pane",
        50034 => "header",
        50035 => "columnheader",
        50036 => "table",
        50037 => "titlebar",
        50038 => "separator",
        50039 => "zoom",
        50040 => "appbar",
        _ => "custom",
    }
}
