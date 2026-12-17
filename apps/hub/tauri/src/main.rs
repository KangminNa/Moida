// Moida 허브 앱 껍데기 (H1b, docs/허브.md 8h장).
// 하는 일은 넷뿐이다: 트레이 O.D · 창 하나(app/) · core(함께 실은 Node + core/src/main.js) 띄우기 · 둘 사이 줄 나르기.
// 판단은 core와 서버에 있다. 여기서 읽는 JSON 칸은 type(confirm · login이면 창을 띄움)과 status의 web(트레이 "웹에서 보기")뿐이다.
// 웹뷰는 hub_send(core에 한 줄) · hub_open(http(s) 주소 열기)만 부른다. 프로그램 실행 · 파일 · 셸 권한은 웹뷰에 없다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_opener::OpenerExt;

/** 화면이 core에 보내는 한 줄의 한도 */
const MAX_LINE: usize = 4096;
/** core 기록 파일이 이보다 크면 hub.log.1로 밀어낸다 */
const MAX_LOG: u64 = 1024 * 1024;

#[derive(Default)]
struct Core {
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    web: Mutex<Option<String>>,
    quitting: AtomicBool,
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
    if fs::metadata(file).map(|m| m.len() > MAX_LOG).unwrap_or(false) {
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

fn toggle(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show(app);
        }
    }
}

/** 앱 옆에 실은 moida-hub-node(Node)와 core/src/main.js로 core를 띄운다 */
fn spawn(app: &AppHandle) -> Result<Child, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let node = exe
        .parent()
        .ok_or("앱 폴더 없음")?
        .join(if cfg!(windows) { "moida-hub-node.exe" } else { "moida-hub-node" });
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

/** core의 한 줄: 화면에 그대로 넘기고, 사람이 봐야 하는 때만 창을 띄운다 */
fn on_line(app: &AppHandle, core: &Core, line: &str) {
    let _ = app.emit("hub", line);
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else {
        return;
    };
    match v.get("type").and_then(|t| t.as_str()) {
        Some("confirm") => show(app),
        Some("login") if v.get("state").and_then(|s| s.as_str()) == Some("needed") => show(app),
        Some("status") => {
            let web = v.get("web").and_then(|w| w.as_str()).filter(|w| is_web(w));
            *core.web.lock().unwrap() = web.map(str::to_string);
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
fn hub_send(line: String, core: State<'_, Arc<Core>>) -> Result<(), String> {
    if line.len() > MAX_LINE || line.contains('\n') || line.contains('\r') {
        return Err("받지 않는 줄".into());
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

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "열기", true, None::<&str>)?;
    let web = MenuItem::with_id(app, "web", "웹에서 보기", true, None::<&str>)?;
    let logout = MenuItem::with_id(app, "logout", "로그아웃", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
    let line = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &web, &line, &logout, &quit_item])?;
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
                "web" => {
                    if let Some(url) = core.web.lock().unwrap().clone() {
                        let _ = app.opener().open_url(url, None::<&str>);
                    } else {
                        show(app);
                    }
                }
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
                toggle(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    let core = Arc::new(Core::default());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_opener::init())
        .manage(core.clone())
        .invoke_handler(tauri::generate_handler![hub_send, hub_open])
        .setup(move |app| {
            tray(app.handle())?;
            supervise(app.handle().clone(), core.clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // 창을 닫아도 트레이에 남는다. 끝내기는 트레이의 "종료"
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("Moida 허브를 시작하지 못함");
    app.run(|app, event| {
        if let RunEvent::ExitRequested { api, code, .. } = event {
            // 창이 모두 숨어도 끝내지 않는다. 종료(app.exit)만 끝낸다
            if code.is_none() && !app.state::<Arc<Core>>().quitting.load(Ordering::SeqCst) {
                api.prevent_exit();
            }
        }
    });
}
