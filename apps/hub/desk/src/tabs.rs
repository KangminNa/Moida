// 브라우저 탭 고르기의 셈 (V3a 2026-12-22, docs/허브.md 5q장). OS마다 탭 막대를 읽는 일은 win/tabs.rs · mac/tabs.rs.
// 탭의 이름은 저절로 바뀐다(알림 수 · 소리 표시 · 메모리 사용량). 번호와 이름을 함께 받아 같은 탭인지 다시 본다

use serde_json::{json, Value};

use crate::proto::{self, DeskError};

/** 한 창에서 읽는 탭 수 */
pub const MAX: usize = 100;
/** 탭 막대를 찾느라 보는 요소 수 */
pub const SEEN: usize = 1500;
/** 이름이 바뀌었을 때 같은 탭으로 보는 앞머리의 길이 */
const HEAD: usize = 12;

/** 브라우저가 탭 이름 뒤에 붙이는 말 (여기부터 뒤를 뺀다) */
const EXTRAS: [&str; 4] = [
    " - Memory usage",
    " - High memory usage",
    " - 메모리 사용량",
    " - 높은 메모리 사용량",
];
/** 시크릿 창의 이름 끝에 붙는 말 (소문자) */
const PRIVATE: [&str; 6] = [
    "incognito",
    "inprivate",
    "private browsing",
    "시크릿",
    "사생활 보호",
    "개인정보 보호 브라우징",
];

pub struct Tab {
    pub title: String,
    pub active: bool,
}

/** 창 이름의 끝을 보고 시크릿 창인지 안다 (브라우저 이름 뒤에 붙는다) */
pub fn private(window: &str) -> bool {
    let chars: Vec<char> = window.chars().collect();
    let tail: String = chars[chars.len().saturating_sub(48)..].iter().collect();
    let tail = tail.to_lowercase();
    PRIVATE.iter().any(|p| tail.contains(p))
}

/** 이름에서 브라우저가 붙인 말을 뺀다 */
pub fn clean(name: &str) -> String {
    let end = EXTRAS
        .iter()
        .filter_map(|x| name.find(x))
        .min()
        .unwrap_or(name.len());
    name[..end].trim().to_owned()
}

/** 앞의 알림 수 "(3) "를 뺀다 */
fn bare(title: &str) -> &str {
    let t = title.trim();
    match t.strip_prefix('(').and_then(|r| r.split_once(')')) {
        Some((n, rest)) if !n.is_empty() && n.chars().all(|c| c.is_ascii_digit() || c == '+') => {
            rest.trim_start()
        }
        _ => t,
    }
}

/** 이름이 조금 바뀐 같은 탭인가 */
fn alike(now: &str, asked: &str) -> bool {
    let (now, asked) = (bare(now), bare(asked.trim_end_matches('…')));
    if now == asked {
        return true;
    }
    let same = now
        .chars()
        .zip(asked.chars())
        .take_while(|(a, b)| a == b)
        .count();
    same >= HEAD && (same == now.chars().count() || same == asked.chars().count())
}

/** n번(1부터)이 그 이름이면 그것, 아니면(탭을 옮겼다) 이름이 똑같은 것이 하나일 때만 그것. 돌려주는 것은 0부터 */
pub fn pick(tabs: &[Tab], n: usize, title: &str) -> Option<usize> {
    if n >= 1 && tabs.get(n - 1).is_some_and(|t| alike(&t.title, title)) {
        return Some(n - 1);
    }
    let mut same = tabs
        .iter()
        .enumerate()
        .filter(|(_, t)| bare(&t.title) == bare(title))
        .map(|(i, _)| i);
    match (same.next(), same.next()) {
        (Some(i), None) => Some(i),
        _ => None,
    }
}

/** 고르지 못한 까닭 */
pub fn moved() -> DeskError {
    DeskError::new("stale_target", "그사이 탭이 바뀌었어요. 목록을 다시 보세요")
}

pub fn none() -> DeskError {
    DeskError::new("not_found", "이 창의 탭을 읽지 못했어요")
}

pub fn list(tabs: &[Tab]) -> Value {
    let tabs: Vec<Value> = tabs
        .iter()
        .enumerate()
        .map(|(i, t)| json!({ "n": i + 1, "title": proto::cut(&t.title, 120), "active": t.active }))
        .collect();
    json!({ "tabs": tabs })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tabs(titles: &[&str]) -> Vec<Tab> {
        titles
            .iter()
            .map(|t| Tab {
                title: (*t).to_owned(),
                active: false,
            })
            .collect()
    }

    #[test]
    fn picks_the_same_tab() {
        let all = tabs(&["(4) 받은편지함 - Gmail", "문서", "문서", "일정"]);
        assert_eq!(pick(&all, 1, "(3) 받은편지함 - Gmail"), Some(0));
        assert_eq!(pick(&all, 3, "문서"), Some(2));
        // 옮긴 탭: 이름이 하나뿐일 때만
        assert_eq!(pick(&all, 1, "일정"), Some(3));
        assert_eq!(pick(&all, 1, "문서"), None);
        assert_eq!(pick(&all, 2, "없는 탭"), None);
        assert_eq!(pick(&all, 0, "일정"), Some(3));
    }

    #[test]
    fn short_heads_are_not_the_same() {
        let all = tabs(&[
            "문서 삭제",
            "아주 길게 적은 같은 이름의 문서 - 소리 재생 중",
        ]);
        assert_eq!(pick(&all, 1, "문서"), None);
        assert_eq!(pick(&all, 2, "아주 길게 적은 같은 이름의 문서"), Some(1));
        assert_eq!(pick(&all, 2, "아주 길게 적은 같은 이름의 문…"), Some(1));
    }

    #[test]
    fn cleans_and_knows_private() {
        assert_eq!(clean("메일 - 메모리 사용량 - 120MB"), "메일");
        assert_eq!(clean("Mail - High memory usage - 1 GB"), "Mail");
        assert!(private("새 탭 - Chrome (시크릿 모드)"));
        assert!(private("News - Google Chrome (Incognito)"));
        assert!(!private("회의록 - Google Chrome"));
    }
}
