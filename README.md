<div align="center">

<img src="docs/moida.svg" width="88" alt="Moida">

# Moida

**내 서버에 깔아 두고, 내 컴퓨터들에서 대신 일하게 하는 AI**

![License](https://img.shields.io/badge/license-AGPL--3.0-blue)
![Status](https://img.shields.io/badge/status-pre--release-orange)

[무엇인가](#무엇인가) · [허브 앱 받기](#허브-앱-받기) · [서버 설치](#서버-설치) · [지금 상태](#지금-상태) · [개발자용](#개발자용)

</div>

---

## 무엇인가

웹 화면에서 AI(Moda 에이전트)에게 일을 말하면, Moda가 내 컴퓨터들의 브라우저 · 파일 · 터미널 · 데스크톱 앱을 직접 다뤄 일을 끝냅니다.
나는 결과를 보고 승인만 합니다.

예를 들면 이런 일입니다.

- "회사 노트북 다운로드 폴더에서 지난달 영수증만 골라 서버로 올려 줘"
- "어제 집 PC의 Claude Code에서 하던 리팩토링 이어서 하고 PR 만들어 줘"
- "맥에서 메모 앱 열고 오늘 회의록 붙여 넣어 줘"
- "이 사이트에서 가격표 모아서 표로 정리해 줘"

### 세 부분으로 되어 있습니다

| 부분 | 어디에 | 하는 일 |
|---|---|---|
| **Moida 서버** | 내가 빌린 리눅스 서버 하나 | 웹 화면(콘솔), 대화 · 승인 · 파일 저장, AI(Claude · Codex CLI)가 도는 곳 |
| **Moida 허브 앱** | 내 Windows · Mac · Linux 컴퓨터마다 | 서버의 지시를 받아 그 컴퓨터를 조작합니다. 스스로 판단하지 않습니다 |
| **세션 모으기** | 내 컴퓨터의 Claude Code · Codex | 여러 컴퓨터에서 했던 AI 대화를 서버에 모아, Moda가 이어서 일할 때 참고합니다 |

### 안전장치

- 컴퓨터마다 Moda가 쓸 수 있는 범위(폴더 · 앱 · 브라우저 · 터미널)를 웹에서 내가 정합니다.
- 지우기 · 보내기처럼 되돌리기 어려운 동작은 그 컴퓨터 화면에 확인 창이 뜨고, 앞에 앉은 사람이 눌러야 실행됩니다.
- 코드 머지 · 바깥 게시 · 결제 · 권한 바꾸기는 사람이 승인해야 합니다.
- 비밀번호 · 결제 정보 · 인증 번호는 AI에게 전달되지 않습니다.

## 허브 앱 받기

> 허브 앱은 **Moida 서버가 있어야** 씁니다. 서버가 없으면 먼저 [서버 설치](#서버-설치)를 하세요.

[Releases](https://github.com/KangminNa/Moida/releases)에서 내 컴퓨터에 맞는 파일을 받습니다.

| 컴퓨터 | 받을 파일 |
|---|---|
| Windows | `Moida.Hub_<버전>_x64-setup.exe` |
| Mac (M1 이후, Apple 실리콘) | `Moida.Hub_<버전>_aarch64.dmg` |
| Mac (Intel) | `Moida.Hub_<버전>_x64.dmg` |
| Linux | `.deb` 또는 `.AppImage` |

1. 설치하면 작업 표시줄(Mac은 메뉴 막대)에 **O.D** 아이콘이 생깁니다.
2. 아이콘을 눌러 내 서버 주소(예: `https://moida.example.com`)를 넣습니다.
3. 브라우저가 열리면 로그인하고 이 컴퓨터를 승인합니다.
4. 서버 웹 화면의 **컴퓨터** 메뉴에서 이 컴퓨터에 줄 권한을 고릅니다.

Linux에서 `.AppImage`를 쓰면 `bubblewrap` · `socat` · `ripgrep`을 따로 설치합니다. 빌드와 테스트를 격리해서 돌리는 데 씁니다. 없으면 돌릴 때마다 묻습니다. `.deb`는 함께 설치됩니다.

창을 닫아도 아이콘으로 남아 있습니다. 완전히 끄려면 아이콘 메뉴의 **종료**를 누릅니다.

**처음 열 때 막히면** (아직 코드 서명을 하지 않은 버전이라서 그렇습니다)
- Windows: "Windows의 PC 보호" 창에서 **추가 정보 → 실행**
- Mac: 앱을 **우클릭 → 열기**, 또는 시스템 설정 › 개인정보 보호 및 보안에서 **그래도 열기**
- Mac에서 데스크톱 앱까지 다루게 하려면 시스템 설정 › 개인정보 보호 및 보안 › **손쉬운 사용**과 **화면 기록**에서 Moida Hub를 켭니다.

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
	@server path /api/* /mcp /oauth/* /.well-known/*
	reverse_proxy @server 127.0.0.1:4000
	reverse_proxy 127.0.0.1:3000
}
```

**3. 처음 설정**: `https://moida.example.com/install`을 열고 설치 코드 → 관리자 계정 순서로 진행합니다.

**4. AI 로그인**: 웹 화면의 설정 › AI에서 Claude 또는 ChatGPT 구독으로 로그인합니다. 이때부터 Moda가 일할 수 있습니다.

**5. 컴퓨터 붙이기**: 위의 [허브 앱 받기](#허브-앱-받기)를 따라 합니다.

업데이트는 `git pull && docker compose up -d --build`입니다. 자세한 설치와 문제 해결은 [설치 문서](docs/설치.md)에 있습니다.

### 내 컴퓨터의 Claude Code · Codex 대화 모으기 (선택)

이 저장소를 받아 `pnpm install` 한 뒤 아래 두 명령을 차례로 실행합니다.

```bash
pnpm moida connect https://moida.example.com
```

```bash
pnpm moida session push
```

## 지금 상태

정식 출시 전입니다. 코드 기여는 아직 받지 않습니다.

| 기능 | 상태 |
|---|---|
| 서버: 대화 · 승인 · 파일 · 서버 브라우저 · GitHub 코드 작업 | 됨 |
| 세션 모으기 (Claude Code · Codex) | 됨 |
| 허브: 연결 · 브라우저 · 파일 · 터미널 · 파일 주고받기 | 됨 |
| 허브: 데스크톱 앱 조작 (Windows · Mac) | 됨 |
| 허브 Android 앱 | 다음 |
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
    HUB["Moida 허브"]
    CC[Claude Code · Codex]
  end
  WEB --> API
  API --> DB
  RUN -- MCP --> API
  CODE -- MCP --> API
  HUB -- "웹소켓 하나 (protocol.v1)" --> API
  CC -- "세션 push · MCP" --> API
```

- 서버 본체에는 AI가 없습니다. AI 일은 러너(서버의 별도 컨테이너)가 받아 공식 CLI(`claude -p` · `codex exec`)로 처리합니다.
- 무엇을 할지는 서버의 Moda만 정합니다. 허브는 Moda가 보낸 단계를 규칙대로 실행하고, 막힌 한 단계만 빠른 모델에게 묻습니다.

| 실행 단위 | 하는 일 | DB |
|---|---|---|
| web | Next.js 콘솔. 서버 API만 부릅니다 | 닿지 않음 |
| server | 모든 쓰기와 권한 판단, MCP 입구, 허브 웹소켓 | 읽기 · 쓰기 |
| worker | server와 같은 이미지. outbox 이벤트와 마감 일 | 읽기 · 쓰기 |
| runner | Moda(AI CLI)를 돌립니다. MCP로만 서버와 이야기합니다 | 닿지 않음 |
| 코드 샌드박스 · egress | 코드 일만 도는 Docker 컨테이너. 바깥은 허용 목록의 호스트로만 | 닿지 않음 |
| 허브 (`apps/hub`) | Tauri 앱 + Node core + 데스크톱 조작(Rust `moida-desk`) | 닿지 않음 |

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
apps/hub/        허브: src/ core(TypeScript) · app/ 화면 · tauri/ 앱(Rust) · desk/ 데스크톱 조작(Rust)
apps/extension/  브라우저 확장
packages/        cli(moida connect · session push) · transcript(세션 파서)
db/              Postgres 이미지와 SQL 마이그레이션
skills/          Moda의 스킬과 지시문 틀
docs/            설계 문서
```

**허브 앱 빌드** (Rust stable, Node 24, Linux는 [Tauri 준비물](https://v2.tauri.app/start/prerequisites/)):

```bash
pnpm --filter @moida/hub build:app
```

**릴리스**: 태그 `hub-v<버전>`을 올리면 GitHub Actions(`hub-release.yml`)가 그 버전으로 설치 파일을 만들어 **초안** 릴리스에 붙입니다. 코드의 버전은 따로 올리지 않아도 됩니다. 초안을 확인하고 공개하는 것은 사람입니다.

### 문서

| 문서 | 내용 |
|---|---|
| [설치](docs/설치.md) | 운영 설치, 서버 브라우저, 코드 샌드박스, 백업, 문제 해결 |
| [기획서](docs/기획서.md) | 무엇을 왜 만드는지, 원칙, 단계, 결정 기록 |
| [허브](docs/허브.md) · [세션](docs/세션.md) | 허브 앱 · 권한 · 확인 창 · 릴리스, 세션 모으기 |
| [운영](docs/운영.md) | Moda 에이전트, 검토, 승인 |
| [객체 설계](docs/객체설계.md) · [테이블 설계](docs/테이블설계.md) · [API 설계](docs/API설계.md) | 서버 코드, 표, REST와 MCP |
| [지나온 단계](docs/지나온단계.md) | 단계마다의 기록 |
| [AGENTS.md](AGENTS.md) | 이 저장소에서 일하는 규칙 |

</details>

## 라이선스

[AGPL-3.0](LICENSE). Moida를 고쳐서 서비스로 운영하면 고친 코드를 공개해야 합니다.
