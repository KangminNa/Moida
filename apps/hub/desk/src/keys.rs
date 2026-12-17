// 키 조합 "ctrl+shift+s" 읽기. core가 같은 모양을 먼저 거르고(위험한 키는 확인 창), 여기서는 OS 키로 바꿀 수 있는지만 본다

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Modifier {
    Ctrl,
    Shift,
    Alt,
    Win,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Key {
    Char(char),
    Named(Named),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Named {
    Enter,
    Tab,
    Escape,
    Backspace,
    Delete,
    Space,
    Up,
    Down,
    Left,
    Right,
    Home,
    End,
    PageUp,
    PageDown,
    F(u8),
}

#[derive(Debug, PartialEq, Eq)]
pub struct Combo {
    pub modifiers: Vec<Modifier>,
    pub key: Key,
}

impl Combo {
    /** 읽지 못하면 None */
    pub fn parse(text: &str) -> Option<Combo> {
        let parts: Vec<String> = text.split('+').map(|p| p.trim().to_lowercase()).collect();
        if parts.is_empty() || parts.len() > 4 || parts.iter().any(String::is_empty) {
            return None;
        }
        let (last, mods) = parts.split_last()?;
        let mut modifiers = Vec::new();
        for m in mods {
            let m = match m.as_str() {
                "ctrl" | "control" => Modifier::Ctrl,
                "shift" => Modifier::Shift,
                "alt" | "option" => Modifier::Alt,
                "win" | "cmd" | "meta" | "super" => Modifier::Win,
                _ => return None,
            };
            if modifiers.contains(&m) {
                return None;
            }
            modifiers.push(m);
        }
        Some(Combo {
            modifiers,
            key: Self::key(last)?,
        })
    }

    fn key(name: &str) -> Option<Key> {
        let mut chars = name.chars();
        if let (Some(c), None) = (chars.next(), chars.next()) {
            return c.is_ascii_graphic().then_some(Key::Char(c));
        }
        let named = match name {
            "enter" | "return" => Named::Enter,
            "tab" => Named::Tab,
            "esc" | "escape" => Named::Escape,
            "backspace" => Named::Backspace,
            "delete" | "del" => Named::Delete,
            "space" => Named::Space,
            "up" => Named::Up,
            "down" => Named::Down,
            "left" => Named::Left,
            "right" => Named::Right,
            "home" => Named::Home,
            "end" => Named::End,
            "pageup" => Named::PageUp,
            "pagedown" => Named::PageDown,
            f if f.starts_with('f') => {
                let n: u8 = f[1..].parse().ok()?;
                if !(1..=12).contains(&n) {
                    return None;
                }
                Named::F(n)
            }
            _ => return None,
        };
        Some(Key::Named(named))
    }
}

/** macOS의 Return 키 코드 */
#[cfg(any(target_os = "macos", test))]
pub const MAC_RETURN: u16 = 36;

/** macOS 키 코드 (ANSI 자판의 자리. 한글 두벌식도 같은 자리를 쓴다). Shift가 필요하면 true.
 * 글자는 표의 자리가 키 코드다. AZERTY 같은 다른 배열은 UCKeyTranslate가 필요하다 (미룸) */
#[cfg(any(target_os = "macos", test))]
pub fn mac_code(key: Key) -> Option<(u16, bool)> {
    const PLAIN: &str = "asdfhgzxcv\0bqweryt123465=97-80]ou[ip\0lj'k;\\,/nm.\0\0`";
    const SHIFTED: &str =
        "\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0!@#$^%+(&_*)}\0\0{\0\0\0\0\0\"\0:|<?\0\0>\0\0~";
    let named = match key {
        Key::Char(c) => {
            let lower = c.to_ascii_lowercase();
            if let Some(i) = PLAIN.chars().position(|p| p == lower && p != '\0') {
                return Some((i as u16, false));
            }
            return SHIFTED
                .chars()
                .position(|p| p == c && p != '\0')
                .map(|i| (i as u16, true));
        }
        Key::Named(n) => n,
    };
    let code = match named {
        Named::Enter => MAC_RETURN,
        Named::Tab => 48,
        Named::Space => 49,
        Named::Backspace => 51,
        Named::Escape => 53,
        Named::Delete => 117,
        Named::Home => 115,
        Named::End => 119,
        Named::PageUp => 116,
        Named::PageDown => 121,
        Named::Left => 123,
        Named::Right => 124,
        Named::Down => 125,
        Named::Up => 126,
        Named::F(n) => [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111][usize::from(n) - 1],
    };
    Some((code, false))
}

/** 굴릴 양(px, 아래로 +) → 휠 칸 수(위로 +, ±30까지). 100px에 한 칸이고, 작게 굴려도 한 칸은 굴린다 */
#[cfg(any(windows, test))]
pub fn notches(dy: i64) -> i32 {
    let n = (-(dy as f64) / 100.0).round() as i64;
    let n = if n == 0 { -dy.signum() } else { n };
    n.clamp(-30, 30) as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_combos() {
        assert_eq!(
            Combo::parse("Ctrl+Shift+S"),
            Some(Combo {
                modifiers: vec![Modifier::Ctrl, Modifier::Shift],
                key: Key::Char('s')
            })
        );
        assert_eq!(Combo::parse("enter").unwrap().key, Key::Named(Named::Enter));
        assert_eq!(Combo::parse("alt+f4").unwrap().key, Key::Named(Named::F(4)));
        assert_eq!(
            Combo::parse("cmd+,").unwrap().modifiers,
            vec![Modifier::Win]
        );
    }

    #[test]
    fn refuses_unknown() {
        for bad in [
            "",
            "ctrl+",
            "hyper+a",
            "ctrl+ctrl+a",
            "f13",
            "a+b",
            "ctrl+shift+alt+win+a",
            "가",
        ] {
            assert_eq!(Combo::parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn maps_mac_keys() {
        let c = |c| mac_code(Key::Char(c));
        assert_eq!(c('a'), Some((0, false)));
        assert_eq!(c('S'), Some((1, false)));
        assert_eq!(c('1'), Some((18, false)));
        assert_eq!(c('5'), Some((23, false)));
        assert_eq!(c('o'), Some((31, false)));
        assert_eq!(c('l'), Some((37, false)));
        assert_eq!(c(','), Some((43, false)));
        assert_eq!(c('`'), Some((50, false)));
        assert_eq!(c('!'), Some((18, true)));
        assert_eq!(c('{'), Some((33, true)));
        assert_eq!(c('"'), Some((39, true)));
        assert_eq!(c('?'), Some((44, true)));
        assert_eq!(c('>'), Some((47, true)));
        assert_eq!(c('~'), Some((50, true)));
        assert_eq!(mac_code(Key::Named(Named::F(12))), Some((111, false)));
    }

    #[test]
    fn small_scroll_still_moves_one_notch() {
        assert_eq!(notches(600), -6);
        assert_eq!(notches(-250), 3);
        assert_eq!(notches(40), -1);
        assert_eq!(notches(-1), 1);
        assert_eq!(notches(0), 0);
        assert_eq!(notches(99_999), -30);
    }
}
