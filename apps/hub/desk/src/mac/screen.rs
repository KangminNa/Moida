// 화면 전체 · 앱 목록 · Space (H4e, docs/허브.md 8k장).
// 화면: 디스플레이 하나를 screencapture -D로 찍어 점 크기로 줄이고, core가 가리라고 준 창의 자리를 검게 칠한다 (picture::mask).
// 앱: /Applications 등의 .app 묶음에서 보이는 이름과 실행 파일 이름(core의 앱 이름)을 읽는다.
// Space: macOS는 Space 번호를 주는 공개 API가 없다. 창이 지금 Space에 있는지(here)만 알고, 옮겨 가기는 Ctrl+←/→ 또는 그 앱을 앞으로

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use base64::Engine;
use core_foundation::bundle::CFBundle;
use core_foundation::string::CFString;
use core_foundation::url::CFURL;
use serde_json::{json, Value};

use super::ffi::{self, CGRect};
use super::{capture, input, Win};
use crate::picture::{self, Area};
use crate::proto::{self, DeskError, DeskResult};

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGGetActiveDisplayList(max: u32, displays: *mut u32, count: *mut u32) -> i32;
    fn CGDisplayBounds(display: u32) -> CGRect;
}

/** 디스플레이들 (점, 왼쪽 위 0. 주 디스플레이가 1번) */
pub fn displays() -> Vec<CGRect> {
    let mut ids = [0u32; 16];
    let mut count = 0u32;
    if unsafe { CGGetActiveDisplayList(16, ids.as_mut_ptr(), &mut count) } != 0 {
        return Vec::new();
    }
    ids[..count as usize]
        .iter()
        .map(|&id| unsafe { CGDisplayBounds(id) })
        .collect()
}

pub fn monitors_json() -> Value {
    let list: Vec<Value> = displays()
        .iter()
        .enumerate()
        .map(|(i, r)| {
            json!({
                "n": i + 1,
                "x": r.origin.x.round() as i64,
                "y": r.origin.y.round() as i64,
                "w": r.size.width.round() as i64,
                "h": r.size.height.round() as i64,
                "primary": i == 0,
            })
        })
        .collect();
    Value::Array(list)
}

/** 디스플레이 하나를 찍어 점 크기의 BGRA로: (번호, 자리, 픽셀, 가로, 세로) */
fn display(args: &Value) -> Result<(usize, CGRect, Vec<u8>, u32, u32), DeskError> {
    if !unsafe { ffi::CGPreflightScreenCaptureAccess() } {
        return Err(DeskError::new(
            "os_permission",
            "화면 기록 권한이 없어요. Moida 앱의 설정 › 권한에서 '권한 켜기'를 눌러 주세요. 시스템 설정에 이미 켜져 있으면 옛 버전의 기록이니 그 아래 '다시 맞추기'를 눌러 주세요",
        ));
    }
    let list = displays();
    let n = proto::number(args, "monitor", 1).max(1) as usize;
    let display = *list.get(n - 1).ok_or_else(|| {
        DeskError::new(
            "not_found",
            format!("{n}번 모니터가 없어요 (1~{})", list.len()),
        )
    })?;
    let png = capture::screencapture(&["-D".into(), n.to_string()], &format!("screen-{n}"))?;
    // 점 크기로 줄여 그린다: 창의 자리(점)와 그림의 자리가 같아진다
    let (pixels, w, h) = capture::decode(&png, Some(display.size))?;
    Ok((n, display, pixels, w, h))
}

/** 디스플레이 하나의 96x60 회색: 화면이 멈췄는지 보는 데만 쓴다 (V1). core 밖으로 나가지 않아 창을 가리지 않는다 */
pub fn thumb(args: &Value) -> DeskResult {
    let (_, _, pixels, w, h) = display(args)?;
    let gray = picture::gray_thumb(&pixels, w, h);
    Ok(json!({ "gray": base64::engine::general_purpose::STANDARD.encode(gray) }))
}

/** args: monitor(1부터) · max · hide(가릴 창 id) · only(가리지 않을 창의 자리만 남긴다) · area(그림의 넓이 한도 px, V1) ·
 * crop([왼쪽, 위, 오른쪽, 아래] 0~1, 그 부분만 크게, V5a).
 * on_screen은 지금 Space에 떠 있는 창 (앞에서 뒤로) */
pub fn screen(args: &Value, on_screen: &[Win]) -> DeskResult {
    let (n, display, mut pixels, w, h) = display(args)?;
    let max = proto::number(args, "max", 240_000).clamp(20_000, 2_000_000) as usize;
    let only = args.get("only").and_then(Value::as_bool).unwrap_or(false);
    let hide: HashSet<&str> = args
        .get("hide")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let scale = w as f64 / display.size.width.max(1.0);
    let layers: Vec<(Area, bool)> = on_screen
        .iter()
        .rev()
        .map(|win| {
            let b = win.bounds;
            let area = Area {
                x: ((b.origin.x - display.origin.x) * scale).round() as i64,
                y: ((b.origin.y - display.origin.y) * scale).round() as i64,
                w: (b.size.width * scale).round() as i64,
                h: (b.size.height * scale).round() as i64,
            };
            (area, hide.contains(win.number.to_string().as_str()))
        })
        .collect();
    picture::mask(&mut pixels, w, h, &layers, only);
    let (pixels, w, h) = picture::sized(pixels, w, h, args)?;
    let (jpeg, width, height) = picture::jpeg_fit(&pixels, w, h, max)
        .ok_or_else(|| DeskError::new("too_large", "화면이 너무 커서 싣지 못했어요"))?;
    Ok(json!({
        "type": "image/jpeg",
        "image": base64::engine::general_purpose::STANDARD.encode(jpeg),
        "width": width,
        "height": height,
        "monitor": {
            "n": n,
            "x": display.origin.x.round() as i64,
            "y": display.origin.y.round() as i64,
            "w": display.size.width.round() as i64,
            "h": display.size.height.round() as i64,
        },
    }))
}

/** 설치된 앱 하나: (보이는 이름, 앱 이름 = 실행 파일 이름 소문자, .app 경로) */
pub struct Installed {
    pub name: String,
    pub app: String,
    pub path: PathBuf,
}

pub fn installed() -> Vec<Installed> {
    let mut roots = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/Applications/Utilities"),
        PathBuf::from("/System/Applications"),
        PathBuf::from("/System/Applications/Utilities"),
    ];
    if let Ok(home) = std::env::var("HOME") {
        roots.push(Path::new(&home).join("Applications"));
    }
    let mut out: Vec<Installed> = roots
        .iter()
        .filter_map(|r| std::fs::read_dir(r).ok())
        .flat_map(|d| d.flatten())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "app"))
        .take(600)
        .filter_map(|path| {
            let name = path.file_stem()?.to_string_lossy().to_string();
            let app = executable(&path)?.to_lowercase();
            Some(Installed { name, app, path })
        })
        .collect();
    out.sort_by_key(|a| a.name.to_lowercase());
    out.dedup_by(|a, b| a.app == b.app);
    out
}

pub fn apps_json(q: &str) -> Value {
    let q = q.trim().to_lowercase();
    let items: Vec<Value> = installed()
        .into_iter()
        .filter(|a| q.is_empty() || a.name.to_lowercase().contains(&q) || a.app.contains(&q))
        .take(200)
        .map(|a| json!({ "name": proto::cut(&a.name, 80), "app": a.app }))
        .collect();
    Value::Array(items)
}

fn executable(path: &Path) -> Option<String> {
    let bundle = CFBundle::new(CFURL::from_path(path, true)?)?;
    let info = bundle.info_dictionary();
    let exe = info.find(CFString::new("CFBundleExecutable"))?;
    ffi::text(&exe).filter(|e| !e.is_empty())
}

/** 옆 Space로 (dir: left · right). 시스템 설정의 Mission Control 단축키(Ctrl+←/→)를 쓴다 */
pub fn space_go(args: &Value) -> DeskResult {
    let key =
        match args.get("dir").and_then(Value::as_str) {
            Some("left") => "ctrl+left",
            Some("right") => "ctrl+right",
            _ => return Err(DeskError::new(
                "not_found",
                "macOS는 Space 번호로 옮기지 못해요. dir(left · right)나 window{id}로 옮겨 가세요",
            )),
        };
    input::keys(key)?;
    std::thread::sleep(std::time::Duration::from_millis(700));
    Ok(json!({}))
}

/** 다른 Space의 창: 그 앱을 열어(open) 앞으로 하면 macOS가 그 창의 Space로 옮겨 간다 */
pub fn reach(w: &Win) {
    let mut open = std::process::Command::new("/usr/bin/open");
    match &w.bundle {
        Some(id) => open.arg("-b").arg(id),
        None => open.arg("-a").arg(&w.app),
    };
    let _ = open.output();
    std::thread::sleep(std::time::Duration::from_millis(700));
}
