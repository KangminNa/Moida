// Moida 허브의 데스크톱 손가락 (H4, docs/허브.md 8j장).
// 허브 core가 옆 프로세스로 띄우고 표준 입출력으로 JSON 한 줄씩 묻고 답한다.
// 판단(권한 · 범위 · 막는 앱 · 확인 · 대상 찾기)은 core가 한다. 여기서는 받은 대로 OS에 손가락만 댄다:
// 창 목록 · 접근성 나무 · 누르기 · 키 · 글 · 창 캡처 · 커서 위치.
// Windows(UI Automation, H4a) · macOS(손쉬운 사용 · CGEvent, H4b). 다른 OS는 모든 동작에 no_hand로 답한다

// keys · picture · glide · tabs는 Windows · macOS 손가락이 쓴다 (다른 OS에서는 시험만)
#![cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]

mod glide;
mod keys;
mod picture;
mod proto;
mod tabs;

#[cfg(target_os = "macos")]
mod mac;
#[cfg(not(any(windows, target_os = "macos")))]
mod other;
#[cfg(windows)]
mod win;

use std::io::{BufRead, Write};

use proto::{Desk, Request};

fn main() {
    #[cfg(windows)]
    let mut desk: Box<dyn Desk> = Box::new(win::WinDesk::open());
    #[cfg(target_os = "macos")]
    let mut desk: Box<dyn Desk> = Box::new(mac::MacDesk::open());
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut desk: Box<dyn Desk> = Box::new(other::NoDesk);

    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match Request::parse(&line) {
            Ok(req) => proto::reply(&req.id, desk.handle(&req.op, &req.args)),
            Err(error) => proto::reply("", Err(error)),
        };
        if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}
