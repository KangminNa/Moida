// 설치된 앱 (H4e, docs/허브.md 8k장): 시작 메뉴의 바로 가기(.lnk)에서 이름과 실행 파일을 읽는다.
// core의 앱 이름은 실행 파일 이름이라(open{app}) 바로 가기마다 가리키는 .exe를 풀어 함께 준다.
// 스토어 앱은 바로 가기가 없어 앱 폴더(shell:AppsFolder)에서 찾고, 실행 파일은 꾸러미의 선언서에서 읽는다 (V3a, store.rs):
// 실행 파일 이름을 알아야 core가 막는 앱인지 본다

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use windows::core::{Interface, HSTRING};
use windows::Win32::System::Com::{
    CoCreateInstance, IPersistFile, CLSCTX_INPROC_SERVER, STGM_READ,
};
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

/** 띄울 수 있는 앱 하나: (보이는 이름, 앱 이름 = 실행 파일 이름 소문자, .lnk 경로나 shell: 주소) */
pub(super) struct Shortcut {
    pub name: String,
    pub app: String,
    pub path: PathBuf,
}

const DEPTH: usize = 3;
const MAX: usize = 600;
/** 앱이 아닌 바로 가기 (제거 · 설명서 · 도움말) */
const NOT_APPS: [&str; 6] = ["uninstall", "제거", "readme", "help", "도움말", "website"];

pub(super) fn shortcuts() -> Vec<Shortcut> {
    let mut files = Vec::new();
    for var in ["ProgramData", "APPDATA"] {
        if let Ok(root) = std::env::var(var) {
            walk(
                &Path::new(&root).join(r"Microsoft\Windows\Start Menu\Programs"),
                0,
                &mut files,
            );
        }
    }
    let link: Option<IShellLinkW> =
        unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER) }.ok();
    let links = files.into_iter().filter_map(|path| {
        let name = path.file_stem()?.to_string_lossy().to_string();
        let lower = name.to_lowercase();
        if NOT_APPS.iter().any(|n| lower.contains(n)) {
            return None;
        }
        let app = target(link.as_ref()?, &path)?;
        Some(Shortcut { name, app, path })
    });
    let mut out: Vec<Shortcut> = links.chain(super::store::apps()).collect();
    out.sort_by_key(|s| s.name.to_lowercase());
    let mut seen = HashSet::new();
    out.retain(|s| seen.insert(s.app.clone()));
    out
}

/** 이름이나 앱 이름에 q가 든 것 (q가 비면 모두, 200개까지) */
pub(super) fn list(q: &str) -> Value {
    let q = q.trim().to_lowercase();
    let items: Vec<Value> = shortcuts()
        .into_iter()
        .filter(|s| q.is_empty() || s.name.to_lowercase().contains(&q) || s.app.contains(&q))
        .take(200)
        .map(|s| json!({ "name": crate::proto::cut(&s.name, 80), "app": s.app }))
        .collect();
    Value::Array(items)
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        if out.len() >= MAX {
            return;
        }
        let path = e.path();
        if path.is_dir() && depth < DEPTH {
            walk(&path, depth + 1, out);
        } else if path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("lnk"))
        {
            out.push(path);
        }
    }
}

/** 바로 가기가 가리키는 .exe의 이름 (소문자, .exe 뺌). .exe가 아니면 None */
fn target(link: &IShellLinkW, lnk: &Path) -> Option<String> {
    let mut buf = [0u16; 1024];
    unsafe {
        let file: IPersistFile = link.cast().ok()?;
        file.Load(&HSTRING::from(lnk.as_os_str()), STGM_READ).ok()?;
        link.GetPath(&mut buf, std::ptr::null_mut(), 0).ok()?;
    }
    let end = buf.iter().position(|&u| u == 0).unwrap_or(buf.len());
    let path = String::from_utf16_lossy(&buf[..end]);
    let file = path.rsplit(['\\', '/']).next()?.to_lowercase();
    file.strip_suffix(".exe")
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}
