// 창 하나의 접근성 나무를 걷는다 (uia.rs의 tree). 컨트롤 보기를 캐시와 함께 걷고 요소마다 한 줄을 낸다.
// 이름 없는 틀(pane · group · custom)은 줄을 내지 않고 아이만 같은 깊이로 올린다 (macOS 손가락과 같게).
// 상태(체크 · 고름 · 펼침) · 앱이 붙인 id · 같은 요소의 key(RuntimeId)를 함께 싣는다.
// 걷는 데는 마감(6초)이 있다: 멈춘 앱 하나에 손가락이 묶이지 않게 (H4d)

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::SAFEARRAY;
use windows::Win32::System::Ole::{
    SafeArrayDestroy, SafeArrayGetElement, SafeArrayGetLBound, SafeArrayGetUBound,
};
use windows::Win32::UI::Accessibility::*;

use crate::proto;

const DEPTH_MAX: usize = 30;
const NAME_MAX: usize = 200;
const ID_MAX: usize = 80;
/** 나무 하나를 걷는 마감 (core는 부름 하나를 15초 기다린다) */
const WALK_MAX: Duration = Duration::from_secs(6);

pub(super) struct Walk<'a> {
    pub nodes: Vec<Value>,
    pub refs: HashMap<String, IUIAutomationElement>,
    pub cut: bool,
    /** 지금 걷는 것이 창 밖에 떠 있는 메뉴 · 목록인가 */
    pub popup: bool,
    /** 따로 걷는 떠 있는 창들: 창의 나무 안에서 다시 만나면 건너뛴다 (메뉴가 두 번 나오지 않게) */
    pub apart: Vec<HWND>,
    max: usize,
    deadline: Instant,
    walker: &'a IUIAutomationTreeWalker,
    cache: &'a IUIAutomationCacheRequest,
}

impl<'a> Walk<'a> {
    pub fn new(
        max: usize,
        walker: &'a IUIAutomationTreeWalker,
        cache: &'a IUIAutomationCacheRequest,
    ) -> Self {
        Self {
            nodes: Vec::new(),
            refs: HashMap::new(),
            cut: false,
            popup: false,
            apart: Vec::new(),
            max,
            deadline: Instant::now() + WALK_MAX,
            walker,
            cache,
        }
    }

    pub fn visit(&mut self, el: &IUIAutomationElement, depth: usize) {
        if self.nodes.len() >= self.max || Instant::now() >= self.deadline {
            self.cut = true;
            return;
        }
        unsafe {
            if depth > 0 && el.CachedIsOffscreen().map(|b| b.as_bool()).unwrap_or(false) {
                return;
            }
            if depth > 0 && !self.popup && !self.apart.is_empty() {
                let own = el.CachedNativeWindowHandle().unwrap_or_default();
                if self.apart.contains(&own) {
                    return;
                }
            }
            let role = role_of(el.CachedControlType().map(|t| t.0).unwrap_or(0));
            let secure = el.CachedIsPassword().map(|b| b.as_bool()).unwrap_or(false);
            let mut name = el.CachedName().map(|n| n.to_string()).unwrap_or_default();
            if name.trim().is_empty() {
                name = el
                    .CachedHelpText()
                    .map(|n| n.to_string())
                    .unwrap_or_default();
            }
            let flat =
                depth > 0 && matches!(role, "pane" | "group" | "custom") && name.trim().is_empty();
            if !flat {
                let r#ref = format!("d{}", self.nodes.len() + 1);
                let mut node = json!({
                    "ref": r#ref,
                    "depth": depth,
                    "role": role,
                    "name": proto::cut(name.trim(), NAME_MAX),
                    "enabled": el.CachedIsEnabled().map(|b| b.as_bool()).unwrap_or(true),
                    "focus": el.CachedHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false),
                    "secure": secure,
                });
                state(el, role, secure, &mut node);
                if self.popup {
                    node["popup"] = json!(true);
                }
                self.nodes.push(node);
                self.refs.insert(r#ref, el.clone());
            }
            let next = if flat { depth } else { depth + 1 };
            if next > DEPTH_MAX {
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
                self.visit(&c, next);
                child = self
                    .walker
                    .GetNextSiblingElementBuildCache(&c, self.cache)
                    .ok();
            }
        }
    }

    /** 같은 역할 · 이름이 여럿인 요소에 key(RuntimeId)를 단다: core가 같은 요소인지 가린다.
     * 하나뿐인 것은 역할 · 이름으로 충분해 묻지 않는다 (요소마다 프로세스를 오가지 않게) */
    pub fn keys(&mut self) {
        let mut count: HashMap<(String, String), usize> = HashMap::new();
        let pair = |n: &Value| {
            (
                n["role"].as_str().unwrap_or("").to_owned(),
                n["name"].as_str().unwrap_or("").to_owned(),
            )
        };
        for node in &self.nodes {
            *count.entry(pair(node)).or_default() += 1;
        }
        for node in &mut self.nodes {
            if count.get(&pair(node)).copied().unwrap_or(0) < 2 {
                continue;
            }
            let key = node["ref"]
                .as_str()
                .and_then(|r| self.refs.get(r))
                .and_then(runtime_id);
            if let Some(key) = key {
                node["key"] = json!(key);
            }
        }
    }
}

/** 값 · 체크 · 고름 · 펼침 · id (캐시에서 읽는다) */
unsafe fn state(el: &IUIAutomationElement, role: &str, secure: bool, node: &mut Value) {
    if !secure && matches!(role, "textbox" | "combobox" | "spinbutton") {
        if let Ok(value) = el
            .GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            .and_then(|p| p.CachedValue())
        {
            node["value"] = json!(proto::cut(&value.to_string(), NAME_MAX));
        }
    }
    if let Ok(toggle) = el
        .GetCachedPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
        .and_then(|p| p.CachedToggleState())
    {
        node["checked"] = json!(match toggle.0 {
            1 => "on",
            2 => "mixed",
            _ => "off",
        });
    }
    if let Ok(selected) = el
        .GetCachedPatternAs::<IUIAutomationSelectionItemPattern>(UIA_SelectionItemPatternId)
        .and_then(|p| p.CachedIsSelected())
    {
        // 라디오는 브라우저 손처럼 체크로 적는다
        if role == "radio" {
            node["checked"] = json!(if selected.as_bool() { "on" } else { "off" });
        } else if selected.as_bool() {
            node["selected"] = json!(true);
        }
    }
    if let Ok(open) = el
        .GetCachedPatternAs::<IUIAutomationExpandCollapsePattern>(UIA_ExpandCollapsePatternId)
        .and_then(|p| p.CachedExpandCollapseState())
    {
        // 0 접힘 · 1 펼침 · 2 일부 펼침 · 3 펼칠 것이 없음
        match open.0 {
            0 => node["expanded"] = json!(false),
            1 | 2 => node["expanded"] = json!(true),
            _ => {}
        }
    }
    if let Ok(id) = el.CachedAutomationId() {
        let id = id.to_string();
        if !id.trim().is_empty() {
            node["id"] = json!(proto::cut(id.trim(), ID_MAX));
        }
    }
}

/** 요소의 RuntimeId를 글자로 ("42.1312.4.7"). 같은 요소면 같다 */
fn runtime_id(el: &IUIAutomationElement) -> Option<String> {
    unsafe {
        let array: *mut SAFEARRAY = el.GetRuntimeId().ok()?;
        if array.is_null() {
            return None;
        }
        let parts = (|| {
            let (low, high) = (
                SafeArrayGetLBound(array, 1).ok()?,
                SafeArrayGetUBound(array, 1).ok()?,
            );
            if high < low || high - low > 64 {
                return None;
            }
            let mut out = Vec::new();
            for i in low..=high {
                let mut n = 0i32;
                SafeArrayGetElement(array, &i, &mut n as *mut i32 as *mut _).ok()?;
                out.push(n.to_string());
            }
            Some(out.join("."))
        })();
        let _ = SafeArrayDestroy(array);
        parts.filter(|p| !p.is_empty())
    }
}

/** 컨트롤 종류 → 역할 이름 (브라우저의 aria 역할과 맞춰 Moda가 같은 말로 고른다) */
pub(super) fn role_of(control: i32) -> &'static str {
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
