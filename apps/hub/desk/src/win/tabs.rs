// 브라우저 창의 탭 (V3a, docs/허브.md 5q장): 탭 막대(Tab)의 탭(TabItem)을 읽고 고른다.
// 웹 페이지 안에도 탭 모양이 있으므로 문서(Document) 아래로는 들어가지 않는다

use std::collections::VecDeque;

use serde_json::json;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Accessibility::*;

use super::post;
use super::press::{center, needs_front};
use super::uia::{fail, pattern, Uia};
use super::window;
use crate::proto::DeskResult;
use crate::tabs::{self, Tab};

/** 탭 막대 아래에서 탭을 찾는 깊이 (탭 그룹이 한 겹 더 있다) */
const STRIP_DEPTH: usize = 6;
/** 고른 뒤 바뀌었는지 다시 보기까지 (ms) */
const SETTLE_MS: u64 = 120;

impl Uia {
    /** 탭 목록. 시크릿 창이면 목록 없이 private만 */
    pub fn tabs(&self, hwnd: HWND) -> DeskResult {
        if self.private(hwnd) {
            return Ok(json!({ "tabs": [], "private": true }));
        }
        let found = self.strip(hwnd)?;
        let all: Vec<Tab> = found.into_iter().map(|(t, _)| t).collect();
        if all.is_empty() {
            return Err(tabs::none());
        }
        Ok(tabs::list(&all))
    }

    /** n번 탭을 고른다. 이름이 다르면 고르지 않는다. quiet면 그 창에만 누르기를 보낸다 */
    pub fn tab(&self, hwnd: HWND, n: usize, title: &str, quiet: bool) -> DeskResult {
        if self.private(hwnd) {
            return Err(tabs::none());
        }
        let (all, els): (Vec<Tab>, Vec<_>) = self.strip(hwnd)?.into_iter().unzip();
        let i = tabs::pick(&all, n, title).ok_or_else(tabs::moved)?;
        let el = &els[i];
        let on = || unsafe {
            std::thread::sleep(std::time::Duration::from_millis(SETTLE_MS));
            pattern::<IUIAutomationSelectionItemPattern>(el, UIA_SelectionItemPatternId)
                .and_then(|p| p.CurrentIsSelected().map_err(fail))
                .is_ok_and(|b| b.as_bool())
        };
        let mut out = json!({ "title": all[i].title });
        if all[i].active {
            return Ok(out);
        }
        unsafe {
            if quiet {
                post::click(hwnd, center(el)?)?;
                return if on() { Ok(out) } else { Err(needs_front()) };
            }
            if let Ok(p) =
                pattern::<IUIAutomationSelectionItemPattern>(el, UIA_SelectionItemPatternId)
            {
                let _ = p.Select();
            }
            if on() {
                return Ok(out);
            }
            if let Some(cursor) = super::press::click(el)?.get("cursor") {
                out["cursor"] = cursor.clone();
            }
        }
        if on() {
            return Ok(out);
        }
        Err(tabs::none())
    }

    /** 시크릿 창의 표시는 접근성 이름에만 있는 브라우저도 있어 둘 다 본다 */
    fn private(&self, hwnd: HWND) -> bool {
        let name = unsafe {
            self.auto
                .ElementFromHandle(hwnd)
                .and_then(|el| el.CurrentName())
        };
        tabs::private(&window::title(hwnd)) || name.is_ok_and(|n| tabs::private(&n.to_string()))
    }

    /** 첫 탭 막대의 탭들 (너비 우선) */
    fn strip(
        &self,
        hwnd: HWND,
    ) -> Result<Vec<(Tab, IUIAutomationElement)>, crate::proto::DeskError> {
        let root =
            unsafe { self.auto.ElementFromHandleBuildCache(hwnd, &self.cache) }.map_err(fail)?;
        let mut queue = VecDeque::from([root]);
        let mut seen = 0;
        while let Some(el) = queue.pop_front() {
            let kind = unsafe { el.CachedControlType() }.unwrap_or_default();
            if kind == UIA_TabControlTypeId {
                let mut out = Vec::new();
                self.items(&el, 0, &mut out);
                if !out.is_empty() {
                    return Ok(out);
                }
            }
            if kind == UIA_DocumentControlTypeId {
                continue;
            }
            for child in self.children(&el) {
                seen += 1;
                if seen > tabs::SEEN {
                    return Ok(Vec::new());
                }
                queue.push_back(child);
            }
        }
        Ok(Vec::new())
    }

    fn items(
        &self,
        el: &IUIAutomationElement,
        depth: usize,
        out: &mut Vec<(Tab, IUIAutomationElement)>,
    ) {
        for child in self.children(el) {
            if out.len() >= tabs::MAX {
                return;
            }
            let kind = unsafe { child.CachedControlType() }.unwrap_or_default();
            if kind == UIA_TabItemControlTypeId {
                let title = unsafe { child.CachedName() }
                    .map(|n| tabs::clean(&n.to_string()))
                    .unwrap_or_default();
                let active = unsafe {
                    child
                        .GetCachedPatternAs::<IUIAutomationSelectionItemPattern>(
                            UIA_SelectionItemPatternId,
                        )
                        .and_then(|p| p.CachedIsSelected())
                }
                .is_ok_and(|b| b.as_bool());
                out.push((Tab { title, active }, child));
            } else if depth < STRIP_DEPTH && kind != UIA_DocumentControlTypeId {
                self.items(&child, depth + 1, out);
            }
        }
    }

    /** 바로 아래 요소들 (캐시와 함께 한 번에) */
    fn children(&self, el: &IUIAutomationElement) -> Vec<IUIAutomationElement> {
        unsafe {
            let Ok(any) = self.auto.CreateTrueCondition() else {
                return Vec::new();
            };
            let Ok(list) = el.FindAllBuildCache(TreeScope_Children, &any, &self.cache) else {
                return Vec::new();
            };
            (0..list.Length().unwrap_or(0))
                .filter_map(|i| list.GetElement(i).ok())
                .collect()
        }
    }
}
