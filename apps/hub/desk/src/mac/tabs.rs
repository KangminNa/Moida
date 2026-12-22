// 브라우저 창의 탭 (V3a, docs/허브.md 5q장): 탭 막대(AXTabGroup)의 탭을 읽고 고른다.
// 웹 페이지 안에도 탭 모양이 있으므로 웹 영역(AXWebArea) 아래로는 들어가지 않는다

use std::collections::VecDeque;

use core_foundation::base::CFType;
use serde_json::json;

use super::ax::{attr, invoke_quiet, trusted, window_of, Ax};
use super::press::click;
use super::{ffi, Win};
use crate::proto::{DeskError, DeskResult};
use crate::tabs::{self, Tab};

/** 탭 막대 아래에서 탭을 찾는 깊이 (탭 그룹이 한 겹 더 있다) */
const STRIP_DEPTH: usize = 6;
/** 고른 뒤 바뀌었는지 다시 보기까지 (ms) */
const SETTLE_MS: u64 = 120;

impl Ax {
    /** 탭 목록. 시크릿 창이면 목록 없이 private만 */
    pub fn tabs(&self, w: &Win) -> DeskResult {
        trusted()?;
        if self.private(w) {
            return Ok(json!({ "tabs": [], "private": true }));
        }
        let all: Vec<Tab> = strip(w)?.into_iter().map(|(t, _)| t).collect();
        if all.is_empty() {
            return Err(tabs::none());
        }
        Ok(tabs::list(&all))
    }

    /** n번 탭을 고른다. 이름이 다르면 고르지 않는다. quiet면 마우스를 쓰지 않는다 */
    pub fn tab(&self, w: &Win, n: usize, title: &str, quiet: bool) -> DeskResult {
        trusted()?;
        if self.private(w) {
            return Err(tabs::none());
        }
        let (all, els): (Vec<Tab>, Vec<CFType>) = strip(w)?.into_iter().unzip();
        let i = tabs::pick(&all, n, title).ok_or_else(tabs::moved)?;
        let el = &els[i];
        let mut out = json!({ "title": all[i].title });
        if all[i].active {
            return Ok(out);
        }
        let on = || {
            std::thread::sleep(std::time::Duration::from_millis(SETTLE_MS));
            active(el)
        };
        let pressed = invoke_quiet(el);
        if on() {
            return Ok(out);
        }
        if quiet {
            return Err(pressed.err().unwrap_or_else(super::ax::needs_front));
        }
        if let Some(cursor) = click(el)?.get("cursor") {
            out["cursor"] = cursor.clone();
        }
        if on() {
            return Ok(out);
        }
        Err(tabs::none())
    }

    /** 시크릿 창의 표시는 접근성 이름에만 있는 브라우저도 있어 둘 다 본다 */
    fn private(&self, w: &Win) -> bool {
        tabs::private(&w.title) || self.title(w).is_some_and(|t| tabs::private(&t))
    }
}

/** 첫 탭 막대의 탭들 (너비 우선) */
fn strip(w: &Win) -> Result<Vec<(Tab, CFType)>, DeskError> {
    let window = window_of(w)
        .ok_or_else(|| DeskError::new("not_found", "창의 접근성 나무를 열지 못했어요"))?;
    let mut queue = VecDeque::from([window]);
    let mut seen = 0;
    while let Some(el) = queue.pop_front() {
        let role = word(&el, "AXRole");
        if role == "AXWebArea" {
            continue;
        }
        let kids = children(&el);
        // Safari는 탭 막대가 AXTabGroup이 아니다 (AXTabGroup에는 웹 페이지가 있다): 탭 단추를 바로 가진 것도 본다
        if role == "AXTabGroup" || kids.iter().any(tab_button) {
            let mut out = Vec::new();
            items(&el, 0, &mut out);
            if !out.is_empty() {
                return Ok(out);
            }
        }
        for child in kids {
            seen += 1;
            if seen > tabs::SEEN {
                return Ok(Vec::new());
            }
            queue.push_back(child);
        }
    }
    Ok(Vec::new())
}

fn items(el: &CFType, depth: usize, out: &mut Vec<(Tab, CFType)>) {
    for child in children(el) {
        if out.len() >= tabs::MAX {
            return;
        }
        let role = word(&child, "AXRole");
        if role == "AXRadioButton" || tab_button(&child) {
            let title = ["AXTitle", "AXDescription"]
                .iter()
                .map(|n| word(&child, n))
                .find(|t| !t.is_empty())
                .unwrap_or_default();
            let tab = Tab {
                title: tabs::clean(&title),
                active: active(&child),
            };
            out.push((tab, child));
        } else if depth < STRIP_DEPTH && role != "AXWebArea" {
            items(&child, depth + 1, out);
        }
    }
}

fn tab_button(el: &CFType) -> bool {
    word(el, "AXSubrole") == "AXTabButton"
}

/** 고른 탭인가: 탭의 값이 1이거나 AXSelected */
fn active(el: &CFType) -> bool {
    ["AXValue", "AXSelected"].iter().any(|n| {
        attr(el, n)
            .ok()
            .flatten()
            .and_then(|v| ffi::flag(&v))
            .unwrap_or(false)
    })
}

fn word(el: &CFType, name: &str) -> String {
    attr(el, name)
        .ok()
        .flatten()
        .and_then(|v| ffi::text(&v))
        .unwrap_or_default()
}

fn children(el: &CFType) -> Vec<CFType> {
    attr(el, "AXChildren")
        .ok()
        .flatten()
        .map(|v| ffi::items(&v))
        .unwrap_or_default()
}
