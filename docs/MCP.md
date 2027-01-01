# MCP 먼저와 통합 굳히기

에이전트가 정보를 찾거나 일할 때 **붙은 MCP 도구를 먼저** 쓰고, 반복되는 브라우저 일은 **통합**(Playwright 코드 + 입출력 형식)으로 굳혀 AI 없이 돌린다.
결정은 [기획서](기획서.md) 12장 2026-11-15 "MCP 먼저와 통합 굳히기". 서버 브라우저는 [브라우저](브라우저.md), 커넥터(원격 MCP)는 2차 7단계(task 모듈 `external-tool/`).

## 1. 하는 일

```
일이 들어옴 ─▶ 맞는 통합 · 커넥터(MCP 도구)가 있나?
  ├ 있음 ─▶ MCP 도구 (통합이면 AI 없음, 몇 초)
  │          ├ 성공 → 끝
  │          └ 실패 → 이번 일은 서버 브라우저가 대신 → 통합에 "고장" → 고치기 제안
  └ 없음 ─▶ read_url (공개 페이지 하나) 또는 서버 브라우저 (AI가 직접, 지금 방식)
             └ 같은 일이 되풀이되면 → "도구로 굳힐까요?" → 승인 → 굳히기 일
```

| | 서버 브라우저 | 통합 |
|---|---|---|
| 일하는 방식 | AI가 매번 화면을 보고 클릭 | AI가 한 번 코드로 굳히고, 그다음은 코드가 실행 |
| 남는 것 | 답 · 단계 화면 | 입출력 형식이 정해진 MCP 도구 (다른 에이전트도 부른다) |
| 맞는 일 | 처음 하는 일, 가끔 하는 일, 모양이 매번 다른 일 | 같은 모양으로 되풀이하는 일 (매일 확인, 매주 받기, 같은 양식) |
| 사이트가 바뀌면 | AI가 적응 | 깨짐 → 브라우저가 대신하고 다시 굳힌다 |

## 2. 참고한 것: Pomerado

[Pomerado](https://github.com/Pomerado/pomerado) (MIT, 0.4.0, 2026-11 읽음): 말로 적은 일을 받아 AI가 실제 Chromium으로 사이트를 탐색하며 Playwright 코드를 쓰고("mint"), 저장한 코드를 MCP stdio 서버로 돌린다.

- 만들기: 작업 공간(`src/` · `explore/` · `test/` · `scratch/`)과 도구 12개(`execute` · `read_source` · `live_tests` · `request_input` · `finish_build` …). 20분 · 모델 호출 512번. 읽기는 예시 → 일반화 → AI가 설계한 시험 사례 70% 통과(`reviewPassPercent`). 쓰기는 한 번만 실제로 하고(`writePath` · `enteringCommit`) 그 걸음을 이어 붙여 굳히며 다시 돌리지 않는다. 결과 검토 AI가 됨 · 안 됨 · 모름을 정하고 됐을 수 있는 쓰기는 세 겹으로 막는다
- 코드 모양: `defineOperation({ input, output, questions?, write? }, async (ctx) => …)`, 브라우저 일은 Playwright 코드 글자를 `kernel.browsers.playwright.execute`로
- 안전: Guardian(두 번째 모델)이 실행 · 질문 · 범위 변경 · 발행을 검토한다. 믿는 입력(요청 · 답 · 허용 사이트)과 믿지 않는 입력(페이지 · 결과)을 나눠 주고, 정책 일부는 OpenAI Codex(Apache-2.0)에서 왔다. 모델 없이 도는 검사: 저장 파일의 키 모양(`sk-` · `ghp_` · `AKIA` …), 로그인 값은 허용 출처의 칸에만 한 글자씩, 비밀값은 `{{secret.sN}}`로만, 기록의 비밀값은 여러 인코딩까지 `[private]`
- 실행: 호출마다 새 Chromium · 빈 컨텍스트, 스크립트는 환경변수 없는 자식 프로세스(코드에 "OS 격리가 아님"), 로그인은 순서만 저장하고 값은 호출마다 묻는다. 작업은 메모리에 하나씩, 20초 기다리고 job id
- 묶임: 만들기 · Guardian · 결과 검토가 `@openai/agents`와 OpenAI 모델(`gpt-6.1-sol` · `gpt-6-luna`)에 묶여 있다

**그대로 넣지 않는다.** OpenAI 키가 필요하고, 만들기가 Moida의 러너 · 승인 밖에서 돌고, 격리는 쓰는 쪽 몫이며, 변경이 잦다(0.4). 대신 설계를 가져와 Moida식으로 만든다.

| 가져온다 | Moida식으로 바꾼다 |
|---|---|
| 결과물 = Playwright 코드 + 입출력 형식, 실행에 AI 없음 | 만들기는 Claude 러너의 일 (원칙 6) |
| 예시 → 일반화 → 시험 70% | 검토는 검토자 짝(다른 AI 도구) + 규칙 검사 + 관리자 승인 (Guardian의 걸음마다 검토 대신) |
| 쓰기는 한 번, 저장 표시와 됐는지 확인, 반복 막기 | 쓰기 통합의 호출은 입력을 보인 승인 뒤 한 번 (원칙 7, 승인 id로 한 번) |
| 비밀값 가리킴 · 로그인 출처 검사 · 키 모양 검사 | 로그인은 서버 브라우저의 유지 프로필 (호출마다 묻지 않는다) |

작은 조각(출처 검사, 키 모양 목록, SDK 모양)을 옮길 때는 출처를 적는다 (MIT, Codex에서 온 정책 글은 Apache-2.0).

## 3. 단계

| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | MCP 먼저: 커넥터 연결 확인 · 도구 목록 · 사용 기록, 지시문의 순서(MCP 도구 → `read_url` → 브라우저), 커넥터 화면 | 끝남 (아래 5장) |
| 2 | 읽기 통합: 굳히기(관리자가 누름) · 시험 · 검토 · 켜기 승인 · 브라우저 러너에서 실행 · 실패하면 브라우저가 대신 | 끝남: 로컬 Postgres로 DB 테스트 통과, 운영과 같은 DB 이미지(Postgres 17 + pg_bigm)로는 배포 서버에서 한 번 (아래 6장) |
| 3 | 쓰기 통합(승인 뒤 한 번) · 되풀이 알아채고 제안 · 고장 고치기(새 버전, 앞 버전 남김) | 끝남: 로컬 Postgres로 DB 테스트 통과, 운영과 같은 DB 이미지(Postgres 17 + pg_bigm)로는 배포 서버에서 한 번 (아래 7장) |
| C1 · C3 · C4 · C2 | 커넥터 넓히기와 도구 우선순위: OAuth 커넥터 → 도구 설명 바뀜 감지 → 우선순위(대화로 켜고 끄기 · 일 단위 지정 · 실패하면 다음 칸 · 못 만듦 · 무엇으로 했는지) → 검증한 추천 목록 | 설계 승인 (2026-11-17). C1 끝남 (2026-11-21), C3 끝남 (2026-11-25), C4 끝남 (2026-11-27, 못 만듦 2026-11-28), C2 끝남 (2026-11-28). 실제 공식 MCP의 로그인 · 연결은 배포 서버에서 확인 (아래 8장) |

## 4. 통합의 흐름 (2 · 3단계, 이름은 정할 때 바뀐다)

- 저장: `browser-tabs` 패키지의 통합 표. 사이트 · 이름 · 설명 · 읽기/쓰기 · 입출력 형식 · 코드 · 버전(추가만) · 상태(초안 · 켜짐 · 고장) · 시험 결과 · 성공/실패 수
- 보이기: 켜진 통합의 목록(`site_tools`)과 부르기 하나(`site_run`). 통합마다 도구를 만들지 않는다 (6장의 결정). 모든 에이전트에게 (2026-11-21, 같은 일꾼. 예전에는 비공개 · 셸 권한 에이전트에게 주지 않았다)
- 실행: 서버 브라우저 러너. 코드는 격리한 자식 프로세스에서 페이지에만 닿고, 나가는 길은 그 사이트의 허용 출처만. 로그인은 유지 프로필, 풀려 있으면 지금의 "로그인 필요" 승인
- 굳히기: 계기는 관리자의 "이 일 도구로 만들기" 또는 같은 레시피 · 사이트의 브라우저 일이 되풀이될 때의 제안. 칸 러너 + 서버 브라우저에서 Claude가 앞선 브라우저 기록을 힌트로 코드를 쓰고, 예시 · 시험(70%) · 규칙 검사 · 검토자 짝을 지나 초안이 되며, 켜기는 승인
- 고장: 연속 실패면 고장으로 두고 목록에서 뺀다(브라우저가 대신). 실패 화면을 힌트로 다시 굳히기를 제안한다

## 5. 1단계: MCP 먼저 (2026-11-15)

```
관리자 "연결 확인" · 일꾼의 마감 작업(확인 전 · 고친 뒤 · 하루 지남, 커넥터를 저장하거나 확인 작업이 끝나면 다시 잰다)
  → 작업 tool_check (에이전트 없음, 도구 하나)
  → 러너 ToolCheckRun: initialize → initialized → tools/list (AI 없음, 15초 · 1MB · 넘기기 안 따라감)
  → submit_result { tools } 또는 실패 까닭 → 서버가 커넥터에 catalog · checked_at · check_error

에이전트의 일 → next_jobs tools[].catalog → 지시문 "MCP 도구 → read_url → 브라우저"
  → CLI가 도구를 고른다 (Claude mcp.json + --allowedTools mcp__x-<이름>__*, Codex config.toml [mcp_servers.x-<이름>])
  → 러너가 부름 · 실패를 센다 (Claude tool_use / is_error인 tool_result, Codex mcp_tool_call)
  → submit_result { connector_calls } → 서버가 last_used_at · last_failed_at · last_error
```

- 서버는 원격 MCP에 붙지 않는다(SSRF). 확인도 러너의 일이다
- 화면: 설정 › 커넥터. 상태(연결됨 · 연결 실패 · 확인 전 · 확인 중 · 토큰 필요 · 꺼짐 · 제안), 도구 N개(펼침), 마지막 확인 · 사용 · 오류, "연결 확인"
- 확인 일은 `next_jobs`에 `connector_check: true`를 알린 러너에게만 준다. 옛 러너만 있으면 확인은 "확인 중"으로 기다린다. 그래도 목록 칸 없이 끝난 확인은 실패로 적는다 ("러너를 새 버전으로")
- 사용 기록은 새 러너가 돈 일에서만 쌓인다. 서버 러너는 compose가 저장소로 다시 만들 때, 내 컴퓨터 러너는 `git pull` 뒤 `pnpm runner start`로 새로 띄울 때 새 버전이 된다

## 6. 2단계: 읽기 통합 = 사이트 도구 (2026-11-16)

화면 말로는 "사이트 도구"다. `browser-tabs` 0.5.0이 갖는다 (코어는 `Actor.AGENT_OUT` 하나만 더했다).

```
[굳히기] 관리자: 브라우저 › 사이트 도구 › 도구 만들기 (사이트 · 이름 · 설명 · 힌트, 끝난 브라우저 일에서 힌트 가져오기)
  → 도구(building) + browse 작업 하나 (대상 browser_integration)
  → 서버 러너: browser_job에 build 몫 → AI(Claude)가 Playwright MCP로 둘러보고 site-tool/의
     tool.json(입출력 형식) · code.js(본문) · tests.json(3~10개)을 쓴다 (셸 없음, 코드는 못 돌림)
  → 러너(AI 없음)가 시험을 하나씩 돌린다 → site_build_save → 서버가 형식으로 채점해 새 버전으로 남긴다
      70% 이상 → 읽기 도구는 바로 on (2026-11-19, 승인 없음) · 쓰기 도구는 검토자 짝 → 켜기 결재 → 승인하면 on
      70% 미만 → 첫 회차는 일을 돌려준다(release): 다음 회차가 틀린 시험을 힌트로 받아 고친다. 두 번째도 못 넘으면 실패 → off

[쓰기] 에이전트(Actor.AGENT_OUT, 2026-11-21부터 모든 에이전트)
  → site_tools → site_run { request_id, name, input } (입력을 형식으로 검사, 대기열 20개)
  → 서버 러너 IntegrationRunner: site_run_next → IntegrationExec(AI 없음) → site_run_save (답을 형식으로 검사)
  → site_result { run_id } (최대 20초 기다림). 실패면 fallback: browse로 맡기기
  → 연속 3번 실패(로그인 · 러너 멈춤 · 끔은 빼고) → broken: 목록에서 빠지고 관리자가 고치기
```

- 표: `browser_tabs.integrations`(도구 · 상태 · 켜진 버전 · 집계) · `integration_revisions`(버전: 형식 · 코드 · 채점한 시험, 고치지 않음) · `runs`(실행, 30일 뒤 지움)
- 실행(`IntegrationExec`): 자식 node 프로세스. 빈 환경 변수, `--permission`으로 파일 읽기는 playwright-core와 일마다 만드는 빈 폴더만 · 쓰기는 그 폴더만 · 자식 프로세스와 worker는 막음. 지금 브라우저(CDP)의 기본 컨텍스트(유지 로그인)에 새 탭 하나, 그 탭의 문서 이동은 허용 출처의 GET만(읽기). 코드는 이 프로세스가 아니라 같은 브라우저의 빈 탭(CSP `sandbox` · `default-src 'none'`, 쿠키 · 네트워크 · 모듈 없음) 안에서 돌고, 적어 둔 이름(`integration-box.ts`)만 글(JSON)로 부탁한다 (2026-12-30, 그 전에는 vm의 빈 맥락). 받는 것은 `page · input · site` (`site.api`로 허용 출처의 GET API, 2026-11-20). 60초(시험 45초)를 넘기면 끄고 탭을 닫는다
- 규칙 검사(`IntegrationRules`): 모듈 · 프로세스 · 전역 · 다른 탭 · 컨텍스트 · 요청 API · 쿠키 · 다운로드에 닿는 이름, 글자로 칸에 닿기, `\u` · `\x` 이스케이프, 키 모양 글자. 시험과 실행마다 돌리기 전에 본다
- 남는 위험: `page.evaluate`에 넘긴 함수는 그 사이트의 탭에서 돌아, 그 사이트의 화면이 할 수 있는 읽기(GET)를 다른 곳으로도 보낼 수 있다. 그래서 규칙 검사 · 빈 탭 · 탭의 요청 거르기를 겹친다. 쓰기는 3단계에서 호출마다 승인으로

설계(5장 전 2026-11-15 안)와 달라진 것:
- 도구 이름: 통합마다 `site_<이름>`이 아니라 `site_tools` + `site_run` 하나. 플러그인 도구 이름은 목록 파일에 고정이라 통합마다 도구를 만들려면 코어가 도구를 그때그때 등록해야 하고, 통합이 늘수록 AI가 읽을 도구 목록도 길어진다
- 화면 (2026-11-27, 사용자 "작업하면서 자동으로 mcp를 만들어내서 목록이 생겨야 하는 거 아니야?"): 굳힌 사이트 도구는 브라우저 메뉴만이 아니라 외부 도구 화면(커넥터 · API 커넥터 아래)의 "만든 도구"에도 보인다 (`MadeToolsPanel`, `GET /api/p/browser-tabs/integrations`를 그대로 읽음). 이름 · 사이트 · 상태 · 읽기/쓰기 · 부른 횟수 · 마지막 실패를 보이고, 켜기 · 고치기는 브라우저 메뉴로 보낸다. 브라우저 플러그인이 꺼져 있으면 그렇게 적는다. 도구 하나를 MCP 도구 하나로 여는 안(B)은 고르지 않았다 (위 줄의 까닭 그대로)
- 검토자 짝(다른 AI 도구의 검토)은 3단계(쓰기 통합)로 미뤘다. 읽기는 규칙 검사 + 시험 70% + 관리자 승인으로 충분하다고 봤다
- 읽기 도구의 켜기 승인은 없앴다 (2026-11-19 사용자 결정 "바로 켜기"): 규칙 검사 + 시험 70%를 지나면 서버가 바로 켠다(`saveBuild`의 `enabled`). 승인이 많아 일이 멈춘다는 피드백. 쓰기 도구는 그대로 검토자 짝 · 켜기 승인 · 부를 때마다 승인
- 브라우저 일에서 API 도구로 (2026-11-20 B2 · B3, [브라우저](브라우저.md) 4장): 사이트 일 동안 러너가 그 사이트의 XHR · fetch 모양(값 없음)을 기록하고(`browser_requests_save` → `endpoints`), 처음 읽을 만한 API(GET · JSON)가 생기면 서버가 그 기록으로 읽기 도구(`api_<호스트>`)를 저절로 굳히기 시작한다 (사이트마다 한 번, 설정 `autoApiTools`). 굳히는 AI는 `build.endpoints`를 받고, 코드는 화면 대신 `site.api(경로, { query })`(GET · 허용 출처 · 브라우저의 로그인 쿠키 · 리다이렉트 없음)로 부른다. 관리자가 도구를 만들지 않아도 브라우저 일이 다음부터 MCP(`site_run`)가 된다. 배정 단계에서도 지킨다 (2026-11-21): `browser_sites`에 사이트마다 켜진 도구가 실리고, 켜진 도구가 있는 사이트의 browse 위임은 도구를 써 봤거나 지시에 도구 이름 · 못 쓰는 까닭을 적지 않으면 코어의 위임 지킴이(플러그인 API 0.9)가 거절한다
- "한 번 더 고침"은 같은 실행 안의 두 번째 AI가 아니라 일을 돌려주는 것(release)으로: 다음 회차가 앞 버전 · 틀린 시험을 `browser_job`의 build로 받는다
- 켜기 결재를 올릴 수 없는 에이전트(승인 동작에 `browser.integration.enable`이 없음)가 굳힌 도구는 관리자가 화면에서 켠다. 브라우저 담당 역할 일꾼도 같다 (팀 템플릿은 2026-11-21에 없앴다)

## 7. 3단계: 고장 자동 고치기 · 되풀이 알아채기 · 쓰기 도구 · 검토자 짝 (2026-11-16)

`browser-tabs` 0.6.0. 코어는 플러그인 API 0.5(`LeasedWork.instruction`) 하나.

```
[고장 자동 고치기] 연속 3번 실패 → broken → (설정 autoRepair, 기본 켬) 하루 한 번 처음 굳힌 에이전트에게 다시 굳히기
  (요청 id repair:<도구>:<날짜>, 힌트는 최근 실패 5개, 앞 버전은 남음) → 고친 버전은 시험을 지나면 바로 켠다 (쓰기 도구는 켜기 승인으로)

[되풀이] 사이트 일을 빌릴 때(browser_job) 지시의 열쇠(소문자 · 따옴표 안 · 숫자 → #, 공백 하나로 → sha256)를 남긴다
  → 같은 사이트 · 같은 열쇠가 14일 안에 3번 → 제안 (사이트 · 열쇠마다 하나) → 화면의 "되풀이되는 일"
  → "도구로 만들기"(폼을 채움, 만들면 made) · "그만 보기"(dismissed, 다시 내지 않음)
  2026-11-24부터 (설정 autoRepeatTools, 기본 켬): 세 번째에 제안 대신 바로 읽기 도구 repeat_<호스트>를 굳힌다 (제안은 made).
  지운 도구는 다시 만들지 않는다. 쓰기 API가 기록된 제안만 화면에 남는다 (브라우저 4장 8)
  승인한 누르기 계획으로 실제로 누른 일에 쓰기 API(GET이 아닌 2xx)가 기록되면 세 번을 기다리지 않고 바로 제안 (2026-11-21,
  note에 계획 이름 · 방법 경로. 같은 사이트 · 열쇠의 제안과 하나, 폼은 쓰기 모드로 열림. 브라우저 4장 6)

[쓰기 도구] 만들 때 mode: write + 검토자(굳힌 에이전트와 다른)
  굳히기: 코드의 마지막 쓰기는 site.commit(locator) 정확히 한 번 (규칙 검사). 시험은 마른 실행:
    commit 앞에서 대상이 하나 · 보임 · 누를 수 있음만 보고 멈춤 → 답은 채점하지 않음
  70% 이상 → reviewing → 검토 일(담당 검토자) → site_review_get · site_review
    pass → review + 답의 켜기 결재를 검토자가 올림 → 승인하면 on
    fix → 의견을 힌트로 한 번 다시 굳힘 (앞 버전도 fix였으면 off)
  부르기: site_run → held + 결재 모양 → 에이전트가 request_approval(browser.integration.write, 대상 browser_run)
    → 승인 → queued → 러너가 한 번 실행 → run_done(approvalId · outcome)으로 작업이 끝남
    수정 요청 · 반려 → dropped. 실행 중 러너를 잃으면 다시 하지 않고 unknown → 관리자가 "됐어요 / 안 됐어요" 기록
  실행 중 막기: commit 전에는 GET이 아닌 요청(문서 이동 · XHR · fetch) 모두 막음, commit 뒤에도 허용 출처로만.
    commit 뒤의 실패는 "쓰기는 됐을 수 있어요"로 알림
```

- 표: `integrations`에 `mode` · `reviewer_id` · `repaired_at`, 상태 `reviewing`. `integration_reviews`(버전마다 한 번, 고치지 않음). `runs`에 `approval_id`, 상태 `held` · `dropped` · `unknown`. `browse_seen`(작업마다 하나) · `suggestions`(사이트 · 열쇠마다 하나)
- 남는 한계: commit 전에 POST로 데이터를 읽는 사이트는 쓰기 도구로 굳히지 못한다. 마른 실행은 commit 뒤 화면을 보지 못해 답 형식은 진짜 실행에서야 검사한다
- 설계(승인안)와 달라진 것: 검토 결과는 `integration_revisions.review` 칸 대신 고치지 않는 표 `integration_reviews`에 둔다 (버전 표는 UPDATE를 막아서)


## 8. 도구 우선순위와 커넥터 넓히기 (2026-11-17 설계 승인, C1 끝남 2026-11-21)

결정은 [기획서](기획서.md) 12장 2026-11-17 "도구 우선순위". 단계마다 인터페이스를 따로 승인받고 만든다.

```
외부 일 하나 (예: 노션에 정리 · 네이버에 글 · 버스 예약)
 ① 켜진 공식 MCP(커넥터)가 있나? ── 예 → 공식 MCP로
        │ 없음 · 꺼짐 · 실패
 ② 사이트 도구(만든 도구)가 있나? ── 예 → site_run (AI 없음)
        │ 없음 · 고장                     (공개 페이지 하나면 여기서 read_url)
 ③ 서버 브라우저로 이번 일을 한다 (AI가 직접)
        └ 뒤에서: 되풀이 · 관리자의 요청 → 도구 만들기 → 시험 통과면 바로 켬(읽기) · 켜기 승인(쓰기) → 다음부터 ②
                   만들기 실패 → "못 만듦: 까닭" → 30일 다시 제안하지 않고 ③
```

- 세 단계 모두 바깥으로 나가는 길이라 비공개를 읽지 않는 에이전트만 쓴다 (커넥터 · `site_run` · `browse`의 지금 규칙). "외부 작업 담당" 하나가 세 단계를 다 쓸 수 있다
- 다음 단계로 넘어가는 것은 같은 실행 안에서 한다. 공식 MCP가 연달아 실패하면 사이트 도구의 고장처럼 표시하고 알린다
- "만들고 나서 해"라고 하면 도구 만들기를 먼저 하고 그 도구로 한다. 기본은 이번 일을 ③으로 하고 만들기는 뒤에서

| 단계 | 내용 |
|---|---|
| C1 OAuth 커넥터 | 끝남 (2026-11-21): 커넥터의 로그인 방식에 "OAuth 로그인"을 더했다. 서버가 보호된 자원 정보(RFC 9728) → 로그인 서버 정보(RFC 8414 · OIDC) → 동적 등록(RFC 7591, 공개 클라이언트)을 찾아 승인 코드 + PKCE(S256) · state · resource(RFC 8707)로 로그인을 열고, 받은 토큰은 서버 키로 잠가 일꾼이 끝나기 10분 전에 갱신한다(거절되면 "로그인 필요"). 러너에는 지금처럼 일할 때만 `Authorization: Bearer`로 넘겨 러너는 바뀌지 않는다. 바깥 호출은 `OAuthGateway` 하나(https만 · 이름을 풀어 내부망 막기 · 10초 · 256KB) |
| C3 바뀜 감지 | 끝남 (2026-11-25): 연결 확인 때마다 승인한 도구 목록(`catalog`)과 비교해(`ToolCatalog.drift` · `acceptable`) 새 도구나 설명이 바뀐 도구가 있으면 새 목록을 `catalog_pending`에 두고 그 커넥터를 일에 붙이지 않는다(`ExternalTool.usable`, 일꾼 정보의 켜진 커넥터에서도 뺀다). 처음 받은 목록 · 빠지기만 한 목록은 그대로 받는다. 바로 알림(`task.connector.changed`), 커넥터 화면에 바뀐 점(새 도구 · 설명 전후 · 빠짐)과 "바뀐 도구 승인"(`POST api/external-tools/:id/catalog/approve { changedAt }`, 본 바뀐 때와 다르면 409). 확인은 기다리는 동안에도 하고, 바뀐 것이 되돌아오면 확인이 기다림을 푼다. 주소를 바꾸면 승인한 목록도 처음부터 (연결 뒤 설명을 바꾸는 공격) |
| C4 도구 우선순위 | 끝남 (2026-11-27, 못 만듦 표시만 남음): 지시문 틀 `tools`의 순서를 ① 공식 MCP → ② 사이트 도구(site_run) → ③ read_url · browser_read → ④ 서버 브라우저로 하고, 대화의 일이면 어느 단계로 했는지 decision으로 남긴다 (2026-11-25). 대화로 커넥터 켜기 · 끄기 · 이름표(`propose_setting setting: connector`, `get_settings kind: connectors`는 주소의 출처만 · 토큰 없음. 주소 · 로그인 방식 · 토큰은 화면에서만, 에이전트에게 허락은 agent 설정의 `external_tools`). 일 하나의 방법(`split`의 `route`: `mcp` 공식 MCP만 · `web` 커넥터 없이, 하위 작업의 `payload.route` → 러너가 web이면 커넥터를 붙이지 않고 지시문 단락 `route`를 싣는다. "브라우저로"는 kind `browse`). 못 만듦 (2026-11-28): 되풀이 제안으로 시작한 굳히기가 실패 · 취소로 끝나면 제안을 `failed`로 두고 까닭(작업의 실패 글)과 때를 남긴다(browser-tabs `suggestions.failed_at` · `fail_reason`, 0.16.1). 콘솔의 "도구로 만들 만한 일"에 "못 만듦: 까닭 · 다시 해 볼 날"로 보이고, 30일 동안은 같은 일이 되풀이돼도 굳히지 않고 브라우저로 한다. 30일이 지나 다시 되풀이되면 꺼 둔 같은 도구를 다시 굳힌다 |
| C2 추천 목록 | 끝남 (2026-11-28): 서비스가 자기 문서에 공개한 공식 원격 MCP(주소가 그 서비스 도메인 아래 · https · streamable HTTP)를 `task/external-tool/connector-presets.json`에 두고(Notion · Linear · Sentry · Figma · Atlassian · Asana · Google 캘린더(8.2, 2026-12-13)는 OAuth, GitHub는 토큰. Figma · Atlassian · Asana는 검색 S8 (e) 2026-12-05), 설정 › 커넥터의 "추천 커넥터"에서 "더하기" 한 번에 커넥터를 만들고 지우지 않은 모든 에이전트에게 허락한다 (`GET api/external-tools/presets` · `POST api/external-tools/presets/:key`, 관리자만, 같은 이름이 있으면 409). 로그인 · 토큰은 그 뒤 커넥터 목록에서, 붙는지는 연결 확인(tools/list)이 본다. 돈이 움직이는 서비스(결제 등)와 남에게 메시지를 보내는 서비스(Slack · Intercom 등)는 넣지 않는다: 커넥터의 도구는 부를 때마다 승인을 받지 않는다(원칙 7). 공식 MCP 레지스트리는 참고만 한다. 목록의 주소는 이 환경에서 바깥에 닿지 못해 배포 서버의 연결 확인으로 처음 확인한다 |
| 나중 후보 | 도구 만들기에서 화면 클릭 대신 사이트의 내부 요청을 찾는 데 Chrome DevTools MCP 쓰기 |

하지 않는 것: 공식 MCP를 미리 다 켜 두기, 브라우저 MCP 늘리기(서버 브라우저는 Playwright MCP 하나로 움직인다). 로컬(stdio) MCP는 2026-12-05에 열었다: 관리자가 npm 패키지(정확한 버전)로 더하고 내 컴퓨터 러너만 띄운다 ([검색](검색.md) 13h (a)).

### 8.1 인증 한 층 · 연결 둘 (2026-11-29)

인증은 연결 방식과 따로 한 층이다. MCP 커넥터와 API 커넥터가 같은 코드(`external-tool/oauth-login.ts` · `oauth-login.service.ts` · `oauth-client.policy.ts` · `oauth-metadata.policy.ts` · `oauth-grant.policy.ts` · `oauth.gateway.ts`)를 쓰고, 표마다 다른 것(로그인이 묶인 주소 · 자원 · 로그인 서버 찾기의 단서)만 하위 클래스가 정한다 (`ConnectorLogin` · `ApiLogin`, `ExternalToolOAuthService` · `ApiConnectorOAuthService`).

| 인증 \ 연결 | MCP 커넥터 (원격 MCP) | API 커넥터 (정의서 REST) |
|---|---|---|
| 없음 | 머리글 없이 | 정의서에 auth 없음 |
| 고정 키 | 머리글 하나 (`header_name`, 관리자가 토큰을 넣음) | 머리글 3개까지 (`auth.headers`, 관리자가 키를 넣음) |
| OAuth · 자동 등록 | `auth oauth`: MCP 주소에서 RFC 9728 → 8414 · OIDC → 동적 등록 RFC 7591 | `auth.type oauth`: 기본 주소에서 같은 길 |
| OAuth · 미리 등록한 클라이언트 | 로그인 서버에 동적 등록이 없을 때만 관리자가 client_id · client_secret을 넣는다 | 같다 |

- 서버가 스스로 알아낸다: 주소 하나를 받으면 보호된 자원 정보(RFC 9728)로 로그인 서버를, 로그인 서버 정보(RFC 8414 · OIDC)로 로그인 · 토큰 주소 · PKCE(S256) · 받는 클라이언트 인증(`token_endpoint_auth_methods_supported`) · 동적 등록 주소를 찾는다. API 커넥터의 정의서는 찾지 못하는 서비스만 `issuer`나 `authorize_url` · `token_url`(+ `client_auth`)을 적는다
- 클라이언트 고르기 (`OAuthLoginService.discover`): 관리자가 넣은 클라이언트 → 앞에 등록한 것(로그인 서버 · 돌아올 주소가 같을 때) → 동적 등록. 셋 다 없으면 로그인을 시작할 때 "자동 등록을 지원하지 않는 로그인 서버예요 … 클라이언트에 넣어요"(422)로 관리자에게 묻는다
- 토큰 주소의 클라이언트 인증 (`OAuthClient`): 비밀값이 있으면 로그인 서버가 받는 것 가운데 `client_secret_basic`(머리글, 본문의 client_id는 뺀다) → `client_secret_post`(본문), 없으면 `none`(PKCE만). 로그인 서버가 알리지 않으면 RFC 8414의 기본(basic), 정보 문서 없이 주소를 적은 API 커넥터는 `client_auth`(기본 post)
- 비밀: client_secret은 `SecretBox.seal`로 잠가 `oauth_client_secret`에 두고 토큰 주소로 보낼 때만 서버 안에서 푼다. 화면에는 client_id와 넣었는지(`clientSecretSet`)만. 토큰 · 비밀값은 일꾼 · 러너 · AI에 가지 않는다 (MCP 커넥터는 지금처럼 일을 빌려 줄 때 접근 토큰만 Bearer로, API 커넥터는 서버가 부를 때 Bearer로 싣는다)
- 지우기: MCP 커넥터의 주소 · 로그인 방식을 바꾸면 로그인과 클라이언트를 지운다. API 커넥터의 새 버전은 로그인 서버가 다르면(찾게 둔 정의서는 기본 주소의 출처가 다르면) 클라이언트까지, 기본 주소의 출처만 다르면 토큰을 지운다 (비밀값 · 토큰이 다른 서버로 가지 않게). client_id를 바꾸면 그 클라이언트로 받은 로그인을 지운다
- 갱신: 표마다 마감 작업 하나(`ExternalToolRefreshJob` · `ApiConnectorRefreshJob`), 같은 규칙(끝나기 10분 전 · 잠깐 실패면 5분 뒤 · 거절이면 "로그인 필요"). 갱신 토큰 없이 받은 로그인은 화면에 "갱신 토큰 없음, 끝나면 다시 로그인"(`renewable: false`)으로 보인다. 갱신 토큰을 주는 매개변수는 서비스마다 달라 정의서의 `extra_params`로 적는다
- 돌아올 주소: 사이트 주소 아래 `/api/external-tools/oauth/callback` · `/api/api-connectors/oauth/callback`. 목록 API의 `redirectUri`로 화면에 보여 관리자가 그 서비스에 등록한다

### 8.2 Google 캘린더 · 지우는 도구 끄기 (2026-12-13)

Google 캘린더의 공식 원격 MCP(`https://calendarmcp.googleapis.com/mcp/v1`)를 추천 목록에 더했다 (`google-calendar`). 보호된 자원 정보가 로그인 서버 `accounts.google.com`을 알리고, Google은 동적 등록이 없어 관리자가 Google Cloud에서 Calendar MCP API를 켜고 OAuth 클라이언트(웹 애플리케이션)를 만들어 돌아올 주소를 넣은 뒤 client_id · client_secret을 클라이언트 칸에 넣는다. Moida의 Calendar와 맞추지(동기화) 않는다: 에이전트가 커넥터로 Google 캘린더를 읽고 쓸 뿐이다.

- 요청 권한 (`external_tools.oauth_scope`): 추천 목록의 `scope`가 정한다. 있으면 보호된 자원 정보의 `scopes_supported` 전부 대신 그것만 묻는다 (Google 캘린더는 `calendar.events` · `calendar.readonly`, 공유 설정 `calendar.acls` 같은 것은 묻지 않는다). 주소를 바꾸면 비운다. 화면에는 커넥터 줄에 "권한 …"으로 읽기만
- 로그인 서버마다 더 보낼 값 (`OAuthGrant.issuerParams`): Google(`accounts.google.com`)은 `access_type=offline` · `prompt=consent`여야 갱신 토큰을 준다. 그 밖의 로그인 서버에는 더 보내지 않는다 (MCP 규격대로)
- 지우는 도구 끄기 (원칙 7: 삭제는 사람): 연결 확인이 `tools/list`의 `annotations.destructiveHint`가 true인 도구를 `catalog`의 `destructive: true`로 남긴다. 목록을 한 번도 받지 못한 연결은 일에 붙이지 않고, 도구가 500개를 넘으면 앞만 보지 않고 확인을 실패로 하며, 서버가 이어 주는 길은 확인한 목록에 없는 도구를 막는다 (2026-12-25). 일을 빌려 줄 때 `next_jobs`의 `tools[].blocked`에 싣고, 러너가 엔진마다 끈다 (Claude `--disallowedTools mcp__x-<이름>__<도구>`, Codex 그 서버의 `disabled_tools`, Gemini 그 서버의 `excludeTools`). 지시문의 도구 줄에서도 뺀다. 관리자도 켜지 못한다. 표시가 없는 도구는 이름으로 본다 (2027-01-01, 13.1장. 규격의 기본값으로 막으면 쓰기 도구가 다 막힌다). 표시가 바뀌면 설명이 바뀐 것과 같이 도구 바뀜(C3)이라 관리자가 다시 승인한다 (연결 뒤 표시를 빼서 끈 도구를 켜는 공격). 이 변경 전에 확인한 커넥터는 다음 확인에서 표시가 붙으며 한 번 승인을 기다린다
- 추천 MCP가 있으면 API 커넥터는 받지 않는다 (2026-12-13, 사용자 "추천 MCP 있으면 propose_api 막게 고쳐줘"): 추천 목록마다 같은 서비스의 REST API 주소 앞부분(`apis`, `https://*.`는 하위 도메인)을 적고, `propose_api`의 `spec.base`가 그 아래면 서버가 422로 거절하며 그 추천 MCP를 더하라고 알린다 (`ConnectorPresets.assertNoPresetFor`). Moda가 Google 캘린더를 API 정의서로 붙이려 해 OAuth 갱신 · 지우는 도구 끄기를 검증한 MCP 쪽을 건너뛰던 것. 이미 승인한 API 커넥터는 그대로 둔다. 고르지 않은 것: 지시문으로만 막기(AI가 어길 수 있다), 호스트만 보기(`www.googleapis.com`은 여러 서비스가 함께 쓴다)
- 고르지 않은 것: 지우기를 승인 뒤 부르기(러너가 바깥 MCP를 바로 불러 서버가 호출을 잡지 못한다, 서버를 거치는 프록시가 따로 필요), Moida Calendar와 동기화

## 9. 도구를 찾아 붙이기 (2026-11-24)

일꾼이 일에 필요한 바깥 서비스의 도구가 없을 때 스스로 찾고 제안한다. 붙이는 것은 늘 관리자의 승인 뒤, 키는 관리자가 콘솔에서 넣는다.

```
필요한 서비스 ─▶ find_tool (공식 MCP 레지스트리를 서버가 대신 찾음)
  ├ 공식 원격 MCP ─▶ propose_tool → request_approval(task.tool.plug) → 승인 → 커넥터(원격 MCP)
  └ 없음 · 로컬 실행용뿐 ─▶ read_url로 API 문서 → propose_api(정의서) → 결재 task.api.plug(서버가 올림) → 승인
        → 관리자가 커넥터 화면에서 키 → 모든 일꾼이 api_tools · api_run · api_call
```

**공식 판정** (`tool-finder/tool-finder.policy.ts`): 레지스트리는 이름공간을 확인한다(도메인 이름공간은 DNS · HTTP, `io.github.<계정>`은 GitHub 로그인). 일꾼이 준 서비스 도메인과 게시자 도메인이 같거나 그 아래이고, 원격 주소(streamable-http · sse, https)도 그 아래일 때만 공식이다. 다른 회사가 대신 연 서버 · 서비스 도메인 아래의 남의 앱은 제3자로 표시한다. 원격 주소가 없는 서버(npm 등 로컬 실행용)는 바로 붙이지 않는다 (남의 코드를 서버에서 돌리지 않는다). 레지스트리의 이름 · 설명은 자료로 돌려준다.

**API 커넥터** (`api-connector/`): 정의서 한 장 = 기본 주소(https) · 인증(없음 · 키 머리글 3개까지(이름과 앞말만) · OAuth 로그인 `{ type: oauth, issuer? | authorize_url · token_url · client_auth?, scopes?, extra_params? }`, 8.1) · 동작(20개까지). 동작마다 입력 칸(종류 · 필수 · 목록 · 최대), 주소 틀(`/images/{model}`, 채운 값은 한 조각으로 인코딩), 쿼리 · 본문 틀(`"{prompt}"`은 값으로), 꺼낼 칸(`data.id` · `images[*].url`), 상태 묻기(주소 틀 · 상태 칸 · 끝 · 실패 값 · 간격 · 최대 시간), 파일 칸, 성격(read · spend · write). 서버가 거른 것만 저장하고 실행은 서버의 고정 코드가 한다:

| | 하는 일 |
|---|---|
| 보내기 | `ApiCallGateway`: 정의서의 출처로만, 리다이렉트를 따라가지 않음(키가 다른 곳으로 가지 않게), 30초 · 답 2MB, 2xx가 아니면 상태 코드와 서비스의 짧은 까닭 |
| 오래 걸리는 생성 | 첫 답에서 꺼낸 값으로 상태 주소를 채워 일꾼(`ApiCallJob`)이 간격마다 묻는다. 기다림의 끝을 넘기면 실패 |
| 파일 | 끝난 답의 파일 주소(https, 10개)를 키 없이 받아 부른 일의 실행에 결과물로 남긴다(관리자의 시험이면 작업 없는 결과물). 받은 뒤 주소는 지운다 |
| 돈 | spend는 커넥터마다 최근 24시간 횟수(`daily_max`, 기본 20)를 세고 넘으면 그 부르기를 승인(`task.api.call`) 뒤에. write는 늘 승인 뒤 한 번. 승인되면 같은 일이 이어서 한다(continue) |
| 키 | 머리글마다 관리자가 콘솔에서 넣고 서버 키로 잠근다. 부를 때 서버 안에서만 푼다. 기본 주소의 출처가 바뀌는 새 버전은 키를 지운다 |
| OAuth (2026-11-29) | 승인 뒤 관리자가 커넥터 화면에서 로그인(자동 등록이 없으면 먼저 클라이언트). 서버가 토큰을 잠가 쥐고 갱신하며, 부를 때 `Authorization: Bearer`. 로그인 전 · 토큰이 끝나 가면 `api_tools`의 ready가 false, `api_run`은 "로그인이 필요해요". `extra_params`는 일반 매개변수 목록(`ApiOAuth.EXTRA`: access_type · prompt · include_granted_scopes · audience · response_mode · max_age · ui_locales · acr_values)만, 서버가 정하는 칸(`ApiOAuth.RESERVED`: client_id · redirect_uri · state · code_challenge · scope · resource 등)은 받지 않는다. RFC 8707 resource는 보내지 않는다(모르는 값을 거절하는 서버가 있다) |
| 고치기 | 같은 이름으로 다시 내면 새 버전 제안(`pending_spec`), 승인하면 앞 정의서를 `history`(10개)에 남긴다 |

**도구를 붙이는 세 길의 경계** (2026-11-28 정리): 같은 서비스에 길이 여럿이면 위에서부터 고른다.

| 길 | 고르는 때 | 왜 다른 길로 못 하나 |
|---|---|---|
| 커넥터(원격 MCP, `propose_tool`) | 서비스가 공식 원격 MCP를 연다 | 서비스가 도구 모양 · 인증을 맡는다 |
| API 커넥터(`propose_api`) | 공개 API이거나 서비스가 API 키를 준다 (문서가 있는 API) | 서버의 고정 코드가 키 머리글로 부른다. 사이트 로그인(쿠키)은 실을 수 없다 |
| 사이트 도구(browser-tabs, `site.api` · `page`) | 로그인한 사이트 화면 뒤의 API이거나 화면으로만 되는 일 | 서버 브라우저의 로그인 세션 안에서 돈다. 쿠키는 브라우저가 붙이고 서버 · AI는 보지 못한다 |

사이트 일에서 기록한 요청으로 저절로 굳히는 API 도구(B3, [브라우저.md](브라우저.md))는 사이트 도구로 남긴다: 기록에는 값 · 쿠키 · 키가 없어(원칙 8) 그 API가 로그인 없이 되는지 서버가 알 수 없고, 로그인에 묶인 API를 API 커넥터로 옮기면 부를 수 없다. 로그인 없이 되는 공개 API라고 일꾼이 확인했으면(문서 · 키 발급) API 커넥터로 제안한다.

정의서로 그리지 못하는 API(파일 올리기 multipart · 요청 서명 · 웹훅으로만 결과)는 코드 작업으로 플러그인 PR을 연다. AI가 쓴 코드를 서버나 러너에서 돌려 붙이는 길은 만들지 않았다 (기획서 결정 2026-11-24).

## 10. MCP로 부르는 대표 (에이전트 도구, 2026-11-27)

MCP는 AI 앱(클라이언트)이 바깥의 도구 · 자료를 쓰는 규격이다. 서버 쪽에는 보통 AI가 없다. Moida의 MCP 서버에서 `ask_agent` · `agent_updates` 둘만은 뒤에 대표(AI)가 있다: 내 컴퓨터의 AI 도구(Claude Code · Codex)가 MCP 도구를 부르듯 대표에게 일을 맡기고 답을 받는다. 에이전트끼리 주고받는 규격(A2A 같은 것)을 따로 두지 않고 MCP 도구 두 개로 한다.

```
내 컴퓨터의 AI ──ask_agent──▶ Moida MCP ──▶ 대표 ──▶ 일꾼들
      ▲                                       │
      └──── answer (wait_seconds 안) ◀────────┤
      └──── agent_updates (커서로 이어 받기) ◀─┘
```

- 쓰려면: `moida connect`로 연결한 기기에 관리자가 권한 "에이전트에게 맡기기"(`delegate`)를 켠다. 스킬 `moida-team`이 흐름을 안내한다.
- 대화 하나 = 콘솔의 대화 하나. 기기는 자기가 연 대화만 읽고 이어 쓴다. 승인은 콘솔 · 폰에서만.
- 기다리기: 대표의 일은 몇 분씩 걸려 MCP 도구 한 번(바로 답하는 함수)에 담기지 않는다. 그래서 두 길을 둔다.
  - `ask_agent { …, wait_seconds }` (0~25): 짧은 질문 · 덧붙인 말이면 그 안에 온 대표의 답(`reply` · `final` · `failed` · `question`)을 `answer`로 함께 받는다.
  - `agent_updates { chat_id, after, wait_seconds }`: 그 밖의 소식(중간 보고 · 정한 것 · 가정 · 일꾼 끝남)과 늦은 답을 커서로 이어 받는다. `answer.cursor`가 첫 `after`다.
- 기다림은 트랜잭션 밖에서 변경 신호(`task.chat.updated`)를 듣는다. 25초 상한은 AI 도구의 호출 시간 제한 안에 두려는 것이다.
- 고르지 않은 것: MCP 규격의 오래 걸리는 작업(tasks) · 진행 알림은 AI 도구마다 지원이 달라 쓰지 않았다. 지원이 넓어지면 `ask_agent`의 `answer`를 그 방식으로 옮길 수 있다 (두 도구의 모양은 그대로).


## 11. GitHub 토큰은 MCP 목록 한 곳에 · 읽기 전용 GitHub MCP · 화면 말 MCP (M1, 2026-12-06)

- 화면 말: "커넥터"는 "MCP", "API 커넥터"는 "API"로 부른다 (설정 › 연결 › MCP · API). 식별자 · API 경로 · 표 이름은 그대로다.
- 자격 빌리기: platform 등록부 `Credentials`(`directory/credentials.ts`). task가 시작할 때 `github`를 등록하고(`TaskModule.onModuleInit`), 읽기는 MCP 목록의 GitHub 항목(주소가 `https://api.githubcopilot.com/`로 시작, `GithubCredential`)의 토큰이다 (`ExternalToolQuery.githubToken`: 켜짐 · 원격 · 토큰이 있음). 부를 때마다 읽어 관리자가 토큰을 바꾸면 바로 쓴다.
- 토큰 모양 (2026-12-06): 관리자는 토큰만 넣는다. 머리글이 `Authorization`이고 값에 방식(띄어쓰기)이 없으면 러너에 실을 때 `Bearer `를 붙인다(`ToolSecrets.withScheme`, 저장된 값은 그대로). 토큰만 붙여 넣으면 GitHub MCP 연결 확인이 401이던 것
- 서버 브라우저를 켠 배포 (2026-12-06): 서버 러너가 `browser-egress` 뒤에 있어 원격 MCP의 호스트가 `egress/browser-allow.txt`에 없으면 연결 확인 · 도구 부르기가 막힌다. 연결 확인이 실패하면 까닭을 보인다: 프록시가 거절하면 "프록시가 막았어요", 그 밖에는 오류 코드(`McpProbe.reasonOf`). 자동 허용 (2026-12-12): 관리자가 켠 원격 MCP의 호스트는 저절로 열린다. 일꾼의 `EgressHostsJob`(30초)이 모든 공간의 켜진 원격 MCP 주소의 호스트(`ExternalToolQuery.egressHosts`, 제안 · 꺼짐 · 로컬 빼고)를 볼륨 `egress-hosts`의 파일(`MOIDA_EGRESS_HOSTS_FILE`)에 바뀔 때만 쓰고, `browser-egress`가 30초마다 다시 읽어 고정 목록에 더한다(`EGRESS_EXTRA_FILE`, 파일이 없으면 더하지 않고 틀리면 마지막 목록 그대로). 끄거나 지우면 다음 차례에 빠진다. 고정 목록에는 모델 API와 자동 허용 전에 넣은 `api.githubcopilot.com` · `mcp.notion.com`이 남는다. 고르지 않은 것: 서버가 HTTP로 목록을 주는 길(프록시에 줄 토큰도 결국 볼륨으로 건네야 해 길만 늘어난다), 프록시의 막기를 푸는 것(로그인된 브라우저 옆이라 안 된다)
- 플러그인 API 0.30: `uses`의 `credential:<종류>`와 `moida.credential(종류).token(spaceId)`. code-github는 토큰 설정을 없애고(`apiUrl`만) GitHub 항목의 토큰을 빌린다. 없으면 `code_credential`이 422(`rule_violation`), GitHub이 토큰을 거절(401)하면 "설정 › 연결 › MCP의 GitHub 토큰을 확인해 주세요".
- 옛 설정 옮기기: 목록 파일의 `moved { "<옛 설정 키>": "credential:<종류>" }`. 서버가 시작할 때(`PlatformModule.onApplicationBootstrap` → `PluginService.adoptMoved`) 남은 옛 값을 `Credentials.adopt`로 넘기고 지운다. task는 공간마다 GitHub 항목에 토큰이 비었으면 넣고, 항목이 없으면 추천 목록으로 만든 뒤 넣는다(`ExternalToolService.adoptGithub`). 토큰이 이미 있는 항목은 덮지 않는다. 두 번 돌아도 같다.
- 읽기 전용 GitHub MCP: 추천 주소를 `https://api.githubcopilot.com/mcp/readonly`로 바꾸고 있던 항목도 마이그레이션 `20261206140000_github_mcp_readonly`로 옮겼다 (승인한 도구 목록은 처음부터). 같은 토큰으로 에이전트가 MCP의 머지 도구를 부르면 PR 머지 승인(원칙 7)을 건너뛰기 때문이다. 쓰기(push · PR · 머지)는 code-github의 러너 · 승인 길만. 바깥 PR도 MCP로 읽고 머지는 `code_pr_take` → 머지 승인으로 (2026-12-10, [코드 작업](코드작업.md) 9i).
- 다시 켜기: `uses`에 `credential:github`가 더해져 이미 켜 둔 code-github는 배포 뒤 관리자가 한 번 다시 켜야(허락) 동작한다.
- 남는 것: GitHub Enterprise의 MCP 주소는 알아보지 못한다 (api.githubcopilot.com만).

## 12. 원격 MCP를 서버가 이어 주기 (2026-12-25)

사용자: MCP로 할 수 있으면 MCP로. 사람 컴퓨터의 앱에서 도는 일도 붙인 MCP를 그대로 쓰되, 그 서비스의 토큰은 서버 밖으로 나가지 않는다. AI가 도는 컴퓨터에 토큰이 있으면 AI가 지우는 도구 끄기(8.2장)를 거치지 않고 그 서비스를 직접 부를 수 있다.

- **앱에 가는 것:** `next_jobs`의 `tools[]`에 `url: <사이트 주소>/mcp/x/<이름>`, `headers: { Authorization: Bearer <그 일의 작업 토큰> }`, `relay: true`. 앱의 러너는 `relay`일 때만 http 주소도 받는다. 서버 러너 · 코드 칸은 전처럼 바로 붙는다. 로컬(npm) MCP는 이어 줄 수 없어 그대로다. 사이트 주소를 정하지 않은 서버면 원격 MCP를 붙이지 않는다
- **부를 때마다 보는 것** (`ConnectorRelayService`): 작업이 아직 살아 있는가(아니면 401) · 그 에이전트에게 허락한 켜진 원격 MCP인가(404) · 지우는 도구를 부르는가(403, 묶음 요청은 하나씩). 팀원의 일은 쓰지 못한다. 기기 토큰으로는 부르지 못한다
- **넘기는 것:** 읽은 JSON을 다시 적은 본문과 정한 머리글(`accept` · `mcp-session-id` · `mcp-protocol-version` · `last-event-id`)만. 답은 읽지 않고 흘려 보낸다(JSON · SSE, 10분까지). 다른 주소로 넘기면(3xx) 따라가지 않고, 401 · 403은 502와 "다시 연결해 주세요"로 바꾼다. GET(서버가 먼저 보내는 알림)은 405. 요청 하나는 512KB까지
- 서버 앞의 프록시는 `/mcp/*`도 서버로 보낸다 ([설치](설치.md)). 전에 설치해 `/mcp`만 보내던 곳은 웹이 서버로 넘겨 그대로 된다
- 고르지 않은 것: 앱에서 토큰을 쥔 채 도구만 가리기(토큰이 그 컴퓨터에 있으면 AI가 직접 부른다), 도구마다 Moida의 MCP 도구로 다시 만들기(도구 모양이 바뀔 때마다 고친다)

## 13. 연결 찾아 더하기 (2027-01-01)

사용자: "연결가능한 사이트들이나 mcp들을 설정하고 매번 늘릴 수 있도록". 서비스 이름이나 주소 하나를 넣으면 가장 좋은 연결 방법을 하나 보이고, 더하면 로그인으로 이어진다. 추천 목록(8장)에 있는 여덟 개 밖의 서비스도 코드를 고치지 않고 붙인다.

```
이름 · 주소 ─▶ 추천 목록 ─▶ 매일 받는 레지스트리 사본의 공식 ─▶ 그 도메인의 mcp.에 직접 묻기
                 └ 찾으면 "가장 좋은 방법" ─▶ 더하기 ─▶ 로그인(OAuth) · 키 ─▶ 도구 확인 (보내기 · 지우기 · 결제 · 배포는 꺼 둠)
  다른 방법: 내 컴퓨터의 사이트로 · Moda가 API를 찾아 제안(9장) · 다른 사람이 만든 MCP(접어 둠)
```

### 13.1 사람이 직접 할 도구 끄기 (`external-tool/tool-risk.policy.ts`)

목록을 늘리기 전에 먼저 한 일이다. 규격의 표시(`destructiveHint`)는 지우기만 알리고 보내기 · 결제는 표시할 칸이 없다. 그래서 표시와 도구 이름을 함께 본다: 이름을 낱말로 나누어 지우기 · 보내기 · 결제 · 배포면 끄고, 읽는 말이 앞에 있으면(`list_replies` · `get_checkout`) 켜 둔다.

- 저장하지 않고 읽을 때마다 정한다. 이미 붙인 MCP에도 바로 걸리고, 규칙을 고쳐도 도구 바뀜(C3) 승인을 기다리지 않는다
- 빌려 주는 일(`blocked`), 지시문의 도구 줄, 서버가 이어 주는 길(12장), 화면(왜 꺼졌는지)이 같은 판단을 쓴다. 관리자도 켜지 못한다 (원칙 7)
- 이름으로 보는 것이라 이름과 뜻이 다르면 놓치거나 더 막을 수 있다

### 13.2 레지스트리의 사본 (`tool-finder/registry-*.ts`, 표 `task.tool_catalog` · `tool_catalog_syncs`)

하루에 한 번 바뀐 것만, 30일에 한 번은 전부 받는다. 한 쪽을 받을 때마다 어디까지 받았는지 적어 서버가 다시 떠도 이어 받고, 끝까지 받은 뒤에만 다음 차례의 시작을 옮긴다. 다음 차례는 한 시간 겹쳐 묻는다. 살아 있는 최신 버전이고 원격(https) 주소가 있는 것만 둔다. 받지 못하면 앞의 사본을 그대로 쓰고 한 시간 뒤 다시 한다. `find_tool`도 이 사본에서 먼저 찾는다.

### 13.3 "공식"의 뜻 (`connect/service-match.policy.ts`)

레지스트리가 확인한 게시자 도메인과 MCP 주소가 **모두** 그 서비스의 도메인 아래일 때만 공식이다. 이름과 도메인은 `service-names.json`(55개)이 안다. 여기 있는 이름은 다른 도메인의 게시자가 공식이 되지 못한다. 모르는 이름이면 게시자 도메인의 이름이 넣은 이름과 똑같고 그런 도메인이 하나뿐일 때 위에 올리되 공식이라고 하지 않고 주소를 확인받는다 (이름만 같은 다른 회사일 수 있다). 도메인을 넣으면 공식이라고 말한다. 나머지는 "다른 사람이 만든 MCP"로 접어 두고, 더하기 전에 누가 만들었고 어디로 내용이 가는지 묻는다. 이름 · 설명은 서버가 아는 자료에서 다시 읽고 화면이 보낸 글은 쓰지 않는다.

### 13.4 사이트 (모듈 `hub`, `my-site/`, 표 `hub.sites`)

로그인해 둔 사이트를 그 컴퓨터의 주인이 이름과 주소로 더한다. 서버에 있는 것은 이름과 주소뿐이고 로그인 · 화면의 글은 그 컴퓨터에만 있다. 목록은 그 사이트에 쌓인 것(바로 읽기 · 새것 확인, 앱에서는 기억한 화면 수까지)을 묶어 보인다. Moda는 컴퓨터 목록에서 이름으로 주소를 안다("회사 그룹웨어 열어줘"). 컴퓨터마다 50개, 같은 호스트는 하나.

### 13.5 화면과 길

- 웹 `/admin/external-tools`("연결"): 찾기 칸 → MCP → API → 사이트 → 만든 도구. 찾기는 바깥에 물을 수 있어 글자마다 하지 않는다. `?q=`면 찾은 채로 연다
- 앱의 "연결" 탭: 서비스와 사이트를 보고 찾는다. 사이트는 앱에서, 서비스는 웹을 열어 더한다(로그인이 서버로 돌아와야 한다). 팀원의 앱은 사이트만 더한다. 옛 서버면 이 칸이 없다
- "Moda에게 맡기기"는 `/admin?ask=<글>`: 입력 칸을 채우기만 하고 보내는 것은 사람이 누른다
- API는 [API설계](API설계.md)의 `api/services` · `api/hubs/:id/sites`, 앱의 도구는 `services_here` · `service_find` · `sites_here` · `site_add` · `site_remove`
- 오류: 이미 있으면 409, 내부망 · 틀린 주소는 422

### 13.6 오픈소스와 견준 것 (코드를 읽음, 돌리지 않음)

| 오픈소스 | 어떻게 푸나 | 가져온 것 | 가져오지 않은 것 |
|---|---|---|---|
| MCP 레지스트리 (`modelcontextprotocol/registry` 8833d09, Apache-2.0로 옮기는 중 · 일부 MIT, `docs/modelcontextprotocol-io/registry-aggregators.mdx` · `docs/reference/api/official-registry-api.md`) | 목록만 준다. 늘 켜져 있다고 약속하지 않고 자료를 비울 수 있다고 적어, 모으는 쪽이 사본을 두라고 한다. 게시자의 이름공간을 확인한다 | 하루 한 번 사본, 같은 `updated_since`로 끝까지 받고 나서 시작을 옮기기, 겹쳐 묻기, 지워진 서버 반영, 30일마다 전부 | 찾을 때마다 묻기 (이름의 일부만 보고, 멈추면 우리도 멈춘다) |
| LibreChat (1587bdc, MIT, `packages/api/src/mcp/oauth/detectOAuth.ts` · `mcp/registry/MCPServerInspector.ts`) | 사람이 주소를 넣으면 로그인 방식을 알아보고 내부망 주소를 막는다 | 주소에서 로그인 방식 알아보기, 내부망 막기 | 이름으로 찾는 길이 없어 주소를 알아야 한다 |
| goose (9bbd813, Apache-2.0, `ui/desktop/src/components/settings/extensions/bundled-extensions.json` · `deeplink.ts`) | 앱에 담은 목록과 설치 링크 | 추천 목록은 그대로 둔다 | 목록을 앱에만 담기 (늘리려면 새 버전), 로컬 실행용을 링크로 바로 깔기 |
| Hermes (355036f, MIT, `apps/desktop/src/app/capabilities/connectors/connectors-directory.tsx` · `add-server-draft.ts`) | 한 화면에서 찾고, 직접 넣을 때 연결 방식(transport)을 고르게 한다 | 찾기와 붙인 것을 한 화면에 | 연결 방식을 사람에게 묻기 |
| OpenClaw (MIT, `docs/cli/mcp/registry.md`) | 저장한 서버만 두고 도구마다 넣고 뺀다 | 도구 단위로 끄기 | 무엇이 위험한지 사람이 골라야 하는 것 |

다섯 가운데 보내기 · 결제 도구를 저절로 끄는 것과, 같은 서비스를 MCP · API · 사이트로 한꺼번에 견주어 하나를 먼저 보이는 것은 찾지 못했다.

### 13.7 재 본 것 (2027-01-01, 실제 레지스트리)

레지스트리의 서버 113,619개를 모두 받아 견줬다. 바로 붙일 수 있는 것은 81,502개, 사본은 약 28MB, 찾기 한 번은 0.15초쯤이다.

| | 기준 | 결과 |
|---|---|---|
| 추천 목록에 없는 서비스 20개 (`service-names.json` 차례대로) | 18개 이상이 첫 줄에 | 20개 (사본에서 12개, 그 도메인의 mcp.에 물어서 8개) |
| 다른 회사의 것에 "공식" | 0개 | 처음에는 1개: 모르는 이름 60개를 넣어 보니 `Clay`에 이름만 같은 `clay.site`가 나왔다. 모르는 이름에는 공식이라고 하지 않게 고쳐 0개 |

- PayPal · monday.com은 레지스트리에 `Authorization` 머리글만 적어 두어 키를 달라고 했다. 이제 더할 때 로그인이 되는지 먼저 묻는다
- 한 서버가 주소를 여럿 올리면 첫 주소만 쓴다. Cloudflare는 문서 찾기 주소만 붙는다
- mcp.에 물은 8개(Slack · Intercom · HubSpot · ClickUp · Square · Dropbox · Box · Miro)는 로그인을 달라는 답까지 봤다. 로그인해서 도구를 쓰는 것은 보지 못했다

### 13.8 고르지 않은 것

추천 파일에 계속 손으로 더하기(새 버전마다만 늘어난다), 남이 만든 MCP도 똑같이 보이기(누가 만들었는지 모르고 내용을 넘긴다), 관리자가 위험한 도구를 켜기(원칙 7), 사이트의 로그인을 서버에 두기(원칙 8).

### 13.9 자주 쓰는 곳 · 둘러보기 (2단계, 2027-01-01)

사용자 "재 보고 만들기". 무엇을 더할지 사람이 이름을 떠올려야 했다. 이제 쓰던 곳에서 먼저 권하고, 이름이 떠오르지 않을 때 둘러볼 수 있다. 메뉴 알아보기는 [허브](허브.md) 8n-9장.

| 화면 | 하는 일 |
|---|---|
| 자주 쓰는 곳 (앱) | 최근 2주에 시킨 일로 3번 넘게 일한 사이트에서 두 곳까지 권한다. 회사가 직접 만든 MCP가 있으면 그것을, 없으면 메뉴 알아보기를. "괜찮아요"라고 한 곳은 다시 권하지 않는다. 이미 더한 것 · 이미 알아본 곳 · 포털은 권하지 않는다 |
| 둘러보기 (앱 · 웹) | 아는 서비스 가운데 회사가 직접 만든 MCP가 있는 31개를 여섯 분류로(일정 · 할 일 / 문서 / 개발 / 디자인 / 대화 · 고객 / 결제). 더하기를 누르면 그 이름으로 찾은 화면으로 간다 |

- 일한 사이트와 날짜는 앱의 `visits-<서버>.json`에만 있다(`walk/visit-book.ts`). 이어서 한 일은 30분 안이면 한 번으로 센다. 사람이 스스로 들어간 사이트는 보지 않고, 어느 화면에서 일했는지도 적지 않는다.
- 어느 사이트를 쓰는지 서버로 보내지 않는다. 서버가 아는 서비스의 도메인을 모두 주고(`services_known`) 앱이 그 안에서 맞춘다(`connect/site-picks.ts`).
- 분류와 한 줄 설명은 `service-names.json`의 `kind` · `does`다. 회사가 직접 만든 MCP가 있는지 추천 목록 · 레지스트리 · 그 도메인의 mcp.에서 확인한 것에만 적는다. 새 표는 없다.
- 팀원의 앱은 서비스를 더할 수 없어 메뉴 알아보기만 권한다. 옛 서버면 두 칸이 없다.

| 오픈소스 (코드를 읽음) | 어떻게 푸나 | 가져온 것 | 가져오지 않은 것 |
|---|---|---|---|
| Hermes (355036f, MIT, `cron/suggestions.py`) | 자동화를 다섯 개까지 제안하고 거절한 것은 다시 권하지 않는다 | 거절하면 다시 권하지 않기, 수 제한 | 다섯 개: 두 개로 줄였다. 권하는 줄이 목록보다 길어지지 않게 |
| Hermes (`apps/desktop/src/app/capabilities/connectors/category-picker.tsx`) | 분류마다 수를 보이고 전체 목록을 고르게 한다 | 분류로 나누기 | 전체 목록: 레지스트리에는 41,491개 도메인의 연결이 있고 대부분 이름을 모르는 작은 서비스다. 이름으로 찾으면 나온다 |

- 되지 않는 것: 실제로 2주를 쓰며 권하는 것이 맞는지는 재지 못했다. 분류에 적은 회사가 MCP를 그만두면 손으로 지워야 한다. 찾기에서는 그때 다시 확인한다.
