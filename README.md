<div align="center">

<img src="docs/moida.svg" width="88" alt="Moida">

# Moida

**내 서버 하나에서 도는 Personal AI OS**

흩어진 AI 작업 세션을 모아 지식으로 쌓고, Moda 에이전트가 디자인 · 코드 · 브라우저 작업을<br>
역할 에이전트들에게 맡기면 사람은 결과만 승인하는 self-hosted 오픈소스입니다.

![License](https://img.shields.io/badge/license-AGPL--3.0-blue)
![Node](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-111111)
![Status](https://img.shields.io/badge/status-pre--release-orange)

[빠른 시작](#빠른-시작) · [MCP 구조](#mcp-구조) · [런타임 구조](#런타임-구조) · [개발 구조](#개발-구조) · [기술 스택](#기술-스택) · [문서](#문서)

</div>

---

## Moida가 하는 일

Claude Code나 Codex로 일하면 세션이 컴퓨터마다 흩어지고, 같은 문제를 또 처음부터 풉니다. Moida는 그 세션을 내 서버로 모아 위키와 그래프로 정리하고, 다음 작업이 그것을 찾아 쓰게 합니다. 이름은 '모이다'에서 왔습니다. 흩어진 기록과 일, 사이트와 사람이 한곳에 모입니다.

> 이름을 Moida에서 Moida로 바꾸는 중입니다. 명령(`pnpm moida`) · 선언서(`moida.json`) · 환경 변수(`MOIDA_*`) 같은 식별자는 아직 예전 이름 그대로입니다.

| | |
|---|---|
| **모으기** | "이 세션 저장해" 한마디로 방금 일한 AI가 노트를 써서 서버로 보냅니다. Claude Code는 세션이 끝날 때 원문도 저장합니다 |
| **찾기** | 다른 컴퓨터에서 "전에 어떻게 했지?"라고 물으면 AI가 MCP로 세션과 위키를 찾아 답합니다 |
| **맡기기** | 콘솔 대화가 곧 프로젝트입니다. Moda 에이전트가 열두 역할 에이전트에게 디자인(Penpot) · 코드(GitHub PR) · 브라우저 작업을 나눠 주고, 검토 루프를 거친 결과를 카드 한 장으로 가져옵니다. 사람은 승인만 합니다 |
| **함께하기** | 작업장에 사람을 초대해 결과물을 판으로 쌓고, 회원의 AI도 그 작업 하나에만 붙입니다 |
| **되풀이** | 매일 할 일은 대화에서 자동화(스케줄)로 걸어 둡니다 |

> **상태**: 1~7단계, 2차 버전 "서브 나", Moida 2~4(Moda 에이전트 · 작업장 · 프로젝트 콘솔)까지 구현했습니다. 스토어 · 앱 플랫폼 · 커뮤니티 · 검색 뉴스레터는 만들었다가 그만두고 지웠습니다. 실제 환경 확인과 정식 배포 전이라 코드 기여는 아직 받지 않습니다.

## 빠른 시작

필요한 것: Docker Compose가 있는 리눅스 서버(RAM 2GB 이상), 도메인, git. 서버에 Node.js는 없어도 됩니다.

**1. 서버 띄우기**

```bash
git clone https://github.com/KangminNa/moida.git && cd moida
cp .env.example .env
```

```ini
# .env
COMPOSE_FILE=docker-compose.prod.yml
DB_PASSWORD=<긴 임의 값>
MOIDA_SECRET_KEY=<openssl rand -base64 32 결과>
MOIDA_WEB_URL=https://moida.example.com
```

```bash
docker compose up -d --build
docker compose logs server | grep 설치      # 설치 코드가 나옵니다
```

Moida는 컨테이너 여러 개(db · migrate · server · worker · web · runner)가 함께 도는 구성입니다. 이미지 하나만 지어 띄우면 동작하지 않습니다.

**2. https 프록시 연결** (Caddy 예시. 서버 · 웹 포트는 127.0.0.1에서만 열립니다)

```caddyfile
moida.example.com {
	@server path /api/* /mcp /oauth/* /oidc/* /.well-known/*
	reverse_proxy @server 127.0.0.1:4000
	reverse_proxy 127.0.0.1:3000
}
# Penpot을 함께 띄웠으면 (docker-compose.penpot.yml)
# 콘솔의 Penpot 화면이 편집기를 품게 한다: Penpot의 X-Frame-Options(SAMEORIGIN)를 지우고 콘솔 주소만 허락
design.moida.example.com {
	reverse_proxy 127.0.0.1:9001
	header -X-Frame-Options
	header Content-Security-Policy "frame-ancestors https://moida.example.com"
}
```

**3. 설치 마법사**: `https://moida.example.com/install`에서 설치 코드 → 관리자 계정 → 사이트 정보 → 플러그인 순서로 진행합니다.

**4. 작업하는 컴퓨터 연결** (이 저장소를 받아 `pnpm install` 한 뒤)

```bash
pnpm moida connect https://moida.example.com               # Claude Code
pnpm moida connect https://moida.example.com --tool codex  # Codex
```

**5. 러너 로그인**: 콘솔 › 설정 › AI 계정에서 "브라우저로 로그인"을 눌러 Claude 또는 ChatGPT 구독으로 로그인하면 서버의 러너가 일을 시작합니다.

업데이트는 `git pull && docker compose up -d --build`입니다. 서버 브라우저, 코드 러너, 텔레그램, 백업, 문제 해결은 [설치 문서](docs/설치.md)에 있습니다.

<details>
<summary><b>개발 환경</b></summary>

```bash
pnpm install
cp .env.example .env     # MOIDA_SECRET_KEY= 뒤에 pnpm secret:new 결과
pnpm dev                 # db → migrate → server(:4000) · worker → web(:3000)
pnpm install-code        # http://localhost:3000/install 에 넣을 코드
```

작업을 마치기 전에 `pnpm check`(린트 · 타입 · 모듈 경계 · 구조 · 규칙 · 안 쓰는 코드)와 `pnpm test`(테스트 전용 DB에서 단위 · API · 러너 통합 테스트)를 통과시킵니다. 명령 전체는 [AGENTS.md](AGENTS.md).

</details>

---

## 설계의 세 결정

1. **서버에는 AI가 없습니다.** 서버는 데이터 · 권한 · 승인만 다룹니다. AI가 할 일은 모두 "빌려 가는 일"로 표(`task.tasks`)에 남고, 러너나 사용자의 AI 도구가 가져가서 처리합니다. 그래서 서버는 결정적으로 테스트할 수 있고, AI 제품이 바뀌어도 서버는 그대로입니다.
2. **AI는 공식 CLI 안에서 돕니다.** 모델 API를 직접 부르지 않고 Claude Code(`claude -p`) · Codex(`codex exec`) · Gemini CLI를 그대로 띄웁니다. 개인 구독은 공식 CLI 안에서만 쓸 수 있고, CLI에는 이미 파일 편집 · 셸 · 세션 재개 · 스킬이 있어 에이전트 루프를 다시 만들 필요가 없습니다. Moida가 정하는 것은 그 CLI에게 무엇을 보여 주고 무엇을 막을지입니다.
3. **서버와 AI 사이는 MCP 하나입니다.** 내 노트북의 Claude Code, 서버의 러너, 브라우저 확장, 작업장 회원의 AI가 모두 같은 `/mcp`로 들어옵니다. 누가 무엇을 할 수 있는지는 토큰에 담기고, 서버가 도구를 부를 때마다 다시 확인합니다.

```mermaid
flowchart LR
  subgraph laptop [내 컴퓨터]
    CC[Claude Code / Codex]
    EXT[브라우저 확장]
  end
  subgraph server [내 서버]
    MCP["/mcp<br/>McpEndpoint"]
    API["/api<br/>콘솔 REST"]
    CORE[(Postgres<br/>세션 · wiki · 작업 · 승인 · outbox)]
    WK[worker<br/>outbox 처리]
    RUN["runner<br/>claude · codex · gemini"]
  end
  CON[콘솔] -- 대화 · 승인 --> API
  CC -- "기기 토큰" --> MCP
  EXT -- "기기 토큰 (scope=extension)" --> MCP
  RUN -- "러너 기기 토큰: next_jobs · report_progress" --> MCP
  RUN -- "작업 토큰: 일 하나의 CLI" --> MCP
  MCP --> CORE
  API --> CORE
  WK --> CORE
```

---

## MCP 구조

### 입구 하나, 토큰 셋

`/mcp`(Streamable HTTP)는 `apps/server/src/modules/mcp/mcp.api.ts`의 `McpController` 하나입니다. 요청마다 MCP 서버를 새로 만드는 상태 없는 방식이라 서버를 여러 개 띄워도 그대로 동작합니다. MCP SDK는 `platform/base/mcp-endpoint.ts`(`McpEndpoint`) 한 파일만 가져옵니다.

| 토큰 | 누가 | 어떻게 받나 | 무엇에 닿나 |
|---|---|---|---|
| 기기 토큰 | 내 컴퓨터의 AI 도구 · 확장 · 러너 | MCP OAuth 2.1 (account 모듈), 관리자가 브라우저에서 권한을 골라 승인 | 고른 권한만 (`upload` · `read_all` · `write` · `run` · `delegate` · `news` …). `run`은 러너만 |
| 작업 토큰 | 빌려 간 일 하나의 CLI | 러너가 일을 빌릴 때 서버가 봉인(`AgentActor.seal`). 저장하지 않음 | 그 일의 종류가 허락한 권한 · 도구(`task-kinds.json`), 그 일이 살아 있는 동안만 |
| 작업장 AI 토큰 | 작업장 회원의 AI | 회원이 `/w`에서 발급 (`moida_room_…`, 90일) | 작업 하나의 `room` · `room_put` · `room_comment`만. 부를 때마다 회원의 권한을 다시 봄 |

토큰이 없거나 거절되면 401과 함께 `WWW-Authenticate: Bearer resource_metadata=…`로 인증받을 곳을 알려 줍니다 (MCP 인증 규격). 토큰을 내밀었다 거절된 요청은 보안 기록에 남습니다.

### 도구 호출 한 번이 지나는 길

```mermaid
sequenceDiagram
  participant A as AI CLI
  participant G as ActorGuard
  participant C as McpController
  participant E as McpEndpoint
  participant T as 모듈의 Tool
  participant S as Service / Query
  A->>G: tools/call (Bearer 토큰)
  G->>C: Actor (기기 · 작업 · 작업장 AI)
  C->>C: 작업 토큰이면 TaskQuery.isLive (취소 · 완료가 바로 듣게)
  C->>E: handle(actor, 요청)
  E->>E: actor.mayUseTool + 도구의 권한 (목록에서도 같은 거름)
  E->>E: 작업 토큰이면 훅 before_tool (HookService.gate)
  E->>T: Input.from(인자) → 메서드 하나
  T->>S: Service(트랜잭션 하나) 또는 Query(Actor로 공개 범위 거름)
  S-->>A: View.toJSON() · 실패면 DomainError.toJSON()
```

- **도구 목록은 요청마다 만듭니다.** `McpToolbox`가 모듈의 목록(`VaultTools` · `TaskTools` · `WorkshopTools`), 지금 동작 중인 플러그인의 도구, 능력 등록부(`CapabilityRegistry`)에서 만든 능력 도구를 모읍니다. 플러그인을 켜고 끄면 재시작 없이 바뀝니다.
- **보이는 것 = 부를 수 있는 것.** 목록(`tools/list`)과 부르기(`tools/call`)가 같은 거름(`mayUseTool` · 권한 · 읽기 허락)을 지납니다. 작업장의 검토 일처럼 `tools`를 정한 종류의 작업 토큰은 그 도구만 봅니다.
- **실패는 AI가 고칠 수 있는 말로.** 모든 오류는 `DomainError.toJSON()`(코드 · 한국어 문구 · 고칠 칸)으로 돌려줍니다. DB 시간 제한은 `busy`로 알려 러너가 같은 요청을 다시 보냅니다.
- **도구 설명은 데이터입니다.** 기본 글은 `<모듈>.tools.ko.json`, 콘솔에서 고친 판은 `tool-text/`(`ToolTextQuery.describe`)가 덮고, 새 판은 견주기(`ToolTextTrials`)를 거칩니다. 서버 안내문은 `mcp.instructions.ko.json`입니다.

### 바깥 도구: 커넥터

에이전트가 바깥 서비스를 쓸 때의 순서는 ① 켜진 공식 MCP(커넥터) → ② 만든 사이트 도구(`site_run`, AI 없음) → ③ `read_url` · 서버 브라우저입니다 ([MCP 8장](docs/MCP.md)).

| 연결 \ 인증 | 없음 · 고정 키 | OAuth (RFC 9728 → 8414 · OIDC → 동적 등록 7591, PKCE) |
|---|---|---|
| 원격 MCP 커넥터 (`external-tool/`) | 머리글 하나 | 서버가 로그인을 열고 토큰을 서버 키로 잠가 갱신 |
| 로컬 MCP (npm 패키지, 정확한 버전) | 내 컴퓨터 러너만 띄움 | — |
| API 커넥터 (`api-connector/`, MCP 없는 REST를 정의서로) | 머리글 3개까지 | 같은 인증 층 (`oauth-*.policy.ts` · `OAuthGateway`) |

- 토큰은 서버에만 잠겨 있고, 러너에는 그 일을 하는 동안만 MCP 설정의 `Authorization`으로 넘깁니다. AI는 토큰을 보지 못합니다.
- 연결 확인 때마다 승인한 도구 목록과 견줘 새 도구나 설명이 바뀌면 그 커넥터를 일에 붙이지 않고 관리자의 "바뀐 도구 승인"을 기다립니다 (연결 뒤 설명을 바꾸는 공격).
- Penpot MCP는 AI가 직접 붙지 않습니다. Moida가 Moda 에이전트의 키로 Penpot MCP를 부르는 도구(`room_design*`, platform `McpRemote`)를 열고, AI는 사본 파일 "· AI 제안"에서만 그립니다.

### 내 컴퓨터: `moida connect`

`packages/cli`의 연결 명령 하나가 AI 도구를 Moida에 붙입니다.

| 하는 일 | Claude Code | Codex |
|---|---|---|
| MCP 서버 등록 | `claude mcp add --transport http` | `codex mcp add` |
| 로그인 | 브라우저에서 OAuth 2.1, 기기마다 권한을 골라 승인 | 같음 |
| 스킬 | `moida-save` · `moida-recall` · `moida-team` → `~/.claude/skills` | 같은 스킬 → `~/.agents/skills` |
| 훅 | `SessionEnd`: 세션 원문 저장 (못 올리면 `~/.moida/outbox`에 두었다 다음에)<br>`UserPromptSubmit`: 서버 팀의 새 소식을 대화에 덧붙이고 상태 줄에 표시 | 없음 |

그다음부터는 평소처럼 쓰면 됩니다. "이 세션 저장해"는 `moida-save` 스킬이 노트를 써서 `save_session`으로 보내고, "전에 어떻게 했지?"는 `moida-recall`이 `search_sessions` · `search_wikis`로 찾습니다.

---

## 런타임 구조

### 실행 단위

```mermaid
flowchart LR
  B[브라우저] --> P[리버스 프록시] --> W[web]
  T[AI 도구 · 확장] -- MCP --> P
  P -- "/api · /mcp · /oauth · /oidc" --> S[server]
  W -- "/api" --> S
  S --> D[(Postgres)]
  K[worker] --> D
  S --> F[(blobs)]
  R[runner] -- MCP --> S
  R -- CDP --> BR[서버 브라우저]
  R --> X[코드 칸] --> E[egress] --> N((허용한 호스트))
```

| 단위 | 하는 일 | DB |
|---|---|---|
| web | Next.js. 서버 API만 부릅니다 | 닿지 않음 |
| server | 모든 쓰기와 권한 판단. 쓰기와 같은 트랜잭션에 outbox 이벤트를 남깁니다 | 읽기 · 쓰기 |
| worker | server와 같은 이미지. outbox 이벤트와 마감 일을 처리하고, `LISTEN` 신호와 타이머로만 깹니다 (쉬는 동안 DB를 조회하지 않음) | 읽기 · 쓰기 |
| runner | 서버 컨테이너 안이나 내 컴퓨터에서 돕니다. 일을 빌려 AI CLI로 처리합니다 | 닿지 않음 (MCP로만) |
| 코드 칸 · egress | 코드 일만 도는 Docker 칸. 바깥으로는 `apps/egress/allow.txt`의 호스트로만 HTTPS | 닿지 않음 |

원본은 Postgres 하나입니다. Markdown과 zip은 내보내기 형식이고, 사진 · 결과물 · Penpot 파일은 해시로 가리키는 blobs에 둡니다.

### 일 하나의 수명: 빌리기 → 돌리기 → 끝내기

```mermaid
sequenceDiagram
  participant U as 관리자 (콘솔)
  participant S as server
  participant R as runner
  participant L as Moda 에이전트 (CLI)
  participant W as 역할 에이전트 (CLI)
  U->>S: 대화에 맡기기
  S-->>S: 회차 작업 + outbox 이벤트 (한 트랜잭션)
  R->>S: next_jobs(할 수 있는 것) → 일 · 작업 토큰 · 스킬 판 · 지시문 틀
  R->>L: 빈 자리에서 CLI 실행
  loop 3초마다
    R->>S: report_progress (기록 · 임대 2분 연장)
    S-->>R: cancelled · waiting · paused면 끄기
  end
  L->>S: delegate_task (역할 · 종류 · 완료 조건)
  S-->>R: 하위 작업이 대기열에
  R->>W: 하위 작업마다 새 CLI
  W->>S: submit_result
  L->>S: wait_subtasks → submit_result
  S-->>S: 검토 루프 (기계 검사 → 검토 점수 → Moda 판단)
  S->>U: 마지막 회차의 답 · 결과 카드
  U->>S: 승인
  S-->>S: approval.granted 이벤트 → 그 동작을 가진 모듈이 반영
```

**1. 빌리기 (`next_jobs`)** — 러너는 가진 CLI · 로그인 · 브라우저를 알리고 빈 자리만큼 빌립니다. 서버(`JobService` · `LeasePolicy`)는 그 러너가 할 수 있는 일만 SQL에서 골라 잠그므로, 빌렸다 돌려주는 일이 없습니다. 코드 · 만들기 일은 칸(기기 권한 `sandbox`)만, 묶인 에이전트의 일은 그 러너만 빌립니다. 쉬는 에이전트(5시간 토큰 · 구독 사용률)의 일은 건너뜁니다.

**2. 자리 만들기 (`JobWorkspace`)** — 일마다 빈 홈 · 빈 작업 폴더 · 별도 설정 폴더를 새로 만들고 끝나면 지웁니다. 사용자의 설정과 다른 MCP 연결을 물려받지 않습니다. 작업 토큰이 든 `mcp.json`(600)은 작업 폴더 밖에 두어 AI가 파일로 읽지 못합니다.

**3. 지시문 (`PromptPack`)** — AI에게 가는 글은 코드에 없습니다. 서버가 일과 함께 보낸 러너 스킬 판(콘솔에서 고친 판, 없으면 저장소 판)의 `skills/moida-runner/references/prompts*.md` 틀에 러너가 값만 채웁니다. 코드는 어느 단락을 어떤 순서로 넣을지만 정합니다.

**4. 실행 (엔진 어댑터)** — `claude-cli` · `codex-cli` · `gemini-cli` 어댑터가 같은 모양으로 CLI를 띄우고 출력 흐름을 읽습니다.
- `--strict-mcp-config`로 넘긴 MCP만 붙습니다 (moida, 브라우저 일의 Playwright, 허락한 커넥터).
- 기본 도구는 파일 읽기 · 쓰기와 MCP뿐이고 셸이 없습니다. 셸은 코드 칸에서만 엽니다.
- 로그인 자격은 파일이 아니라 환경 변수로만 넘기고, 출력은 `Redactor`가 비밀을 지운 뒤에 보냅니다.
- 맴도는 실행(같은 도구 · 같은 오류의 되풀이)은 `LoopWatch`가 멈춥니다.

**5. 진행과 끝 (`JobRun`)** — 3초마다 `report_progress`로 기록을 보내고 임대(2분)를 늘립니다. 서버의 답이 `cancelled` · `waiting`(승인을 올림)이면 끄고 제출하지 않고, `paused`면 돌려줍니다. 러너가 사라지면 2분 안에 다른 러너가 이어 받습니다. CLI가 끝나면 남은 기록을 먼저 보내고 서버의 답을 본 뒤 `submit_result`, 그다음 `work/outputs/`의 파일을 결과물로 올리고(AI가 직접 올리지 않음) 인수인계 메모를 실행 기록으로 보냅니다.

**6. 이어 가기 (세션 키)** — 대화의 일은 `chat:<대화>:<에이전트>`, 나머지는 `task:<작업>`을 세션 키로 적습니다. 같은 키의 바로 앞 실행이 같은 러너 · 같은 에이전트 · 같은 설정 판이면 CLI 세션을 재개(`--resume`)합니다. 브라우저 · 칸의 일은 재개하지 않습니다.

### 종류마다 다른 앞뒤 단계

| 종류 | 앞 (AI 전) | 뒤 (AI 후) |
|---|---|---|
| 일반 · 대화 | 프로젝트 · 작업장 기억 · 지금 자리(`here`) | 결과 제출 · 결과물 올리기 |
| 코드 (`code-stage`) | 저장소 정보 → 칸 → 깨끗한 clone → setup | checks(떨어지면 같은 자리에서 AI에게 한 번 더) → patch → 맡긴 경로 밖이면 실패 → 커밋 → push → draft PR → 머지 승인 |
| 브라우저 (`browse-stage`) | 브라우저 자리(`BrowserSlot`) · 일 전용 CDP 관문(`CdpGate`: 그 일의 탭만 보임) | 단계 화면 올리기. 마지막 버튼 · 로그인은 붙잡아 승인을 올리고, 승인 뒤 AI 없는 러너가 누름 |
| 세션 노트 (`note-stage`) | 원문을 vault에서 받음 (작업에 실어 오지 않음) | AI의 JSON을 그대로 vault에 |

### 검토 루프와 승인

- **검토 루프** (`task/chat/review-loop.policy.ts`): 카드에 실을 것이 있는 회차는 ① 기계 검사(받을 것 · 러너의 checks) → ② 검토 점수(다른 엔진의 검토자가 완료 조건마다 1~5점) → ③ Moda 판단(통과 · 고쳐서 다시 · 방법 바꾸기 · 그만)을 차례로 지납니다. 떨어지면 그 문제를 실어 Moda에게 다시 맡기고, 기본 3회차까지 고칩니다. 관리자에게는 마지막 회차의 답과 결과물만 보입니다.
- **승인** (`task/approval/`): 위험한 동작은 승인(`approvals`)으로 올라가고, 승인 이벤트(`task.approval.granted`)를 받은 모듈이 실행합니다. 일 안의 판단(코드 작업 열기 · 비공개 저장소 만들기 · 중간 판단 · 막힌 출처 더하기 · 훅의 물어보기 · 한 달 한 번의 한도 올리기)은 `ModaApproveHandler`가 Moda의 이름으로 바로 승인하고, 머지 · 바깥 게시 · 전송 · 로그인 · 도구 붙이기 · 설정 바꾸기는 늘 사람에게 갑니다.
- **비밀**: 비밀번호 · 결제 수단 · 인증 번호는 AI를 거치지 않습니다. 사람이 서버 브라우저 화면이나 로그인 카드에 넣고, 값은 서버 메모리에만 잠깐 두며, AI 없는 러너가 그 사이트의 칸에만 넣습니다.

### 이벤트와 바깥 연결

- **outbox**: 쓰기와 같은 트랜잭션에 이벤트를 남기고 worker가 처리합니다. 모듈 사이 후속 일은 모두 이 길입니다. 8번 실패한 이벤트는 멈춰 두고 콘솔이나 `pnpm run events`로 다시 시도합니다.
- **바깥 연결** (`/api/ext/v1/runs`): 따로 배포한 서비스가 프로젝트에 묶인 키(`moida_svc_`, 서명 필수)로 요청하면 키마다 큐에 쌓여 요청 하나 = 대화 하나로 Moda 에이전트가 맡습니다. 관리자의 말이 아니라 좁힌 범위 · API 키 엔진 · 한 달 예산 안에서만 돌고, 승인이 필요한 동작은 하지 않습니다. 결과는 GET과 서명한 웹훅으로 돌려줍니다 ([바깥 연결](docs/바깥연결.md)).

### 모델이 지키는 규칙과 런타임이 막는 규칙

모델은 지시를 대체로 따르지만 늘 따르지는 않습니다. 그래서 같은 규칙을 여러 겹에 둡니다.

| 겹 | 어디서 | 예 |
|---|---|---|
| 지시 | 스킬, 지시문 틀, 도구 설명 | 도구를 고르는 순서, 디자인 기준, 완료 조건 |
| 러너 검사 | 결과를 내기 전. 틀리면 AI에게 한 번 더 | 코드 일의 checks, 디자인 · 화면 검사 |
| 서버 검사 | 최종 판단. 고칠 수 있는 문구로 거절 | Input 모양, 위임의 받는 쪽 · 종류 · 한도(`DelegationPolicy`), 하루 · 분당 한도 |
| 격리와 권한 | AI가 닿는 범위를 줄임 | 작업 토큰의 도구 목록, CDP 관문, 코드 칸의 허용 목록 |
| 사람 승인 | 되돌릴 수 없는 일 | 머지 · 전송 · 삭제 · 권한 · 설정 바꾸기 |

한 번이라도 지시를 어겼고 그 결과가 보안 · 비밀 · 돈 · 되돌릴 수 없는 일에 닿으면, 그 규칙은 지시에서 런타임 검사로 올립니다.

---

## 개발 구조

```
apps/
  server/      NestJS. REST(/api) · MCP(/mcp) · OAuth · OIDC. 도메인 규칙과 승인의 최종 판단
    src/modules/<모듈>/   모듈 하나 = Postgres 스키마 하나 (지도: apps/server/modules.json)
  web/         Next.js App Router. 콘솔(app/admin) · 공개 화면 · 작업장 회원 화면(/w)
  runner/      일을 빌려 AI CLI로 처리. MCP로만 서버와 이야기하고 DB에 닿지 않음
  egress/      코드 칸이 나가는 프록시 (허용 목록의 호스트로만 HTTPS)
  extension/   브라우저 확장 (Chrome MV3). 웹 AI 대화 모으기, 맡기기, 승인 배지
packages/cli/  moida connect · status
plugins/       코어를 고치지 않는 기능 (서버 브라우저 · GitHub 코드 작업 · 메일 · 텔레그램)
skills/        AI에게 가는 하는 법과 지시문 틀
db/            Postgres 17 이미지(pgvector · pg_bigm)와 SQL 마이그레이션
scripts/       모듈 경계 · 구조 · 규칙 · 스킬 검사, 묶음 생성기
docs/          설계 문서
```

### 서버 모듈

| 모듈 | 하는 일 |
|---|---|
| `platform` | 기반 클래스, 요청자(Actor), outbox, 변경 신호, 파일, 보관 형식, 플러그인, 알림, 모듈 사이 등록부. 비즈니스 규칙 없음 |
| `account` | 공간, 관리자 로그인, 기기, OAuth · OIDC, 토큰. Guard가 요청마다 Actor를 만듭니다 |
| `vault` | AI 작업 세션과 wiki · 그래프 (판을 추가만 하고 되돌릴 수 있음) |
| `task` | 에이전트가 일하고 관리자가 승인하는 구조 (프로젝트, 대화, 작업, 승인, 러너, 스케줄, 결과물, 커넥터, 스킬). 폴더 목록은 [task 모듈](docs/task모듈.md) |
| `workshop` | 작업장: 작업 · 참여 · 초대 · 결과물과 버전 · 작업 기억 · Penpot · 템플릿 · 카드뉴스 |
| `mcp` | AI 도구의 입구. 각 모듈의 `*.tool.ts`를 모아 엽니다 |

<details>
<summary><b>모듈을 잇는 규칙과 코드 계층</b></summary>

- import는 `platform`만 합니다 (입구인 `mcp`는 각 모듈의 `index.ts`). 다른 모듈의 표에 SQL을 쓰지 않고, 모듈 사이 외래키가 없습니다.
- 다른 모듈의 데이터는 platform의 등록부(`Leases` · `JobRooms` · `SettingKinds` · `ActionChecks` …)로 묻고, 후속 일은 outbox 이벤트로 알립니다. 누가 주고 누가 묻는지는 `modules.json`에 적고 `pnpm check`가 코드와 맞춰 봅니다.
- 한 모듈 안은 네 층입니다.

```
진입   Controller(*.api.ts) · Tool(*.tool.ts) · Guard · View(*.view.ts)
응용   Input(모양 검사) · Service(쓰기, 트랜잭션 하나) · Query(읽기, Actor로 공개 범위를 거름)
도메인 Entity(규칙과 상태) · Policy(판단) · Actor(누가)
저장   Repository(표 하나) · Gateway(바깥 서비스)
```

- 항상 같이 바뀌는 데이터 하나가 폴더 하나이고, 쓰기는 Service 하나, 읽기는 Query 하나에 모읍니다. 표의 칸을 아는 곳은 생성된 표 인터페이스, Entity의 규칙, Input, View뿐입니다. 자세한 것은 [객체 설계](docs/객체설계.md).

</details>

### 확장: 플러그인

코어가 몰라도 되는 기능은 `plugins/<이름>/`에 둡니다. 목록 파일(`moida-plugin.json`)에 적은 확장 지점만 쓸 수 있고, 서버 코드는 `apps/server/src/plugin-api.ts`만 가져옵니다. 기능 패키지는 자기 스키마, REST 경로(`/api/p/<이름>/…`), MCP 도구, 콘솔 메뉴를 가질 수 있습니다. 지금은 서버 브라우저(`browser-tabs`), 코드 작업(`code-github`), 메일(`email`), 텔레그램(`messenger-telegram`)이 있습니다.

---

## 기술 스택

| 영역 | 쓰는 것 | 고른 까닭 |
|---|---|---|
| 서버 | NestJS, TypeScript | 모듈과 의존성 주입으로 도메인 모듈 경계를 코드 구조에 그대로 옮길 수 있습니다 |
| DB | PostgreSQL 17, pgvector, pg_bigm | 원본을 하나로 둡니다. 한국어 부분 검색(pg_bigm), 의미 검색(pgvector), `LISTEN/NOTIFY`로 실시간 신호와 에이전트 깨우기까지 DB 하나로 합니다 |
| 쿼리와 마이그레이션 | drizzle-orm(쿼리 빌더로만), postgres.js, dbmate | 마이그레이션은 SQL 그대로 두고, 표 인터페이스는 DB에서 생성합니다. 라이브러리는 `platform/base` 안에서만 씁니다 |
| AI 연결 | MCP(`@modelcontextprotocol/sdk`, Streamable HTTP), OAuth 2.1 | 어떤 AI 클라이언트든 같은 입구로 붙고, 권한을 토큰에 담습니다 |
| 에이전트 | Claude Code CLI, Codex CLI, Gemini CLI, `@playwright/mcp` | 공식 CLI의 에이전트 루프를 그대로 쓰고, 러너는 가두고 이어 주는 일만 합니다 |
| 격리 | Docker 칸, egress 허용 목록 프록시, Google Chrome(CDP) | 코드와 브라우저 일은 내 서버 안에서 돌지만 바깥으로는 허락한 곳만 나갑니다 |
| 웹 | Next.js App Router, React, unified(remark, rehype-sanitize), Tiptap · Yjs | 콘솔과 작업장 화면, 글 같이 쓰기 |
| 품질 | Biome, tsc, knip, `node:test`, 자체 검사(모듈 경계 · 구조 · 규칙 · 스킬) | 규칙을 문서에만 두지 않고 `pnpm check`가 막습니다 |
| 배포 | Docker Compose | 서버 한 대에서 `git pull && docker compose up -d --build`로 업데이트합니다 |

라이브러리를 고른 기준과, 설계만 참고해 직접 만든 것(outbox, 작업 임대, 판 쌓기 등)은 [쓴 오픈소스와 참고한 오픈소스](docs/오픈소스.md)에 있습니다.

## 문서

| 문서 | 내용 |
|---|---|
| [설치](docs/설치.md) | 운영 설치, 서버 브라우저, 코드 러너, 백업, 문제 해결 |
| [기획서](docs/기획서.md) | 무엇을 왜 만드는지, 원칙, 단계, 결정 기록 |
| [객체 설계](docs/객체설계.md) · [테이블 설계](docs/테이블설계.md) · [API 설계](docs/API설계.md) | 서버 코드, 표, REST와 MCP |
| [운영](docs/운영.md) · [서브 나](docs/서브나.md) | Moda 에이전트와 역할 에이전트, 검토 루프, 승인 (운영.md가 Moida 2 설계 원본) |
| [작업장](docs/작업장.md) · [바깥 연결](docs/바깥연결.md) | 작업 · 회원 · Penpot · 결과물, 바깥 서비스의 요청 큐 |
| [MCP](docs/MCP.md) · [브라우저](docs/브라우저.md) · [코드 작업](docs/코드작업.md) | 커넥터, 서버 브라우저, 코드 러너 |
| [task 모듈](docs/task모듈.md) · [지나온 단계](docs/지나온단계.md) | task 폴더별 흐름, 단계마다의 기록 |
| [보관 형식](docs/보관형식.md) | 백업 zip, 복원 |
| [AGENTS.md](AGENTS.md) | 이 저장소에서 일하는 규칙 (사람과 AI 도구 공통) |

## 라이선스

[AGPL-3.0](LICENSE). Moida를 고쳐서 서비스로 운영하면 고친 코드를 공개해야 합니다.
