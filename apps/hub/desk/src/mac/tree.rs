// 창의 접근성 나무를 [ref=dN]으로 낸다. 요소마다 칸 여럿을 한 번에 읽는다 (AXUIElementCopyMultipleAttributeValues).
// 화면 밖 요소는 그 아래까지 빼고, 이름 없는 묶음(AXGroup 등)은 줄을 내지 않고 아이만 같은 깊이로 올린다.
// 비밀 칸(AXSecureTextField)은 값을 읽지 않고 그 아래로 내려가지 않는다 (원칙 8).
// 걷는 데는 마감(6초)이 있다: 멈춘 앱 하나에 손가락이 묶이지 않게. 마감에 걸리거나 요소 하나를 읽지 못하면
// 다 읽지 못했다고(cut) 알린다. 자기 조상을 다시 가리키는 요소는 건너뛴다 (H4c)

use core_foundation::array::CFArray;
use core_foundation::base::{CFType, TCFType};
use core_foundation::string::CFString;
use serde_json::{json, Value};

use std::time::{Duration, Instant};

use super::ax::attr;
use super::ffi::{self, CGRect, CGSize};
use crate::proto;

const DEPTH_MAX: usize = 30;
const NAME_MAX: usize = 200;
/** 나무 하나를 걷는 마감 (core는 부름 하나를 15초 기다린다) */
const WALK_MAX: Duration = Duration::from_secs(6);
const FIELDS: [&str; 10] = [
    "AXRole",
    "AXSubrole",
    "AXTitle",
    "AXDescription",
    "AXValue",
    "AXEnabled",
    "AXFocused",
    "AXPosition",
    "AXSize",
    "AXChildren",
];
/** 이름이 없으면 줄을 내지 않는 묶음 */
const FLAT: [&str; 5] = [
    "AXGroup",
    "AXSplitGroup",
    "AXScrollArea",
    "AXLayoutArea",
    "AXUnknown",
];

pub struct Walk {
    pub nodes: Vec<Value>,
    /** ref → (요소, 비밀 칸인가) */
    pub refs: Vec<(String, CFType, bool)>,
    pub cut: bool,
    /** 아이가 없는 웹 영역을 봤다 (Chromium · Electron이 접근성을 아직 켜지 않았다) */
    pub web_empty: bool,
    /** 지금 걷는 요소의 조상들 (자기 조상을 아이로 주는 앱이 있다) */
    path: Vec<CFType>,
    deadline: Instant,
    max: usize,
    visits: usize,
    frame: CGRect,
    fields: CFArray<CFString>,
}

impl Walk {
    pub fn new(max: usize, frame: CGRect) -> Self {
        let names: Vec<CFString> = FIELDS.iter().map(|f| CFString::new(f)).collect();
        Self {
            nodes: Vec::new(),
            refs: Vec::new(),
            cut: false,
            web_empty: false,
            path: Vec::new(),
            deadline: Instant::now() + WALK_MAX,
            max,
            visits: 0,
            frame,
            fields: CFArray::from_CFTypes(&names),
        }
    }

    pub fn visit(&mut self, el: &CFType, depth: usize) {
        if self.nodes.len() >= self.max
            || self.visits >= self.max * 5
            || Instant::now() >= self.deadline
        {
            self.cut = true;
            return;
        }
        if self.path.contains(el) {
            return;
        }
        self.visits += 1;
        let mut raw = std::ptr::null();
        let error = unsafe {
            ffi::AXUIElementCopyMultipleAttributeValues(
                el.as_CFTypeRef(),
                self.fields.as_concrete_TypeRef(),
                0,
                &mut raw,
            )
        };
        let Some(values) = (error == 0)
            .then(|| unsafe { ffi::take(raw as _) })
            .flatten()
        else {
            // 한 번에 읽지 못했다: 다 읽은 나무가 아니다. 앱이 바쁜 것(답 없음)이 아니면 아이들은 따로 읽어 걷는다
            self.cut = true;
            if error != ffi::AX_ERR_CANNOT_COMPLETE && error != ffi::AX_ERR_INVALID {
                let children = attr(el, "AXChildren").ok().flatten();
                self.descend(el, children.as_ref(), depth);
            }
            return;
        };
        let v = ffi::items(&values);
        let get = |i: usize| v.get(i);
        let text = |i: usize| get(i).and_then(ffi::text).unwrap_or_default();
        let (ax_role, subrole) = (text(0), text(1));
        if depth > 0 {
            if let (Some(p), Some(s)) = (get(7).and_then(ffi::point), get(8).and_then(ffi::size)) {
                let rect = CGRect {
                    origin: p,
                    size: CGSize {
                        width: s.width.max(1.0),
                        height: s.height.max(1.0),
                    },
                };
                if !rect.intersects(&self.frame) {
                    return;
                }
            }
        }
        let secure = subrole == "AXSecureTextField" || ax_role == "AXSecureTextField";
        let mut name = [text(2), text(3)]
            .into_iter()
            .find(|n| !n.trim().is_empty())
            .unwrap_or_default();
        if name.is_empty() && ax_role == "AXStaticText" && !secure {
            name = text(4);
        }
        let role = role_of(&ax_role, &subrole);
        let flat = FLAT.contains(&ax_role.as_str()) && name.trim().is_empty() && depth > 0;
        if !flat {
            let r#ref = format!("d{}", self.nodes.len() + 1);
            let mut node = json!({
                "ref": r#ref,
                "depth": depth,
                "role": role,
                "name": proto::cut(name.trim(), NAME_MAX),
                "enabled": get(5).and_then(ffi::flag).unwrap_or(true),
                "focus": get(6).and_then(ffi::flag).unwrap_or(false),
                "secure": secure,
            });
            if !secure && matches!(role, "textbox" | "combobox" | "spinbutton") {
                if let Some(value) = get(4).and_then(ffi::text) {
                    node["value"] = json!(proto::cut(&value, NAME_MAX));
                }
            }
            self.nodes.push(node);
            self.refs.push((r#ref, el.clone(), secure));
        }
        let next = if flat { depth } else { depth + 1 };
        if secure || next > DEPTH_MAX {
            return;
        }
        if ax_role == "AXWebArea" && get(9).map(ffi::items).is_none_or(|c| c.is_empty()) {
            self.web_empty = true;
        }
        self.descend(el, get(9), next);
    }

    /** el의 아이들을 걷는다 */
    fn descend(&mut self, el: &CFType, children: Option<&CFType>, depth: usize) {
        let children: Vec<CFType> = children.map(ffi::items).unwrap_or_default();
        self.path.push(el.clone());
        for child in children.iter().filter(|c| ffi::is_element(c)) {
            if self.nodes.len() >= self.max {
                self.cut = true;
                break;
            }
            self.visit(child, depth);
        }
        self.path.pop();
    }
}

/** AX 역할 → 허브의 역할 (Windows와 같은 이름) */
pub fn role_of(role: &str, subrole: &str) -> &'static str {
    match role {
        "AXButton" | "AXMenuButton" | "AXDisclosureTriangle" => "button",
        "AXPopUpButton" | "AXComboBox" => "combobox",
        "AXTextField" | "AXTextArea" | "AXSearchField" => "textbox",
        "AXCheckBox" => "checkbox",
        "AXRadioButton" if subrole == "AXTabButton" => "tab",
        "AXRadioButton" => "radio",
        "AXTabGroup" => "tablist",
        "AXLink" => "link",
        "AXStaticText" => "text",
        "AXImage" => "image",
        "AXList" => "list",
        "AXOutline" => "tree",
        "AXTable" => "table",
        "AXRow" if subrole == "AXOutlineRow" => "treeitem",
        "AXRow" => "row",
        "AXCell" => "cell",
        "AXMenuBar" => "menubar",
        "AXMenu" => "menu",
        "AXMenuItem" | "AXMenuBarItem" => "menuitem",
        "AXSlider" => "slider",
        "AXIncrementor" => "spinbutton",
        "AXProgressIndicator" => "progressbar",
        "AXScrollBar" => "scrollbar",
        "AXToolbar" => "toolbar",
        "AXWindow" => "window",
        "AXSheet" => "dialog",
        "AXWebArea" => "document",
        "AXHeading" => "heading",
        "AXSplitter" => "separator",
        "AXGroup" | "AXSplitGroup" | "AXScrollArea" | "AXLayoutArea" => "group",
        _ => "custom",
    }
}
