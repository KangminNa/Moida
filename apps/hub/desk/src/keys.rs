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
}
