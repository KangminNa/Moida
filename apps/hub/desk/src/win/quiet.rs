// 배경 창 모드의 누르기 · 글 넣기 · 굴리기 · 키 (docs/허브.md 5i-2장). 보내는 길은 post.rs

use serde_json::json;
use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GA_ROOT};

use super::press::{center, needs_front, scrolled};
use super::uia::{fail, pattern, Uia};
use super::{input, post, window};
use crate::keys::Combo;
use crate::proto::{DeskError, DeskResult};

/** 요소에서 창까지 거슬러 올라가는 층의 한도 */
const PARENTS: usize = 60;

impl Uia {
    /** 요소가 있는 맨 위 창. 창의 나무에는 그 앱이 위에 띄운 묻는 창도 들어 있다: 그 안의 요소면 그 묻는 창이다 */
    unsafe fn owner(&self, el: &IUIAutomationElement, p: POINT) -> Result<HWND, DeskError> {
        let owner = self
            .window
            .ok_or_else(|| DeskError::new("stale_target", "나무를 먼저 읽어 주세요"))?;
        let top = post::top(p);
        if top == owner || window::pid_of(top) != window::pid_of(owner) {
            return Ok(owner);
        }
        let walker = self.auto.RawViewWalker().map_err(fail)?;
        let mut at = el.clone();
        for _ in 0..PARENTS {
            let own = at.CurrentNativeWindowHandle().unwrap_or_default();
            if !own.0.is_null() {
                let root = GetAncestor(own, GA_ROOT);
                return Ok(if root == top { top } else { owner });
            }
            let Ok(up) = walker.GetParentElement(&at) else {
                break;
            };
            at = up;
        }
        Ok(owner)
    }

    /** 요소 가운데를 그 창에만 누른다 */
    pub(super) unsafe fn quiet_press(&mut self, el: &IUIAutomationElement) -> DeskResult {
        let p = center(el)?;
        self.typed = Some(post::click(self.owner(el, p)?, p)?);
        Ok(json!({}))
    }

    /** 글 칸의 내용을 바꾼다: Win32 글 칸은 고른 뒤 바로, 나머지는 칸을 누르고 모두 고른 뒤 친다 */
    pub(super) unsafe fn quiet_fill(
        &mut self,
        el: &IUIAutomationElement,
        value: &str,
    ) -> Result<(), DeskError> {
        let own = el.CurrentNativeWindowHandle().unwrap_or_default();
        let p = center(el)?;
        if post::is_edit_window(own) {
            // 칸을 고르지 않고 글만 바꾸면 이어지는 Enter가 방금 누른 단추로 간다. 고르지 못했으면 키를 보내지 않는다
            let to = self.owner(el, p).and_then(|w| post::focus(w, own, p));
            self.typed = to.ok().map(|()| own);
            return post::replace(own, value);
        }
        // 그 자리를 비밀 칸이 덮고 있으면 치지 않는다 (원칙 8)
        if self.at(p).is_some_and(|(_, secure)| secure) {
            return Err(DeskError::new(
                "secure",
                "비밀 칸이에요. 그 컴퓨터에서 사람이 넣어야 해요",
            ));
        }
        let to = post::click(self.owner(el, p)?, p)?;
        self.typed = Some(to);
        std::thread::sleep(std::time::Duration::from_millis(80));
        let before = pattern::<IUIAutomationValuePattern>(el, UIA_ValuePatternId)
            .and_then(|p| p.CurrentValue().map_err(fail))
            .map(|v| v.to_string())
            .unwrap_or_default();
        if !before.is_empty() {
            let all = pattern::<IUIAutomationTextPattern>(el, UIA_TextPatternId)?;
            all.DocumentRange()
                .and_then(|r| r.Select())
                .map_err(|_| needs_front())?;
            std::thread::sleep(std::time::Duration::from_millis(80));
            if value.is_empty() {
                return post::key(to, input::vk("backspace")?);
            }
        }
        post::text(to, value)
    }

    pub(super) unsafe fn quiet_scroll(&mut self, el: &IUIAutomationElement, dy: i64) -> DeskResult {
        if scrolled(el, dy)? {
            return Ok(json!({}));
        }
        let p = center(el)?;
        post::wheel(self.owner(el, p)?, p, dy)
    }

    /** 방금 누르거나 글을 넣은 칸에 키 하나. 조합 키는 그 창에만 보낼 수 없다 */
    pub(super) fn quiet_keys(&mut self, hwnd: HWND, keys: &str) -> DeskResult {
        let combo = Combo::parse(keys)
            .ok_or_else(|| DeskError::new("not_found", format!("모르는 키예요: {keys}")))?;
        let to = self
            .typed
            .filter(|_| self.window == Some(hwnd) && combo.modifiers.is_empty())
            .ok_or_else(needs_front)?;
        if !post::inside(hwnd, to) {
            return Err(needs_front());
        }
        unsafe { post::key(to, input::vk(keys)?)? };
        Ok(json!({}))
    }
}
