// 화면의 한 점 (V1, docs/허브.md 5m). 접근성 나무가 없는 앱도 그림의 좌표로 다룬다.
// at은 그 점에 무엇이 있는지(앱 · 창 · 요소 이름)만 읽고, point는 core가 본 앱이 아직 그 점에 있을 때만 손댄다.
// 앱은 접근성으로 먼저 알고(메뉴 · 떠 있는 목록은 창 목록에 없다), 답이 없으면 그 점을 덮는 맨 앞 창으로 안다

use serde_json::{json, Value};

use super::ax::{self, attr};
use super::ffi::{self, CGPoint};
use super::{bundle_of, guard, input, path_of, Win};
use crate::proto::{self, DeskError, DeskResult};

struct Spot {
    app: String,
    bundle: Option<String>,
    window: String,
    title: String,
    name: String,
    secure: bool,
}

fn place(args: &Value) -> CGPoint {
    CGPoint {
        x: proto::number(args, "x", 0) as f64,
        y: proto::number(args, "y", 0) as f64,
    }
}

fn look(p: CGPoint, on_screen: &[Win]) -> Spot {
    let hit = guard::hit(p);
    let pid = hit.as_ref().and_then(guard::pid_of);
    let win = on_screen.iter().find(|w| {
        let b = w.bounds;
        pid.is_none_or(|own| own == w.pid)
            && (b.origin.x..b.origin.x + b.size.width).contains(&p.x)
            && (b.origin.y..b.origin.y + b.size.height).contains(&p.y)
    });
    let path = pid.or(win.map(|w| w.pid)).map(path_of).unwrap_or_default();
    let name = hit.as_ref().and_then(|el| {
        ["AXTitle", "AXDescription"].iter().find_map(|key| {
            attr(el, key)
                .ok()
                .flatten()
                .and_then(|v| ffi::text(&v))
                .filter(|t| !t.is_empty())
        })
    });
    Spot {
        app: path.rsplit('/').next().unwrap_or("").to_lowercase(),
        bundle: bundle_of(&path),
        window: win.map(|w| w.number.to_string()).unwrap_or_default(),
        title: win.map(|w| w.title.clone()).unwrap_or_default(),
        name: name.unwrap_or_default(),
        secure: hit.as_ref().is_some_and(guard::is_secure),
    }
}

/** { x, y } → 그 점의 앱 · 창 · 요소 이름 · 비밀 칸인가 */
pub fn at(args: &Value, on_screen: &[Win]) -> DeskResult {
    ax::trusted()?;
    let s = look(place(args), on_screen);
    Ok(json!({
        "window": s.window,
        "app": s.app,
        "bundle": s.bundle,
        "title": proto::cut(&s.title, 200),
        "name": proto::cut(&s.name, 200),
        "secure": s.secure,
    }))
}

/** { x, y, app, do: click · double · scroll, ms, dy }: 미끄러져 가서 그 앱의 자리가 맞으면 한다 */
pub fn point(args: &Value, on_screen: &[Win]) -> DeskResult {
    ax::trusted()?;
    let p = place(args);
    let app = proto::text(args, "app")?;
    input::glide(p, proto::number(args, "ms", 0))?;
    if look(p, on_screen).app != app {
        return Err(DeskError::new(
            "stale_target",
            "그 자리에 다른 창이 올라왔어요. 화면을 다시 보세요",
        ));
    }
    match proto::text(args, "do")? {
        "click" => input::click(p)?,
        "double" => input::double(p)?,
        "scroll" => input::wheel(p, proto::number(args, "dy", 600))?,
        other => {
            return Err(DeskError::new(
                "error",
                format!("모르는 동작이에요: {other}"),
            ))
        }
    }
    Ok(json!({}))
}
