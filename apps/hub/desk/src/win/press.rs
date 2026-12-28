// 누르기 · 굴리기 (uia.rs의 동작 가운데 마우스까지 가는 것).
// 마우스로 누르거나 굴리기 전에는 그 점에 있는 창이 대상의 프로세스 것인지 본다 (다른 앱이 덮고 있으면 거절, H4c)

use serde_json::json;
use windows::Win32::Foundation::POINT;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetWindowThreadProcessId, SetCursorPos, WindowFromPoint,
};

use super::input;
use super::uia::{done, fail, pattern};
use crate::proto::{DeskError, DeskResult};

/** 누르기: Invoke → Toggle → 고르기 → 펼치기 → 기본 동작 → 마우스 */
pub(super) unsafe fn invoke(el: &IUIAutomationElement) -> DeskResult {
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

/** 배경 창 모드에서 마우스 · 키보드가 있어야 하는 동작 */
pub(super) fn needs_front() -> DeskError {
    DeskError::new(
        "needs_front",
        "이 요소는 마우스로만 눌러요. 창을 앞으로 가져와야 해요 (배경 창 모드)",
    )
}

/** 요소 가운데에 마우스를 두고 누른다. 커서가 움직이므로 그 자리를 돌려준다 (core의 사람 손 감지) */
pub(super) unsafe fn click(el: &IUIAutomationElement) -> DeskResult {
    let p = center(el)?;
    uncovered(el, p)?;
    SetCursorPos(p.x, p.y).map_err(|e| DeskError::new("error", e.message()))?;
    input::click()?;
    Ok(json!({ "cursor": { "x": p.x, "y": p.y } }))
}

/** 요소의 상자만 읽는다 (물리 px). 배경 창 모드의 누를 곳 표시에 쓴다: 커서는 그대로 */
pub(super) unsafe fn boxed(el: &IUIAutomationElement) -> DeskResult {
    center(el)?;
    let r = el.CurrentBoundingRectangle().map_err(fail)?;
    Ok(json!({
        "box": { "x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top, "unit": "px" }
    }))
}

/** 보이는 손 (H4e): 요소 가운데로 커서를 미끄러뜨리기만 한다 (글 · 고르기 · 누르기 앞).
 * 누를 곳 표시(H4g)를 그리게 요소의 상자(물리 px)도 돌려준다 */
pub(super) unsafe fn show(el: &IUIAutomationElement, ms: i64) -> DeskResult {
    let p = center(el)?;
    let r = el.CurrentBoundingRectangle().map_err(fail)?;
    input::glide(p.x, p.y, ms);
    Ok(json!({
        "cursor": { "x": p.x, "y": p.y },
        "box": { "x": r.left, "y": r.top, "w": r.right - r.left, "h": r.bottom - r.top, "unit": "px" }
    }))
}

/** 보이는 손 (H4e): 미끄러져 가서 그 자리가 이 요소의 것이면 진짜로 누르고, 가려졌거나 자리가 없으면 패턴으로 누른다 */
pub(super) unsafe fn tap(el: &IUIAutomationElement, ms: i64) -> DeskResult {
    let Ok(p) = center(el) else {
        return invoke(el);
    };
    input::glide(p.x, p.y, ms);
    if uncovered(el, p).is_ok() {
        input::click()?;
        return Ok(json!({ "cursor": { "x": p.x, "y": p.y }, "clicked": true }));
    }
    let mut out = invoke(el)?;
    let mut now = POINT::default();
    let _ = GetCursorPos(&mut now);
    out["cursor"] = json!({ "x": now.x, "y": now.y });
    Ok(out)
}

/** 굴리기: 스크롤 패턴이 있으면 그것으로, 없으면 그 요소 위에서 휠 */
pub(super) unsafe fn scroll(el: &IUIAutomationElement, dy: i64) -> DeskResult {
    if scrolled(el, dy)? {
        return Ok(json!({}));
    }
    let p = center(el)?;
    uncovered(el, p)?;
    SetCursorPos(p.x, p.y).map_err(|e| DeskError::new("error", e.message()))?;
    input::wheel(dy)?;
    let mut now = POINT::default();
    let _ = GetCursorPos(&mut now);
    Ok(json!({ "cursor": { "x": now.x, "y": now.y } }))
}

/** 스크롤 패턴으로 굴린다. 그 패턴이 없으면 false */
pub(super) unsafe fn scrolled(el: &IUIAutomationElement, dy: i64) -> Result<bool, DeskError> {
    let Ok(p) = pattern::<IUIAutomationScrollPattern>(el, UIA_ScrollPatternId) else {
        return Ok(false);
    };
    if !p.CurrentVerticallyScrollable().is_ok_and(|b| b.as_bool()) {
        return Ok(false);
    }
    let amount = if dy >= 0 {
        ScrollAmount_LargeIncrement
    } else {
        ScrollAmount_LargeDecrement
    };
    p.Scroll(ScrollAmount_NoAmount, amount).map_err(fail)?;
    Ok(true)
}

pub(super) unsafe fn center(el: &IUIAutomationElement) -> Result<POINT, DeskError> {
    let r = el.CurrentBoundingRectangle().map_err(fail)?;
    if r.right <= r.left || r.bottom <= r.top {
        return Err(DeskError::new("not_found", "화면에 보이지 않는 요소예요"));
    }
    Ok(POINT {
        x: (r.left + r.right) / 2,
        y: (r.top + r.bottom) / 2,
    })
}

/** 그 점의 맨 위 창이 이 요소의 프로세스 것인가. 다른 앱이 덮고 있으면 마우스를 보내지 않는다 */
unsafe fn uncovered(el: &IUIAutomationElement, p: POINT) -> Result<(), DeskError> {
    let own = el.CurrentProcessId().map_err(fail)? as u32;
    let mut pid = 0u32;
    GetWindowThreadProcessId(WindowFromPoint(p), Some(&mut pid));
    if pid != own {
        return Err(DeskError::new(
            "not_found",
            "다른 창이 그 자리를 가리고 있어요. window로 창을 다시 앞으로 가져오세요",
        ));
    }
    Ok(())
}
