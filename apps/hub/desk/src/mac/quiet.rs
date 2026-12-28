// 화면을 보며 하기를 Moda 자리에서 (docs/허브.md 5i-3장): 좌표로 고른 자리를 그 창에만 누르고 친다.
// 뒤에 있는 창에는 마우스가 닿지 않는다: 그 점의 요소를 접근성으로 찾아 누른다. 받지 않으면 needs_front.
// 글 · 키는 AppKit 앱이면 그 앱에만 키 사건을 보내고, 웹 화면은 칸의 값을 넣는다 (Enter는 웹에서 되지 않는다)

use std::time::Duration;

use core_foundation::base::{CFType, TCFType};
use serde_json::{json, Value};

use super::ax::{
    actions, app, attr, frame, invoke_quiet, needs_front, perform, set, trusted, window_of, yes,
};
use super::ffi::{self, CGPoint};
use super::press::{fill, in_web};
use super::{full, guard, input, Win};
use crate::proto::{self, DeskError, DeskResult};

/** 누를 수 있는 조상을 찾아 올라가는 층 */
const PARENTS: usize = 8;
/** 웹에서 굴릴 때: 올라가는 층과 한 층에서 보는 요소의 수 */
const WEB_PARENTS: usize = 30;
const WEB_NEAR: usize = 300;
/** 누를 것이 하나도 없는 앱인지 볼 때 보는 요소의 수 */
const BLIND_NEAR: usize = 300;

#[derive(Default)]
pub struct Quiet {
    /** 방금 누른 글 칸 (이어서 치는 글 · 키가 갈 곳) */
    field: Option<CFType>,
    /** 칸의 글을 모두 골랐다: 다음 글은 바꿔 넣는다 */
    all: bool,
}

fn spot(args: &Value) -> CGPoint {
    CGPoint {
        x: proto::number(args, "x", 0) as f64,
        y: proto::number(args, "y", 0) as f64,
    }
}

fn read(el: &CFType, name: &str) -> Option<String> {
    attr(el, name)
        .ok()
        .flatten()
        .and_then(|v| ffi::text(&v))
        .filter(|t| !t.is_empty())
}

fn above(el: &CFType) -> Option<CFType> {
    attr(el, "AXParent").ok().flatten()
}

/** 그 앱에서 그 점에 있는 요소. 다른 앱이 덮고 있어도 답한다. 같은 앱의 다른 창이면 None */
fn hit(w: &Win, family: &[Win], p: CGPoint) -> Option<CFType> {
    let own = app(w.pid);
    let mut raw = std::ptr::null();
    let error = unsafe {
        ffi::AXUIElementCopyElementAtPosition(own.as_CFTypeRef(), p.x as f32, p.y as f32, &mut raw)
    };
    let el = (error == 0).then(|| unsafe { ffi::take(raw) }).flatten()?;
    let role = read(&el, "AXRole").unwrap_or_default();
    // 메뉴의 항목은 창이 없다
    if role.starts_with("AXMenu") {
        return Some(el);
    }
    let window = attr(&el, "AXWindow").ok().flatten().unwrap_or(el.clone());
    let number = guard::window_number(&window);
    let mine = number.is_none_or(|n| n == w.number || family.iter().any(|f| f.number == n));
    mine.then_some(el)
}

/** 자기나 가까운 조상 가운데 누르기를 받는 것 (창 · 웹 화면까지는 올라가지 않는다) */
fn pressable(el: &CFType) -> Option<CFType> {
    let mut at = el.clone();
    for _ in 0..PARENTS {
        let role = read(&at, "AXRole").unwrap_or_default();
        if ["AXWindow", "AXWebArea", "AXSheet", "AXApplication"].contains(&role.as_str()) {
            return None;
        }
        if actions(&at)
            .iter()
            .any(|a| a == "AXPress" || a == "AXConfirm" || a == "AXPick")
        {
            return Some(at);
        }
        at = above(&at)?;
    }
    None
}

/** 자기나 가까운 조상 가운데 글 칸 */
fn text_field(el: &CFType) -> Option<CFType> {
    let mut at = el.clone();
    for _ in 0..PARENTS {
        match read(&at, "AXRole").unwrap_or_default().as_str() {
            "AXTextField" | "AXTextArea" | "AXComboBox" | "AXSearchField" => return Some(at),
            "AXWindow" | "AXWebArea" | "AXButton" => return None,
            // 글보다 큰 글 칸의 빈 자리: 굴림 칸이 답한다
            "AXScrollArea" => {
                return children(&at)
                    .into_iter()
                    .find(|c| read(c, "AXRole").as_deref() == Some("AXTextArea"))
            }
            _ => at = above(&at)?,
        }
    }
    None
}

fn children(el: &CFType) -> Vec<CFType> {
    attr(el, "AXChildren")
        .ok()
        .flatten()
        .map(|v| ffi::items(&v))
        .unwrap_or_default()
}

fn missing(w: &Win) -> DeskError {
    let error = DeskError::new(
        "needs_front",
        "그 자리에서 누를 것을 찾지 못했어요. 창을 앞으로 가져와야 해요 (배경 창 모드)",
    );
    if blind(w) {
        error.whole()
    } else {
        error
    }
}

/** 그 창에 누르거나 칠 것이 하나도 없는가: 화면을 스스로 그리고 접근성에 알리지 않는 앱이다 (창 단추는 빼고 센다) */
fn blind(w: &Win) -> bool {
    let Some(window) = window_of(w) else {
        return false;
    };
    let mut next = children(&window);
    let mut seen = 0;
    while let Some(el) = next.pop() {
        seen += 1;
        if seen > BLIND_NEAR {
            return false;
        }
        let kind = read(&el, "AXSubrole").unwrap_or_default();
        let frame_button = [
            "AXCloseButton",
            "AXMinimizeButton",
            "AXZoomButton",
            "AXFullScreenButton",
        ]
        .contains(&kind.as_str());
        if !frame_button && (text_field(&el).is_some() || pressable(&el).is_some()) {
            return false;
        }
        if !frame_button {
            next.extend(children(&el));
        }
    }
    true
}

fn secret() -> DeskError {
    DeskError::new(
        "secure",
        "지금 비밀 칸에 있어요. 그 컴퓨터에서 사람이 넣어야 해요",
    )
}

/** 웹이 아닌 앱의 칸에 키보드를 두었는가 (그 앱 안에서. 앞 앱은 그대로다) */
fn holds(w: &Win, el: &CFType) -> bool {
    if let Some(window) = window_of(w) {
        let _ = set(&window, "AXMain", yes());
    }
    let _ = set(el, "AXFocused", yes());
    std::thread::sleep(Duration::from_millis(60));
    let now = attr(&app(w.pid), "AXFocusedUIElement").ok().flatten();
    now.is_some_and(|f| f == *el)
}

impl Quiet {
    /** { window, x, y } → 그 점의 요소 이름 · 비밀 칸인가 */
    pub fn at(&self, w: &Win, family: &[Win], args: &Value) -> DeskResult {
        trusted()?;
        let el = hit(w, family, spot(args)).ok_or_else(|| missing(w))?;
        let of = |el: &CFType| read(el, "AXTitle").or_else(|| read(el, "AXDescription"));
        let name = of(&el).or_else(|| pressable(&el).as_ref().and_then(of));
        Ok(json!({
            "window": w.number.to_string(),
            "app": w.app,
            "bundle": w.bundle,
            "title": proto::cut(&w.title, 200),
            "name": proto::cut(&name.unwrap_or_default(), 200),
            "secure": guard::is_secure(&el),
        }))
    }

    /** { window, x, y, do }: 그 점의 요소를 접근성으로 누른다. 두 번 누르기는 마우스로만 된다 */
    pub fn point(&mut self, w: &Win, family: &[Win], args: &Value) -> DeskResult {
        trusted()?;
        self.field = None;
        self.all = false;
        let p = spot(args);
        match proto::text(args, "do")? {
            "click" => {}
            "scroll" => return scroll(w, family, p, proto::number(args, "dy", 600)),
            _ => return Err(needs_front()),
        }
        let mut el = hit(w, family, p).ok_or_else(|| missing(w))?;
        // Chrome은 접근성을 전체로 켠 뒤 2초쯤 지나야 웹의 단추를 받는다
        let ready = |el: &CFType| text_field(el).is_some() || pressable(el).is_some();
        if !ready(&el) && full::on(&el) {
            for _ in 0..25 {
                std::thread::sleep(Duration::from_millis(200));
                el = hit(w, family, p).unwrap_or(el);
                if ready(&el) {
                    break;
                }
            }
        }
        if let Some(field) = text_field(&el) {
            if !guard::is_secure(&field) {
                let _ = set(&field, "AXFocused", yes());
                self.field = Some(field);
            }
            return Ok(json!({}));
        }
        invoke_quiet(&pressable(&el).ok_or_else(|| missing(w))?)
    }

    /** 방금 누른 칸에 이어 친다 */
    pub fn text(&mut self, w: &Win, value: &str) -> DeskResult {
        let el = self
            .field
            .clone()
            .ok_or_else(|| DeskError::new("not_found", "글을 칠 칸을 먼저 누르세요"))?;
        if guard::is_secure(&el) {
            return Err(secret());
        }
        let all = std::mem::take(&mut self.all);
        if in_web(&el) {
            let now = if all { None } else { read(&el, "AXValue") };
            fill(&el, &format!("{}{value}", now.unwrap_or_default()), true)?;
            return Ok(json!({}));
        }
        if !holds(w, &el) {
            return Err(needs_front());
        }
        if all {
            input::keys_to(w.pid, "cmd+a")?;
        }
        input::text_to(w.pid, value)
    }

    /** 방금 누른 칸에 키 하나. 웹은 받지 않는다. dry면 보낼 수 있는지만 본다 */
    pub fn keys(&mut self, w: &Win, keys: &str, dry: bool) -> DeskResult {
        let el = self.field.clone().ok_or_else(needs_front)?;
        if keys.eq_ignore_ascii_case("cmd+a") {
            self.all = !dry;
            return Ok(json!({}));
        }
        if in_web(&el) || !holds(w, &el) {
            return Err(needs_front());
        }
        if guard::is_secure(&el) {
            return Err(secret());
        }
        if dry {
            return Ok(json!({}));
        }
        input::keys_to(w.pid, keys)
    }
}

/** 그 점을 담은 굴림 칸의 막대를 옮긴다. 막대가 없는 화면(웹)은 화면 밖의 요소를 보이게 한다 */
fn scroll(w: &Win, family: &[Win], p: CGPoint, dy: i64) -> DeskResult {
    let mut at = hit(w, family, p).ok_or_else(|| missing(w))?;
    if in_web(&at) {
        return reveal(&at, dy);
    }
    for _ in 0..40 {
        if read(&at, "AXRole").as_deref() == Some("AXScrollArea") {
            if let Some(bar) = attr(&at, "AXVerticalScrollBar").ok().flatten() {
                return shift(&at, &bar, dy);
            }
        }
        at = above(&at).ok_or_else(needs_front)?;
    }
    Err(needs_front())
}

/** 웹: 가까운 조상부터 보며 dy만큼 떨어진 화면 밖의 요소를 찾아 보이게 한다 */
fn reveal(from: &CFType, dy: i64) -> DeskResult {
    let mut at = from.clone();
    for _ in 0..WEB_PARENTS {
        let up = above(&at).ok_or_else(needs_front)?;
        let edge = |f: &ffi::CGRect| match dy > 0 {
            true => f.origin.y + f.size.height,
            false => f.origin.y,
        };
        let Some(own) = frame(from).map(|f| edge(&f)) else {
            return Err(needs_front());
        };
        let want = own + dy as f64;
        let near = children(&up)
            .into_iter()
            .take(WEB_NEAR)
            .filter_map(|c| frame(&c).map(|f| (c, edge(&f))))
            .filter(|(_, y)| if dy > 0 { *y > own } else { *y < own })
            .min_by(|a, b| (a.1 - want).abs().total_cmp(&(b.1 - want).abs()));
        if let Some((el, y)) = near {
            // 조금만 떨어진 것은 이미 보이는 것일 수 있다
            if (y - own).abs() >= dy.abs() as f64 / 2.0 {
                return perform(&el, "AXScrollToVisible")
                    .map(|()| json!({}))
                    .map_err(|_| needs_front());
            }
        }
        at = up;
    }
    Err(needs_front())
}

fn shift(area: &CFType, bar: &CFType, dy: i64) -> DeskResult {
    use core_foundation::number::CFNumber;
    let now = attr(bar, "AXValue")
        .ok()
        .flatten()
        .and_then(|v| ffi::number(&v))
        .ok_or_else(needs_front)?;
    let view = frame(area).map_or(600.0, |f| f.size.height);
    let whole = attr(area, "AXContents")
        .ok()
        .flatten()
        .and_then(|v| ffi::items(&v).first().and_then(frame))
        .map_or(view * 3.0, |f| f.size.height);
    let to = (now + dy as f64 / (whole - view).max(1.0)).clamp(0.0, 1.0);
    set(bar, "AXValue", CFNumber::from(to).as_CFType()).map_err(|_| needs_front())?;
    Ok(json!({}))
}
