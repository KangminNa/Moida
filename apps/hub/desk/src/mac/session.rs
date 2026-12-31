// 이 로그인의 상태 (docs/허브.md 8r장): 화면이 잠겼나, 일하는 동안 잠들지 않기

use std::process::{Command, Stdio};

use core_foundation::base::TCFType;
use core_foundation::string::CFString;
use core_foundation_sys::dictionary::{CFDictionaryGetValue, CFDictionaryRef};

use super::ffi;

/** caffeinate를 두는 시간 (초). core가 15초마다 다시 부른다 */
const AWAKE_S: &str = "40";

/** 화면이 잠겨 있는가. 풀려 있으면 그 칸이 아예 없다 */
pub fn locked() -> bool {
    unsafe {
        let Some(session) = ffi::take(ffi::CGSessionCopyCurrentDictionary() as _) else {
            return false;
        };
        let key = CFString::from_static_string("CGSSessionScreenIsLocked");
        ffi::borrow(CFDictionaryGetValue(
            session.as_CFTypeRef() as CFDictionaryRef,
            key.as_CFTypeRef(),
        ))
        .and_then(|v| ffi::flag(&v))
        .unwrap_or(false)
    }
}

/** 잠깐 저절로 잠들지 않게 한다. 스스로 끝나서 되돌릴 것이 없다. 화면은 꺼질 수 있다 */
pub fn awake() {
    let run = Command::new("/usr/bin/caffeinate")
        .args(["-i", "-t", AWAKE_S])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    if let Ok(mut child) = run {
        std::thread::spawn(move || child.wait());
    }
}
