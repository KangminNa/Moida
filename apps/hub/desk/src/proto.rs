// core와의 약속: 한 줄에 JSON 하나.
//   core → { id, op, args }
//   desk → { id, ok: true, data } | { id, ok: false, code, message }
// code는 허브의 공통 실패 code(hands.ts의 HandFailCode)에서 고른다

use serde_json::{json, Value};

/** 한 줄의 한도 (core가 보내는 글 · 대상) */
const MAX_LINE: usize = 64 * 1024;

pub struct Request {
    pub id: String,
    pub op: String,
    pub args: Value,
}

#[derive(Debug)]
pub struct DeskError {
    pub code: &'static str,
    pub message: String,
    /** 요소 하나가 아니라 그 앱이 뒤에서 되지 않는다 (배경 창 모드). core가 기억한다 */
    pub whole: bool,
}

impl DeskError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            whole: false,
        }
    }

    /** 그 앱의 어느 자리든 되지 않는다 */
    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    pub fn whole(mut self) -> Self {
        self.whole = true;
        self
    }
}

pub type DeskResult = Result<Value, DeskError>;

pub trait Desk {
    fn handle(&mut self, op: &str, args: &Value) -> DeskResult;
}

impl Request {
    pub fn parse(line: &str) -> Result<Self, DeskError> {
        if line.len() > MAX_LINE {
            return Err(DeskError::new("too_large", "한 줄이 너무 길어요"));
        }
        let value: Value =
            serde_json::from_str(line).map_err(|_| DeskError::new("error", "JSON이 아니에요"))?;
        let id = value
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        let op = value
            .get("op")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned();
        if id.is_empty() || id.len() > 64 || op.is_empty() {
            return Err(DeskError::new("error", "id · op가 없어요"));
        }
        let args = value.get("args").cloned().unwrap_or_else(|| json!({}));
        Ok(Self { id, op, args })
    }
}

pub fn reply(id: &str, result: DeskResult) -> String {
    match result {
        Ok(data) => json!({ "id": id, "ok": true, "data": data }).to_string(),
        Err(e) => {
            let mut out = json!({ "id": id, "ok": false, "code": e.code, "message": e.message });
            if e.whole {
                out["whole"] = json!(true);
            }
            out.to_string()
        }
    }
}

/** 글자 칸 (없으면 not_found) */
pub fn text<'a>(args: &'a Value, key: &str) -> Result<&'a str, DeskError> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| DeskError::new("not_found", format!("{key}가 없어요")))
}

/** 수 칸 (없으면 기본값) */
pub fn number(args: &Value, key: &str, default: i64) -> i64 {
    args.get(key).and_then(Value::as_i64).unwrap_or(default)
}

/** 웹 주소인가: http · https로 시작하고 빈칸 · 따옴표 · 제어 문자가 없는 2000자 이하 (H4f) */
pub fn web_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://"))
        && url.len() <= 2000
        && !url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '"' || c == '\'')
}

/** Chromium으로 만든 브라우저인가 (macOS의 앱 이름, 소문자) */
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn chromium(app: &str) -> bool {
    [
        "google chrome",
        "google chrome beta",
        "google chrome canary",
        "google chrome dev",
        "chromium",
        "microsoft edge",
        "brave browser",
        "vivaldi",
        "opera",
        "arc",
        "whale",
        "naver whale",
    ]
    .contains(&app)
}

/** 칸 url (없으면 None, 웹 주소가 아니면 out_of_scope). 앱을 띄우며 넘기는 인자다 */
pub fn url_arg(args: &Value) -> Result<Option<&str>, DeskError> {
    match args.get("url").and_then(Value::as_str) {
        None => Ok(None),
        Some(u) if web_url(u) => Ok(Some(u)),
        Some(_) => Err(DeskError::new("out_of_scope", "http · https 주소만 열어요")),
    }
}

/** 글자를 n자(char)까지 */
pub fn cut(text: &str, n: usize) -> String {
    if text.chars().count() <= n {
        return text.to_owned();
    }
    text.chars().take(n).collect::<String>() + "…"
}

/** 꾸러미 선언서(AppxManifest.xml)에서 그 앱(Application Id)의 실행 파일 이름 (소문자, .exe 뺌). 없으면 None (V3a) */
#[cfg_attr(not(windows), allow(dead_code))]
pub fn exe_of_manifest(xml: &str, id: &str) -> Option<String> {
    let value = |tag: &str, name: &str| {
        let at = tag.find(&format!(" {name}=\""))? + name.len() + 3;
        tag[at..].split('"').next().map(str::to_owned)
    };
    // 줄바꿈 · 탭으로 나눈 칸도 빈칸 하나로
    let flat = xml.split_whitespace().collect::<Vec<_>>().join(" ");
    let tag = flat
        .split("<Application ")
        .skip(1)
        .filter_map(|rest| rest.split('>').next())
        .map(|tag| format!(" {tag}"))
        .find(|tag| value(tag, "Id").as_deref() == Some(id))?;
    let path = value(&tag, "Executable")?.to_lowercase();
    let file = path.rsplit(['\\', '/']).next()?;
    file.strip_suffix(".exe")
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_replies() {
        let req = Request::parse(r#"{"id":"1","op":"tree","args":{"window":"7"}}"#).unwrap();
        assert_eq!(req.op, "tree");
        assert_eq!(text(&req.args, "window").unwrap(), "7");
        assert_eq!(number(&req.args, "max", 400), 400);
        let ok = reply("1", Ok(json!({"a":1})));
        assert_eq!(ok, r#"{"data":{"a":1},"id":"1","ok":true}"#);
        let err = reply("1", Err(DeskError::new("not_found", "없음")));
        assert!(err.contains(r#""code":"not_found""#));
        assert!(!err.contains("whole"));
        let all = reply("1", Err(DeskError::new("needs_front", "뒤").whole()));
        assert!(all.contains(r#""whole":true"#));
    }

    #[test]
    fn refuses_bad_lines() {
        assert!(Request::parse("not json").is_err());
        assert!(Request::parse(r#"{"op":"tree"}"#).is_err());
        assert!(Request::parse(&"x".repeat(MAX_LINE + 1)).is_err());
    }

    #[test]
    fn takes_only_web_urls() {
        assert!(web_url("https://login.ecount.com/a?b=1"));
        assert!(!web_url("file:///etc/passwd"));
        assert!(!web_url("https://a.com --x"));
        assert!(!web_url("javascript:alert(1)"));
        assert!(url_arg(&json!({})).unwrap().is_none());
        assert!(url_arg(&json!({"url": "chrome://settings"})).is_err());
    }

    #[test]
    fn knows_chromium_browsers() {
        assert!(chromium("google chrome"));
        assert!(!chromium("safari"));
        assert!(!chromium("textedit"));
    }

    #[test]
    fn cuts_by_chars() {
        assert_eq!(cut("가나다라", 2), "가나…");
        assert_eq!(cut("ab", 2), "ab");
    }

    #[test]
    fn reads_the_exe_of_a_store_app() {
        let xml = "<Applications>\n<Application Id=\"Other\" Executable=\"other.exe\"/>\n<Application\n  Id=\"App\"\n  Executable=\"bin\\WindowsTerminal.exe\" EntryPoint=\"x\">";
        assert_eq!(
            exe_of_manifest(xml, "App").as_deref(),
            Some("windowsterminal")
        );
        assert_eq!(exe_of_manifest(xml, "Other").as_deref(), Some("other"));
        assert_eq!(exe_of_manifest(xml, "None"), None);
        assert_eq!(
            exe_of_manifest("<Application Id=\"App\" StartPage=\"https://x\">", "App"),
            None
        );
    }
}
