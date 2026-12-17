// 펼치기 · 접기 · 고르기 · 마우스로 누르기 · 굴리기 (ax.rs의 동작 가운데 여러 단계인 것)

use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use serde_json::json;

use super::ax::{attr, done, fail, frame, invoke, perform, set, yes};
use super::{ffi, input};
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
pub(super) fn choose(el: &CFType, value: &str) -> DeskResult {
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
            return invoke(&node);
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
    let _ = input::keys("escape");
    Err(DeskError::new(
        "not_found",
        format!("'{}' 항목을 찾지 못했어요", proto::cut(value, 40)),
    ))
}

/** 요소 가운데를 누른다. 커서가 움직이므로 그 자리를 돌려준다 (core의 사람 손 감지) */
pub(super) fn click(el: &CFType) -> DeskResult {
    let at = frame(el)
        .ok_or_else(|| DeskError::new("not_found", "요소의 자리를 모르겠어요"))?
        .center();
    input::click(at)?;
    Ok(json!({ "cursor": { "x": at.x.round() as i64, "y": at.y.round() as i64 } }))
}

/** 그 요소 위에서 굴리기 */
pub(super) fn scroll(el: &CFType, dy: i64) -> DeskResult {
    let at = frame(el)
        .ok_or_else(|| DeskError::new("not_found", "요소의 자리를 모르겠어요"))?
        .center();
    input::wheel(at, dy)?;
    let now = input::cursor();
    Ok(json!({ "cursor": { "x": now.x.round() as i64, "y": now.y.round() as i64 } }))
}
