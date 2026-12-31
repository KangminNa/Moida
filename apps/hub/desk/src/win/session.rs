// 이 로그인의 상태 (docs/허브.md 8r장): 화면이 잠겼나, 일하는 동안 잠들지 않기

use windows::core::PWSTR;
use windows::Win32::System::Power::{SetThreadExecutionState, ES_SYSTEM_REQUIRED};
use windows::Win32::System::RemoteDesktop::{
    WTSFreeMemory, WTSQuerySessionInformationW, WTSSessionInfoEx, WTSINFOEXW, WTS_CURRENT_SESSION,
    WTS_SESSIONSTATE_LOCK,
};

/** 화면이 잠겨 있는가. 알 수 없으면 아니라고 본다 */
pub fn locked() -> bool {
    let mut buffer = PWSTR::null();
    let mut bytes = 0u32;
    unsafe {
        let asked = WTSQuerySessionInformationW(
            None,
            WTS_CURRENT_SESSION,
            WTSSessionInfoEx,
            &mut buffer,
            &mut bytes,
        );
        if asked.is_err() || buffer.is_null() {
            return false;
        }
        let whole = bytes as usize >= std::mem::size_of::<WTSINFOEXW>();
        let locked = whole && {
            let info = std::ptr::read_unaligned(buffer.0 as *const WTSINFOEXW);
            info.Level == 1
                && info.Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_LOCK as i32
        };
        WTSFreeMemory(buffer.0 as _);
        locked
    }
}

/** 저절로 잠드는 시계를 처음으로 돌린다. 켜 두는 것이 아니라서 되돌릴 것이 없다. 화면은 꺼질 수 있다 */
pub fn awake() {
    unsafe {
        SetThreadExecutionState(ES_SYSTEM_REQUIRED);
    }
}
