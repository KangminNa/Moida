<div align="center">

<img src="docs/moida.svg" width="88" alt="Moida">

# Moida

**여러 AI와 세션을 한곳에서 관리하는 오픈소스 에이전트**

![License](https://img.shields.io/badge/license-AGPL--3.0-blue)
![Status](https://img.shields.io/badge/status-pre--release-orange)

[무엇인가](#무엇인가) · [시작하기](#시작하기) · [앱 설치](#앱-설치) · [서버 설치](#서버-설치) · [지금 상태](#지금-상태) · [개발자용](#개발자용)

</div>

---

## 무엇인가

AI 도구와 기능은 계속 늘어나고, 세션은 도구마다 · 컴퓨터마다 · 사람마다 따로 쌓입니다.
Moida는 나와 팀의 세션, 여러 AI 도구를 내 서버 한곳에서 관리합니다. 에이전트 **Moda**가 거기서 필요한 것을 찾아 이어서 일합니다.

### 할 수 있는 일

| | |
|---|---|
| **세션 모으기** | Claude Code와 Codex에서 한 작업을 원본 그대로 한곳에 모읍니다 |
| **지난 작업 이어 가기** | 새 대화를 시작하면 관련된 세션을 찾아 붙여 줍니다 |
| **팀과 함께 쓰기** | 팀원의 세션도 함께 찾고, 허락받은 컴퓨터에 일을 맡깁니다 |
| **도구 연결하기** | MCP와 API를 붙여 두면 Moda가 필요할 때 골라 씁니다 |
| **내 컴퓨터에서 일하기** | 파일 · 명령 · 브라우저 · 데스크톱 앱을 다룹니다 |
| **일 맡기기** | 코드를 고쳐 GitHub PR을 올리고, 큰 일은 나눠서 나란히 하고, 정한 시간마다 되풀이합니다 |

### 이렇게 만들었습니다

- **RAG 없이.** 세션을 조각내 벡터로 바꾸지 않습니다. 원본을 그대로 두고, 최근 세션과 낱말이 겹치는 세션의 목록에서 AI가 관련된 것을 골라 필요한 대목을 직접 읽습니다. 자세한 설계는 [시스템 설계와 오픈소스](docs/오픈소스.md)에 있습니다.
- **하네스를 새로 만들지 않고.** Claude Code와 Codex를 그대로 실행합니다. 그 도구가 좋아지면 Moda도 함께 좋아집니다.
- **오픈소스로.** 코드를 모두 공개합니다(AGPL-3.0). 내 서버에 직접 설치하고 세션 원본도 그 서버에 보관합니다.

### 기억은 내 서버에, 일은 내 컴퓨터에서

```
               내 Moida 서버
        지난 세션 · 할 일 · 진행 상황
           ↑↓               ↑↓
    회사 노트북의 앱     집 컴퓨터의 앱
      Moda가 일함         Moda가 일함
           ↑
  Claude Code · Codex에서 부르기
```

예를 들면 이렇게 이어집니다.

1. 회사에서 Codex로 쿠폰 버그를 고칩니다. 그 세션이 내 서버에 모입니다.
2. Claude Code에서 "이 화면 확인은 Moda에게 맡겨"라고 합니다. Moda가 회사 노트북의 브라우저를 열어 확인합니다.
3. 집에서 앱을 열고 "쿠폰 작업 어디까지 했지?"라고 묻습니다. Moda가 회사에서 한 일을 찾아 답합니다.

### 연결한 만큼 함께 일합니다

| 연결한 것 | Moda가 하는 일 |
|---|---|
| **Moida 앱만** | 앱이나 화면에 떠 있는 O.D에게 말하면 그 컴퓨터의 파일 · 명령 · 브라우저 · 앱으로 일합니다 |
| **앱 + Claude Code · Codex** | 위에 더해 쓰던 도구의 첫 질문에 지난 세션을 붙여 주고, 그 도구에서 맡긴 일도 받습니다 |
| **앱 없이 MCP만** | 서버의 Moda에게 일을 맡기고, 권한을 주면 지난 세션도 읽습니다. 그 컴퓨터를 직접 다루지는 못합니다 |

세션 모으기, 지난 세션 붙이기, 도구에서 맡기기는 처음에 꺼져 있습니다. 앱의 **연결** 탭에서 하나씩 켭니다.

### 내 컴퓨터는 내가 정합니다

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
| 지난 세션에서 되풀이된 규칙을 뽑아 정리하기 | 없음 |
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
packages/        cli(moida connect · session push) · transcript(세션 파서)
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
