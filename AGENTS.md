# Moida 작업 규칙

내 서버 하나에서 도는 Personal AI OS. Moda 에이전트가 디자인(Penpot) · 코드 · 영상(ffmpeg) 팀을 굴려 프로젝트를 만든다.
배경·범위·단계·결정은 [docs/기획서.md](docs/기획서.md),
DB는 [docs/테이블설계.md](docs/테이블설계.md), 서버 코드 구조는 [docs/객체설계.md](docs/객체설계.md), API는 [docs/API설계.md](docs/API설계.md).
진행 중인 리팩토링과 남은 일은 [docs/리팩토링계획.md](docs/리팩토링계획.md) (13장이 지금 상태).
**Moida 2 리팩토링 중 (2026-12-02):** 설계 원본은 [docs/운영.md](docs/운영.md)다. 이 문서와 다르면 운영.md가 앞서고, 바뀌는 원칙 문구는 그 단계에서 고친다.

## 지금 단계

단계 계획(기획서 10장) 1~7단계와 그 뒤의 2차 · Moida 2~4를 만들었다. 단계마다의 기록은 [docs/지나온단계.md](docs/지나온단계.md)에 있다. 지금 모양 (2026-12-09):

- **대화가 첫 화면이다.** 콘솔에서 Moda 에이전트와 대화하고, 일이 디자인 · 코드 · 영상으로 이어지면 "프로젝트로 열기"로 프로젝트가 된다(2026-12-09, Moda는 `project_offer`로 묻는다). 프로젝트에서는 Moda가 열두 역할 에이전트(`task/agent-roles.json`)에게 디자인(Penpot) · 코드(GitHub PR) · 브라우저 작업(workshop의 작업)을 맡긴다. 사람은 결과를 승인만 한다.
- 대화의 결과는 검토 루프(기계 검사 → 검토 점수 → Moda 판단, 기본 3회차)를 거친다. 사람에게는 마지막 회차의 답 · 결과물만 보인다.
- 보관함(스크랩 · 결과물), 스케줄 · 알림, 작업 기억, 디자인 작업의 Penpot 사람 칸(함께 하는 사람은 Penpot 자체 계정, 2026-12-09), 바깥 연결(`/api/ext/v1/runs`), 백업 zip이 있다.
- 그만두고 코드를 지운 것: 스토어 · 앱 플랫폼 · 앱 함수 · 커뮤니티 · `/pages`(2026-12-05), 검색 · 뉴스레터 · 발행(2026-12-06), 팀 · 목표 나무 · 목표 실행(2026-11-21 ~ 28). 남아 있던 표 · 스키마(app · community · search, 회원 · 발행 표)는 2026-12-09에 지웠다(`20261209200000_drop_retired`). 세션 모으기 · wiki · 그래프 · 세션 정리 · 실행 기록(스키마 vault)도 2026-12-09에 지웠다(`20261209210000_drop_vault`): 에이전트는 대화 기록 · 계획 · 진행 장부 · 작업 기억으로 일을 잇는다. 8단계(연동 · SNS)는 하지 않는다.
- 남은 확인은 실제 환경(진짜 AI · GitHub · Penpot MCP · 칸 이미지 빌드 · 폰 푸시)과 배포 서버다.
- 새 단계는 늘 인터페이스를 먼저 승인받고 만든다. 끝나면 [docs/지나온단계.md](docs/지나온단계.md)에 한 문단, 기획서에 결정 한 줄을 더한다.

저장소에는 **지금 단계에 필요한 것만** 둔다.
쓰지 않는 패키지·폴더·설정을 미리 만들지 않는다. 필요해지는 단계에서 추가한다. 메뉴도 기능이 생길 때 더한다.

```
apps/server/   NestJS. src/modules/<모듈>/ (platform · account · vault · task · workshop · calendar · drive · mcp), 지도는 modules.json
               모듈마다 CLAUDE.md에 그 모듈의 규칙이 있다
apps/web/      Next.js (App Router). app/(blog)/ 공개 화면, app/admin/<메뉴>/ 콘솔, app/_task/ 작업·결재·에이전트 공용
apps/runner/   러너. 서버에서 일을 빌려 AI CLI로 처리한다. MCP로만 서버와 이야기하고 DB에 닿지 않는다 (서버 러너의 첫 연결만 REST)
apps/egress/   나가는 프록시. 코드 러너 칸은 허용 목록(egress/allow.txt)의 호스트로만 HTTPS 터널을 연다 (docs/코드작업.md)
apps/extension/ 브라우저 확장 (Chrome MV3, 번들러 없음). 페이지 보관 · 맡기기 · 결재 배지. OAuth scope=extension으로 연결하고 MCP로만 서버와 이야기한다
db/            DB 이미지(Postgres 17 + pgvector + pg_bigm)와 SQL 마이그레이션(dbmate)
packages/cli/  연결 명령 moida connect · status (스킬 넣기 + MCP 등록 + 로그인 + 소식 훅). 배포 전에는 pnpm moida
plugins/       플러그인 (browser-tabs · code-github · email. messenger-telegram은 2026-12-09에 지웠다. web-search · map은 2026-12-05에 지웠다: 웹 검색은 CLI 내장 검색. sync-github(GitHub 동기화)는 2026-12-06에 지웠다: 백업은 zip). 규칙은 plugins/CLAUDE.md, 객체설계 12장
scripts/       모듈 경계 검사, 구조 검사, 규칙 검사(+ 예외 목록 ratchet.json), 묶음 생성기(templates/), 플러그인 화면 맞추기
skills/        AI 도구와 러너의 스킬 (moida-team, 러너 전용 moida-work(general 일) · moida-browse · moida-code · moida-code-review · moida-make · moida-room-design · moida-room-review · moida-room-retro, 지시문 틀 moida-runner). 도구 입력 모양을 바꾸면 스킬도 함께 고친다
               AI에게 가는 지시문의 글은 코드가 아니라 moida-runner의 틀(references/prompts*.md, 주제마다 파일 하나)에 둔다 (러너 PromptPack · 서버 PromptTemplates가 채운다)
               러너 스킬은 저장소 판이고, 콘솔(스킬 메뉴)에서 그 위에 판을 쌓으면 서버가 일과 함께 그 판을 보낸다
               앱(ChatGPT·Claude)용 zip은 서버가 여기서 만든다(api/skills). 스크립트 테스트는 packages/cli
docs/          기획 문서 (운영(Moida 2 설계 원본) · 기획서 · 서브 나 · 스토어 · 테이블 설계 · 객체 설계 · API 설계 · 보관 형식 · 브라우저 · 코드 작업 · 바깥 연결 · MCP · 정비 · 지나온 단계 · task 모듈 자세히)
```

## 명령어

| 명령 | 하는 일 |
|---|---|
| `pnpm dev` | Docker Compose로 db → migrate → server(:4000) · worker(에이전트) → web(:3000) |
| `pnpm check` | Biome 린트 + 타입 검사 + 모듈 경계 검사 + 구조 검사(새 파일 이름, 옆의 API 테스트, 메뉴와 화면, 웹 타입의 출처) + 규칙 검사(웹의 읽기 · 쓰기 훅, `import type`, 파일 길이, 패턴 본보기. 예외 목록 `scripts/ratchet.json`은 줄어들기만 한다) + 스킬 · 지침 검사(스킬 앞부분 · 길이 · 깨진 문서 링크 · 옛 말, `scripts/check-skills.mjs`) + 안 쓰는 코드 검사(`pnpm deadcode`). 작업을 끝내기 전에 반드시 통과시킨다 |
| `pnpm test` | 테스트 전용 DB(`moida_test`)를 새로 만들어 단위 + API 테스트, 러너 통합 테스트, 나가는 프록시 시험까지. 개발 DB는 건드리지 않는다. `-- --test-name-pattern=<이름>`으로 골라서 |
| `pnpm slot <1~9> <스크립트>` | 슬롯별 compose 프로젝트·포트·이미지로 실행 (`test`, `dev`, `db:reset` 등). 작업 트리에서 병렬로 일할 때 쓴다 |
| `pnpm db:check` | DB의 모듈 경계 (모듈 사이 외래키, 주인 없는 스키마), 표 인터페이스가 DB와 같은지 |
| `pnpm db:rows` | 마이그레이션 뒤 표 인터페이스(`<모듈>.tables.ts`)를 다시 만든다 |
| `pnpm install-code` | 설치 코드 (아직 주인이 없을 때). 서버 시작 로그에도 나온다 |
| `pnpm run owner reset-password` | 주인 비밀번호 다시 정하기 (표준 입력으로). 모든 로그인이 끝난다 |
| `pnpm run penpot secret` | Penpot의 .env에 넣을 OIDC 클라이언트 id · 비밀 (서버 키에서 만든다, `docker-compose.penpot.yml`) |
| `pnpm plugin …` | 플러그인 상태·켜기·끄기·설정·동작 (`plugins/CLAUDE.md`). 관리 화면 전까지 쓰는 길 |
| `pnpm moida connect <블로그 주소>` | 이 컴퓨터의 Claude Code(`--tool codex`면 Codex)를 블로그에 연결 (스킬·검토자 넣기 · MCP 등록 · 브라우저 로그인 · 연결 확인). `pnpm moida status`로 상태 |
| `pnpm runner start` | 이 컴퓨터에서 러너 실행. 설정은 `apps/runner/.env` (`.env.example` 참고). 서버 러너는 compose에 함께 뜨고 스스로 연결한다 |
| `pnpm run restore` | 표준 입력의 백업 zip을 빈 Moida에 복원. 기본은 미리 보기, `--apply`로 반영 (`docs/보관형식.md`) |
| `pnpm run events failed` · `retry <번호\|--all>` | 8번 실패해 멈춘 이벤트 보기 · 다시 시도 (웹은 설정 › 일 › 처리 실패) |
| `pnpm secret:new` | 서버 키(`MOIDA_SECRET_KEY`) 만들기. 비밀값 암호화에 씀 |
| `pnpm secret:rotate` | 서버 키를 바꾼 뒤 저장된 비밀값을 새 키로 다시 암호화 (순서는 `.env.example`) |
| `pnpm new:bundle <모듈>/<묶음> [--menu <그룹>/<이름>] [--tool]` | 새 데이터 묶음(+ 콘솔 메뉴, MCP 도구)의 뼈대. 등록할 줄과 마이그레이션 SQL을 출력한다 (객체설계 6장) |
| `pnpm format` | Biome 포맷·자동 수정 |
| `pnpm db:new <이름>` | 새 마이그레이션 파일 |
| `pnpm db:migrate` / `db:rollback` / `db:reset` / `db:psql` | 마이그레이션 적용 / 하나 되돌리기 / 데이터 지우고 처음부터 / psql 접속 |

## 바꾸지 않는 원칙

1. **원본은 Postgres.** md는 내보내기 형식이다.
2. **들어온 정보는 버리지 않는다.** 결과물 · 에이전트 설정은 판(revision · 버전)을 추가만 한다. 판 테이블은 트리거로 UPDATE·DELETE를 막는다.
   예외: 탈퇴한 커뮤니티 회원의 개인정보는 지운다 (개인정보보호법, 2026-11-19).
   예외: 글 ↔ wiki 연결과 그 사본(글의 대표 · 참고 wiki, vault의 글 자리 · 앱 공개 여부 사본)은 기록 없이 지웠다 (2026-12-01, 원칙 4를 바꾸며).
   예외: 그만둔 기능의 표(스키마 app · community · search, 회원 · 회원 세션 · 약관, 작업장 회원 · 요청 · 토큰 · Penpot 회원 · 발행, 이메일 플러그인의 앱 메일 표)는 새로 세팅하며 지웠다 (2026-12-09).
   예외: 세션 모으기 · wiki를 그만두며 스키마 vault(세션 · wiki · 그래프 · 실행 기록)와 스크랩의 세션 소재를 지웠다 (2026-12-09).
3. **사람이 정한 것이 우선.** AI는 사람이 고친 칸·연결을 덮지 않고 제안(proposal)으로 남긴다.
4. **스크랩과 작업 결과물은 따로 관리한다.** vault(스크랩)와 workshop은 서로 의존하지 않고 두 스키마 사이에 외래키를 두지 않는다 (기획서 9장 2026-12-01, wiki를 지우며 2026-12-09)
5. **비공개가 기본.** 공개 여부는 서버에서 거른 뒤에 순위·개수를 계산한다.
6. **서버 본체에는 AI가 없다.** AI 일은 러너(서버의 별도 컨테이너, 내 컴퓨터)나 사용자의 AI 도구가 MCP로 일거리를 빌려 가서 한다.
7. **위험한 동작은 사람이 승인한다. 일 안의 승인은 Moda가 한다.** AI는 발행 · 전송 · 삭제를 직접 하지 못한다 (2026-12-09에 다시 정리).
   - 사람: 머지 · 배포 · 바깥 게시 · 전송 · 삭제 · 로그인 · 같이 하기 · 권한 · 에이전트 · 플러그인 · 도구 붙이기 · 설정 바꾸기 · 돈 드는 부르기.
   - Moda (서버가 Moda의 이름으로 바로 승인, `task/approval/moda-approve.policy.ts`): 코드 작업 열기 · GitHub 저장소 만들기(공개도) · 이어 둔 저장소 바꾸기 · 중간 판단(되돌리기 어려운 판단 빼고) · 막힌 출처 더하기 · 훅의 물어보기 · 한도 올리기(에이전트마다 한 달 한 번) · 대화의 프로젝트에 저장소 잇기(비었을 때, docs/코드작업.md 9h) · 칸 일이 만든 프로젝트 도구 남기기(`tool_keep`, 칸 안에서만 돈다, 2026-12-10). git 일 가운데 사람에게 남는 것은 main에 반영하는 머지뿐이고, 저장소 지우기는 길이 없다 (2026-12-10).
   - 품질 · 비용 칸(검토 루프의 회차 · 요청 예산)은 Moda가 바꾸고 관리자에게 알린다 (docs/운영.md D1 · D30).
   - 훅은 조이기만 Moda가 한다: 규칙을 더하거나 물어보기를 막기로 바꾸는 것. 빼기 · 풀기 · 명령 바꾸기는 사람 (`task/hook/hook-tighten.policy.ts`, D28).
   - 돈의 상한은 서버가 지킨다: API 부르기의 하루 한도 · 바깥 연결 키의 한 달 예산은 Moda가 올리지 못한다. Moida 전체의 한 달 돈 상한은 아직 없다 (기획서 2026-12-09).
   - 예외: 관리자가 저장소에 켜면 서버가 AI PR 검토의 의견을 그 PR에 COMMENT 리뷰로 남긴다 (APPROVE · 머지는 하지 않는다, 2026-12-06 K3b-2).
8. **비밀은 AI를 거치지 않는다.** 비밀번호 · 결제 수단 · 본인 인증 번호는 사람이 서버 브라우저 화면이나 로그인 카드의 칸에 직접 넣는다. 카드의 값은 서버 메모리에만 잠깐 두고 AI 없는 러너가 그 사이트(믿는 출처의 https)나 간편 로그인 회사(고정 목록의 https 호스트, 2026-11-26)의 칸에만 넣는다. AI · 기록 · DB에 남지 않고, 그 뒤 누르는 것도 AI 없는 러너가 한다 (2026-11-19).
9. **구독 자격은 주인 한 사람의 것만, 공식 CLI 안에서만 쓴다.** Agent SDK · ACP · 모델 직접 호출 · 남에게 여는 쓰임은 API 키로. 엔진마다 구독 대신 API 키로 돌게 바꿀 수 있다 (설정 › AI, 2026-12-01: 쓴 만큼 비용이 보인다).
10. **Moida에는 관리자만 들어온다.** 회원 · 가입 · 회원 화면은 없다 (2026-12-09, docs/작업장.md 20장). 함께 하는 사람은 디자인 작업의 Penpot 팀에 Penpot 자체 계정으로 들어오고, 관리자가 작업의 Penpot 사람 칸에서 초대 · 역할 · 빼기를 한다. Moida는 그 사람들을 적어 두지 않는다

## 객체 설계 (서버)

[docs/객체설계.md](docs/객체설계.md)를 따른다. 요약:

- 4계층: 진입(Controller·Tool·Guard·View) → 응용(Input·Service·Query) → 도메인(Entity·Policy·Actor) ← 저장(Repository·Gateway)
- 데이터 묶음(항상 같이 바뀌는 데이터) 하나 = 폴더 하나. 쓰기(C·U·D)는 Service 하나, 읽기(R)는 Query 하나에 모은다
- 쓰기는 반드시 엔티티를 거치고, 읽기는 Query가 View를 바로 만든다. Query는 Actor 없이 부를 수 없다
- 트랜잭션은 Service만 연다. Controller·Tool은 메서드 하나만 부른다
- 데이터만 들고 다니는 클래스, 미리 하는 추상화, 즉석 `type`을 만들지 않는다
- 모든 객체는 `platform/base`의 기반 클래스를 상속한다. 외부 라이브러리는 `platform/base` 안에서만 쓰고,
  새 라이브러리는 객체설계 10장 순서(겪은 문제 → 자리 → 비용 → 고치는 범위 → 빼는 방법)로 설득한 뒤 넣는다
- 모듈 = 스키마. 다른 모듈은 `index.ts`로만 쓰고, 다른 모듈 테이블에 SQL을 쓰지 않는다. 모듈 사이 외래키 없음.
  후속 일은 이벤트(outbox)로 알린다

## 코드 규칙

- 웹은 DB에 직접 접근하지 않고 서버 API만 부른다.
- 웹의 규칙은 `.claude/rules/web.md`, 서버의 규칙은 `.claude/rules/server.md`. 새 기능은 객체설계 11장의 패턴 목록에서 본보기를 골라 시작한다.
- 파일 하나의 코드는 300줄까지 (빈 줄 · 주석 · 시험 · 생성 파일 제외). `helpers` · `utils` · `common` · `misc` 같은 이름을 쓰지 않는다.
- 트랜잭션은 짧게. AI 응답이나 외부 호출을 기다리는 동안 트랜잭션을 열어 두지 않는다.
- 동시 요청은 `request_id`(중복 방지)와 `version`(낙관적 잠금)으로 다룬다. 실패를 조용히 덮지 않는다.
- ID는 UUIDv7. 시간은 `timestamptz`.
- 주석과 사용자에게 보이는 문구는 한국어. 식별자는 영어.
- 화면에 보이는 문구(웹, 화면에 뜨는 서버 오류)는 주어 없이 짧게 쓴다. 예: "이 계정이 블로그의 주인이에요" ✗ → "test1234로 로그인했어요" ✓, "설치 코드가 맞지 않아요" ✗ → "맞지 않는 설치 코드예요" ✓
- 화면 용어는 제품에서 흔히 쓰는 말로 쓴다 (대화, 승인, 에이전트, 보관함, 러너, MCP, API, 스크랩, 스케줄, 사이트, 초안). 대표는 "Moda 에이전트", 그 아래는 "<역할> 에이전트"이고 "일꾼"이라고 쓰지 않는다 (2026-12-02, docs/운영.md D15). 비유를 쓰지 않는다. 화면에서는 "결재" 대신 "승인"이라고 쓴다.
- 디자인은 테마 B (기획서 결정 2026-11-16): 중립 회색 + 강조색 하나(`--accent`, 주 동작에만) + 빨강(`--danger`, 배지 · 실패에만). 토큰은 `globals.css`에만 두고, 단추 · 칩 · 입력은 테두리 없이 칠한 면, 떠 있는 층은 그림자(`--float-*`). 글꼴은 Pretendard, 아이콘은 선 아이콘(`_ui/Icon.tsx`). Moda 에이전트의 얼굴은 "O.D"(O와 D 사이 점, `_ui/ModaFace.tsx`, 2026-12-07). 콘솔 · 공통 도메인의 소개 화면은 C안(2026-12-08: 남색 기운 바탕 · 흰 카드 24px · 굵은 머리, 소개는 `(blog)/Intro.tsx`). 콘솔은 화면 아래 가운데에 떠 있는 반투명 독(대화 · 프로젝트 · 승인 · 캘린더 · 파일 · 브라우저, 끝에 알림 · 설정. Penpot은 프로젝트의 디자인 작업에서 연다, 2026-12-09. 캘린더는 2026-12-11 C2, 파일은 D1)과 화면을 채우는 창(설정만 옆 칸 + 카드)이다 (`admin/menu.tsx`의 `DOCK`). 첫 화면 `/admin`은 큰 O.D · 입력 · 최근 대화 · 프로젝트 카드(`admin/chats/HomePanel.tsx`), 대화는 `/admin/chats/<id>`(머리에 "프로젝트로 열기"), 프로젝트는 흐름 · 작업 카드 · 자동화 · 오른쪽 Moda 칸(`admin/projects/[id]/ProjectWorkPanel.tsx`, 2026-12-09, docs/작업장.md 19.13)이고, 브라우저 · Penpot 화면은 가운데 화면 + 오른쪽 Moda 칸이다. 설정 옆 칸은 묶음의 나무(`SETTINGS_TREE`, 콘솔 U1 2026-12-06, 보관함은 U4부터 여기)다.
- 스키마 변경은 새 마이그레이션으로만. 커밋된 마이그레이션은 고치지 않는다 (훅이 막는다).

## 작업 순서

1. 관련 문서(위 4개)의 해당 장을 먼저 읽는다. 문서와 다르게 해야 하면 먼저 사용자와 정한다.
2. **구현 전에 인터페이스부터 제안하고 승인받는다.** 입력·출력 타입, 함수·서비스 시그니처, API·MCP 도구 모양,
   쓰는 테이블, 오류 경우를 보여주고, 나중에 생길 일에 어떻게 버티는지와 고르지 않은 대안을 함께 설명한다.
   승인 전에는 구현 코드를 쓰지 않는다.
3. 작게 만들고 `pnpm check`, 필요하면 `pnpm dev`로 실제 동작을 확인한다.
4. 결정이 바뀌면 `docs/기획서.md`의 결정 기록과 관련 문서를 함께 고친다.
5. 커밋은 사용자가 요청할 때만. 메시지는 `종류(범위): 한국어 요약` (예: `feat(server): 스크랩 저장 API`).
