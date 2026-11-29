# 앱 QA: 기능 목록 `qa/features.json`

앱 코드 일이 끝나면 러너가 AI 없이 앱 QA를 한다 (docs/스토어.md 16장). 결과는 그 버전에 남아 관리자가 앱 관리 › QA에서 본다.

1. **바뀐 파일**: 앞 버전과 견주어 추가 · 바뀜 · 삭제를 센다. `app.zip`으로 낸 일에서 zip에 없는 파일은 사라진다: 일부러 지우는 파일이 아니면 **떨어진다** ("사라지는 파일: …").
2. **기능 목록**: 표(`tables`)나 함수(`functions`)를 선언한 앱은 `qa/features.json`이 꼭 있어야 한다.
3. **데이터 길**: 화면 코드가 쓰는 표 · 함수를 선언 · 기능 목록과 맞춘다.
4. **동작**: 러너의 브라우저로 기능마다 순서대로 눌러 본다. 데이터는 서버와 같은 규칙을 따르는 메모리 데이터이고, 테스트 회원 A · B와 방문자가 있다. 앱 함수는 함수 칸과 같은 코드(`run.js` · `sdk.js`)로 돈다.
   - **관리자**: 앱 화면에는 관리자 로그인이 없다. 관리자의 일은 콘솔에서 하는 그대로 `admin` 순서로 적는다 (앱 관리 › 데이터의 넣기 · 지우기, 함수의 시험 호출). 콘솔에 없는 일(관리자가 줄 고치기, 화면에서 관리자로 누르기)은 QA도 통과시키지 않는다.
   - **화면 밖 계기**: 스케줄 · 웹훅 함수는 `run` 순서로 부른다. 표 이벤트(`on`) 함수는 회원이 화면에서 쓰면 저절로 돈다 (함수 · 관리자의 쓰기는 이벤트를 남기지 않는다).
   - **바깥 연동**: QA는 바깥으로 나가지 않는다. 함수의 `fetch`는 `outbound`에 적은 https 호스트만 기능의 `responses`(테스트용 응답, 없으면 200 `{}`)로 받고, 적지 않은 호스트는 실제처럼 막힌다. `moida.module`은 `modules`에 적은 플러그인만 테스트용 응답, 화면의 `moida.map` · `moida.plugin`은 빈 답이다. 부품 `<moida-place-list>` · `<moida-map>`은 진짜와 같은 클래스 · 알림으로 목록(src · table)과 칩 · 거르기 · 고르기를 그리고 지도만 그리지 않는다 (목록의 단추 · 칩을 누르는 기능은 그대로 적는다). 지도 대신 핀을 단추로 두므로 핀으로 고르기도 적는다: `{ "click": "[aria-label='지도 핀: <장소 이름>']" }`. 핀은 진짜와 같은 규칙으로 꽂힌다 (좌표가 있으면 핀, 주소만 있으면 찾아서 핀, 둘 다 없으면 없음). 위치를 찾지 못하는 경우는 기능의 `responses.map.missing`에 장소 이름을 적어 재현한다: 그러면 진짜처럼 "n곳은 위치를 찾지 못해 목록에만 있어요"가 보인다. 비밀값은 `qa-test-<이름>`이다. 이렇게 대신한 것은 결과에 "테스트용 응답으로 확인"과 **배포 뒤 확인할 것**(실제 응답 · 키 · 발송 · 지도 표시)으로 남는다: 떨어진 것이 아니라 답에 사실로 적을 목록이다.

떨어지면 무엇이 틀렸는지(기능 · 까닭 · 화면 그림 `.moida/qa/qa-<id>.png`) 받아 한 번 더 고친다. 그래도 떨어지면 새 버전이 되지 않는다.

## 모양

```json
{
  "features": [
    {
      "id": "write-review",
      "name": "리뷰 쓰기",
      "who": "member",
      "path": "",
      "steps": [
        { "fill": "#body", "value": "좋은 곳" },
        { "click": "#send" },
        { "expect": "좋은 곳" },
        { "expectRow": { "table": "reviews", "op": "insert", "via": "direct" } }
      ]
    },
    {
      "id": "others-review",
      "name": "남의 리뷰 고치기",
      "who": "member",
      "path": "",
      "steps": [
        { "fill": "#body", "value": "A의 리뷰" },
        { "click": "#send" },
        { "as": "B" },
        { "click": "#edit" },
        { "expectDenied": true }
      ]
    },
    {
      "id": "pay",
      "name": "포인트 차감",
      "who": "member",
      "path": "",
      "responses": {
        "outbound": { "api.tosspayments.com": { "status": 200, "body": { "status": "DONE" } } },
        "modules": { "email.subscribe": { "ok": true } }
      },
      "steps": [
        { "click": "#pay" },
        { "expectRow": { "table": "points", "op": "insert", "via": "fn:spend" } },
        { "expect": "남은 포인트" }
      ]
    },
    {
      "id": "notice",
      "name": "관리자가 공지 올리기",
      "who": "admin",
      "path": "",
      "steps": [
        { "admin": "insert", "table": "notices", "values": { "title": "점검 안내" } },
        { "expectRow": { "table": "notices", "op": "insert", "via": "admin" } },
        { "as": "visitor" },
        { "expect": "점검 안내" }
      ]
    },
    {
      "id": "nightly",
      "name": "밤마다 정리",
      "who": "visitor",
      "path": "",
      "steps": [
        { "run": "nightly", "trigger": "schedule" },
        { "expectRow": { "table": "notices", "op": "delete", "via": "fn:nightly" } }
      ]
    }
  ],
  "removed": []
}
```

| 칸 | 뜻 |
|---|---|
| `id` | 소문자 · 숫자 · `-` · `_` (40자), 겹치지 않게. 30개까지 |
| `who` | 처음 사람: `member`(회원 A로 로그인) · `visitor`(방문자) · `admin`(관리자: `admin` 순서로 일하고, 화면은 `as`로 사람을 바꾼 뒤에만 누른다) |
| `path` | 앱 안의 주소 (`""`은 첫 화면) |
| `click` · `fill` | CSS 선택자(`#id` · `.class`)나 보이는 글자. `fill`은 `value`를 넣는다 |
| `as` | 사람 바꾸기: `A` · `B` · `visitor` (화면을 다시 연다) |
| `expect` | 화면에 이 글자가 보인다 |
| `expectRow` | 이 기능 안에서 그 표에 그 쓰기(`insert` · `update` · `delete`)가 **그 길로** 됐다. `via`는 `direct`(화면의 `moida.from`) · `admin`(콘솔의 넣기 · 지우기) · `fn:<함수>`(앱 함수, 계기와 상관없이) |
| `admin` | 관리자의 콘솔 일: `{ "admin": "insert", "table", "values" }`(owner 없이 넣기) · `{ "admin": "delete", "table", "where" }`(값이 맞는 첫 줄, 누가 쓴 줄이든) · `{ "admin": "call", "fn", "input"? }`(시험 호출: 어느 함수든 앱으로, `moida.trigger.kind`는 `admin`) |
| `run` | 화면 밖 계기로 함수 부르기: `{ "run": "<함수>", "trigger": "schedule" \| "webhook", "input"? }` (그 계기를 선언한 함수만, 앱으로) |
| `responses` | 기능의 테스트용 응답: `outbound`는 `{ "<호스트>": { "status", "body" } }`, `modules`는 `{ "<플러그인>.<동작>": <답> }`, `map`은 `{ "missing": ["<위치를 찾지 못할 장소 이름>"] }` |
| `expectDenied` | 이 기능 안에서 거절된 쓰기 · 호출이 있었다 (막혀야 하는 것이 막혔다) |
| `removed` | 일부러 지우는 파일 이름 (적지 않은 파일이 사라지면 떨어진다) |

## 꼭 덮을 것

- 선언한 **모든 표와 함수**를 기능 하나 이상이 `expectRow`로 덮는다 (관리자 전용 표는 앱 함수 · `admin` 넣기로, 스케줄 · 웹훅 함수는 `run`으로).
- 보호된 표(쓰기 `owner` · `admin`, 읽기 `owner` · `admin`)마다 **거절 하나**: 남의 줄 고치기 · 방문자 쓰기 · 회원이 관리자 표에 쓰기 같은 것을 `expectDenied`로.
- 화면이 관리자 전용 표(`write: admin`)에 바로 쓰면 오류다: 앱 함수(`"call": "member", "as": "app"`)로 쓴다.
- 기능의 단계는 실제 화면의 선택자 · 글자로 적는다. 화면을 바꾸면 기능 목록도 함께 고친다.

`qa/`는 방문자에게 나가지 않는다 (`design.md` · `functions/`와 같다). 러너에 브라우저나 Deno가 없으면 그 기능은 "확인 못 함"으로 남고 통과로 치지 않는다. 관리자 일 · 계기 · 바깥 연동은 위처럼 돌려 보므로 "확인 못 함"의 까닭이 아니다.
