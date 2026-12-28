// 창을 Moda 자리로 옮기고 돌려놓기 (docs/허브.md 5i-2장). 앱을 앞으로 가져오지 않는다 (AXFrontmost를 건드리지 않는다)

use core_foundation::base::CFType;
use core_foundation::base::TCFType;
use core_foundation::boolean::CFBoolean;
use serde_json::{json, Value};

use super::ax::{attr, fail, frame, perform, set, trusted, window_of, yes};
use super::ffi::{self, CGPoint, CGRect, CGSize};
use super::{full, Win};
use crate::proto::{self, DeskError, DeskResult};

fn json_of(r: &CGRect) -> Value {
    json!({
        "x": r.origin.x.round() as i64, "y": r.origin.y.round() as i64,
        "w": r.size.width.round() as i64, "h": r.size.height.round() as i64,
    })
}

fn spot(args: &Value) -> Result<CGRect, DeskError> {
    let n = |k: &str| proto::number(args, k, 0).clamp(-100_000, 100_000) as f64;
    let r = CGRect {
        origin: CGPoint {
            x: n("x"),
            y: n("y"),
        },
        size: CGSize {
            width: n("w"),
            height: n("h"),
        },
    };
    if r.size.width < 1.0 || r.size.height < 1.0 {
        return Err(DeskError::new("error", "창 크기가 없어요"));
    }
    Ok(r)
}

fn window(w: &Win) -> Result<CFType, DeskError> {
    trusted()?;
    window_of(w).ok_or_else(|| DeskError::new("not_found", "창의 접근성 나무를 열지 못했어요"))
}

fn is(el: &CFType, name: &str) -> bool {
    attr(el, name).ok().flatten().and_then(|v| ffi::flag(&v)) == Some(true)
}

/** 자리 → 크기 → 자리: 크기를 바꾸면 화면 끝에 걸린 창이 밀리기도 한다 */
fn put(el: &CFType, r: &CGRect) -> Result<(), DeskError> {
    let at = ffi::of_point(r.origin)
        .ok_or_else(|| DeskError::new("error", "창 자리를 만들지 못했어요"))?;
    let size =
        ffi::of_size(r.size).ok_or_else(|| DeskError::new("error", "창 크기를 만들지 못했어요"))?;
    set(el, "AXPosition", at.clone()).map_err(fail)?;
    // 크기를 바꿀 수 없는 창은 자리만 옮긴다
    let _ = set(el, "AXSize", size);
    set(el, "AXPosition", at).map_err(fail)
}

/** { window, x, y, w, h } → { was, now, minimized }: 옮기고 그 앱의 창 가운데 맨 위로 */
pub fn place(w: &Win, args: &Value) -> DeskResult {
    let to = spot(args)?;
    let el = window(w)?;
    if is(&el, "AXFullScreen") {
        return Err(DeskError::new("not_found", "전체 화면 창은 옮기지 않아요"));
    }
    let was = frame(&el).ok_or_else(|| DeskError::new("not_found", "창의 자리를 모르겠어요"))?;
    let minimized = is(&el, "AXMinimized");
    if minimized {
        let _ = set(&el, "AXMinimized", CFBoolean::false_value().as_CFType());
    }
    put(&el, &to)?;
    let _ = perform(&el, "AXRaise");
    let now = frame(&el).unwrap_or(to);
    Ok(json!({ "was": json_of(&was), "now": json_of(&now), "minimized": minimized }))
}

/** { window, x, y, w, h, minimized }: 옛 자리로 */
pub fn back(w: &Win, args: &Value) -> DeskResult {
    let to = spot(args)?;
    let el = window(w)?;
    full::off(w.pid);
    put(&el, &to)?;
    if args.get("minimized").and_then(Value::as_bool) == Some(true) {
        let _ = set(&el, "AXMinimized", yes());
    }
    Ok(json!({ "now": json_of(&frame(&el).unwrap_or(to)) }))
}
