# 앱 QA: 기능 목록 `qa/features.json`

앱 코드 일이 끝나면 러너가 AI 없이 앱 QA를 한다 (docs/스토어.md 16장). 결과는 그 버전에 남아 관리자가 앱 관리 › QA에서 본다.

1. **바뀐 파일**: 앞 버전과 견주어 추가 · 바뀜 · 삭제를 센다. `app.zip`으로 낸 일에서 zip에 없는 파일은 사라진다: 일부러 지우는 파일이 아니면 **떨어진다** ("사라지는 파일: …").
2. **기능 목록**: 표(`tables`)나 함수(`functions`)를 선언한 앱은 `qa/features.json`이 꼭 있어야 한다.
3. **데이터 길**: 화면 코드가 쓰는 표 · 함수를 선언 · 기능 목록과 맞춘다.
4. **동작**: 러너의 브라우저로 기능마다 순서대로 눌러 본다. 데이터는 서버와 같은 규칙을 따르는 메모리 데이터이고, 테스트 회원 A · B와 방문자가 있다. 앱 함수는 함수 칸과 같은 코드(`run.js` · `sdk.js`)로 돈다.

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
      "steps": [
        { "click": "#pay" },
        { "expectRow": { "table": "points", "op": "insert", "via": "fn:spend" } },
        { "expect": "남은 포인트" }
      ]
    }
  ],
  "removed": []
}
```

| 칸 | 뜻 |
|---|---|
| `id` | 소문자 · 숫자 · `-` · `_` (40자), 겹치지 않게. 30개까지 |
| `who` | 처음 사람: `member`(회원 A로 로그인) · `visitor`(방문자) · `admin`(누르지 않음, 콘솔의 일) |
| `path` | 앱 안의 주소 (`""`은 첫 화면) |
| `click` · `fill` | CSS 선택자(`#id` · `.class`)나 보이는 글자. `fill`은 `value`를 넣는다 |
| `as` | 사람 바꾸기: `A` · `B` · `visitor` (화면을 다시 연다) |
| `expect` | 화면에 이 글자가 보인다 |
| `expectRow` | 이 기능 안에서 그 표에 그 쓰기(`insert` · `update` · `delete`)가 **그 길로** 됐다. `via`는 `direct`(화면의 `moida.from`) · `fn:<함수>`(앱 함수) |
| `expectDenied` | 이 기능 안에서 거절된 쓰기 · 호출이 있었다 (막혀야 하는 것이 막혔다) |
| `removed` | 일부러 지우는 파일 이름 (적지 않은 파일이 사라지면 떨어진다) |

## 꼭 덮을 것

- 선언한 **모든 표와 함수**를 기능 하나 이상이 `expectRow`로 덮는다 (관리자 전용 표는 앱 함수의 쓰기로).
- 보호된 표(쓰기 `owner` · `admin`, 읽기 `owner` · `admin`)마다 **거절 하나**: 남의 줄 고치기 · 방문자 쓰기 · 회원이 관리자 표에 쓰기 같은 것을 `expectDenied`로.
- 화면이 관리자 전용 표(`write: admin`)에 바로 쓰면 오류다: 앱 함수(`"call": "member", "as": "app"`)로 쓴다.
- 기능의 단계는 실제 화면의 선택자 · 글자로 적는다. 화면을 바꾸면 기능 목록도 함께 고친다.

`qa/`는 방문자에게 나가지 않는다 (`design.md` · `functions/`와 같다). 러너에 브라우저나 Deno가 없으면 그 기능은 "확인 못 함"으로 남고 통과로 치지 않는다.
