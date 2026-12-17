<div align="center">

<img src="docs/moida.svg" width="88" alt="Moida">

# Moida

**내 서버 하나에서 도는 Personal AI OS**

서버가 컨트롤 센터이고, 컴퓨터마다 깐 Moida 허브가 손이 됩니다.<br>
Moda 에이전트가 내 세션들을 context로 삼아 내 컴퓨터들의 브라우저 · 파일 · 셸로 일하고, 사람은 승인만 합니다.

![License](https://img.shields.io/badge/license-AGPL--3.0-blue)
![Node](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)
![Tauri](https://img.shields.io/badge/hub-Tauri%202-24C8DB?logo=tauri&logoColor=white)
![Status](https://img.shields.io/badge/status-pre--release-orange)

[빠른 시작](#빠른-시작) · [허브 앱](#허브-앱-설치) · [구조](#구조) · [개발](#개발) · [문서](#문서)

</div>

---

## Moida가 하는 일

| | |
|---|---|
| **대화** | 콘솔에서 Moda 에이전트와 대화합니다. Moda가 계획을 세우고 자기 자신을 여럿 띄워 코드(GitHub PR) · 브라우저 · 내 컴퓨터 일을 나란히 하고, 검토 루프(기계 검사 → 점수 → 판단)를 거친 마지막 결과만 보여 줍니다 |
| **세션 모으기** | 여러 컴퓨터의 Claude Code · Codex 세션을 서버에 원본으로 모읍니다. Moda는 필요한 만큼만 찾아 읽고 이어서 일합니다 |
| **허브** | 컴퓨터마다 Moida 허브 앱을 깔면, 사람이 웹에서 컴퓨터마다 준 권한 안에서 Moda가 그 컴퓨터의 브라우저 · 파일 · 셸을 씁니다. 허브에는 AI의 판단이 없고 손만 있습니다 |
| **승인** | 머지 · 바깥 게시 · 전송 · 지우기 · 돈 · 권한은 사람이 승인합니다. 보내기 · 지우기 같은 동작은 그 컴퓨터의 확인 창에서 사람이 누릅니다 |

> **상태**: 서버(대화 · 프로젝트 · 승인 · 파일 · 서버 브라우저 · 코드 칸 · 세션 모으기)와 허브(H1 연결 · H2 브라우저 손 · H3 파일 · 셸 손 · 자동 규칙 · H1b 설치 앱)를 만들었습니다. 다음은 데스크톱 손(H4)과 Android 허브(H5)입니다. 정식 배포 전이라 코드 기여는 아직 받지 않습니다.

## 빠른 시작

필요한 것: Docker Compose가 있는 리눅스 서버(RAM 2GB 이상), 도메인, git.

**1. 서버 띄우기**

```bash
git clone https://github.com/KangminNa/Moida.git && cd Moida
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

컨테이너 여러 개(db · migrate · server · worker · web · runner)가 함께 도는 구성입니다. 이미지 하나만 지어 띄우면 동작하지 않습니다.

**2. https 프록시** (Caddy 예시. 서버 · 웹 포트는 127.0.0.1에서만 열립니다)

```caddyfile
moida.example.com {
	@server path /api/* /mcp /oauth/* /.well-known/*
	reverse_proxy @server 127.0.0.1:4000
	reverse_proxy 127.0.0.1:3000
}
```

**3. 설치 마법사**: `https://moida.example.com/install`에서 설치 코드 → 관리자 계정 → 사이트 정보 → 플러그인 → 첫 기기 순서로 진행합니다.

**4. AI 로그인**: 콘솔 › 설정 › AI에서 Claude 또는 ChatGPT 구독으로 로그인하면 서버의 Moda가 일을 시작합니다.

**5. 컴퓨터 붙이기**: 아래 [허브 앱](#허브-앱-설치)을 깔고 블로그 주소로 로그인한 뒤, 콘솔 › 컴퓨터에서 권한을 줍니다.

업데이트는 `git pull && docker compose up -d --build`입니다. 서버 브라우저, 코드 칸, 백업, 문제 해결은 [설치 문서](docs/설치.md)에 있습니다.

## 허브 앱 설치

[Releases](https://github.com/KangminNa/Moida/releases)에서 내 컴퓨터에 맞는 파일을 받습니다.

| 컴퓨터 | 파일 |
|---|---|
| Windows | `Moida Hub_<판>_x64-setup.exe` (또는 `.msi`) |
| macOS (Apple 실리콘) | `Moida Hub_<판>_aarch64.dmg` |
| macOS (Intel) | `Moida Hub_<판>_x64.dmg` |
| Linux | `.deb` 또는 `.AppImage` |

설치하면 트레이(메뉴 막대)에 O.D가 생깁니다. 눌러서 블로그 주소를 넣으면 브라우저가 열리고, 그 컴퓨터를 허브로 승인하면 붙습니다. 창을 닫아도 트레이에 남고, 끄려면 트레이 메뉴의 **종료**.

> 아직 서명하지 않은 판이면 처음 한 번 OS가 막습니다. macOS는 앱을 **우클릭 → 열기**, Windows는 SmartScreen에서 **추가 정보 → 실행**을 누릅니다.

허브가 하는 일과 막는 일(권한 · 확인 창 · 자동 규칙)은 [허브 문서](docs/허브.md)에 있습니다.

### 내 컴퓨터의 Claude Code · Codex 세션

이 저장소를 받아 `pnpm install` 한 뒤:

```bash
pnpm moida connect https://moida.example.com               # Claude Code를 블로그에 연결
pnpm moida session push                                    # 이 컴퓨터의 세션을 서버로 옮기기
```

## 구조

```mermaid
flowchart LR
  subgraph server [내 서버 · 컨트롤 센터]
    WEB[web<br/>콘솔]
    API["server<br/>/api · /mcp · /api/hub"]
    DB[(Postgres<br/>대화 · 승인 · 세션 · 허브)]
    RUN["runner<br/>Moda (Claude · Codex CLI)"]
    CODE[코드 칸 · egress]
  end
  subgraph pc [내 컴퓨터들]
    HUB["Moida 허브<br/>브라우저 · 파일 · 셸"]
    CC[Claude Code · Codex]
  end
  WEB --> API
  API --> DB
  RUN -- MCP --> API
  CODE -- MCP --> API
  HUB -- "웹소켓 하나 (protocol.v1)" --> API
  CC -- "세션 push · MCP" --> API
```

1. **서버 본체에는 AI가 없습니다.** 서버는 데이터 · 권한 · 승인만 다룹니다. AI 일은 표에 남고 러너(서버의 별도 컨테이너)가 빌려 가서 공식 CLI(`claude -p` · `codex exec`)로 처리합니다.
2. **생각은 서버의 Moda만 합니다.** 허브는 Moda가 쓴 스크립트를 그 컴퓨터에서 규칙(L1)과 빠른 모델(L2)로 빠르게 돌릴 뿐, 무엇을 할지는 정하지 않습니다.
3. **위험한 동작은 사람이 합니다.** 서버가 승인 없이는 받지 않고, 허브는 그 컴퓨터 앞의 사람이 확인 창에서 누르기 전에는 하지 않습니다. 비밀번호 · 결제 · 인증 번호는 AI를 거치지 않습니다.

| 실행 단위 | 하는 일 | DB |
|---|---|---|
| web | Next.js 콘솔. 서버 API만 부릅니다 | 닿지 않음 |
| server | 모든 쓰기와 권한 판단, MCP 입구, 허브 웹소켓 | 읽기 · 쓰기 |
| worker | server와 같은 이미지. outbox 이벤트와 마감 일 | 읽기 · 쓰기 |
| runner | Moda(AI CLI)를 돌립니다. MCP로만 서버와 이야기합니다 | 닿지 않음 |
| 코드 칸 · egress | 코드 일만 도는 Docker 칸. 바깥으로는 허용 목록의 호스트로만 | 닿지 않음 |
| 허브 (`apps/hub`) | 사람 컴퓨터의 Tauri 앱 + Node core. 서버와 웹소켓 하나 | 닿지 않음 |

## 개발

```bash
pnpm install
cp .env.example .env     # MOIDA_SECRET_KEY= 뒤에 pnpm secret:new 결과
pnpm dev                 # db → migrate → server(:4000) · worker → web(:3000)
pnpm install-code        # http://localhost:3000/install 에 넣을 코드
```

작업을 마치기 전에 `pnpm check`(린트 · 타입 · 모듈 경계 · 구조 · 규칙 · 안 쓰는 코드)와 `pnpm test`를 통과시킵니다. 명령과 규칙 전체는 [AGENTS.md](AGENTS.md).

```
apps/server/     NestJS. 모듈 platform · account · vault · task · drive · session · hub · mcp
apps/web/        Next.js 콘솔
apps/runner/     러너 (Moda를 돌리는 프로세스)
apps/egress/     코드 칸의 나가는 프록시
apps/hub/        허브: src/ core(TypeScript) · app/ 화면 · tauri/ 앱 껍데기(Rust)
apps/extension/  브라우저 확장
packages/        cli(moida connect · session push) · transcript(세션 파서)
db/              Postgres 이미지와 SQL 마이그레이션
skills/          Moda의 스킬과 지시문 틀
docs/            설계 문서
```

**허브 앱 빌드** (Rust stable, Node 24, Linux는 `libwebkit2gtk-4.1-dev` 등 [Tauri 준비물](https://v2.tauri.app/start/prerequisites/)):

```bash
pnpm --filter @moida/hub build:app     # Node 받기(SHASUMS256 확인) → core 빌드 → tauri build
```

릴리스는 태그 `hub-v<판>`을 올리면 GitHub Actions(`hub-release.yml`)가 Windows · macOS · Linux 설치 파일을 만들어 **초안** 릴리스에 붙입니다. 초안을 확인하고 공개하는 것은 사람입니다. 판은 `apps/hub/package.json`과 `apps/hub/tauri/Cargo.toml`에 같이 적습니다.

### 기술 스택

| 영역 | 쓰는 것 |
|---|---|
| 서버 | NestJS, TypeScript, PostgreSQL 17(pgvector · pg_bigm), drizzle-orm(쿼리 빌더로만), dbmate |
| AI 연결 | MCP(Streamable HTTP), OAuth 2.1, Claude Code · Codex CLI |
| 웹 | Next.js App Router, React, Tiptap · Yjs |
| 허브 | Tauri 2(Rust), Node 24, playwright-core(브라우저 손) |
| 격리 | Docker 칸, egress 허용 목록 프록시, Chrome(CDP) |
| 품질 | Biome, tsc, knip, `node:test`, 자체 검사(모듈 경계 · 구조 · 규칙 · 스킬) |

## 문서

| 문서 | 내용 |
|---|---|
| [설치](docs/설치.md) | 운영 설치, 서버 브라우저, 코드 칸, 백업, 문제 해결 |
| [기획서](docs/기획서.md) | 무엇을 왜 만드는지, 원칙, 단계, 결정 기록 |
| [허브](docs/허브.md) · [세션](docs/세션.md) | 허브 앱 · 연결 · 손 · 자동 규칙 · 릴리스, 세션 모으기 |
| [운영](docs/운영.md) | Moda 에이전트, 검토 루프, 승인 (Moida 2 설계 원본) |
| [객체 설계](docs/객체설계.md) · [테이블 설계](docs/테이블설계.md) · [API 설계](docs/API설계.md) | 서버 코드, 표, REST와 MCP |
| [MCP](docs/MCP.md) · [브라우저](docs/브라우저.md) · [코드 작업](docs/코드작업.md) | 바깥 MCP 연결, 서버 브라우저, 코드 칸 |
| [지나온 단계](docs/지나온단계.md) · [보관 형식](docs/보관형식.md) | 단계마다의 기록, 백업 zip과 복원 |
| [AGENTS.md](AGENTS.md) | 이 저장소에서 일하는 규칙 (사람과 AI 도구 공통) |

## 라이선스

[AGPL-3.0](LICENSE). Moida를 고쳐서 서비스로 운영하면 고친 코드를 공개해야 합니다.
