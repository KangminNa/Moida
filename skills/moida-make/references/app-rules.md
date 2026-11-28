# 앱 코드 규칙

모든 앱(브랜딩 사이트 · 매거진 · 커뮤니티 · 지도 앱 …)의 모양은 자유롭고, 만드는 법은 하나다. 이 장이 그 규칙이고, 검사는
[`scripts/app-check.cjs`](../scripts/app-check.cjs) 한 파일이다. 서버(올릴 때) · 러너(만들기 일 끝에) · `moida app check`(내 컴퓨터) ·
일하는 AI가 같은 검사를 쓴다 (docs/스토어.md 15장).

- **오류**(꼭 지킬 것): 하나라도 있으면 서버가 버전을 만들지 않는다 (422와 어긋난 곳 목록). 러너는 AI에게 한 번 더 맡긴다.
- **경고**(권장): 올라가지만 검사 결과에 남는다. 이미 만든 앱이 깨지지 않게 디자인 · 접근성은 경고다.

일하는 중에 직접 돌린다: `node <스킬 폴더>/scripts/app-check.cjs <폴더>` (오류가 있으면 종료 코드 1, `--json`이면 한 줄 JSON).

## 폴더

```
moida.json        선언서 (회원 · 권한 · 테마 · 표 · hosts · modules). references/app-code.md
design.md         이 앱의 디자인 문서 (references/design-research.md). 방문자에게 내보내지 않는다
index.html        첫 화면 (꼭)
tokens.css        색 · 글꼴 · 간격 · 모서리의 토큰 (:root의 --이름). 화면 CSS는 var(--이름)만
assets/           JS · CSS · 그림 · 글꼴
functions/        앱 함수 자리 (서버에서 도는 코드, 앱 함수 장에서 정한다)
```

빌드하는 앱(Vite)은 `src/`에 쓰고 `dist/`를 올린다: `moida app new <이름> --vite`가 만든 모양 그대로. `moida.json` · `design.md`는
폴더 맨 위에 두고 빌드가 `dist/`로 복사한다.

## 꼭 지킬 것 (오류)

| 규칙 | 내용 |
|---|---|
| `entry` | `index.html`이 있다 |
| `limits` · `name` | 파일 500개 · 합쳐 20MB · HTML 하나 1MB · 경로는 여섯 마디 · 300자 · 숨김 파일 없음 |
| `manifest` | `moida.json`은 JSON 객체 |
| `relative` | 주소는 상대 주소 (`assets/app.js` · `./about/`). `/`로 시작하는 주소(`src` · `href` · `action` · CSS `url()` · `fetch('/…')`)는 앱 밖을 가리켜 깨진다 |
| `base` | `<base href>`를 직접 넣지 않는다 (웹이 넣는다) |
| `server-api` | 데이터는 `moida.js`로만 (`moida.data` · `moida.from` · 모듈). 서버 주소(`/api/…`)를 직접 부르지 않는다 |
| `host` · `https` | 바깥 스크립트 · 스타일 · `import`는 `moida.json`의 `hosts`에 적은 https 호스트만 (CSP와 같은 목록). 되도록 묶음에 넣는다 |
| `tracker` | 추적 · 광고 코드(태그 매니저 · 애널리틱스 · 픽셀 · 히트맵)는 넣지 않는다. `hosts`에 적어도 막힌다 |
| `vite-base` · `build` | Vite는 `base: './'`, 올리기 전에 `dist/`가 있다 |

## 권장 (경고)

| 규칙 | 내용 |
|---|---|
| `tokens` · `raw-color` | 토큰 파일 하나(`tokens.css`, 빌드 앱은 `src/tokens.css`)의 `:root`에만 값을 두고, 화면 CSS는 `var(--이름)`만. 토큰 밖의 색은 경고 |
| `viewport` | 화면마다 `<meta name="viewport" content="width=device-width, initial-scale=1">` (폰 폭 먼저) |
| `alt` | 그림마다 `alt` (꾸밈 그림은 `alt=""`) |
| `design-doc` | `design.md`가 있다 |
| `image-size` | 그림 하나 1MB 아래 (WebP · 알맞은 크기로) |

## 도구

- 프레임워크는 자유다 (손으로 쓴 HTML · Preact · React · Svelte · Vue …). 빌드는 **Vite 하나**로 하고 `base: './'`.
- 패키지를 받을 수 없는 곳(샌드박스)에서는 빌드 없이 손으로 쓴 HTML · CSS · JS(모듈)로 만든다.
- 앱의 기능(지도 · 메일 구독 …)은 모듈로 붙인다: `moida.json`의 `modules`에 적은 것만 `moida.<이름>`으로 생긴다 (references/app-code.md "모듈").

## 고치는 순서

1. 디자인 조사 → `design.md` (references/design-research.md)
2. 이 규칙대로 만든다 (토큰 → 화면)
3. `app-check.cjs`로 검사해 오류를 모두 고친다. 경고는 고치거나 답에 까닭을 적는다
4. 화면을 찍어 참고 화면 · `design.md`와 비교한다
