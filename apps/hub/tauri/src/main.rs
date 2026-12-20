// Moida 허브 앱 껍데기 (H1b, docs/허브.md 8h장).
// 하는 일: 트레이 O.D · 창 하나(app/) · core(함께 실은 Node + core/src/main.js) 띄우기 · 둘 사이 줄 나르기,
// 그리고 작업 중 표시(테두리 + 알약, T4) · 커서 고리(H4e)와 콘솔 창(서버의 웹 콘솔, T4).
// 판단은 core와 서버에 있다. 여기서 읽는 JSON 칸은 type(confirm · login이면 창을 띄움, run이면 작업 중 표시)과 status의 web뿐이다.
// 웹뷰는 hub_send(core에 한 줄) · hub_open(http(s) 주소 열기) · hub_console(콘솔 창)만 부른다. 프로그램 실행 · 파일 · 셸 권한은 웹뷰에 없다.
// 콘솔 창은 서버의 페이지라 어느 capability에도 넣지 않는다: 그 페이지는 위 명령도 부르지 못한다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod keys;

use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize,
    RunEvent, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

/** 화면이 core에 보내는 한 줄의 한도 */
const MAX_LINE: usize = 4096;
/** 트레이 메뉴에 보이는 단축키 (keys.rs와 같다) */
#[cfg(target_os = "macos")]
const HALT_ACCEL: &str = "Cmd+Shift+.";
#[cfg(not(target_os = "macos"))]
const HALT_ACCEL: &str = "Ctrl+Shift+.";
#[cfg(target_os = "macos")]
const BAR_ACCEL: &str = "Alt+Cmd+Space";
#[cfg(not(target_os = "macos"))]
const BAR_ACCEL: &str = "Ctrl+Alt+Space";
/** core 기록 파일이 이보다 크면 hub.log.1로 밀어낸다 */
const MAX_LOG: u64 = 1024 * 1024;

#[derive(Default)]
struct Core {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    web: Mutex<Option<String>>,
    quitting: AtomicBool,
    /** 작업 중 표시가 떠 있나 (run이 올 때마다 다시 놓지 않게) */
    acting: AtomicBool,
    /** 커서 고리가 커서를 따라가는 중인가 (따라가는 스레드는 하나만) */
    following: AtomicBool,
    /** 누를 곳 표시(H4g)의 차례. 새 표시가 오면 늘어, 옛 표시의 끄기 타이머가 새 것을 끄지 않게 한다 */
    marks: AtomicU64,
    /** 이번 실행에서 콘솔을 한 번 열었나 (서버에 붙으면 앱의 첫 화면이 콘솔이다, 5f) */
    opened: AtomicBool,
    /** 전역 단축키를 잡지 못했나 (H4h, 앱 화면에 알린다) */
    keys_failed: AtomicBool,
}

impl Core {
    fn write(&self, line: &str) -> Result<(), String> {
        let mut guard = self.stdin.lock().map_err(|_| "잠김")?;
        let stdin = guard.as_mut().ok_or("core가 아직 안 떴어요")?;
        stdin
            .write_all(format!("{line}\n").as_bytes())
            .and_then(|_| stdin.flush())
            .map_err(|e| e.to_string())
    }

    fn running(&self) -> bool {
        let mut guard = self.child.lock().unwrap();
        matches!(guard.as_mut().map(|c| c.try_wait()), Some(Ok(None)))
    }
}

/** 바깥으로 여는 주소: http(s)만, 빈칸 · 제어 문자 없이 */
fn is_web(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://"))
        && url.len() <= 2000
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

fn hub_home(app: &AppHandle) -> PathBuf {
    std::env::var_os("MOIDA_HUB_HOME")
        .map(PathBuf::from)
        .or_else(|| app.path().home_dir().ok().map(|h| h.join(".moida")))
        .unwrap_or_else(|| PathBuf::from(".moida"))
}

fn log_line(file: &PathBuf, line: &str) {
    if fs::metadata(file)
        .map(|m| m.len() > MAX_LOG)
        .unwrap_or(false)
    {
        let _ = fs::rename(file, file.with_extension("log.1"));
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{line}");
    }
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/**
 * 앱의 첫 화면 (5f): 서버에 붙어 있으면 콘솔 작업 화면, 아니면(로그인 전 · core 없음) 작은 상태 창.
 * 트레이 누르기 · 독 아이콘 · 두 번째 실행이 모두 여기로 온다
 */
fn front(app: &AppHandle, core: &Core) {
    if let Some(w) = app.get_webview_window("console") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    if core.web.lock().unwrap().is_none() || console(app, core).is_err() {
        show(app);
    }
}

/** 앱 옆에 실은 moida-hub-node(Node)와 core/src/main.js로 core를 띄운다 */
fn spawn(app: &AppHandle) -> Result<Child, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let node = exe.parent().ok_or("앱 폴더 없음")?.join(if cfg!(windows) {
        "moida-hub-node.exe"
    } else {
        "moida-hub-node"
    });
    let main = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("core")
        .join("src")
        .join("main.js");
    let mut cmd = Command::new(node);
    cmd.arg(main)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: 검은 창을 띄우지 않는다
    }
    cmd.spawn().map_err(|e| e.to_string())
}

/** 작업 중 알약의 크기 (논리 픽셀, tauri.conf.json과 같게) */
const PILL_W: f64 = 340.0;
/** 커서 고리 창(280x56)에서 고리 가운데의 자리 (점) */
const RING_AT: f64 = 28.0;
/** 커서 고리가 자리를 다시 잡는 사이 */
const RING_TICK: Duration = Duration::from_millis(16);
const PILL_TOP: f64 = 14.0;
/** 누를 곳 표시(H4g): 요소 둘레의 여백 · 위 이름표 줄의 높이 (논리 픽셀, acting.css와 같게) */
const MARK_PAD: f64 = 6.0;
const MARK_LABEL: f64 = 26.0;
/** 누를 곳 표시가 저절로 꺼지는 때 (core가 끄기를 보내기 전에 멈췄을 때도) */
const MARK_HOLD: Duration = Duration::from_millis(1500);

/** 작업 중 표시 (T4): Moda의 스크립트가 도는 동안 화면 가장자리 테두리 + 위 가운데 알약. 화면 찍기에는 안 찍힌다(contentProtected) */
fn acting(app: &AppHandle, core: &Core, on: bool) {
    if core.acting.swap(on, Ordering::SeqCst) == on {
        return;
    }
    let border = app.get_webview_window("acting");
    let pill = app.get_webview_window("pill");
    if let Some(tray) = app.tray_by_id("main") {
        let _ = tray.set_tooltip(Some(if on {
            "Moida 허브 · Moda 작업 중"
        } else {
            "Moida 허브"
        }));
    }
    let ring = app.get_webview_window("ring");
    if !on {
        let marker = app.get_webview_window("mark");
        for w in [border, pill, ring, marker].into_iter().flatten() {
            let _ = w.hide();
        }
        return;
    }
    if let Some(ring) = ring {
        let _ = ring.set_ignore_cursor_events(true);
        let _ = ring.show();
        follow(app.clone(), ring);
    }
    let Some(border) = border else { return };
    if let Ok(Some(m)) = border.primary_monitor() {
        let (at, size, scale) = (m.position(), m.size(), m.scale_factor());
        let _ = border.set_position(PhysicalPosition::new(at.x, at.y));
        let _ = border.set_size(PhysicalSize::new(size.width, size.height));
        if let Some(pill) = &pill {
            let w = (PILL_W * scale) as i32;
            let x = at.x + (size.width as i32 - w) / 2;
            let _ = pill.set_position(PhysicalPosition::new(x, at.y + (PILL_TOP * scale) as i32));
        }
    }
    let _ = border.set_ignore_cursor_events(true);
    let _ = border.show();
    if let Some(pill) = pill {
        let _ = pill.show();
    }
}

/** 커서 고리 (H4e): Moda가 일하는 동안 커서를 따라다니며 지금 단계를 보여 준다. 마우스는 지나가고, 화면 찍기에 안 찍힌다 */
fn follow(app: AppHandle, ring: tauri::WebviewWindow) {
    let core = app.state::<Arc<Core>>().inner().clone();
    if core.following.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(move || {
        while core.acting.load(Ordering::SeqCst) {
            if let Ok(at) = app.cursor_position() {
                let off = RING_AT * ring.scale_factor().unwrap_or(1.0);
                let _ = ring.set_position(PhysicalPosition::new(
                    (at.x - off).round() as i32,
                    (at.y - off).round() as i32,
                ));
            }
            thread::sleep(RING_TICK);
        }
        core.following.store(false, Ordering::SeqCst);
    });
}

/** 누를 곳 표시 (H4g): core가 준 요소 상자(Windows 물리 px, Mac 포인트)에 테두리와 이름표 창을 겹친다.
 * 마우스는 지나가고 화면 찍기에 안 찍힌다. 이름표 글은 창이 그린다(textContent). 1.5초가 지나거나 markOff면 끈다 */
fn mark(app: &AppHandle, core: &Core, v: &serde_json::Value) {
    let Some(win) = app.get_webview_window("mark") else {
        return;
    };
    let n = |k: &str| v.get("box").and_then(|b| b.get(k)).and_then(|x| x.as_f64());
    let (Some(x), Some(y), Some(w), Some(h)) = (n("x"), n("y"), n("w"), n("h")) else {
        return;
    };
    if w <= 0.0 || h <= 0.0 || w > 20000.0 || h > 20000.0 {
        return;
    }
    let (left, top) = (MARK_PAD, MARK_PAD + MARK_LABEL);
    let pt = v
        .get("box")
        .and_then(|b| b.get("unit"))
        .and_then(|u| u.as_str())
        == Some("pt");
    if pt {
        let _ = win.set_position(LogicalPosition::new(x - left, y - top));
        let _ = win.set_size(LogicalSize::new(w + left * 2.0, h + top + MARK_PAD));
    } else {
        let s = win.scale_factor().unwrap_or(1.0);
        let _ = win.set_position(PhysicalPosition::new(
            (x - left * s).round() as i32,
            (y - top * s).round() as i32,
        ));
        let _ = win.set_size(PhysicalSize::new(
            (w + left * 2.0 * s).round() as u32,
            (h + (top + MARK_PAD) * s).round() as u32,
        ));
    }
    let _ = win.set_ignore_cursor_events(true);
    let _ = win.show();
    let turn = core.marks.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(MARK_HOLD);
        let core = app.state::<Arc<Core>>();
        if core.marks.load(Ordering::SeqCst) == turn {
            mark_off(&app, &core);
        }
    });
}

fn mark_off(app: &AppHandle, core: &Core) {
    core.marks.fetch_add(1, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("mark") {
        let _ = win.hide();
    }
}

/**
 * 콘솔 창 (T4 · 5f): core가 돌고 있으면 1회용 입장권 주소를 만들어 달라고 하고(답은 on_line의 console),
 * core가 없으면 마지막으로 받은 콘솔 주소를 그대로 연다 (로그인은 그 창이 묻는다)
 */
fn console(app: &AppHandle, core: &Core) -> Result<(), String> {
    if core.running() && core.write(r#"{"type":"console"}"#).is_ok() {
        return Ok(());
    }
    let url = core
        .web
        .lock()
        .unwrap()
        .clone()
        .ok_or("서버에 붙기 전이에요")?;
    open_console(app, &url)
}

/** 콘솔 창을 그 주소로 (이미 있으면 그 창을 옮기고 앞으로) */
fn open_console(app: &AppHandle, url: &str) -> Result<(), String> {
    if !is_web(url) {
        return Err("받지 않는 주소".into());
    }
    let url: tauri::Url = url.parse().map_err(|_| "받지 않는 주소")?;
    if let Some(w) = app.get_webview_window("console") {
        let _ = w.navigate(url);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    // 큰 작업 창 (L1 2026-12-20): 960×640 아래로 줄지 않고, 지난 크기 · 자리를 기억한다
    let mut builder = WebviewWindowBuilder::new(app, "console", WebviewUrl::External(url))
        .title("Moida")
        .inner_size(1280.0, 860.0)
        .min_inner_size(960.0, 640.0);
    match console_bounds(app) {
        Some([x, y, w, h]) => builder = builder.position(x, y).inner_size(w, h),
        None => builder = builder.center(),
    }
    builder.build().map(|_| ()).map_err(|e| e.to_string())
}

/** 지난 콘솔 창의 자리 · 크기 (논리 단위 [x, y, 너비, 높이]). 지금 붙은 화면 밖이면 버린다 */
fn console_bounds(app: &AppHandle) -> Option<[f64; 4]> {
    let text = fs::read_to_string(hub_home(app).join("console-window.json")).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let n = |k: &str| v.get(k).and_then(|x| x.as_f64());
    let b = [
        n("x")?,
        n("y")?,
        n("width")?.max(960.0),
        n("height")?.max(640.0),
    ];
    let seen = app.available_monitors().ok()?.into_iter().any(|m| {
        let s = m.scale_factor();
        let (p, z) = (m.position(), m.size());
        let (mx, my) = (p.x as f64 / s, p.y as f64 / s);
        b[0] + 80.0 > mx
            && b[0] < mx + z.width as f64 / s
            && b[1] + 40.0 > my
            && b[1] < my + z.height as f64 / s
    });
    seen.then_some(b)
}

/** 콘솔 창을 닫을 때 · 끝낼 때 자리 · 크기를 남긴다 */
fn keep_console_bounds(window: &tauri::Window) {
    let s = window.scale_factor().unwrap_or(1.0);
    let (Ok(p), Ok(z)) = (window.outer_position(), window.inner_size()) else {
        return;
    };
    if window.is_minimized().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        return;
    }
    let json = serde_json::json!({
        "x": p.x as f64 / s, "y": p.y as f64 / s,
        "width": z.width as f64 / s, "height": z.height as f64 / s,
    });
    let _ = fs::write(
        hub_home(window.app_handle()).join("console-window.json"),
        json.to_string(),
    );
}

/** core의 한 줄: 화면에 그대로 넘기고, 사람이 봐야 하는 때만 창을 띄운다 */
fn on_line(app: &AppHandle, core: &Core, line: &str) {
    let _ = app.emit("hub", line);
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
        return;
    };
    match v.get("type").and_then(|t| t.as_str()) {
        Some("confirm") => show(app),
        Some("login") if v.get("state").and_then(|s| s.as_str()) == Some("needed") => show(app),
        Some("run") => acting(app, core, v.get("run").is_some_and(|r| r.is_object())),
        Some("mark") => mark(app, core, &v),
        Some("markOff") => mark_off(app, core),
        Some("halted") => keys::halted(app, app.state::<Arc<Core>>().inner().clone()),
        Some("console") => {
            // 1회용 입장권이 든 주소: 콘솔 창만 연다 (화면 웹뷰는 무시한다)
            if let Some(url) = v.get("url").and_then(|u| u.as_str()) {
                if open_console(app, url).is_err() {
                    show(app);
                }
            }
        }
        Some("status") => {
            let web = v.get("web").and_then(|w| w.as_str()).filter(|w| is_web(w));
            *core.web.lock().unwrap() = web.map(str::to_string);
            // 처음 서버에 붙으면 콘솔을 연다: 앱을 켜면 웹 콘솔과 같은 작업 화면이 첫 화면
            if web.is_some() && !core.opened.swap(true, Ordering::SeqCst) {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
                let _ = console(app, core);
            }
        }
        _ => {}
    }
}

/** core를 띄우고, 죽으면 1초부터 30초까지 늘려 가며 다시 띄운다 */
fn supervise(app: AppHandle, core: Arc<Core>) {
    thread::spawn(move || {
        let log = hub_home(&app).join("hub.log");
        if let Some(dir) = log.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let mut backoff = 1;
        while !core.quitting.load(Ordering::SeqCst) {
            let started = Instant::now();
            match spawn(&app) {
                Ok(mut child) => {
                    let stdout = child.stdout.take();
                    let stderr = child.stderr.take();
                    *core.stdin.lock().unwrap() = child.stdin.take();
                    *core.child.lock().unwrap() = Some(child);
                    if let Some(err) = stderr {
                        let log = log.clone();
                        thread::spawn(move || {
                            for line in BufReader::new(err).lines().map_while(Result::ok) {
                                log_line(&log, &line);
                            }
                        });
                    }
                    if let Some(out) = stdout {
                        let mut reader = BufReader::new(out);
                        let mut buf = Vec::new();
                        // 한 줄이 아주 길어도(화면 그림) 줄 단위로만 넘긴다
                        while reader.read_until(b'\n', &mut buf).unwrap_or(0) > 0 {
                            let line = String::from_utf8_lossy(&buf);
                            on_line(&app, &core, line.trim_end());
                            buf.clear();
                        }
                    }
                    while core.running() {
                        thread::sleep(Duration::from_millis(100));
                    }
                    *core.child.lock().unwrap() = None;
                    *core.stdin.lock().unwrap() = None;
                    acting(&app, &core, false);
                    log_line(&log, "[앱] core가 멈춤");
                }
                Err(e) => log_line(&log, &format!("[앱] core를 띄우지 못함: {e}")),
            }
            if core.quitting.load(Ordering::SeqCst) {
                break;
            }
            if started.elapsed() > Duration::from_secs(60) {
                backoff = 1;
            }
            thread::sleep(Duration::from_secs(backoff));
            backoff = (backoff * 2).min(30);
        }
    });
}

/** 끝내기: core에 quit을 보내고 3초 기다린 뒤에도 살아 있으면 끝낸다 */
fn quit(app: &AppHandle, core: Arc<Core>) {
    core.quitting.store(true, Ordering::SeqCst);
    let _ = core.write(r#"{"type":"quit"}"#);
    let app = app.clone();
    thread::spawn(move || {
        for _ in 0..30 {
            if !core.running() {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        if let Some(child) = core.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
        app.exit(0);
    });
}

#[tauri::command]
fn hub_send(line: String, app: AppHandle, core: State<'_, Arc<Core>>) -> Result<(), String> {
    if line.len() > MAX_LINE || line.contains('\n') || line.contains('\r') {
        return Err("받지 않는 줄".into());
    }
    // 화면이 새로 그려지면(hello) 단축키를 못 잡은 것도 다시 알린다
    if line == r#"{"type":"hello"}"# {
        keys::announce(&app, &core);
    }
    core.write(&line)
}

#[tauri::command]
fn hub_open(url: String, app: AppHandle) -> Result<(), String> {
    if !is_web(&url) {
        return Err("http(s) 주소만 열어요".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn hub_console(app: AppHandle, core: State<'_, Arc<Core>>) -> Result<(), String> {
    console(&app, &core)
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let web = MenuItem::with_id(app, "web", "Moida 콘솔", true, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "이 컴퓨터 상태", true, None::<&str>)?;
    // 멈추기 (H4h): 단축키를 잡지 못해도 여기서 같은 일을 한다
    let halt = MenuItem::with_id(app, "halt", "멈추기", true, Some(HALT_ACCEL))?;
    let bar = MenuItem::with_id(app, "bar", "Moda에게 맡기기", true, Some(BAR_ACCEL))?;
    let logout = MenuItem::with_id(app, "logout", "로그아웃", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let line = PredefinedMenuItem::separator(app)?;
    let gap = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[&web, &open, &gap, &bar, &halt, &line, &logout, &quit_item],
    )?;
    let builder = TrayIconBuilder::with_id("main");
    // macOS는 메뉴 막대 색을 따르는 검은 O.D, 나머지는 어두운 바탕 앱 아이콘 (어두운 작업 표시줄에서도 보이게)
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(tauri::include_image!("icons/tray.png"));
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(tauri::include_image!("icons/32x32.png"));
    builder
        .tooltip("Moida 허브")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let core = app.state::<Arc<Core>>().inner().clone();
            match event.id.as_ref() {
                "open" => show(app),
                "halt" => keys::halt(&core, "tray"),
                "bar" => keys::toggle_bar(app),
                "web" => front(app, &core),
                "logout" => {
                    let _ = core.write(r#"{"type":"logout"}"#);
                    show(app);
                }
                "quit" => quit(app, core),
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                let core = app.state::<Arc<Core>>().inner().clone();
                front(app, &core);
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    let core = Arc::new(Core::default());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let core = app.state::<Arc<Core>>().inner().clone();
            front(app, &core);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(keys::plugin())
        .manage(core.clone())
        .invoke_handler(tauri::generate_handler![hub_send, hub_open, hub_console])
        .setup(move |app| {
            tray(app.handle())?;
            keys::register(app.handle(), &core);
            supervise(app.handle().clone(), core.clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // 창을 닫아도 트레이에 남는다. 끝내기는 트레이의 "종료"
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "console" {
                    keep_console_bounds(window);
                }
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("Moida 허브를 시작하지 못함");
    app.run(|app, event| {
        // macOS 독 아이콘을 누르면 (창이 모두 숨어 있어도) 첫 화면을 앞으로
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event {
            let core = app.state::<Arc<Core>>().inner().clone();
            front(app, &core);
            return;
        }
        if let RunEvent::ExitRequested { api, code, .. } = event {
            // 끝낼 때 열린 콘솔 창의 자리 · 크기를 남긴다
            if let Some(w) = app
                .get_webview_window("console")
                .filter(|w| w.is_visible().unwrap_or(false))
            {
                keep_console_bounds(&w.as_ref().window());
            }
            // 창이 모두 숨어도 끝내지 않는다. 종료(app.exit)만 끝낸다
            if code.is_none() && !app.state::<Arc<Core>>().quitting.load(Ordering::SeqCst) {
                api.prevent_exit();
            }
        }
    });
}
