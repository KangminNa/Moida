// macOS 손가락 (H4b): 창 목록(CGWindowList) · 접근성 나무와 동작(AX, ax.rs) · 키 · 마우스(CGEvent, input.rs) · 창 캡처(screencapture, capture.rs).
// 좌표는 화면의 점(왼쪽 위가 0). 창 id는 CGWindowID의 수를 글자로. 앱 이름은 실행 파일 이름(소문자).
// 권한 셋은 사람이 시스템 설정에서 켠다: 손쉬운 사용(나무 · 동작 · 키), 화면 기록(찍기). 켜라고 묻는 창은 perm_ask(사람이 앱에서 누를 때)만 띄운다

mod ax;
mod capture;
mod ffi;
mod full;
mod guard;
mod input;
mod keep;
mod point;
mod press;
mod quiet;
mod screen;
mod seat;
mod session;
mod tabs;
mod tree;

use std::collections::HashMap;

use core_foundation::base::TCFType;
use core_foundation::boolean::CFBoolean;
use core_foundation::bundle::CFBundle;
use core_foundation::dictionary::CFDictionary;
use core_foundation::string::CFString;
use core_foundation::url::CFURL;
use serde_json::{json, Value};

use crate::proto::{self, Desk, DeskError, DeskResult};
use ffi::CGRect;

/** CGWindowList의 창 하나 */
#[derive(Clone, Debug)]
pub struct Win {
    pub number: u32,
    pub pid: i32,
    pub app: String,
    pub title: String,
    pub bounds: CGRect,
    /** 앱 묶음 id (com.apple.Notes). core가 막는 앱을 이름과 함께 이것으로도 본다 */
    pub bundle: Option<String>,
    /** 창의 층: 0은 보통 창, 메뉴 · 떠 있는 목록은 그 위 */
    pub layer: i64,
}

/** 메뉴 막대 · 상태 막대의 층 (떠 있는 메뉴가 아니다) */
const BARS: [i64; 2] = [24, 25];

pub struct MacDesk {
    ax: ax::Ax,
    /** 실행 파일 경로 → 앱 묶음 id (Info.plist를 창마다 다시 읽지 않게) */
    bundles: HashMap<String, Option<String>>,
    quiet: quiet::Quiet,
}

impl MacDesk {
    pub fn open() -> Self {
        unsafe {
            if let Some(system) = ffi::take(ffi::AXUIElementCreateSystemWide()) {
                ffi::AXUIElementSetMessagingTimeout(system.as_CFTypeRef(), 1.5);
            }
        }
        Self {
            ax: ax::Ax::default(),
            bundles: HashMap::new(),
            quiet: quiet::Quiet::default(),
        }
    }

    /** 보이는 일반 창들 (앞에서 뒤로). all이면 내려 둔 창도 */
    fn list(&mut self, all: bool) -> Vec<Win> {
        let mut out = self.every(all);
        out.retain(|w| w.layer == 0);
        out
    }

    /** 그 창과 그 앱이 그 위에 띄운 것 (메뉴 · 목록 · 묻는 창, 위에서 아래로) */
    fn family(&mut self, own: &Win) -> Vec<Win> {
        let mut all = self.every(false);
        let at = all.iter().position(|w| w.number == own.number);
        all.truncate(at.map_or(0, |i| i + 1));
        all.retain(|w| {
            w.number == own.number
                || w.pid == own.pid
                    && !BARS.contains(&w.layer)
                    && (w.layer > 0 || w.bounds.intersects(&own.bounds))
        });
        if all.is_empty() {
            all.push(own.clone());
        }
        all
    }

    /** 층을 가리지 않은 창들 */
    fn every(&mut self, all: bool) -> Vec<Win> {
        let option = if all {
            ffi::WINDOWS_ALL
        } else {
            ffi::WINDOWS_ON_SCREEN
        };
        let Some(raw) = (unsafe { ffi::take(ffi::CGWindowListCopyWindowInfo(option, 0) as _) })
        else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for dict in ffi::items(&raw) {
            let layer = ffi::entry(&dict, "kCGWindowLayer").and_then(|v| ffi::number(&v));
            let alpha = ffi::entry(&dict, "kCGWindowAlpha").and_then(|v| ffi::number(&v));
            if layer.is_none_or(|l| l < 0.0) || alpha == Some(0.0) {
                continue;
            }
            let Some(number) = ffi::entry(&dict, "kCGWindowNumber").and_then(|v| ffi::number(&v))
            else {
                continue;
            };
            let Some(pid) = ffi::entry(&dict, "kCGWindowOwnerPID").and_then(|v| ffi::number(&v))
            else {
                continue;
            };
            let mut bounds = CGRect::default();
            let Some(b) = ffi::entry(&dict, "kCGWindowBounds") else {
                continue;
            };
            if !unsafe {
                ffi::CGRectMakeWithDictionaryRepresentation(b.as_CFTypeRef() as _, &mut bounds)
            } || bounds.size.width < 40.0
                || bounds.size.height < 40.0
            {
                continue;
            }
            let pid = pid as i32;
            // 앱 이름은 매번 읽는다: pid는 다시 쓰이고, 이 이름으로 core가 막는 앱 · 범위를 본다
            let path = path_of(pid);
            let app = path.rsplit('/').next().unwrap_or("").to_lowercase();
            let bundle = self
                .bundles
                .entry(path)
                .or_insert_with_key(|p| bundle_of(p))
                .clone();
            let title = ffi::entry(&dict, "kCGWindowName")
                .and_then(|v| ffi::text(&v))
                .unwrap_or_default();
            out.push(Win {
                number: number as u32,
                pid,
                app,
                title,
                bounds,
                bundle,
                layer: layer.unwrap_or_default() as i64,
            });
        }
        out
    }

    /** 창들 (앞에서 뒤로). 다른 Space · 내려 둔 창도 나오고 here(지금 Space에 떠 있나) · rect가 붙는다 (H4e) */
    fn windows(&mut self, app: Option<&str>) -> Vec<Value> {
        let here: Vec<u32> = self.list(false).iter().map(|w| w.number).collect();
        let front = here.first().copied();
        let want = app.map(str::to_lowercase);
        let max = if app.is_some() { 50 } else { 80 };
        let mut all = self.list(true);
        // 지금 Space의 창을 앞에 (CGWindowList의 차례는 앞에서 뒤로)
        all.sort_by_key(|w| {
            here.iter()
                .position(|n| *n == w.number)
                .unwrap_or(usize::MAX)
        });
        all.into_iter()
            .filter(|w| want.as_deref().is_none_or(|a| a == w.app))
            .take(max)
            .map(|w| {
                // 화면 기록 권한이 없으면 창 제목이 비어 온다: 손쉬운 사용으로 읽는다
                let title = if w.title.is_empty() {
                    self.ax.title(&w).unwrap_or_default()
                } else {
                    w.title.clone()
                };
                let on = here.contains(&w.number);
                json!({
                    "window": w.number.to_string(),
                    "app": w.app,
                    "title": proto::cut(&title, 200),
                    "front": Some(w.number) == front,
                    "bundle": w.bundle,
                    "here": on,
                    "desktop": if on { Some(1) } else { None },
                    "rect": {
                        "x": w.bounds.origin.x.round() as i64,
                        "y": w.bounds.origin.y.round() as i64,
                        "w": w.bounds.size.width.round() as i64,
                        "h": w.bounds.size.height.round() as i64,
                    },
                })
            })
            .collect()
    }

    fn front(&mut self) -> Value {
        match self.list(false).into_iter().next() {
            Some(w) => {
                let title = if w.title.is_empty() {
                    self.ax.title(&w).unwrap_or_default()
                } else {
                    w.title.clone()
                };
                json!({
                    "window": w.number.to_string(),
                    "app": w.app,
                    "title": proto::cut(&title, 200),
                    "bundle": w.bundle,
                })
            }
            None => Value::Null,
        }
    }

    /** args.window → 살아 있는 창 (내려 둔 창 포함) */
    fn window(&mut self, args: &Value) -> Result<Win, DeskError> {
        let number: u32 = proto::text(args, "window")?
            .parse()
            .map_err(|_| DeskError::new("not_found", "창 id가 아니에요"))?;
        self.list(true)
            .into_iter()
            .find(|w| w.number == number)
            .ok_or_else(|| DeskError::new("stale_target", "창이 닫혔어요"))
    }

    /** 앱을 앞으로 하고 그 창을 올린다. 읽어 보아 앞에 왔는지 돌려준다 */
    fn focus(&mut self, w: &Win) -> DeskResult {
        ax::trusted()?;
        if !self.list(false).iter().any(|f| f.number == w.number) {
            screen::reach(w);
        }
        self.ax.raise(w);
        std::thread::sleep(std::time::Duration::from_millis(150));
        let front = self.list(false).first().map(|f| f.number) == Some(w.number);
        Ok(json!({ "front": front }))
    }
}

impl Desk for MacDesk {
    fn handle(&mut self, op: &str, args: &Value) -> DeskResult {
        let ours = [
            "focus",
            "launch",
            "desktop_go",
            "tab",
            "act",
            "keys",
            "text",
            "point",
        ];
        if ours.contains(&op) && !flag(args, "quiet") {
            keep::stop();
        }
        match op {
            "perm" => Ok(perm()),
            "perm_ask" => Ok(perm_ask(args.get("only").and_then(Value::as_str))),
            "windows" => {
                Ok(json!({ "windows": self.windows(args.get("app").and_then(Value::as_str)) }))
            }
            "front" => Ok(self.front()),
            "focus" => {
                let w = self.window(args)?;
                self.focus(&w)
            }
            "launch" => launch(proto::text(args, "app")?, proto::url_arg(args)?),
            "url" => {
                let w = self.window(args)?;
                self.ax.url(&w)
            }
            "tabs" => {
                let w = self.window(args)?;
                self.ax.tabs(&w)
            }
            "tab" => {
                let w = self.window(args)?;
                let n = proto::number(args, "n", 0).max(0) as usize;
                let quiet = args.get("quiet").and_then(Value::as_bool).unwrap_or(false);
                self.ax.tab(&w, n, proto::text(args, "title")?, quiet)
            }
            "desktops" => Ok(json!({
                "desktops": [{ "n": 1, "name": "지금 Space", "current": true }],
                "current": 1,
                "numbered": false,
            })),
            "desktop_go" => screen::space_go(args),
            "monitors" => Ok(json!({ "monitors": screen::monitors_json() })),
            "screen" => {
                let on = self.list(false);
                screen::screen(args, &on)
            }
            "apps" => Ok(
                json!({ "apps": screen::apps_json(args.get("q").and_then(Value::as_str).unwrap_or("")) }),
            ),
            "tree" => {
                let w = self.window(args)?;
                let max = proto::number(args, "max", 400).clamp(1, 2000) as usize;
                // 메뉴 막대는 앞에 있는 앱의 것만 화면에 있다
                let front = self.list(false).first().map(|f| f.pid) == Some(w.pid);
                self.ax.tree(&w, max, front)
            }
            "box" => self.ax.boxed(proto::text(args, "ref")?),
            "act" => {
                let r#ref = proto::text(args, "ref")?;
                let what = proto::text(args, "do")?;
                self.quiet = quiet::Quiet::default();
                self.ax.act(r#ref, what, args)
            }
            // 배경 창 모드의 키: 웹 화면은 앞에 있는 앱의 키만 듣는다
            "keys" if flag(args, "quiet") => {
                let w = self.window(args)?;
                self.quiet
                    .keys(&w, proto::text(args, "keys")?, flag(args, "dry"))
            }
            "text" if flag(args, "quiet") => {
                let w = self.window(args)?;
                self.quiet.text(&w, proto::text(args, "text")?)
            }
            "keys" => input::keys(proto::text(args, "keys")?),
            "place" => seat::place(&self.window(args)?, args),
            "place_back" => seat::back(&self.window(args)?, args),
            "text" => {
                // 글을 치는 사이 키보드가 비밀 칸으로 갔을 수 있다 (Tab · 자동 포커스)
                guard::open_focus()?;
                input::text(proto::text(args, "text")?)
            }
            "shot" => {
                let max = proto::number(args, "max", 96_000).clamp(4_000, 2_000_000) as usize;
                let w = self.window(args)?;
                if flag(args, "family") {
                    return capture::family_shot(&self.family(&w), w.number, max, args);
                }
                capture::shot(w.number, w.bounds, max, args)
            }
            "thumb" if args.get("monitor").is_some() => screen::thumb(args),
            "at" if flag(args, "quiet") => {
                let w = self.window(args)?;
                let family = self.family(&w);
                self.quiet.at(&w, &family, args)
            }
            "point" if flag(args, "quiet") => {
                let w = self.window(args)?;
                let family = self.family(&w);
                self.quiet.point(&w, &family, args)
            }
            "at" => {
                let on = self.list(false);
                point::at(args, &on)
            }
            "point" => {
                let on = self.list(false);
                point::point(args, &on)
            }
            "thumb" if flag(args, "family") => {
                let w = self.window(args)?;
                capture::family_thumb(&self.family(&w), w.number)
            }
            "thumb" => capture::thumb(self.window(args)?.number),
            "idle" => Ok(json!({ "idle_s": input::idle(), "locked": session::locked() })),
            "awake" => {
                session::awake();
                Ok(json!({}))
            }
            "cursor" => {
                let p = input::cursor();
                Ok(json!({ "x": p.x.round() as i64, "y": p.y.round() as i64 }))
            }
            _ => Err(DeskError::new("error", format!("모르는 동작이에요: {op}"))),
        }
    }
}

fn flag(args: &Value, name: &str) -> bool {
    args.get(name).and_then(Value::as_bool).unwrap_or(false)
}

/** 권한 셋의 지금 모습 (묻는 창은 띄우지 않는다) */
fn perm() -> Value {
    unsafe {
        json!({
            "supported": true,
            "accessibility": ffi::AXIsProcessTrusted() != 0,
            "events": ffi::CGPreflightPostEventAccess(),
            "screen": ffi::CGPreflightScreenCaptureAccess(),
        })
    }
}

/** 사람이 앱에서 "권한 켜기" · "설정 열기"를 눌렀을 때만: 시스템의 묻는 창을 띄우고 지금 모습을 돌려준다.
 * 물어야 시스템 설정의 목록에 이 앱이 생긴다. only는 그 칸 하나(accessibility · screen)만 */
fn perm_ask(only: Option<&str>) -> Value {
    let wants = |pane: &str| only.is_none_or(|o| o == pane);
    unsafe {
        if wants("accessibility") {
            let key = CFString::wrap_under_get_rule(ffi::kAXTrustedCheckOptionPrompt);
            let options = CFDictionary::from_CFType_pairs(&[(
                key.as_CFType(),
                CFBoolean::true_value().as_CFType(),
            )]);
            ffi::AXIsProcessTrustedWithOptions(options.as_concrete_TypeRef());
            if !ffi::CGPreflightPostEventAccess() {
                ffi::CGRequestPostEventAccess();
            }
        }
        if wants("screen") && !ffi::CGPreflightScreenCaptureAccess() {
            ffi::CGRequestScreenCaptureAccess();
        }
    }
    perm()
}

/** 실행 파일 경로. 앱 이름은 그 파일 이름(소문자): /Applications/Notes.app/Contents/MacOS/Notes → notes */
fn path_of(pid: i32) -> String {
    let mut buf = vec![0u8; 4096];
    let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr() as *mut _, buf.len() as u32) };
    if n <= 0 {
        return String::new();
    }
    String::from_utf8_lossy(&buf[..n as usize]).to_string()
}

/** 실행 파일이 든 앱 묶음(…/X.app/Contents/MacOS/x)의 id. 묶음이 아니면 없음 */
fn bundle_of(path: &str) -> Option<String> {
    let root = path.rsplit_once("/Contents/MacOS/")?.0;
    if !root.ends_with(".app") {
        return None;
    }
    let bundle = CFBundle::new(CFURL::from_path(root, true)?)?;
    let info = bundle.info_dictionary();
    let id = info.find(CFString::new("CFBundleIdentifier"))?;
    ffi::text(&id).filter(|i| !i.is_empty())
}

/** 앱 띄우기: open -a <이름> (셸 없이). 이름은 core가 글자 · 숫자 · 공백 · _ - 만 보낸다 */
/** 앱 띄우기 (open -a). url이 있으면 그 앱으로 그 주소를 연다 (H4f) */
fn launch(app: &str, url: Option<&str>) -> DeskResult {
    if app.is_empty()
        || !app
            .chars()
            .all(|c| c.is_alphanumeric() || " _-".contains(c))
    {
        return Err(DeskError::new("out_of_scope", "앱 이름만 띄워요"));
    }
    let ok = std::process::Command::new("/usr/bin/open")
        .arg("-a")
        .arg(app)
        .args(url)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    if ok {
        return Ok(json!({}));
    }
    // 실행 파일 이름이 묶음 이름과 다른 앱 (H4e): 설치된 앱에서 찾아 그 묶음을 연다
    let want = app.to_lowercase();
    let found = screen::installed()
        .into_iter()
        .find(|a| a.app == want || a.name.to_lowercase() == want);
    let opened = found.is_some_and(|a| {
        std::process::Command::new("/usr/bin/open")
            .arg("-a")
            .arg(&a.path)
            .args(url)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    });
    if !opened {
        return Err(DeskError::new(
            "not_found",
            format!("{app}를 띄우지 못했어요"),
        ));
    }
    Ok(json!({}))
}
