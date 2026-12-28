// 따라다니는 O.D (V2, docs/허브.md 5p장). 작은 캐릭터 창 하나가 지금 쓰는 모니터 · 데스크톱을 따라다니며 하는 일을 말풍선으로 보인다.
// 무엇을 보일지는 core가 정한다(buddy 줄, 화면은 app/buddy.*). 여기서는 자리만 다룬다:
//   쉬는 자리(사람이 놓은 곳, 처음에는 오른쪽 아래) · 일하는 창의 안쪽(seatAt, Moda 자리) · 누를 곳의 옆(mark) · 사람이 끄는 중
// O.D를 누르거나 단축키를 누르면 옆에 대화창이 열린다 (5p-2). 열려 있는 동안만 키보드를 받을 수 있고, 보내거나 닫거나
// Moda가 손대기 전에는 쓰던 앱에 키보드를 돌려준다. 대화창이 열려 있으면 날아다니지 않고 그 모니터에 머문다
// 빠른 입력(5p-5)은 같은 창이 화면 가운데로 와서 입력 바가 된 것이다. 보내거나 닫거나 다른 창으로 가면 쉬는 자리로 돌아간다
// 창은 O.D보다 크다(말풍선 · 대화창 자리). 평소에는 마우스가 지나가고, 커서가 O.D나 말풍선 위에 있을 때만 마우스를 받는다.
// Moda가 누르기 바로 전에는 aside로 모두 지나가게 하고 core에 asideDone을 돌려준다 (core는 이 답 없이 누르지 않는다)
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, Thread};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

use crate::glide::{area_of, chat_side, open_side, Area, Glide, Rect, HALF};
use crate::{overlay, Core};

/** 창의 크기 (논리, tauri.conf.json과 같게). O.D는 늘 창의 한가운데 있다 */
pub const WIDTH: f64 = 680.0;
pub const HEIGHT: f64 = 980.0;
/** 움직일 때 · 쉴 때 자리를 다시 보는 사이 */
const FLY: Duration = Duration::from_millis(16);
const REST: Duration = Duration::from_millis(60);
/** 일이 없어 쉬고 있을 때 */
const IDLE: Duration = Duration::from_millis(150);
/** 모니터 · 데스크톱 · 전체 화면을 다시 보는 사이 */
const LOOK: Duration = Duration::from_secs(1);
/** 커서가 다른 모니터에 이만큼 있으면 그 모니터를 쓰는 것으로 본다 */
const MOVED_IN: Duration = Duration::from_millis(1200);
/** 누른 뒤 곁에 머무는 시간 */
const STAY: Duration = Duration::from_millis(2500);
/** 전체 화면이면 이만큼 뒤에 말풍선을 접는다 */
const FOLD: Duration = Duration::from_secs(4);
/** core가 비키기를 거두지 않고 멈췄을 때 저절로 돌아오는 때 */
const ASIDE_MAX: Duration = Duration::from_secs(5);

pub struct Buddy {
    /** core가 보이라고 했나 */
    on: AtomicBool,
    /** 일이 없어 쉬는 모습인가 */
    idle: AtomicBool,
    /** 대화창이 열려 있나. 이것이 원본이고 화면은 buddy-pose로 듣는다 */
    chat: AtomicBool,
    /** 빠른 입력이 떠 있나. 대화창과 함께 켜지지 않는다 */
    bar: AtomicBool,
    /** 대화창이 막 열려 키보드를 받아야 하나 (창이 나타난 뒤에 준다) */
    wants_keys: AtomicBool,
    running: AtomicBool,
    /** 자리를 보는 스레드. 단축키를 누르면 쉬는 중이라도 바로 깨운다 */
    flying: Mutex<Option<Thread>>,
    held: AtomicBool,
    /** 움직임을 줄인 컴퓨터 (화면이 알려 준다) */
    still: AtomicBool,
    aside: Mutex<Option<Instant>>,
    /** 말풍선의 자리 (창 안의 논리 좌표). 접혔으면 없다 */
    say: Mutex<Option<Rect>>,
    target: Mutex<Option<(Rect, Instant)>>,
    /** 뒤에서 일하는 창. 일이 끝나면 없다 */
    seat: Mutex<Option<Rect>>,
    home: Mutex<Option<(f64, f64)>>,
}

impl Default for Buddy {
    fn default() -> Self {
        Self {
            on: AtomicBool::new(false),
            idle: AtomicBool::new(false),
            chat: AtomicBool::new(false),
            bar: AtomicBool::new(false),
            wants_keys: AtomicBool::new(false),
            running: AtomicBool::new(false),
            flying: Mutex::new(None),
            held: AtomicBool::new(false),
            still: AtomicBool::new(false),
            aside: Mutex::new(None),
            say: Mutex::new(None),
            target: Mutex::new(None),
            seat: Mutex::new(None),
            home: Mutex::new(None),
        }
    }
}

impl Buddy {
    /** 사람이 말하려고 열어 두었나 (대화창 · 빠른 입력) */
    fn talking(&self) -> bool {
        self.chat.load(Ordering::SeqCst) || self.bar.load(Ordering::SeqCst)
    }

    /** 보일 까닭이 있나: core가 보이라고 했거나 사람이 열었다 */
    fn shown(&self) -> bool {
        self.on.load(Ordering::SeqCst) || self.talking()
    }

    fn is_aside(&self) -> bool {
        self.aside
            .lock()
            .unwrap()
            .is_some_and(|since| since.elapsed() < ASIDE_MAX)
    }
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("buddy")
}

fn home_file(app: &AppHandle) -> PathBuf {
    crate::hub_home(app).join("buddy-spot.json")
}

/** 기억한 쉬는 자리 (모니터 안의 비율). 처음에는 오른쪽 아래 */
fn read_home(app: &AppHandle) -> (f64, f64) {
    let read = || {
        let v: Value = serde_json::from_str(&fs::read_to_string(home_file(app)).ok()?).ok()?;
        Some((v.get("x")?.as_f64()?, v.get("y")?.as_f64()?))
    };
    let (x, y) = read().unwrap_or((1.0, 1.0));
    (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0))
}

/** core의 buddy 줄: mood가 있으면 보이고 null이면 숨긴다 (대화창이 열려 있으면 남는다). 글은 화면이 읽는다 */
pub fn show(app: &AppHandle, core: &Arc<Core>, mood: Option<&str>) {
    core.buddy.on.store(mood.is_some(), Ordering::SeqCst);
    if mood.is_none() {
        *core.buddy.seat.lock().unwrap() = None;
    }
    core.buddy
        .idle
        .store(mood == Some("idle"), Ordering::SeqCst);
    start(app, core);
}

/** 대화창을 열거나 닫는다 (빠른 입력은 닫힌다). keys면 키보드를 받고, 아니면 쓰던 앱에 돌려준다 */
fn chat(app: &AppHandle, core: &Arc<Core>, open: bool, keys: bool) {
    let b = &core.buddy;
    b.bar.store(false, Ordering::SeqCst);
    b.chat.store(open, Ordering::SeqCst);
    b.wants_keys.store(open && keys, Ordering::SeqCst);
    if !(open && keys) {
        on_main(app, move |win| overlay::give_back(win, open));
    }
    start(app, core);
}

/** 단축키 · 트레이: 대화창 열기 · 닫기 */
pub fn toggle_chat(app: &AppHandle, core: &Arc<Core>) {
    let open = !core.buddy.chat.load(Ordering::SeqCst);
    chat(app, core, open, open);
}

/** 단축키 · 트레이: 빠른 입력 띄우기 · 닫기 */
pub fn toggle_bar(app: &AppHandle, core: &Arc<Core>) {
    let b = &core.buddy;
    if b.bar.load(Ordering::SeqCst) {
        return chat(app, core, false, false);
    }
    b.chat.store(false, Ordering::SeqCst);
    b.held.store(false, Ordering::SeqCst);
    b.bar.store(true, Ordering::SeqCst);
    b.wants_keys.store(true, Ordering::SeqCst);
    start(app, core);
}

fn start(app: &AppHandle, core: &Arc<Core>) {
    let b = &core.buddy;
    if let Some(t) = b.flying.lock().unwrap().as_ref() {
        t.unpark();
    }
    if !b.shown() || b.running.swap(true, Ordering::SeqCst) {
        return;
    }
    b.home.lock().unwrap().get_or_insert_with(|| read_home(app));
    let (app, core) = (app.clone(), core.clone());
    thread::spawn(move || {
        *core.buddy.flying.lock().unwrap() = Some(thread::current());
        while fly(&app, &core) {}
    });
}

/** 누를 곳 (mark). 단위는 core가 준 그대로 화면의 단위다 (Windows 물리 px, macOS 포인트) */
pub fn aim(core: &Core, x: f64, y: f64, w: f64, h: f64) {
    *core.buddy.target.lock().unwrap() = Some((Rect { x, y, w, h }, Instant::now()));
}

/** 네모 {x, y, w, h}. 너무 크거나 비었으면 없다 */
pub fn rect(v: Option<&Value>) -> Option<Rect> {
    let n = |k: &str| v?.get(k)?.as_f64();
    let r = Rect {
        x: n("x")?,
        y: n("y")?,
        w: n("w")?,
        h: n("h")?,
    };
    (r.w > 0.0 && r.h > 0.0 && r.w <= 20000.0 && r.h <= 20000.0).then_some(r)
}

/** 뒤에서 일하는 창의 자리 (seatAt). null이면 쉬는 자리로 돌아간다 */
pub fn seat(core: &Core, v: &Value) {
    *core.buddy.seat.lock().unwrap() = rect(v.get("box"));
}

/** 비키기: 마우스를 받는 창을 모두 지나가게 한 뒤에야 답한다. 답은 창을 다루는 스레드에서 바꾼 다음에 나간다 */
pub fn aside(app: &AppHandle, core: &Arc<Core>, v: &Value) {
    let on = v.get("on").and_then(Value::as_bool) == Some(true);
    let id = v.get("id").and_then(Value::as_u64);
    *core.buddy.aside.lock().unwrap() = on.then(Instant::now);
    if on {
        core.buddy.held.store(false, Ordering::SeqCst);
    }
    let (inner, core) = (app.clone(), core.clone());
    let _ = app.run_on_main_thread(move || {
        // 돌아올 때는 자리를 보는 스레드가 커서를 보고 켠다
        if on {
            if let Some(win) = window(&inner) {
                overlay::ignore(&win, true);
                // Moda가 칠 글자가 대화창으로 들어오지 않게 키보드도 돌려준다
                overlay::give_back(&win, core.buddy.talking());
            }
        } else if core.buddy.bar.load(Ordering::SeqCst) {
            // 빠른 입력은 화면 가운데에 떠서 쓰기를 기다린다: 키보드를 다시 준다
            core.buddy.wants_keys.store(true, Ordering::SeqCst);
        }
        if let Some(id) = id {
            let _ = core.write(&json!({ "type": "asideDone", "id": id }).to_string());
        }
    });
}

/** 화면에 알리는 자세. 바뀔 때만 보낸다 */
#[derive(Clone, Copy, Default, PartialEq)]
struct Pose {
    lean: i32,
    left: bool,
    up: bool,
    fold: bool,
    hover: bool,
    aside: bool,
    chat: bool,
    bar: bool,
    /** 대화창의 높이 (논리) */
    tall: i32,
}

fn say_pose(app: &AppHandle, p: Pose) {
    let _ = app.emit_to(
        "buddy",
        "buddy-pose",
        json!({ "lean": p.lean, "left": p.left, "up": p.up,
                "fold": p.fold, "hover": p.hover, "aside": p.aside,
                "chat": p.chat, "bar": p.bar, "tall": p.tall }),
    );
}

fn on_main(app: &AppHandle, act: impl FnOnce(&WebviewWindow) + Send + 'static) {
    let inner = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = window(&inner) {
            act(&win);
        }
    });
}

/** 한 번 나타났다 사라질 때까지. 사라지는 사이 다시 켜졌으면 true (다시 돈다) */
fn fly(app: &AppHandle, core: &Arc<Core>) -> bool {
    let b = &core.buddy;
    let mut areas: Vec<Area> = Vec::new();
    let mut here = 0;
    let mut there: Option<(usize, Instant)> = None;
    let mut looked: Option<Instant> = None;
    let mut full: Option<Instant> = None;
    let mut glide: Option<Glide> = None;
    let mut grip: Option<(f64, f64)> = None;
    let mut pose = None;
    let mut listening = None;
    let mut barred = false;
    // 창을 옮겨야 하나 (앞의 옮기기가 밀려 있으면 다음 번에)
    let mut due = false;
    let placing = Arc::new(AtomicBool::new(false));

    while b.shown() && !core.quitting.load(Ordering::SeqCst) {
        if looked.is_none_or(|t| t.elapsed() >= LOOK) {
            looked = Some(Instant::now());
            areas = overlay::areas(app);
            full = match overlay::full_screen(app) {
                true => full.or_else(|| Some(Instant::now())),
                false => None,
            };
            if glide.is_some() {
                on_main(app, overlay::follow_desktop);
            }
        }
        let cursor = overlay::cursor(app);
        let held = b.held.load(Ordering::SeqCst);
        let bar = b.bar.load(Ordering::SeqCst);
        let talking = bar || b.chat.load(Ordering::SeqCst);
        let turned = bar != std::mem::replace(&mut barred, bar);
        // 지금 쓰는 모니터: 커서가 1.2초 머문 곳. 끄는 중이면 바로. 대화창이 열려 있으면 머문다
        if let Some(i) = cursor.and_then(|c| area_of(&areas, c)) {
            match there {
                _ if i == here => there = None,
                // 빠른 입력은 커서가 있는 모니터에 바로 뜬다
                _ if bar && turned => here = i,
                Some((n, since)) if n == i => {
                    if held || (!talking && since.elapsed() >= MOVED_IN) {
                        here = i;
                    }
                }
                _ => there = Some((i, Instant::now())),
            }
        }
        here = here.min(areas.len().saturating_sub(1));
        let Some(mut area) = areas.get(here).copied() else {
            thread::sleep(LOOK);
            continue;
        };
        let home = b.home.lock().unwrap().unwrap_or((1.0, 1.0));
        let target = {
            let mut t = b.target.lock().unwrap();
            if t.is_some_and(|(_, at)| at.elapsed() > STAY) {
                *t = None;
            }
            t.map(|(r, _)| r).filter(|_| !talking)
        };
        let first = glide.is_none();
        let g = glide.get_or_insert_with(|| {
            let mut g = Glide::default();
            g.jump(area.rest(home));
            g
        });
        let goal = if bar {
            area.front()
        } else if let (true, Some(c)) = (held, cursor) {
            let off = *grip.get_or_insert((g.x - c.0, g.y - c.1));
            area.keep((c.0 + off.0, c.1 + off.1))
        } else {
            if grip.take().is_some() {
                // 놓았다: 그 자리를 이 모니터의 쉬는 자리로 기억한다
                let spot = area.home(g.at());
                *b.home.lock().unwrap() = Some(spot);
                let _ = fs::write(
                    home_file(app),
                    json!({ "x": spot.0, "y": spot.1 }).to_string(),
                );
                area.rest(spot)
            } else if let Some(r) = target {
                if let Some(i) = area_of(&areas, (r.x + r.w / 2.0, r.y + r.h / 2.0)) {
                    area = areas[i];
                }
                area.beside(r, home)
            } else if let Some(r) = b.seat.lock().unwrap().filter(|_| !talking) {
                if let Some(i) = area_of(&areas, (r.x + r.w / 2.0, r.y + r.h / 2.0)) {
                    area = areas[i];
                }
                area.inside(r)
            } else {
                area.rest(home)
            }
        };
        let moving = !g.settled(goal);
        if moving {
            // 빠른 입력은 날아오지 않고 바로 뜨고, 닫으면 바로 돌아간다
            if turned || (b.still.load(Ordering::SeqCst) && !held) {
                g.jump(goal);
            } else {
                g.step(goal, held);
            }
        }
        let at = g.at();
        let lean = g.lean(area.u);
        due |= moving || first;
        if due && !placing.swap(true, Ordering::SeqCst) {
            due = false;
            let placing = placing.clone();
            let u = area_of(&areas, at).map_or(area.u, |i| areas[i].u);
            on_main(app, move |win| {
                placing.store(false, Ordering::SeqCst);
                overlay::place(win, at.0 - WIDTH / 2.0 * u, at.1 - HEIGHT / 2.0 * u);
                if first {
                    overlay::show(win);
                }
            });
        }

        // 창이 나타난 뒤에 키보드를 준다. 비키는 중이면 주지 않는다
        if !b.is_aside() && b.wants_keys.swap(false, Ordering::SeqCst) {
            on_main(app, overlay::take_keys);
        }

        // 커서가 O.D · 말풍선 · 대화창 · 빠른 입력 위에 있나 (창 안의 논리 좌표로)
        let over = cursor.is_some_and(|c| {
            let p = (
                (c.0 - at.0) / area.u + WIDTH / 2.0,
                (c.1 - at.1) / area.u + HEIGHT / 2.0,
            );
            let face = Rect {
                x: WIDTH / 2.0 - HALF,
                y: HEIGHT / 2.0 - HALF,
                w: HALF * 2.0,
                h: HALF * 2.0,
            };
            face.has(p) || b.say.lock().unwrap().is_some_and(|r| r.has(p))
        });
        let away = b.is_aside();
        let listen = (over || held) && !away;
        if listening != Some(listen) {
            listening = Some(listen);
            let core = core.clone();
            on_main(app, move |win| {
                // 그사이 비키기가 왔으면 비킨 채로 둔다
                overlay::ignore(win, !listen || core.buddy.is_aside());
            });
        }
        let (left, up, tall) = if bar {
            (false, false, 0)
        } else if talking {
            chat_side(at, &area)
        } else {
            let (left, up) = open_side(at, &area, target);
            (left, up, 0)
        };
        let next = Pose {
            lean,
            left,
            up,
            fold: full.is_some_and(|t| t.elapsed() >= FOLD)
                && !over
                && !talking
                && target.is_none(),
            hover: over && !away,
            aside: away,
            chat: talking && !bar,
            bar,
            tall,
        };
        if pose != Some(next) {
            pose = Some(next);
            say_pose(app, next);
        }
        thread::park_timeout(if moving || held || due {
            FLY
        } else if b.idle.load(Ordering::SeqCst) && !over && !talking {
            IDLE
        } else {
            REST
        });
    }
    on_main(app, overlay::hide);
    b.held.store(false, Ordering::SeqCst);
    b.running.store(false, Ordering::SeqCst);
    b.shown() && !b.running.swap(true, Ordering::SeqCst)
}

/** 화면이 알리는 말풍선 · 대화창의 자리 [x, y, w, h] (접혔으면 없음)와 움직임 줄이기 */
#[tauri::command]
pub fn buddy_box(say: Option<[f64; 4]>, still: bool, core: State<'_, Arc<Core>>) {
    let fits = |n: &f64| n.is_finite() && (0.0..=HEIGHT).contains(n);
    *core.buddy.say.lock().unwrap() =
        say.filter(|b| b.iter().all(fits))
            .map(|[x, y, w, h]| Rect { x, y, w, h });
    core.buddy.still.store(still, Ordering::SeqCst);
}

/** O.D를 눌렀다 · 닫았다 · 입력 칸을 눌렀다(keys) · 보냈다(keys 없이) */
#[tauri::command]
pub fn buddy_chat(open: bool, keys: bool, app: AppHandle, core: State<'_, Arc<Core>>) {
    chat(&app, core.inner(), open, keys);
}

/** 빠른 입력이 키보드를 잃었다: 사람이 다른 창으로 갔으면 닫는다. Moda가 손대느라 비킨 것이면 그대로 둔다 */
#[tauri::command]
pub fn buddy_blur(app: AppHandle, core: State<'_, Arc<Core>>) {
    if core.buddy.bar.load(Ordering::SeqCst) && !core.buddy.is_aside() {
        chat(&app, core.inner(), false, false);
    }
}

/** 사람이 O.D를 끌기 시작했다 · 놓았다 */
#[tauri::command]
pub fn buddy_grab(on: bool, core: State<'_, Arc<Core>>) {
    core.buddy.held.store(on, Ordering::SeqCst);
}
