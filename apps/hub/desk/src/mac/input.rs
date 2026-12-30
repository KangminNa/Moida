// 키 · 글 · 마우스 (CGEvent). 앞에 있는 창으로 간다: 앞 창이 맞는지는 core가 먼저 본다.
// 우리 사건에는 표(userData = "MOID" | pid)를 단다: 뒤에 사람 손 감지가 우리 것을 거를 수 있게 (Freefall · DeskDive와 같은 길)

use core_foundation::base::{CFType, TCFType};
use serde_json::json;

use super::ffi::{self, CGPoint};
use crate::keys::{self, Combo, Key, Modifier};
use crate::proto::{DeskError, DeskResult};

const TEXT_MAX: usize = 4000;
/** kCGEventSourceUserData */
const USER_DATA: u32 = 42;
const MARK: i64 = 0x4D4F_4944 << 32;
/** kCGHIDEventTap */
const HID: u32 = 0;
const FLAG_CMD: u64 = 0x10_0000;
const FLAG_SHIFT: u64 = 0x2_0000;
const FLAG_CTRL: u64 = 0x4_0000;
const FLAG_ALT: u64 = 0x8_0000;
const MOUSE_DOWN: u32 = 1;
const MOUSE_UP: u32 = 2;
const MOUSE_MOVED: u32 = 5;
const RETURN: u16 = keys::MAC_RETURN;
/** kVK_Tab */
const TAB: u16 = 48;
/** kCGMouseEventClickState: 몇 번째 누름인가 (없으면 누른 것으로 치지 않는 앱이 있다) */
const CLICK_STATE: u32 = 1;
/** 키 사건 하나에 싣는 글자 수 (사건 하나는 UTF-16 20단위까지 받는다. 글자 단위로 끊어 이모지를 가르지 않는다) */
const TEXT_CHUNK: usize = 10;

/** 사건 하나를 만들고 표를 달아 보낸다 */
struct Source {
    own: Option<CFType>,
    /** 이 앱에만 (Moda 자리). 없으면 앞에 있는 창으로 */
    pid: Option<i32>,
}

impl Source {
    fn open() -> Result<Self, DeskError> {
        if !unsafe { ffi::CGPreflightPostEventAccess() } {
            return Err(DeskError::new(
                "os_permission",
                "손쉬운 사용 권한이 없어요. Moida 앱의 설정 › 권한에서 '권한 켜기'를 눌러 주세요. 시스템 설정에 이미 켜져 있으면 옛 버전의 기록이니 그 아래 '다시 맞추기'를 눌러 주세요",
            ));
        }
        // kCGEventSourceStatePrivate: 사람이 누르고 있는 키와 섞이지 않게
        Ok(Self {
            own: unsafe { ffi::take(ffi::CGEventSourceCreate(-1) as _) },
            pid: None,
        })
    }

    fn only(pid: i32) -> Result<Self, DeskError> {
        let pid = Some(pid);
        Self::open().map(|s| Self { pid, ..s })
    }

    fn raw(&self) -> ffi::CGEventSourceRef {
        self.own
            .as_ref()
            .map_or(std::ptr::null_mut(), |s| s.as_CFTypeRef() as _)
    }

    fn post(&self, event: ffi::CGEventRef) -> Result<(), DeskError> {
        let Some(event) = (unsafe { ffi::take(event as _) }) else {
            return Err(DeskError::new("error", "입력을 만들지 못했어요"));
        };
        unsafe {
            let raw = event.as_CFTypeRef() as ffi::CGEventRef;
            ffi::CGEventSetIntegerValueField(raw, USER_DATA, MARK | i64::from(std::process::id()));
            match self.pid {
                Some(pid) => ffi::CGEventPostToPid(pid, raw),
                None => ffi::CGEventPost(HID, raw),
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(4));
        Ok(())
    }

    /** 글자들을 실은 키 사건 (누름 · 뗌) */
    fn unicode(&self, units: &[u16]) -> Result<(), DeskError> {
        for down in [true, false] {
            let event = unsafe { ffi::CGEventCreateKeyboardEvent(self.raw(), 0, down) };
            if !event.is_null() {
                unsafe {
                    ffi::CGEventSetFlags(event, 0);
                    ffi::CGEventKeyboardSetUnicodeString(event, units.len(), units.as_ptr());
                }
            }
            self.post(event)?;
        }
        Ok(())
    }

    fn key(&self, code: u16, down: bool, flags: u64) -> Result<(), DeskError> {
        let event = unsafe { ffi::CGEventCreateKeyboardEvent(self.raw(), code, down) };
        if !event.is_null() {
            unsafe { ffi::CGEventSetFlags(event, flags) };
        }
        self.post(event)
    }
}

pub fn keys(text: &str) -> DeskResult {
    type_keys(&Source::open()?, text)
}

/** 그 앱에만 키를 보낸다. 앞에 있는 앱은 그대로다 */
pub fn keys_to(pid: i32, text: &str) -> DeskResult {
    type_keys(&Source::only(pid)?, text)
}

fn type_keys(source: &Source, text: &str) -> DeskResult {
    let combo = Combo::parse(text)
        .ok_or_else(|| DeskError::new("not_found", format!("모르는 키예요: {text}")))?;
    let (code, shifted) = code_of(combo.key)?;
    // 수정 키는 진짜로 눌렀다 뗀다 (kVK_Control 59 · Shift 56 · Option 58 · Command 55):
    // 깃발만 단 키는 듣지 않는 앱이 있다 (Electron · Java · 게임)
    let mut held: Vec<(u16, u64)> = combo
        .modifiers
        .iter()
        .map(|m| match m {
            Modifier::Ctrl => (59, FLAG_CTRL),
            Modifier::Shift => (56, FLAG_SHIFT),
            Modifier::Alt => (58, FLAG_ALT),
            Modifier::Win => (55, FLAG_CMD),
        })
        .collect();
    if shifted && !held.iter().any(|h| h.1 == FLAG_SHIFT) {
        held.push((56, FLAG_SHIFT));
    }
    let mut flags = 0;
    let mut down = 0;
    let mut sent = Ok(());
    for (modifier, flag) in &held {
        flags |= flag;
        sent = source.key(*modifier, true, flags);
        if sent.is_err() {
            break;
        }
        down += 1;
    }
    if sent.is_ok() {
        sent = source
            .key(code, true, flags)
            .and_then(|_| source.key(code, false, flags));
    }
    // 실패해도 누른 수정 키는 뗀다 (눌린 채 남지 않게)
    for (modifier, flag) in held[..down].iter().rev() {
        flags &= !flag;
        let _ = source.key(*modifier, false, flags);
    }
    sent.map(|_| json!({}))
}

/** 글을 글자 그대로 (유니코드 문자열을 실은 키 사건). 줄바꿈은 Return: 보내기일 수 있어 core가 먼저 묻는다 */
pub fn text(text: &str) -> DeskResult {
    type_text(&Source::open()?, text, 0)
}

/** 그 앱에만 글을 친다. 줄바꿈은 보내기가 되지 않게 Shift+Return으로 */
pub fn text_to(pid: i32, text: &str) -> DeskResult {
    type_text(&Source::only(pid)?, text, FLAG_SHIFT)
}

fn type_text(source: &Source, text: &str, newline: u64) -> DeskResult {
    if text.chars().count() > TEXT_MAX {
        return Err(DeskError::new("too_large", "글이 너무 길어요 (4000자까지)"));
    }
    for (i, line) in text.replace("\r\n", "\n").split('\n').enumerate() {
        if i > 0 {
            source.key(RETURN, true, newline)?;
            source.key(RETURN, false, newline)?;
        }
        // 탭은 글자로 실으면 들어가지 않는다: Tab 키로
        for (j, part) in line.split('\t').enumerate() {
            if j > 0 {
                source.key(TAB, true, 0)?;
                source.key(TAB, false, 0)?;
            }
            let chars: Vec<char> = part.chars().collect();
            for chunk in chars.chunks(TEXT_CHUNK) {
                let units: Vec<u16> = chunk.iter().collect::<String>().encode_utf16().collect();
                source.unicode(&units)?;
            }
        }
    }
    Ok(json!({}))
}

/** 사람(또는 이 손가락)이 마지막으로 키보드 · 마우스를 쓴 지 몇 초 (배경 창 모드의 auto).
 * 상태 0 = 모든 세션의 입력을 합친 것, 종류 !0 = 모든 입력 */
pub fn idle() -> u64 {
    let s = unsafe { ffi::CGEventSourceSecondsSinceLastEventType(0, !0u32) };
    if s.is_finite() && s > 0.0 {
        s as u64
    } else {
        0
    }
}

/** 지금 커서 자리 (화면의 점) */
pub fn cursor() -> CGPoint {
    unsafe {
        match ffi::take(ffi::CGEventCreate(std::ptr::null_mut()) as _) {
            Some(e) => ffi::CGEventGetLocation(e.as_CFTypeRef() as _),
            None => CGPoint::default(),
        }
    }
}

/** 커서를 그 자리로 ms 동안 미끄러뜨린다 (보이는 손, H4e) */
pub fn glide(to: CGPoint, ms: i64) -> Result<(), DeskError> {
    let source = Source::open()?;
    let from = cursor();
    for (x, y) in crate::glide::path((from.x, from.y), (to.x, to.y), ms) {
        let at = CGPoint { x, y };
        source.post(unsafe { ffi::CGEventCreateMouseEvent(source.raw(), MOUSE_MOVED, at, 0) })?;
        std::thread::sleep(std::time::Duration::from_millis(crate::glide::TICK_MS));
    }
    Ok(())
}

/** 그 자리로 옮겨 왼쪽 누르기 */
pub fn click(at: CGPoint) -> Result<(), DeskError> {
    press(at, 1)
}

/** 두 번 누르기: 두 번째 누름에 "두 번째"라고 적어야 앱이 더블클릭으로 읽는다 (V1) */
pub fn double(at: CGPoint) -> Result<(), DeskError> {
    press(at, 2)
}

fn press(at: CGPoint, times: i64) -> Result<(), DeskError> {
    let source = Source::open()?;
    let steps = (1..=times).flat_map(|n| [(MOUSE_DOWN, n), (MOUSE_UP, n)]);
    for (kind, n) in std::iter::once((MOUSE_MOVED, 0)).chain(steps) {
        let event = unsafe { ffi::CGEventCreateMouseEvent(source.raw(), kind, at, 0) };
        if n > 0 && !event.is_null() {
            unsafe { ffi::CGEventSetIntegerValueField(event, CLICK_STATE, n) };
        }
        source.post(event)?;
    }
    Ok(())
}

/** 그 자리로 옮겨 굴리기 (아래로 dy > 0, 점 단위) */
pub fn wheel(at: CGPoint, dy: i64) -> Result<(), DeskError> {
    let source = Source::open()?;
    source.post(unsafe { ffi::CGEventCreateMouseEvent(source.raw(), MOUSE_MOVED, at, 0) })?;
    let amount = (-dy).clamp(-3000, 3000) as i32;
    // kCGScrollEventUnitPixel = 0
    source.post(unsafe { ffi::CGEventCreateScrollWheelEvent2(source.raw(), 0, 1, amount, 0, 0) })
}

/** 키 → 키 코드 (ANSI 자판의 자리, keys.rs). Shift가 필요하면 true */
fn code_of(key: Key) -> Result<(u16, bool), DeskError> {
    keys::mac_code(key).ok_or_else(|| DeskError::new("not_found", "이 자판에 없는 키예요"))
}
