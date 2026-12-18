// 가상 데스크톱 (H4e, docs/허브.md 8k장). 창이 어느 데스크톱에 있는지 · 지금 데스크톱인지는 공개 API(IVirtualDesktopManager)로,
// 데스크톱의 차례 · 이름은 Explorer가 쓰는 레지스트리(VirtualDesktops)로 읽는다. 옮겨 가기는 Ctrl+Win+←/→ (사람이 쓰는 그 키).
// Windows 안쪽 API(IVirtualDesktopManagerInternal)는 빌드마다 모양이 바뀌어 쓰지 않는다

use serde_json::{json, Value};
use windows::core::{GUID, HSTRING};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};
use windows::Win32::System::Registry::{
    RegGetValueW, HKEY_CURRENT_USER, REG_ROUTINE_FLAGS, RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
};
use windows::Win32::UI::Shell::{IVirtualDesktopManager, VirtualDesktopManager};

use super::input;
use crate::proto::{DeskError, DeskResult};

const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops";
/** 데스크톱을 하나 옮긴 뒤 화면이 자리를 잡는 시간 */
const STEP_MS: u64 = 350;

pub(super) struct Desktops {
    manager: Option<IVirtualDesktopManager>,
    /** 데스크톱 id의 차례 (작업 보기의 왼쪽부터) */
    order: Vec<GUID>,
}

impl Desktops {
    pub fn read() -> Self {
        Self {
            manager: unsafe { CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_ALL) }.ok(),
            order: ids(),
        }
    }

    /** 창의 (데스크톱 번호(1부터), 지금 데스크톱에 있나). 모든 데스크톱에 고정한 창은 번호 없이 지금 데스크톱 */
    pub fn of(&self, hwnd: HWND) -> (Option<usize>, bool) {
        let Some(m) = &self.manager else {
            return (None, true);
        };
        let here = unsafe { m.IsWindowOnCurrentVirtualDesktop(hwnd) }
            .map(|b| b.as_bool())
            .unwrap_or(true);
        let n = unsafe { m.GetWindowDesktopId(hwnd) }
            .ok()
            .filter(|g| *g != GUID::zeroed())
            .and_then(|g| self.order.iter().position(|o| *o == g))
            .map(|i| i + 1);
        (n, here)
    }

    /** 데스크톱 목록. current는 지금 데스크톱 번호 (지금 데스크톱의 창에서 안다) */
    pub fn list(&self, current: Option<usize>) -> Value {
        if self.order.is_empty() {
            return json!([{ "n": 1, "name": "데스크톱 1", "current": true }]);
        }
        let list: Vec<Value> = self
            .order
            .iter()
            .enumerate()
            .map(|(i, g)| {
                let n = i + 1;
                json!({
                    "n": n,
                    "name": name(g).unwrap_or_else(|| format!("데스크톱 {n}")),
                    "current": current == Some(n),
                })
            })
            .collect();
        Value::Array(list)
    }

    /** 데스크톱 n으로 옮겨 간다 (지금 번호를 알아야 한다) */
    pub fn go(&self, current: Option<usize>, n: usize) -> DeskResult {
        let count = self.order.len().max(1);
        if n == 0 || n > count {
            return Err(DeskError::new(
                "not_found",
                format!("{n}번 데스크톱이 없어요 (1~{count})"),
            ));
        }
        let Some(now) = current else {
            return Err(DeskError::new(
                "not_found",
                "지금 데스크톱을 모르겠어요 (창이 하나도 없어요)",
            ));
        };
        let key = if n > now {
            "ctrl+win+right"
        } else {
            "ctrl+win+left"
        };
        for _ in 0..now.abs_diff(n) {
            input::keys(key)?;
            std::thread::sleep(std::time::Duration::from_millis(STEP_MS));
        }
        Ok(json!({ "desktop": n }))
    }
}

/** 옆 데스크톱으로 한 칸 (dir: left · right) */
pub(super) fn step(dir: &str) -> DeskResult {
    let key = match dir {
        "left" => "ctrl+win+left",
        "right" => "ctrl+win+right",
        _ => return Err(DeskError::new("not_found", "dir은 left · right예요")),
    };
    input::keys(key)?;
    std::thread::sleep(std::time::Duration::from_millis(STEP_MS));
    Ok(json!({}))
}

/** VirtualDesktopIDs: 16바이트 GUID가 차례로 붙은 값 */
fn ids() -> Vec<GUID> {
    let raw = value(KEY, "VirtualDesktopIDs", RRF_RT_REG_BINARY).unwrap_or_default();
    raw.as_chunks::<16>()
        .0
        .iter()
        .map(|b| {
            GUID::from_values(
                u32::from_le_bytes([b[0], b[1], b[2], b[3]]),
                u16::from_le_bytes([b[4], b[5]]),
                u16::from_le_bytes([b[6], b[7]]),
                [b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]],
            )
        })
        .collect()
}

/** 사람이 붙인 데스크톱 이름 (없으면 None) */
fn name(g: &GUID) -> Option<String> {
    let raw = value(&format!(r"{KEY}\Desktops\{{{g:?}}}"), "Name", RRF_RT_REG_SZ)?;
    let units: Vec<u16> = raw
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| u16::from_le_bytes(*c))
        .take_while(|&u| u != 0)
        .collect();
    let text = String::from_utf16_lossy(&units);
    (!text.trim().is_empty()).then(|| crate::proto::cut(text.trim(), 60))
}

fn value(key: &str, name: &str, kind: REG_ROUTINE_FLAGS) -> Option<Vec<u8>> {
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    let mut size = 0u32;
    unsafe {
        if RegGetValueW(
            HKEY_CURRENT_USER,
            &key,
            &name,
            kind,
            None,
            None,
            Some(&mut size),
        )
        .is_err()
            || size == 0
            || size > 64 * 1024
        {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        RegGetValueW(
            HKEY_CURRENT_USER,
            &key,
            &name,
            kind,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut size),
        )
        .ok()
        .ok()?;
        buf.truncate(size as usize);
        Some(buf)
    }
}
