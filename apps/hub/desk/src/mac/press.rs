// 펼치기 · 접기 · 고르기 · 값 넣기 · 마우스로 누르기 · 굴리기 (ax.rs의 동작 가운데 여러 단계인 것).
// 마우스를 보내기 전에는 그 자리를 다른 앱이 가리는지 본다 (guard.rs, H4c)

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::string::CFString;
use serde_json::json;

use super::ax::{attr, done, fail, frame, invoke, invoke_quiet, needs_front, perform, set, yes};
use super::{ffi, guard, input};
use crate::proto::{self, DeskError, DeskResult};

/** 펼치기 · 접기: 펼침 칸(AXDisclosing · AXExpanded), 안 되면 메뉴 보이기 · 누르기 */
pub(super) fn open_or_close(el: &CFType, open: bool) -> DeskResult {
    let value = if open {
        yes()
    } else {
        CFBoolean::false_value().as_CFType()
    };
    for name in ["AXDisclosing", "AXExpanded"] {
        if set(el, name, value.clone()).is_ok() {
            return Ok(json!({}));
        }
    }
    let action = if open { "AXShowMenu" } else { "AXCancel" };
    perform(el, action)
        .or_else(|_| perform(el, "AXPress"))
        .map_err(fail)
        .map(done)
}

/** 펼쳐서 그 아래의 이름이 value인 항목을 누른다 (팝업 단추 · 콤보 상자 · 목록) */
pub(super) fn choose(el: &CFType, value: &str, quiet: bool) -> DeskResult {
    let _ = perform(el, "AXShowMenu").or_else(|_| perform(el, "AXPress"));
    std::thread::sleep(std::time::Duration::from_millis(200));
    let mut stack = vec![(el.clone(), 0usize)];
    let mut seen = 0;
    while let Some((node, depth)) = stack.pop() {
        seen += 1;
        if seen > 2000 {
            break;
        }
        let named = ["AXTitle", "AXValue", "AXDescription"].iter().any(|n| {
            attr(&node, n)
                .ok()
                .flatten()
                .and_then(|v| ffi::text(&v))
                .is_some_and(|t| t == value)
        });
        if depth > 0 && named {
            if set(&node, "AXSelected", yes()).is_ok() {
                return Ok(json!({}));
            }
            return if quiet {
                invoke_quiet(&node)
            } else {
                invoke(&node)
            };
        }
        if depth < 6 {
            let children = attr(&node, "AXChildren")
                .ok()
                .flatten()
                .map(|v| ffi::items(&v))
                .unwrap_or_default();
            stack.extend(
                children
                    .into_iter()
                    .filter(ffi::is_element)
                    .map(|c| (c, depth + 1)),
            );
        }
    }
    if quiet {
        let _ = perform(el, "AXCancel");
    } else {
        let _ = input::keys("escape");
    }
    Err(DeskError::new(
        "not_found",
        format!("'{}' 항목을 찾지 못했어요", proto::cut(value, 40)),
    ))
}

/** 값의 한도 (다시 읽어 돌려주는 글자 수) */
const VALUE_MAX: usize = 8000;

/** 글 칸의 내용을 value로 바꾸고, 다시 읽은 값을 돌려준다 (앱이 받지 않았거나 고쳐 썼으면 core가 알린다).
 * 웹 화면(AXWebArea) 안의 칸은 AXValue를 넣어도 페이지의 스크립트가 모르기도 해서 모두 골라 키보드로 친다.
 * 배경 창 모드에서는 키보드를 쓸 수 없어 AXValue를 넣고, 읽어 보아 그대로 들어갔을 때만 됐다고 한다 (Chrome · Electron은 듣는다) */
pub(super) fn fill(el: &CFType, value: &str, quiet: bool) -> DeskResult {
    let web = in_web(el);
    let focused = !quiet && set(el, "AXFocused", yes()).is_ok();
    if web && !quiet {
        std::thread::sleep(std::time::Duration::from_millis(60));
        let here = attr(el, "AXFocused")
            .ok()
            .flatten()
            .and_then(|v| ffi::flag(&v));
        if !focused || here != Some(true) {
            return Err(DeskError::new(
                "not_found",
                "칸에 커서를 두지 못했어요. press로 칸을 누른 뒤 대상 없이 type 하세요",
            ));
        }
        guard::open_focus()?;
        input::keys("cmd+a")?;
        if value.is_empty() {
            input::keys("backspace")?;
        } else {
            input::text(value)?;
        }
        std::thread::sleep(std::time::Duration::from_millis(120));
    } else {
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
        set(el, "AXValue", CFString::new(value).as_CFType()).map_err(fail)?;
    }
    let read = || {
        attr(el, "AXValue")
            .ok()
            .flatten()
            .and_then(|v| ffi::text(&v))
    };
    let mut now = read();
    if web && quiet {
        for _ in 0..10 {
            if now.as_deref() == Some(value) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(60));
            now = read();
        }
        if now.as_deref() != Some(value) {
            return Err(needs_front());
        }
    }
    Ok(match now {
        Some(v) if v.chars().count() <= VALUE_MAX => json!({ "value": v }),
        _ => json!({}),
    })
}

/** 웹 화면 안의 요소인가 (조상에 AXWebArea) */
pub(super) fn in_web(el: &CFType) -> bool {
    let mut node = el.clone();
    for _ in 0..40 {
        let Some(parent) = attr(&node, "AXParent").ok().flatten() else {
            return false;
        };
        let role = attr(&parent, "AXRole")
            .ok()
            .flatten()
            .and_then(|v| ffi::text(&v));
        if role.as_deref() == Some("AXWebArea") {
            return true;
        }
        node = parent;
    }
    false
}

/** 요소 가운데를 누른다. 커서가 움직이므로 그 자리를 돌려준다 (core의 사람 손 감지) */
pub(super) fn click(el: &CFType) -> DeskResult {
    let at = frame(el)
        .ok_or_else(|| DeskError::new("not_found", "요소의 자리를 모르겠어요"))?
        .center();
    guard::uncovered(el, at)?;
    input::click(at)?;
    Ok(json!({ "cursor": { "x": at.x.round() as i64, "y": at.y.round() as i64 } }))
}

/** 그 요소 위에서 굴리기 */
pub(super) fn scroll(el: &CFType, dy: i64) -> DeskResult {
    let at = frame(el)
        .ok_or_else(|| DeskError::new("not_found", "요소의 자리를 모르겠어요"))?
        .center();
    guard::uncovered(el, at)?;
    input::wheel(at, dy)?;
    let now = input::cursor();
    Ok(json!({ "cursor": { "x": now.x.round() as i64, "y": now.y.round() as i64 } }))
}

/** 요소의 상자만 읽는다 (포인트). 배경 창 모드의 누를 곳 표시에 쓴다: 커서는 그대로 */
pub(super) fn boxed(el: &CFType) -> DeskResult {
    let f = frame(el).ok_or_else(|| DeskError::new("not_found", "요소의 자리를 모르겠어요"))?;
    Ok(json!({
        "box": {
            "x": f.origin.x.round() as i64, "y": f.origin.y.round() as i64,
            "w": f.size.width.round() as i64, "h": f.size.height.round() as i64, "unit": "pt"
        }
    }))
}

/** 보이는 손 (H4e): 요소 가운데로 커서를 미끄러뜨리기만 한다 (글 · 고르기 · 누르기 앞).
 * 누를 곳 표시(H4g)를 그리게 요소의 상자(포인트)도 돌려준다 */
pub(super) fn show(el: &CFType, ms: i64) -> DeskResult {
    let f = frame(el).ok_or_else(|| DeskError::new("not_found", "요소의 자리를 모르겠어요"))?;
    let at = f.center();
    input::glide(at, ms)?;
    Ok(json!({
        "cursor": { "x": at.x.round() as i64, "y": at.y.round() as i64 },
        "box": {
            "x": f.origin.x.round() as i64, "y": f.origin.y.round() as i64,
            "w": f.size.width.round() as i64, "h": f.size.height.round() as i64, "unit": "pt"
        }
    }))
}

/** 보이는 손 (H4e): 미끄러져 가서 그 자리가 이 요소의 것이면 진짜로 누르고, 가려졌거나 자리가 없으면 AX 동작으로 누른다 */
pub(super) fn tap(el: &CFType, ms: i64) -> DeskResult {
    let Some(at) = frame(el).map(|f| f.center()) else {
        return invoke(el);
    };
    input::glide(at, ms)?;
    let cursor = json!({ "x": at.x.round() as i64, "y": at.y.round() as i64 });
    if guard::uncovered(el, at).is_ok() {
        input::click(at)?;
        return Ok(json!({ "cursor": cursor, "clicked": true }));
    }
    let mut out = invoke(el)?;
    out["cursor"] = cursor;
    Ok(out)
}
