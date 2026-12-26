// 창의 접근성 나무를 [ref=dN]으로 낸다. 요소마다 칸 여럿을 한 번에 읽는다 (AXUIElementCopyMultipleAttributeValues).
// 화면 밖 요소는 그 아래까지 빼고, 이름 없는 묶음(AXGroup 등)은 줄을 내지 않고 아이만 같은 깊이로 올린다.
// 비밀 칸(AXSecureTextField)은 값을 읽지 않고 그 아래로 내려가지 않는다 (원칙 8).
// 걷는 데는 마감(6초)이 있다: 멈춘 앱 하나에 손가락이 묶이지 않게. 마감에 걸리거나 요소 하나를 읽지 못하면
// 다 읽지 못했다고(cut) 알린다. 자기 조상을 다시 가리키는 요소는 건너뛴다 (H4c).
// 이름은 제목 → 제목 요소 → 설명 → 자리 표시 글 → 도움말 차례로 고르고, 상태(체크 · 고름 · 펼침) ·
// 앱이 붙인 id · 같은 요소의 key(요소의 해시)를 함께 싣는다. 앞에 있는 앱은 메뉴 막대의 맨 위 항목과
// 열린 메뉴를 popup으로 뒤에 붙인다 (닫힌 메뉴의 안쪽은 걷지 않는다, H4d)

use core_foundation::array::CFArray;
use core_foundation::base::{CFType, TCFType};
use core_foundation::string::CFString;
use core_foundation_sys::base::CFHash;
use serde_json::{json, Value};

use std::time::{Duration, Instant};

use super::ax::attr;
use super::ffi::{self, CGPoint, CGRect, CGSize};
use crate::proto;

const DEPTH_MAX: usize = 30;
const NAME_MAX: usize = 200;
const ID_MAX: usize = 80;
/** 나무 하나를 걷는 마감 (core는 부름 하나를 15초 기다린다) */
const WALK_MAX: Duration = Duration::from_secs(6);
const FIELDS: [&str; 17] = [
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
    "AXPlaceholderValue",
    "AXHelp",
    "AXIdentifier",
    "AXSelected",
    "AXExpanded",
    "AXDisclosing",
    "AXTitleUIElement",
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
    /** 웹 영역을 봤다 */
    pub web: bool,
    /** 지금 걷는 것이 창 밖의 메뉴인가 */
    popup: bool,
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
            web: false,
            popup: false,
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
        // 이름: 제목 → 제목 요소(옆의 라벨) → 설명 → 자리 표시 글 → 도움말
        let label = || {
            get(16)
                .filter(|l| ffi::is_element(l))
                .and_then(|l| {
                    ["AXValue", "AXTitle"]
                        .iter()
                        .find_map(|n| attr(l, n).ok().flatten().and_then(|v| ffi::text(&v)))
                })
                .unwrap_or_default()
        };
        let mut name = text(2);
        for next in [
            &label as &dyn Fn() -> String,
            &|| text(3),
            &|| text(10),
            &|| text(11),
        ] {
            if !name.trim().is_empty() {
                break;
            }
            name = next();
        }
        if name.trim().is_empty() && ax_role == "AXStaticText" && !secure {
            name = text(4);
        }
        // 창의 닫기 · 내리기 · 키우기 단추는 이름이 없다
        if name.trim().is_empty() {
            name = match subrole.as_str() {
                "AXCloseButton" => "close",
                "AXMinimizeButton" => "minimize",
                "AXZoomButton" | "AXFullScreenButton" => "zoom",
                _ => "",
            }
            .to_owned();
        }
        let role = role_of(&ax_role, &subrole);
        let selected = get(13).and_then(ffi::flag) == Some(true);
        // 이름 없는 묶음 · 모르는 역할(눈금자의 표시 같은 것)은 줄을 내지 않는다
        let flat = (FLAT.contains(&ax_role.as_str()) || role == "custom")
            && name.trim().is_empty()
            && depth > 0;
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
            // 체크 상자 · 라디오 · 스위치의 값은 0 · 1 · 2(섞임)이거나 참 · 거짓(Safari의 탭). 탭은 고른 것으로 적는다
            let on = get(4).and_then(|v| {
                ffi::number(v)
                    .map(|n| n as i64)
                    .or_else(|| ffi::flag(v).map(i64::from))
            });
            if matches!(role, "checkbox" | "radio") || subrole == "AXSwitch" {
                // 값을 주지 않는 앱도 있다 (간단히만 켠 Chrome의 웹): 꺼짐으로 적지 않고 비워 둔다
                if let Some(on) = on {
                    node["checked"] = json!(match on {
                        1 => "on",
                        2 => "mixed",
                        _ => "off",
                    });
                }
            }
            if selected || (role == "tab" && on == Some(1)) {
                node["selected"] = json!(true);
            }
            let open = get(14).and_then(ffi::flag).or_else(|| {
                (subrole == "AXOutlineRow")
                    .then(|| get(15).and_then(ffi::flag))
                    .flatten()
            });
            // 메뉴 줄 · 메뉴 항목은 열려 있어도 AXExpanded가 늘 false다 (CI의 진짜 TextEdit, 2026-12-17).
            // 틀린 "접힘"을 적지 않는다: 열렸는지는 아래에 항목이 보이는지로 안다
            if let Some(open) = open.filter(|_| !matches!(role, "menu" | "menubar" | "menuitem")) {
                node["expanded"] = json!(open);
            }
            if let Some(id) = get(12).and_then(ffi::text).filter(|i| !i.trim().is_empty()) {
                node["id"] = json!(proto::cut(id.trim(), ID_MAX));
            }
            node["key"] = json!(format!("{:x}", unsafe { CFHash(el.as_CFTypeRef()) }));
            if self.popup {
                node["popup"] = json!(true);
            }
            self.nodes.push(node);
            self.refs.push((r#ref, el.clone(), secure));
        }
        let next = if flat { depth } else { depth + 1 };
        if secure || next > DEPTH_MAX {
            return;
        }
        // 메뉴 막대에서는 열린(고른) 항목의 아래만 걷는다: 닫힌 메뉴의 안쪽은 화면에 없다
        if self.popup && role == "menuitem" && !selected {
            return;
        }
        self.web |= ax_role == "AXWebArea";
        if ax_role == "AXWebArea" && get(9).map(ffi::items).is_none_or(|c| c.is_empty()) {
            self.web_empty = true;
        }
        self.descend(el, get(9), next);
    }

    /** 앱의 메뉴 막대를 popup으로 붙인다: 맨 위 항목들(Apple 메뉴 빼고)과 열린 메뉴의 항목.
     * 창 밖이라 창의 틀로 거르지 않는다 */
    pub fn menu_bar(&mut self, app: &CFType) {
        let Some(bar) = attr(app, "AXMenuBar").ok().flatten() else {
            return;
        };
        let items = attr(&bar, "AXChildren")
            .ok()
            .flatten()
            .map(|v| ffi::items(&v))
            .unwrap_or_default();
        self.popup = true;
        self.frame = CGRect {
            origin: CGPoint {
                x: -1.0e7,
                y: -1.0e7,
            },
            size: CGSize {
                width: 2.0e7,
                height: 2.0e7,
            },
        };
        for item in items.iter().skip(1).filter(|c| ffi::is_element(c)) {
            if self.nodes.len() >= self.max {
                self.cut = true;
                break;
            }
            self.visit(item, 0);
        }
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
