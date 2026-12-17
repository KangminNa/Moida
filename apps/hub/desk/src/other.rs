// Windows가 아닌 OS: 데스크톱 손이 아직 없다 (macOS는 H4b, Linux는 두지 않는다).
// 앱 묶음은 모든 OS에 같은 이름의 보조 프로그램을 싣기 때문에 빈 손가락으로 있다

use serde_json::{json, Value};

use crate::proto::{Desk, DeskError, DeskResult};

pub struct NoDesk;

impl Desk for NoDesk {
    fn handle(&mut self, op: &str, _args: &Value) -> DeskResult {
        if op == "perm" {
            return Ok(json!({ "supported": false }));
        }
        Err(DeskError::new(
            "no_hand",
            "이 OS에는 데스크톱 손이 아직 없어요",
        ))
    }
}
