<div align="center">

<img src="docs/od/hero.svg" width="860" alt="Claude Code, Codex, Moda의 세션이 O.D에게 모이고 Windows, macOS, Linux 컴퓨터로 이어지는 그림">

# Moida

**여러 AI와 세션을 한곳에서 관리하는 오픈소스 에이전트**

![License](https://img.shields.io/badge/license-AGPL--3.0-blue)
![Status](https://img.shields.io/badge/status-pre--release-orange)

**한국어** · [English](#english)

[이렇게 씁니다](#이렇게-씁니다) · [무엇이 다른가](#무엇이-다른가) · [시스템 설계](#세션을-중심으로-한-시스템-설계) · [시작하기](#시작하기) · [지금 상태](#지금-상태) · [개발자용](#개발자용)

</div>

---

AI 도구는 계속 늘어나고, 세션은 도구마다 · 컴퓨터마다 · 사람마다 따로 쌓입니다.
Moida는 나와 팀의 세션을 내 서버 한곳에 모읍니다. 에이전트 **Moda**가 거기서 필요한 것을 찾아 이어서 일합니다. 위 그림의 캐릭터가 Moda의 얼굴 **O.D**입니다.

## 이렇게 씁니다

민지는 개발자입니다. 회사에서는 Codex와 Claude Code를 함께 쓰고, 집에도 컴퓨터가 있습니다. 팀원 지은과 같은 저장소에서 일합니다.

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | 민지의 하루 |
|:---:|---|
| <img src="docs/od/work.svg" width="96" alt="키보드를 치는 O.D"> | **회사에서 Codex로 쿠폰 버그를 고칩니다.**<br>Moida 앱이 그 세션을 내 서버에 모읍니다. |
| <img src="docs/od/hand.svg" width="96" alt="손을 뻗는 O.D"> | **Claude Code를 열고 "쿠폰 버그 마저 고치자"라고 씁니다.**<br>Codex에서 한 일을 찾아 첫 질문에 붙여 줍니다. 처음부터 다시 설명하지 않습니다. "화면 확인은 Moda에게 맡겨"라고 하면 Moda가 회사 노트북의 브라우저를 열어 확인합니다. |
| <img src="docs/od/wait.svg" width="96" alt="손을 들고 묻는 O.D"> | **지은도 같은 파일을 고치고 있습니다.**<br>합치기 전에 두 사람의 화면에 알려 줍니다. "지은의 Codex도 charge.ts 파일을 고치고 있어요" |
| <img src="docs/od/done.svg" width="96" alt="웃는 O.D"> | **집에서 앱을 열고 "쿠폰 작업 어디까지 했지?"라고 묻습니다.**<br>Moda가 회사에서 한 일을 찾아 답하고 이어서 합니다. 머지는 사람이 정합니다. |

다른 사람은 이렇게 씁니다.

| 누구 | 쓰는 방법 |
|---|---|
| **사무직 서연** | 사내 쪽지가 오면 Moda가 링크된 글까지 읽고 할 일 카드로 정리합니다. 시작은 서연이 누릅니다 |
| **팀을 맡은 현우** | 웹의 진행판에서 팀의 세션을 한눈에 보고, 기다리는 물음에 답하고, 머지를 승인합니다 |
| **혼자 만드는 도윤** | 같은 일을 Claude와 Codex에 함께 맡기고, 바뀐 코드와 테스트 결과를 비교해 하나를 고릅니다 |

세션 모으기, 지난 세션 붙이기, 도구에서 맡기기, 직접 연 세션 보기는 처음에 꺼져 있습니다. 앱의 **연결** 탭에서 하나씩 켭니다.

## 무엇이 다른가

세션을 모으거나 찾아 주는 도구는 이미 많습니다. Moida는 그 기억이 **다음 일로 이어지는 데**까지 맡습니다.

- **동료의 일을 이어받습니다.** 팀원의 세션을 원하는 곳까지 물려받아 내 새 세션을 엽니다. 원본은 그대로 있고, 일은 내 컴퓨터와 내 구독으로 합니다. 동료의 권한과 승인은 따라오지 않습니다.
- **기억이 실행까지 갑니다.** 찾은 것을 보여 주고 끝내지 않고, 허락받은 컴퓨터의 파일 · 명령 · 브라우저로 이어서 합니다. 동료의 컴퓨터도 주인이 허락한 앱과 폴더에서 정한 기한만큼 쓸 수 있습니다.
- **모르면 붙이지 않습니다.** 쓰던 Claude Code나 Codex에 붙일 세션을 제때 고르지 못하면, 틀린 기억을 넣는 대신 질문을 그대로 보냅니다.

## 세션을 중심으로 한 시스템 설계

**기억은 서버에 모으고, 생각과 실행은 각 컴퓨터에서 합니다.** 서버 본체에는 AI가 없습니다.

```mermaid
flowchart TB
  subgraph pc ["① 모으기: 각 컴퓨터의 Moida 앱"]
    direction LR
    TOOL["Claude Code · Codex · Moda의 세션"] --> APP["새로 늘어난 만큼만 보냄"]
  end
  subgraph server ["② 정리하기: 내 서버 (AI 없음)"]
    direction LR
    RAW["원본<br/>그대로 보관"] --> TURN["회차<br/>질문 · 결론 · 만진 파일"]
  end
  subgraph pick ["③ 고르기: 빠른 모델"]
    direction LR
    A["세션 목록 150개까지"] --> B["세션 5개까지"] --> C["회차 10개까지"]
  end
  subgraph work ["④ 건네기 · ⑤ 이어서 일하기"]
    direction LR
    PLAN["정한 글자 수로 묶음"] --> GO["Claude Code · Codex · Moda"]
  end
  pc --> server --> pick --> work
```

### 단계마다의 설계와 오픈소스

**쓰는 것**은 가져다 쓰는 오픈소스이고, **참고한 것**은 방식만 보고 직접 만든 것입니다.

| 단계 | 어떻게 설계했나 | 쓰는 것 | 참고한 것 |
|---|---|---|---|
| **①&nbsp;모으기** | 앱이 세션 파일에서 새로 늘어난 바이트만 보냅니다. 끊기면 서버가 받은 자리부터 다시 보냅니다. AI가 읽는 글에서는 비밀번호와 토큰을 가립니다 | [Tauri](https://tauri.app) · [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) · [gitleaks](https://github.com/gitleaks/gitleaks)의 규칙 | [claude-mem](https://github.com/thedotmack/claude-mem) · [codeg](https://github.com/spacering-net/codeg) · [ccusage](https://github.com/ccusage/ccusage) (세션 파일을 읽는 방법) |
| **②&nbsp;정리하기** | 사람의 말 하나부터 다음 말 앞까지를 **회차**로 묶고 질문 · 결론 · 만진 파일 · 실패를 남깁니다. AI 없이 규칙으로 하고, 규칙이 바뀌면 원본에서 다시 만듭니다 | [PostgreSQL](https://www.postgresql.org) · [pg_bigm](https://github.com/pgbigm/pg_bigm)(한국어 찾기) · [postgres.js](https://github.com/porsager/postgres) | |
| **③&nbsp;고르기** | 빠른 모델이 세션 목록에서 5개, 그 안에서 회차 10개까지 고릅니다. 끝난 세션마다 결론을 여덟 줄까지 뽑아 두고 고를 때 함께 봅니다. 개수 · 시간 · 순서는 코드가 정합니다. Moda의 대화에서는 모델이 늦거나 실패하면 점수로 고릅니다 | 직접 만들었습니다 | |
| **④&nbsp;건네기** | 고른 회차의 원문을 그 세션의 결론과 함께 정한 글자 수 안에 담아 첫 질문에 붙입니다. 일하는 중에는 AI가 스스로 더 찾아 읽습니다 | [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) · Claude Code와 Codex의 훅 | |
| **⑤ 이어서 일하기**<br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | 공식 CLI를 고치지 않고 그대로 실행합니다. Moda의 코드 작업은 세션마다 git 사본에서 돌고, 같은 파일을 고치면 서로 알려 줍니다 | [git](https://git-scm.com) · [Codex CLI](https://github.com/openai/codex) · [Playwright](https://playwright.dev) · [sandbox-runtime](https://github.com/anthropics/sandbox-runtime) | [Orca](https://github.com/stablyai/orca)(작업마다 사본) · [OpenDive](https://github.com/elreco/opendive)(Chrome 직접 연결) |

### 왜 벡터를 쓰지 않나

필요한 것은 비슷한 글이 아니라 "그때 무엇을 정했고 어디를 고쳤나"입니다. 그래서 세션을 조각내 벡터로 바꾸는 대신, 모델이 목록을 읽고 고른 대목의 원문을 봅니다.

| 질문 22개로 잰 값 | 찾아야 할 세션을 찾음 | 고른 세션이 맞음 |
|---|---|---|
| 낱말과 파일의 점수로 고르기 | 43% | 10% |
| 빠른 모델이 고르기 | 84 ~ 86% | 84 ~ 88% |

한 사람의 세션으로 잰 값이라 다른 곳에서는 다를 수 있습니다. 관련 세션을 찾아 붙이므로 넓게 보면 이것도 RAG입니다. AI 모델을 학습시키지는 않습니다.

권한, 화면 조작, 서버 구조까지의 설계와 오픈소스 전체 목록은 [시스템 설계와 오픈소스](docs/오픈소스.md)에, 세션 설계의 자세한 기록은 [세션](docs/세션.md)에 있습니다.

## 연결한 만큼 함께 일합니다

| 연결한 것 | Moda가 하는 일 |
|---|---|
| **Moida 앱만** | 앱이나 화면에 떠 있는 O.D에게 말하면 그 컴퓨터의 파일 · 명령 · 브라우저 · 앱으로 일합니다 |
| **앱 + Claude Code · Codex** | 위에 더해 쓰던 도구의 첫 질문에 지난 세션을 붙여 주고, 그 도구에서 맡긴 일도 받습니다 |
| **앱 없이 MCP만** | 서버의 Moda에게 일을 맡기고, 권한을 주면 지난 세션도 읽습니다. 그 컴퓨터를 직접 다루지는 못합니다 |

## 내 컴퓨터는 내가 정합니다

- **허락한 만큼만.** 폴더 · 앱 · 명령 권한을 컴퓨터마다 따로 줍니다. 앱에서 언제든 끄고 멈춥니다.
- **쓰던 AI 그대로.** 그 컴퓨터에 로그인한 Claude나 Codex로 일합니다. 앱이 꺼져 있으면 일은 기다립니다.
- **위험한 일은 사람이.** 머지 · 바깥 게시는 사람이 승인하고, 결제는 AI가 하지 못합니다. 컴퓨터에서 지우거나 보낼 때는 그 화면에 확인 창이 뜹니다.
- **비밀번호는 AI에게 가지 않습니다.** 비밀번호 · 결제 정보 · 인증 번호는 사람이 직접 넣습니다.
- **팀으로 쓰면** 같은 서버의 세션은 팀원 모두가 봅니다. 컴퓨터는 주인이 허락한 만큼만 쓸 수 있습니다. 모으지 않을 폴더는 앱에서 정합니다.

## 시작하기

| 나는 | 할 일 |
|---|---|
| 처음 쓰는 사람 | [서버 설치](#서버-설치) → [앱 설치](#앱-설치) |
| 이미 있는 서버에 초대받은 팀원 | [앱 설치](#앱-설치)만 |

## 앱 설치

> 앱은 **Moida 서버가 있어야** 씁니다. 정식 출시 전이라 [Releases](https://github.com/KangminNa/Moida/releases)에 공개한 버전이 아직 없을 수 있습니다. 그때는 아래 [개발자용](#개발자용)의 방법으로 직접 빌드합니다.

| 컴퓨터 | 받을 파일 |
|---|---|
| Windows | `Moida.Hub_<버전>_x64-setup.exe` |
| Mac (M1 이후, Apple 실리콘) | `Moida.Hub_<버전>_aarch64.dmg` |
| Mac (Intel) | `Moida.Hub_<버전>_x64.dmg` |
| Linux | `.deb` 또는 `.AppImage` |

설치하면 작업 표시줄(Mac은 메뉴 막대)에 **O.D** 아이콘이 생깁니다. 누르면 세 단계가 나옵니다.

1. **연결**: 서버 주소(예: `https://moida.example.com`)를 넣고, 열린 브라우저에서 로그인해 이 컴퓨터를 승인합니다.
2. **내 AI**: 내 Claude나 Codex 구독으로 로그인합니다. 하나만 있어도 됩니다.
3. **쓸 곳**: Moda가 쓸 앱과 작업 폴더를 고릅니다. Claude Code · Codex를 쓰면 여기서 함께 연결합니다.

Linux에서 `.AppImage`를 쓰면 `bubblewrap` · `socat` · `ripgrep`을 따로 설치합니다. 빌드와 테스트를 격리해서 돌리는 데 씁니다. 없으면 돌릴 때마다 묻습니다. `.deb`는 함께 설치됩니다.

창을 닫아도 아이콘으로 남아 있습니다. 완전히 끄려면 아이콘 메뉴의 **종료**를 누릅니다.

**처음 열 때 막히면** (아직 코드 서명을 하지 않은 버전이라서 그렇습니다)
- Windows: "Windows의 PC 보호" 창에서 **추가 정보 → 실행**
- Mac: 앱을 **우클릭 → 열기**, 또는 시스템 설정 › 개인정보 보호 및 보안에서 **그래도 열기**
- Mac에서 데스크톱 앱까지 다루게 하려면 시스템 설정 › 개인정보 보호 및 보안 › **손쉬운 사용**과 **화면 기록**에서 Moida Hub를 켭니다. 앱을 새 버전으로 바꾸면 한 번 다시 켜야 합니다. 켰는데도 앱에 꺼짐으로 보이면 앱의 설정 › 권한에서 **다시 맞추기**를 누릅니다.

## 서버 설치

필요한 것: Docker Compose가 되는 리눅스 서버(메모리 2GB 이상), 도메인 하나.

**1. 받아서 띄우기**

```bash
git clone https://github.com/KangminNa/Moida.git && cd Moida
cp .env.example .env
```

`.env`에서 네 줄을 채웁니다.

```ini
COMPOSE_FILE=docker-compose.prod.yml
DB_PASSWORD=<긴 임의 값>
MOIDA_SECRET_KEY=<openssl rand -base64 32 결과>
MOIDA_WEB_URL=https://moida.example.com
```

```bash
docker compose up -d --build
```

```bash
docker compose logs server | grep 설치
```

마지막 명령이 **설치 코드**를 보여 줍니다.

**2. https 연결** (Caddy 예시)

```caddyfile
moida.example.com {
	@server path /api/* /mcp /mcp/* /oauth/* /.well-known/*
	reverse_proxy @server 127.0.0.1:4000
	reverse_proxy 127.0.0.1:3000
}
```

**3. 처음 설정**: `https://moida.example.com/install`을 열고 설치 코드 → 관리자 계정 순서로 진행합니다.

**4. 서버의 AI 로그인**: 웹 화면의 설정 › AI에서 Claude 또는 ChatGPT 구독으로 로그인합니다. 서버에서 도는 일에 씁니다. 각 컴퓨터의 일은 그 앱에서 로그인한 AI로 합니다.

**5. 컴퓨터 붙이기**: 위의 [앱 설치](#앱-설치)를 따라 합니다.

업데이트는 `git pull && docker compose up -d --build`입니다. 자세한 설치와 문제 해결은 [설치 문서](docs/설치.md)에 있습니다.

## 지금 상태

정식 출시 전입니다. 코드 기여는 아직 받지 않습니다.

| 기능 | 상태 |
|---|---|
| 서버: 대화 · 승인 · 파일 · 서버 브라우저 · GitHub 코드 작업 | 됨 |
| 세션: Claude Code · Codex 모으기 · 새 대화에 붙이기 | 됨 |
| 앱: 그 컴퓨터에서 Moda 실행 · 파일 · 명령 · 브라우저 | 됨 |
| 앱: 데스크톱 앱 조작 (Windows · Mac) | 됨 |
| 앱: Claude Code · Codex에서 Moda에게 맡기기 | 됨 |
| 앱: 같은 일을 Claude와 Codex에 맡겨 비교하기 · 같은 파일 알려 주기 | 만듦. 설치한 앱에서 확인 전 |
| 되풀이된 지적을 규칙으로 | 만듦. 실제 세션으로 확인 전 |
| 앱 코드 서명 (Windows · Mac) | 남음 |
| 실제 운영 서버에서의 확인 | 남음 |

## 개발자용

<details>
<summary>구조 · 개발 명령 · 문서</summary>

### 구조

```mermaid
flowchart LR
  subgraph server [내 서버]
    WEB[web<br/>콘솔]
    API["server<br/>/api · /mcp · /api/hub"]
    DB[(Postgres)]
    RUN["runner<br/>Moda (Claude · Codex CLI)"]
    CODE[코드 작업 샌드박스 · egress]
  end
  subgraph pc [내 컴퓨터들]
    HUB["Moida 앱<br/>Moda (Claude · Codex CLI)"]
    CC[Claude Code · Codex]
  end
  WEB --> API
  API --> DB
  RUN -- MCP --> API
  CODE -- MCP --> API
  HUB -- "웹소켓 하나 (protocol.v1)" --> API
  CC -- "지난 세션 · 맡기기" --> HUB
  CC -. "앱 없이 MCP" .-> API
```

- 서버 본체에는 AI가 없습니다. AI 일은 러너(서버의 별도 컨테이너나 각 컴퓨터의 Moida 앱 안)가 받아 공식 CLI(`claude -p` · `codex exec`)로 처리합니다.
- 어떤 컴퓨터를 대상으로 한 대화는 그 컴퓨터의 앱에서 돕니다. 세션의 원본은 서버에 모입니다.
- 코드와 설계 문서에서는 Moida 앱을 "허브"라고 부릅니다.

| 실행 단위 | 하는 일 | DB |
|---|---|---|
| web | Next.js 콘솔. 서버 API만 부릅니다 | 닿지 않음 |
| server | 모든 쓰기와 권한 판단, MCP 입구, 허브 웹소켓 | 읽기 · 쓰기 |
| worker | server와 같은 이미지. outbox 이벤트와 마감 일 | 읽기 · 쓰기 |
| runner | Moda(AI CLI)를 돌립니다. MCP로만 서버와 이야기합니다 | 닿지 않음 |
| 코드 샌드박스 · egress | 코드 일만 도는 Docker 컨테이너. 바깥은 허용 목록의 호스트로만 | 닿지 않음 |
| Moida 앱 (`apps/hub`) | Tauri 앱 + Node core + 러너 + 데스크톱 조작(Rust `moida-desk`) | 닿지 않음 |

### 개발

```bash
pnpm install
cp .env.example .env     # MOIDA_SECRET_KEY= 뒤에 pnpm secret:new 결과
pnpm dev                 # db → migrate → server(:4000) · worker → web(:3000)
pnpm install-code        # http://localhost:3000/install 에 넣을 코드
```

작업을 마치기 전에 `pnpm check`와 `pnpm test`를 통과시킵니다. 명령과 규칙 전체는 [AGENTS.md](AGENTS.md).

```
apps/server/     NestJS. 모듈 platform · account · vault · task · drive · session · hub · mcp
apps/web/        Next.js 콘솔
apps/runner/     러너 (Moda를 돌리는 프로세스)
apps/egress/     코드 샌드박스의 나가는 프록시
apps/hub/        Moida 앱: src/ core(TypeScript) · app/ 화면 · tauri/ 앱(Rust) · desk/ 데스크톱 조작(Rust)
apps/extension/  브라우저 확장
packages/        cli(moida connect · session push) · transcript(세션 파서) · secrets(비밀값 가리기)
db/              Postgres 이미지와 SQL 마이그레이션
skills/          Moda의 스킬과 지시문 틀
docs/            설계 문서
```

**Moida 앱 빌드** (Rust stable, Node 24, Linux는 [Tauri 준비물](https://v2.tauri.app/start/prerequisites/)):

```bash
pnpm --filter @moida/hub build:app
```

**릴리스**: 태그 `hub-v<버전>`을 올리면 GitHub Actions(`hub-release.yml`)가 그 버전으로 설치 파일을 만들어 **초안** 릴리스에 붙입니다. 코드의 버전은 따로 올리지 않아도 됩니다. 초안을 확인하고 공개하는 것은 사람입니다.

### 문서

| 문서 | 내용 |
|---|---|
| [시스템 설계와 오픈소스](docs/오픈소스.md) | 어떻게 설계했고 어떤 오픈소스를 어디에 썼는지 |
| [설치](docs/설치.md) | 운영 설치, 서버 브라우저, 코드 샌드박스, 백업, 문제 해결 |
| [기획서](docs/기획서.md) | 무엇을 왜 만드는지, 원칙, 단계, 결정 기록 |
| [허브](docs/허브.md) · [세션](docs/세션.md) | Moida 앱 · 권한 · 확인 창 · 릴리스, 세션 모으기 |
| [운영](docs/운영.md) | Moda 에이전트, 검토, 승인 |
| [객체 설계](docs/객체설계.md) · [테이블 설계](docs/테이블설계.md) · [API 설계](docs/API설계.md) | 서버 코드, 표, REST와 MCP |
| [지나온 단계](docs/지나온단계.md) | 단계마다의 기록 |
| [AGENTS.md](AGENTS.md) | 이 저장소에서 일하는 규칙 |

</details>

## 라이선스

[AGPL-3.0](LICENSE). Moida를 고쳐서 서비스로 운영하면 고친 코드를 공개해야 합니다.

---

<a id="english"></a>

<div align="center">

<img src="docs/od/work.svg" width="128" alt="O.D typing on a keyboard">

# Moida in English

**An open-source agent that keeps your AI tools and sessions in one place**

[한국어](#moida) · **English**

[How people use it](#how-people-use-it) · [What makes it different](#what-makes-it-different) · [System design](#system-design-built-around-sessions) · [Getting started](#getting-started) · [Status](#status)

</div>

AI tools keep multiplying, and sessions pile up separately for every tool, computer and person.
Moida collects your sessions and your team's on your own server. Its agent, **Moda**, finds what matters there and carries the work on. The character above is **O.D**, Moda's face.

The app and the web console are in Korean for now.

## How people use it

Minji is a developer who uses both Codex and Claude Code at work, has another computer at home, and shares a repository with a teammate, Jieun.

| &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | Minji's day |
|:---:|---|
| <img src="docs/od/work.svg" width="96" alt="O.D typing"> | **At work, Minji fixes a coupon bug with Codex.**<br>The Moida app saves that session to the server. |
| <img src="docs/od/hand.svg" width="96" alt="O.D reaching out"> | **Then Minji opens Claude Code and types "let's finish the coupon bug".**<br>Moida finds the Codex session and attaches the relevant parts to that first question, so nothing has to be explained again. Told to "let Moda check the screen", Claude Code hands it over, and Moda checks it in the browser on the work laptop. |
| <img src="docs/od/wait.svg" width="96" alt="O.D raising a hand"> | **Jieun is editing the same file.**<br>Both of them are told before they merge: "Jieun's Codex is editing charge.ts too." |
| <img src="docs/od/done.svg" width="96" alt="O.D smiling"> | **At home, Minji opens the app and asks "how far did I get with the coupon work?"**<br>Moda finds the work done at the office, answers, and continues. Merging stays with a person. |

Other people use it like this.

| Who | How |
|---|---|
| **Seoyeon, office worker** | When an internal message arrives, Moda reads it and the posts it links to, then writes to-do cards. Seoyeon decides which ones to start |
| **Hyunwoo, team lead** | Sees the team's sessions on one web board, answers waiting questions and approves merges |
| **Doyun, solo builder** | Gives the same task to Claude and Codex, compares the changes and test results, and keeps one |

Collecting sessions, attaching past sessions, handing work over from other tools and showing sessions you opened yourself are all off at first. You turn them on one by one in the app's **연결** (Connections) tab.

## What makes it different

Plenty of tools collect or search sessions. Moida also carries that memory **into the next piece of work**.

- **Pick up a teammate's work.** Take over a teammate's session up to the point you choose, as a new session of your own. The original stays as it was, and the work runs on your computer and your subscription. Their permissions and approvals do not come along.
- **Memory leads to action.** Moida does not stop at showing what it found. It continues with the files, commands and browser of a computer you allowed. A teammate's computer can be used too, within the apps, folders and time its owner grants.
- **If unsure, it adds nothing.** When it cannot choose the right session in time for Claude Code or Codex, it sends your question as it is rather than adding the wrong memory.

## System design built around sessions

**Memory lives on the server. Thinking and doing happen on each computer.** The server itself runs no AI.

```mermaid
flowchart TB
  subgraph pc ["1 Collect: the Moida app on each computer"]
    direction LR
    TOOL["Claude Code, Codex, Moda sessions"] --> APP["Send only what is new"]
  end
  subgraph server ["2 Organize: your server (no AI)"]
    direction LR
    RAW["Original<br/>kept as is"] --> TURN["Turns<br/>question, outcome, files"]
  end
  subgraph pick ["3 Choose: a fast model"]
    direction LR
    A["Up to 150 listed"] --> B["Up to 5 sessions"] --> C["Up to 10 turns"]
  end
  subgraph work ["4 Hand over, 5 Carry on"]
    direction LR
    PLAN["Pack to a character budget"] --> GO["Claude Code, Codex, Moda"]
  end
  pc --> server --> pick --> work
```

### Design and open source at each step

**Uses** lists open source we depend on. **Learned from** lists projects whose approach we studied before writing our own code.

| Step | Design | Uses | Learned from |
|---|---|---|---|
| **1&nbsp;Collect** | The app sends only the bytes added to a session file. After a break it resumes from where the server left off. Passwords and tokens are masked in the text the AI reads | [Tauri](https://tauri.app) · [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) · rules from [gitleaks](https://github.com/gitleaks/gitleaks) | [claude-mem](https://github.com/thedotmack/claude-mem) · [codeg](https://github.com/spacering-net/codeg) · [ccusage](https://github.com/ccusage/ccusage) (reading session files) |
| **2&nbsp;Organize** | Everything from one human message to the next is a **turn**, stored with its question, outcome, files touched and failures. This uses rules, not AI, and is rebuilt from the original when the rules change | [PostgreSQL](https://www.postgresql.org) · [pg_bigm](https://github.com/pgbigm/pg_bigm) (Korean text search) · [postgres.js](https://github.com/porsager/postgres) | |
| **3&nbsp;Choose** | A fast model picks up to 5 sessions from a list, then up to 10 turns inside them. It also reads up to eight conclusions drawn from each finished session. Code sets the counts, time limits and order. In Moda's own chats, a scoring formula takes over if the model is late or fails | Our own code | |
| **4&nbsp;Hand&nbsp;over** | The original text of the chosen turns, with those sessions' conclusions, is packed into a character budget and attached to the first question. While working, the AI can look up more by itself | [MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) · Claude Code and Codex hooks | |
| **5&nbsp;Carry&nbsp;on** | The official CLIs run unmodified. Each of Moda's coding sessions works in its own git worktree, and people are told when they edit the same file | [git](https://git-scm.com) · [Codex CLI](https://github.com/openai/codex) · [Playwright](https://playwright.dev) · [sandbox-runtime](https://github.com/anthropics/sandbox-runtime) | [Orca](https://github.com/stablyai/orca) (a worktree per task) · [OpenDive](https://github.com/elreco/opendive) (direct Chrome connection) |

### Why there are no vectors

What you need is not similar text but "what did we decide, and what did we change?" So instead of cutting sessions into chunks and embedding them, a model reads a list and then the original text of the parts it picked.

| Measured on 22 questions | Sessions it should find, found | Picked sessions that were right |
|---|---|---|
| Scoring by words and files | 43% | 10% |
| A fast model choosing | 84 – 86% | 84 – 88% |

This was measured on one person's sessions, so your results may differ. Since it finds related sessions and attaches them, it is RAG in the broad sense. It does not train any AI model.

The full design and the complete list of open source are in [docs/오픈소스.md](docs/오픈소스.md) (Korean).

## Getting started

Moida is self-hosted: one server, plus the app on each computer.

**1. Server.** You need a Linux server with Docker Compose (2 GB of memory or more) and a domain.

```bash
git clone https://github.com/KangminNa/Moida.git && cd Moida
cp .env.example .env
```

Fill in four lines of `.env`.

```ini
COMPOSE_FILE=docker-compose.prod.yml
DB_PASSWORD=<a long random value>
MOIDA_SECRET_KEY=<output of: openssl rand -base64 32>
MOIDA_WEB_URL=https://moida.example.com
```

```bash
docker compose up -d --build
```

```bash
docker compose logs server | grep 설치
```

The last command prints the install code. Put HTTPS in front with the [Caddy example above](#서버-설치), open `https://moida.example.com/install`, and enter the code to create the admin account. Then sign in to Claude or ChatGPT under 설정 › AI (Settings › AI).

**2. App.** Install it from [Releases](https://github.com/KangminNa/Moida/releases) on Windows, macOS or Linux. Before the first public release that page may be empty; in that case, build it yourself with `pnpm --filter @moida/hub build:app`. The app then walks you through three steps: connect to your server, sign in to your own Claude or Codex, and choose the apps and folders Moda may use.

The app is not code-signed yet, so Windows and macOS will warn you when you first open it.

### You stay in control

- **Only what you allow.** Folders, apps and commands are permitted separately on each computer, and you can turn them off at any time.
- **People decide the risky things.** Merging and publishing need a person's approval, and AI cannot make payments. Deleting or sending something on a computer opens a confirmation on that screen.
- **Passwords never go through the AI.** People type passwords, payment details and verification codes themselves.
- **Teams share sessions.** Everyone on the same server can see all of its sessions. Each person chooses folders to leave out, and other people's computers can be used only as far as their owners allow.

## Status

Pre-release. We are not accepting code contributions yet.

| Feature | Status |
|---|---|
| Server: chat, approvals, files, server browser, GitHub code tasks | Working |
| Sessions: collecting from Claude Code and Codex, attaching to new chats | Working |
| App: running Moda, files, commands, browser, desktop apps (Windows, macOS) | Working |
| App: comparing Claude and Codex on one task, same-file notices | Built, not yet checked in an installed app |
| Turning repeated feedback into rules | Built, not yet checked with real sessions |
| Code signing (Windows, macOS) | To do |
| Checking on a real production server | To do |

## License

[AGPL-3.0](LICENSE). If you modify Moida and run it as a service, you must publish your modified code.
