# 앱 함수 (앱의 서버 코드)

화면(브라우저)만으로 못 하는 일을 앱 묶음의 `functions/`에 적는다: 포인트 · 결제 확인 · 바깥 API(키가 필요한 것) · 정해진 때의 정리 · 웹훅 받기 · 속도 제한.
함수는 서버 본체가 아니라 함수 칸에서 호출마다 Deno 프로세스 하나로 돈다 (원칙 11). 화면에서 할 수 있는 읽기 · 쓰기(회원 자기 줄)는 함수 없이 `moida.from`으로 한다.

## 선언 (`moida.json`)

```json
{
  "tables": { "points": { "columns": { "member": "text", "amount": "int", "reason": "text" }, "read": "member", "write": "admin" } },
  "functions": {
    "grant":   { "call": "member", "as": "app" },
    "nightly": { "call": false, "schedule": { "daily": "03:10", "time_zone": "Asia/Seoul" } },
    "react":   { "call": false, "on": ["requests.insert"] },
    "toss":    { "call": false, "webhook": true }
  },
  "outbound": ["api.tosspayments.com"],
  "secrets": ["TOSS_SECRET_KEY"]
}
```

- `call`: 화면에서 누가 부르나. `visitor` · `member`(기본) · `admin`(콘솔의 시험 호출만) · `false`(화면에서 안 부름). 낮은 사람이 부르면 404
- `as: "app"`: 회원이 불러도 **앱 권한**으로 돈다 (관리자 전용 표에 쓸 수 있다). `call: "member"`에만 적는다 (방문자 · false에 적으면 올릴 때 422)
- `schedule`: `{ "every_minutes": 5~1440 }` 또는 `{ "daily": "HH:MM", "time_zone": "Asia/Seoul" }`. 밀린 회차는 한 번만
- `on`: `"<표>.insert"` · `"<표>.update"` (선언한 표만, 10개). 회원의 넣기 · 고치기에서만 난다 (함수 · 관리자의 쓰기는 이벤트를 남기지 않는다)
- `webhook: true`: `POST <사이트>/api/fn-hooks/<앱 id>/<이름>`으로 받는다. 본문은 바이트 그대로(256KB)
- `outbound`: 함수가 `fetch`로 나갈 정확한 호스트 (와일드카드 · IP · 포트 없음, 20개). 없으면 바깥으로 못 나간다
- `secrets`: 비밀의 **이름만** (대문자 · 숫자 · `_`). 값은 관리자가 콘솔(앱 관리 › 함수)에서 넣는다. 코드 · 묶음에 키를 적지 않는다
- 한도: 함수 20개, `functions/` 아래 파일 합 1MB. 함수마다 `functions/<이름>.ts`(또는 `.js`)가 있어야 버전이 된다 (아니면 422)

## 파일

`functions/<이름>.ts`가 그 함수. 공통 코드는 `functions/lib/…`에 두고 **상대 경로로만** 불러온다 (`import { won } from './lib/money.ts'`). npm · 원격 import · 파일 읽기 · 환경 변수는 막혀 있다. `functions/` 아래 파일은 방문자에게 나가지 않는다.

```ts
import { moida } from 'moida';

export default async (input: { postId: string }) => {
  const me = moida.member;                       // 화면에서 회원이 불렀으면 { id }, 아니면 null
  if (!me) throw new Error('로그인이 필요해요');
  await moida.from('points').insert({ member: me.id, amount: 10, reason: `open:${input.postId}` });
  return { ok: true };                           // 화면의 moida.fn이 받는 값 (1MB까지)
};
```

## 함수 안의 `moida`

| 이름 | 하는 일 |
|---|---|
| `moida.trigger` | 왜 불렸나: `{ kind: 'call' \| 'schedule' \| 'event' \| 'webhook' \| 'admin' }` (event면 `table` · `op` · `id`, schedule이면 `at`) |
| `moida.member` | 화면에서 회원이 불렀으면 `{ id }`(서버가 확인한 회원), 아니면 null. `as: "app"`이어도 들어 있다 |
| `moida.secret('이름')` | 선언한 비밀의 값 (넣지 않았으면 Error) |
| `moida.from('표')` | 화면의 `moida.from`과 같다: `select()` · `.eq/.neq/.gt/.gte/.lt/.lte(칸, 값)` · `.order(칸, 'asc'\|'desc')` · `.limit(n)` · `.offset(n)` · `.mine()` → `{ rows, more }`, `insert({…})` · `update(id, {…})` · `delete(id)` |
| `moida.log(…)` | 호출 기록(콘솔 › 함수 › 최근 호출)에 남는 로그 4KB. `console.log`도 같다. 비밀값은 가려진다 |
| `moida.module('플러그인').동작(값)` | `moida.json`의 `modules`에 적은 모듈의 방문자 동작 (화면의 `moida.<모듈>`과 같은 동작, 부른 앱으로). 예: `moida.module('email').subscribe({ address, agree: true })` · `moida.module('map').geocode({ address })`. 적지 않았거나 꺼진 플러그인 · 관리 동작은 404. 회원 한 사람 알림 메일: `moida.module('email').notify({ member_id: moida.member.id, subject, body })` → `{ queued, reason }` (관리자가 앱 관리 › 모듈에서 켠 앱 · 알림 메일 받기를 켠 회원만, 하루 5개 · 10분 묶음, 제목 80자 · 본문 2000자. 주소는 받지 않는다. 광고 · 홍보는 보내지 않는다) |
| 앱 소식 메일 | 이 앱의 구독자 + "이 앱 소식 받기"를 켠 회원에게 보내는 소식 (예: 매일 아침 새 글 요약, 스케줄 함수에서). `moida.module('email').audience()` → `{ subscribers, members, total }` (수만). `moida.module('email').broadcast({ request_id, subject, body, posts? })` → `{ send_id, status: 'ready', recipients }`: 보내지 않고 남긴다. 관리자가 콘솔 일 › 메일 구독에서 보내기를 눌러야 나간다. `request_id`는 하루에 하나(예: 오늘 날짜)로 써서 다시 불려도 한 통. 받는 사람 0명 · 앱의 하루 한도(기본 1통)를 넘으면 422. `posts`(글 id)를 적으면 글이 모두 공개된 뒤에 나간다. 주소는 받지 않는다 |
| `fetch(…)` | `outbound`에 적은 호스트의 https만 |

권한: 회원이 화면에서 부르면 **그 회원으로** 돈다 (화면과 같은 표 규칙 · 자기 줄). `as: "app"` · 스케줄 · 이벤트 · 웹훅 · 콘솔 시험 호출은 **앱 자신으로** 돈다: 그 앱이 선언한 표를 읽고 쓰고(관리자 전용 표 포함) owner는 비어 있다. 그래서 누구의 줄인지는 칸(`member` 등)에 직접 적고, 앱 권한 함수는 `moida.member`로 부른 사람을 꼭 확인한다.

한도: 한 번에 10초(넘으면 timeout), 메모리 128MB, 결과 1MB.

## 화면에서 부르기

```js
try {
  const out = await moida.fn('grant', { postId });   // 함수가 돌려준 값
} catch (e) {
  showError(e.message);                               // 실패면 Error, e.code는 error · timeout · oom · refused
}
```

화면 호출은 그 앱의 연결을 확인한 도메인에서만 된다 (회원 로그인과 같은 길). 없는 함수 · 낮은 사람의 호출은 404.

## 본보기

- **포인트 장부**: `points` 표는 `write: "admin"`(회원이 직접 못 씀). 지급 · 차감은 `call: "member", as: "app"` 함수가 `moida.member`를 확인하고, 조건(이미 받았나 · 잔액)을 `moida.from('points').select().eq('member', me.id)`로 본 뒤 넣는다. 화면은 `read: "member"`로 자기 장부를 읽는다
- **속도 제한**: 관리자 전용 표 `hits`(`member` · `window`(분 단위 시각 글자) · `count`)에 `as: "app"` 함수가 `member`+`window`로 찾아 세고, 한도를 넘으면 `{ ok: false }`를 돌려준다
- **앱 권한 없이 (비동기)**: 회원이 쓸 수 있는 `requests` 표에 요청 줄을 넣고, `on: ["requests.insert"]` 함수(앱 권한)가 그 줄의 `owner`를 확인해 관리자 전용 표에 쓴다. 결과는 회원이 자기 줄(`requests`의 상태 칸)로 읽는다
- **웹훅 서명**: `webhook: true` 함수가 `moida.secret('…')`로 보낸 쪽의 서명을 확인한 뒤에만 쓴다

## 확인

- 콘솔 앱 관리 › 함수 › **시험 호출**: 도메인을 잇기 전에도 관리자가 부를 수 있다 (앱 자신으로, `moida.member`는 null). 결과 · 로그는 최근 호출에 남는다
- 공개 앱은 새 버전을 공개해야(승인) 그 버전의 함수가 돈다
- 함수가 쓰는 표를 닫기(`write: "admin"`) 전에, 그 표에 쓰던 화면 코드를 함수 호출로 바꾼 버전을 함께 낸다
