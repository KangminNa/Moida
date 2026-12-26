// macOS: 창 라이브러리의 창(NSWindow)은 다른 앱의 전체 화면 위에 뜨지 못한다. 앱을 앞으로 가져오지 않는 NSPanel을 하나 만들고
// buddy 창의 웹뷰를 그 안으로 옮긴다. 원래 창은 숨은 채로 남아 명령 · 소식의 통로만 한다.
// 자리의 단위는 포인트, 왼쪽 위가 (0, 0)이다 (AppKit은 왼쪽 아래라 놓을 때 뒤집는다)
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};

use objc2::rc::Retained;
use objc2::{define_class, msg_send, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSApplication, NSApplicationPresentationOptions, NSBackingStoreType, NSColor, NSPanel,
    NSResponder, NSScreen, NSStatusWindowLevel, NSView, NSWindow, NSWindowCollectionBehavior,
    NSWindowSharingType, NSWindowStyleMask,
};
use objc2_foundation::{NSObject, NSPoint, NSRect, NSSize};
use tauri::{AppHandle, WebviewWindow};

use crate::buddy::{HEIGHT, WIDTH};
use crate::glide::{Area, Rect};

/** 대화창이 열려 있어 키보드를 받아도 되나 */
static KEYS: AtomicBool = AtomicBool::new(false);

define_class!(
    /** 테두리 없는 패널은 키보드를 받지 못하는 것이 기본이다. 대화창이 열려 있는 동안만 받는다 (앱은 앞으로 나오지 않는다) */
    #[unsafe(super(NSPanel, NSWindow, NSResponder, NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MoidaBuddyPanel"]
    struct BuddyPanel;

    impl BuddyPanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key(&self) -> bool {
            KEYS.load(Ordering::SeqCst)
        }
    }
);

thread_local! {
    /** 창 스레드에만 산다 */
    static PANEL: RefCell<Option<Retained<NSPanel>>> = const { RefCell::new(None) };
}

/** 앞의 앱이 전체 화면인가 (창 스레드에서 보고 여기 둔다) */
static FULL: AtomicBool = AtomicBool::new(false);

pub fn cursor(app: &AppHandle) -> Option<(f64, f64)> {
    // 창 라이브러리는 커서를 주 모니터의 배율로 곱해 준다
    let s = app.primary_monitor().ok()??.scale_factor();
    app.cursor_position().ok().map(|p| (p.x / s, p.y / s))
}

pub fn areas(app: &AppHandle) -> Vec<Area> {
    let all = app.available_monitors().unwrap_or_default();
    all.iter()
        .map(|m| {
            // 모니터의 자리는 그 모니터의 배율로 곱해 준다
            let s = m.scale_factor();
            let (p, z, w) = (m.position(), m.size(), m.work_area());
            Area {
                full: Rect {
                    x: p.x as f64 / s,
                    y: p.y as f64 / s,
                    w: z.width as f64 / s,
                    h: z.height as f64 / s,
                },
                work: Rect {
                    x: w.position.x as f64 / s,
                    y: w.position.y as f64 / s,
                    w: w.size.width as f64 / s,
                    h: w.size.height as f64 / s,
                },
                u: 1.0,
            }
        })
        .collect()
}

fn with_panel(act: impl FnOnce(&NSPanel, MainThreadMarker)) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    PANEL.with(|slot| {
        let mut slot = slot.borrow_mut();
        act(slot.get_or_insert_with(|| panel(mtm)), mtm);
    });
}

fn panel(mtm: MainThreadMarker) -> Retained<NSPanel> {
    let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(WIDTH, HEIGHT));
    let style = NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel;
    let new = BuddyPanel::alloc(mtm).set_ivars(());
    // NSWindow의 지정 초기화 메서드. 창 스레드에서 한 번만 만든다
    let p: Retained<BuddyPanel> = unsafe {
        msg_send![
            super(new),
            initWithContentRect: frame,
            styleMask: style,
            backing: NSBackingStoreType::Buffered,
            defer: false
        ]
    };
    let p = p.into_super();
    p.setFloatingPanel(true);
    p.setBecomesKeyOnlyIfNeeded(true);
    p.setHidesOnDeactivate(false);
    p.setLevel(NSStatusWindowLevel);
    p.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    p.setOpaque(false);
    p.setBackgroundColor(Some(&NSColor::clearColor()));
    p.setHasShadow(false);
    p.setIgnoresMouseEvents(true);
    // 화면 찍기에 안 찍힌다 (다른 작업 중 표시와 같다)
    p.setSharingType(NSWindowSharingType::None);
    p
}

pub fn place(_win: &WebviewWindow, x: f64, y: f64) {
    with_panel(|p, mtm| {
        // 첫 화면(메뉴 막대의 원점이 있는 화면)의 높이로 위아래를 뒤집는다
        let Some(first) = NSScreen::screens(mtm).firstObject() else {
            return;
        };
        p.setFrameTopLeftPoint(NSPoint::new(x, first.frame().size.height - y));
    });
}

pub fn show(win: &WebviewWindow) {
    let _ = win.with_webview(|w| {
        // 창 스레드에서 불린다. 웹뷰는 NSView의 하위 클래스다
        let Some(view) = (unsafe { (w.inner() as *mut NSView).as_ref() }) else {
            return;
        };
        with_panel(|p, _| {
            let Some(content) = p.contentView() else {
                return;
            };
            let there = view
                .window()
                .is_some_and(|now| std::ptr::eq(&*now, &**p as *const _));
            if !there {
                view.setFrame(content.bounds());
                content.addSubview(view);
            }
            p.orderFrontRegardless();
        });
    });
}

pub fn hide(_win: &WebviewWindow) {
    with_panel(|p, _| p.orderOut(None));
}

pub fn take_keys(win: &WebviewWindow) {
    KEYS.store(true, Ordering::SeqCst);
    let _ = win.with_webview(|w| {
        let Some(view) = (unsafe { (w.inner() as *mut NSView).as_ref() }) else {
            return;
        };
        with_panel(|p, _| {
            p.makeKeyAndOrderFront(None);
            p.makeFirstResponder(Some(view));
        });
    });
}

/** 앞의 앱은 그대로이므로 패널을 한 번 내렸다 올리면 그 앱의 창이 다시 키보드를 받는다 */
pub fn give_back(_win: &WebviewWindow, open: bool) {
    KEYS.store(open, Ordering::SeqCst);
    with_panel(|p, _| {
        if p.isKeyWindow() {
            p.orderOut(None);
            p.orderFrontRegardless();
        }
    });
}

pub fn ignore(_win: &WebviewWindow, on: bool) {
    with_panel(|p, _| p.setIgnoresMouseEvents(on));
}

/** 데스크톱은 패널이 스스로 따라간다. 창 스레드에 온 김에 전체 화면인지 본다 */
pub fn follow_desktop(_win: &WebviewWindow) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let now = NSApplication::sharedApplication(mtm).currentSystemPresentationOptions();
    FULL.store(
        now.contains(NSApplicationPresentationOptions::FullScreen),
        Ordering::SeqCst,
    );
}

pub fn full_screen(_app: &AppHandle) -> bool {
    FULL.load(Ordering::SeqCst)
}
