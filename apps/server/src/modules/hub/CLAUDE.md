# hub 모듈

## 하는 일
사람 컴퓨터마다 깐 허브 앱의 서버 쪽 (H1, 2026-12-17, [docs/허브.md](../../../../../docs/허브.md)).
허브 · 사람이 준 권한 · Moda가 맡긴 스크립트와 그 사건을 들고, 허브와 웹소켓 `/api/hub` 하나로 이야기한다. AI는 없다 (원칙 6).

## 소유 데이터
스키마 `hub`: hubs(+ procs, H3b), grants, scripts(+ command_name · command_revision, T8), script_events(추가만), transfers(H3b), commands · command_revisions(추가만) · command_feedback(T8), workspaces(O2), check_commands · checks(O4c), pushes(O6a), page_shots(7일)

## 데이터 묶음
- 허브 (`computer/`): `Hub`(기기 하나 = 허브 하나, `static deviceOf`: 허브 프로필 기기만) · `HubService`(hello · state · left · pause · rename, `pushState`로 허브에 `grants`를 다시 보냄) · `HubQuery`(관리자와 그 Moda는 공간의 허브, 팀원과 그 Moda는 자기 것 · 허락받은 것이고 나머지는 `others`에 이름과 주인만, 허브 앱은 자기 허브만. 거르는 곳은 `whole` · `sharedWith`와 `HubView`의 `whole`이고, 허브에 칸을 더하면 허락받은 사람에게 보일지 먼저 정한다) · `hub_list` · `api/hubs`
  - 이름은 웹에서 바꾼 것이 남는다 (`greet`는 이름을 덮지 않는다). 멈춤은 웹(관리자)과 허브 둘 다
  - 앱이 일을 나눌 줄 아는지(hello의 `parts`)는 `hubs.parts`에 적고 `HubQuery.canSplit`이 true · false(옛 앱) · null(아직 알리지 않음)로 답한다 (2026-12-24, platform `HubFolders`로 task가 묻는다). 묻는 쪽은 연결이 없는 worker이기도 해서 `HubLinks`로 답하지 않는다
- 권한 (`grant/`): `HubGrant`(`targetOf`가 대상을 다듬는다: 호스트 · 절대 경로 · 앱 이름) · `HubGrantService`(주기 · 거두기 · 다시 켜기는 관리자만, `localOff`는 그 허브 앱만). 같은 손 · 대상을 다시 주면 앞의 것을 거둔다. 새 권한은 그 컴퓨터의 앱에서 허용(`answer`)해야 켜진다(`confirmed_at`, 5z-4): 켜진 권한은 `HubQuery.liveGrants`나 `HubGrant.allows`로만 본다. 기다리는 것은 `HubView`의 `waits` 앱의 사람이 처음 준비에서 직접 주는 것은 `give`(grant.give, 화면 · 파일만, 바로 켜짐)
- 스크립트 (`script/`): `ScriptPlanInput`(모양) · `ScriptGate`(맡기기 전 permission → offline → paused → l2_unavailable → busy(끝나지 않은 것 5개, 미리 보기 빼고, H3c). permission은 손 · 대상까지만, read · write는 허브가 동작마다, H3) · `Script`(상태: sent → running ↔ escalated → done · failed · stopped, 끝난 뒤 사건은 버림) · `ScriptService`(run · reply · stop · event · resend) · `ScriptQuery` · MCP `hub_run` · `hub_status` · `hub_reply` · `hub_stop`(작업 토큰) · `api/hubs/:id/scripts` · `api/hub-scripts/:id` · `:id/stop`(관리자)
  - 같은 일에서 같은 내용을 같은 `request_id`로 다시 보내면 처음 스크립트 (`AskedOnce`가 셋을 묶어 표의 `request_id`에 적는다, 2026-12-31). `request_id`는 AI가 지어 대화마다 겹친다: 이름만 보면 옛 스크립트가 돌아온다. 내려보내기(`hub_file_offer`)도 같다
  - `browser` 손(H2)은 H4f(2026-12-18)에 없앴다: `ScriptPlanInput.HANDS`(값 목록에서 browser를 뺀 것) · `HubGrant.open` · `CommandInput`이 막고, 브라우저는 desktop 손의 앱이다. 표 · protocol의 값 목록에는 옛 값으로 남는다. `scope.sites`는 권한이 아니라 범위라 허브가 쓰기 전 창의 주소로 본다
  - `hub_look` · `hub_act`(H4e, `script-look.input.ts`): 데스크톱의 보기 · 몇 단계를 짧은 스크립트(`l2_turns: 0`: 막히면 묻지 않고 바로 실패로 끝남)로 만들어 `ScriptService.run`에 넘긴다. 끝 결과의 그림(`outputs[].image`)은 `ScriptView.images`가 MCP image로 떼어 낸다
  - `hub_do`(V1, `script-do.input.ts`, docs/허브.md 5m): 목표 하나를 `desktop.do` 한 단계로. `retries: 0`(다시 하면 같은 메시지가 두 번 간다), 한도는 일하는 시간 + 확인을 기다릴 300초. 앱의 `pc_do`와 같은 모양이라 함께 고친다(`steps`의 개수 · 길이 한도도, D1b). 결과 본문 한도 384KB는 화면 사진 하나의 크기에서 왔다(`HubRuns.capped`와 같은 값)
  - 화면 일의 결과 `did`(D1c-1 · 누른 수는 D1c-2, docs/허브.md 5m): `script.end`의 data에 온 것을 `ScriptDidPolicy`가 정한 칸만 남긴다. `way`는 Chrome 직접 연결을 썼는지다(8n장). 까닭을 더하면 앱의 `run-did.ts` · `ScriptWhy` · 웹 `_hub/did-why.ts`를 함께 고친다
  - 로컬 스크립트(M3, docs/허브.md 5j): 앱 안의 Moda가 앱의 로컬 MCP `pc_*`로 먼저 돌린 것. 허브가 `script.local`로 알리면 `ScriptService.local`이 그 일이 열려 있고 `runs_on`이 이 허브인지(platform `ChatTargets.hostOf`, 아니면 `not_my_task`) 보고 `origin = 'local'`로 남긴다 (`request_id = local:<id>`, 사람이 누른 답은 `answer:<id>`). 그 뒤 사건은 같은 길이고 `reply`는 로컬 스크립트만 허브가 보낸다. 다시 붙으면 `resend`가 `local: true`로 보내고 앱이 쥐지 않았으면 failed로 끝낸다
  - `waiting`(H3c): `queued`면 sent 그대로 `{for:'queue', ahead}`, `confirm.wait`면 `{for:'confirm', step, what, until}` + 알림 `hub.confirm`(`HubNotices`, 같은 트랜잭션), `confirm.done` · `step.start` · 끝이면 비우고 알림은 읽음
  - 맡긴 일이 끝나면 함께 멈춘다 (2026-12-24, docs/허브.md 5h): `ScriptTaskHandler`(worker) → `ScriptService.closeOf`(일의 지금 상태를 `ChatTargets.hostOf`의 `over`로 다시 본다) → `HubRelay` → 연결을 쥔 api의 `stopAgain`이 앱에 `stop`을 보낸다. 기다리던 일은 대화를 멈춰도 상태가 그대로라 이벤트 `task.chat.paused`로 온다. 지켜보기(V5b)가 살아 있는 일에서 사람이 누른 답(`request_id = answer:<id>`)만 뺀다. 끝난 일의 `hub_run`은 422 `task_over`
  - 사건의 data는 2KB로 줄여 남기고, 끝 결과 본문은 `HubLinks.keep`(메모리 10분 · 200개)에만
- 명령 책 (`command/`, T8, docs/허브.md 5e장): `Command`(첫 책 `command-seed.json`은 쓰일 때 줄이 생긴다 · `revise`는 하루 5판 · 고른 판이면 쌓기만 · `count` · `pick` · `unpin` · `turn`) · `CommandTemplate` 정책(틀의 `{칸}` 펼치기) · `CommandService`(save: 끝까지 해낸 스크립트가 근거 · noteEnd · take · tidyAnswer · setState(관리자), 바뀌면 트랜잭션 뒤 `pushBooks`로 연결된 허브에 `commands`) · `CommandQuery`(book · runnable · revisions · queue · tidyOf · hubBook(s): 허브의 손 · OS에 맞는 것, 판은 sha256 앞 16자) · MCP `hub_commands` · `hub_command_run`(→ `ScriptService.runCommand`, hub_run과 같은 길) · `hub_command_save` · 서버 러너만 `hub_command_take` · `hub_command_tidy_answer` · `api/hub-commands`(관리자: 목록 · queue · `:name/revisions` · `:name/state`)
  - 정리 큐: `Script.end`가 이벤트 `hub.script.ended`를 남기고 `CommandEndHandler`가 `noteEnd`(셈 used · failed, 큐 recovered · new_success). 웹 신호 `hub.command`(명령 · 큐 저장소)
  - hello의 `commandsVersion`이 다르면 `HubSocket`이 책을 보낸다. 실행은 지금도 펼친 스크립트를 보낸다
- 앱별 사용법 (`note/`, V3b 2026-12-22, docs/허브.md 5r): `AppPlacePolicy`(OS · 앱 또는 사이트) · `AppNote`(판은 추가만 · 사람이 고치면 고정 · 고정한 동안 쌓기만 · `shaky`면 내려보내지 않음) · `AppTrail`(자취이자 큐, 스크립트마다 하나) · `AppNoteService`(ended: up `app.trail`을 세고 큐에 · take · answer: 서버 러너만 · edit: 본 판이 다르면 409 `revision_changed` · setState), 바뀌면 트랜잭션 뒤 `notes`를 보낸다. hello에 `notesVersion`이 없는 옛 앱에는 보내지 않는다. `desktop.do`가 든 스크립트는 명령 책의 큐에 세우지 않는다(`CommandFeedbackRepository.byScreen`)
- 기능 카드 (`note/`, V5c 2026-12-24, docs/허브.md 5z-2): `AppFeature`(기능 하나, 판 · 고정 · `shaky` 규칙은 `AppNote`와 같다) · `AppFeatureService`(사람의 고치기 · 끄기 · 고르기) · 배운 카드는 `AppNoteService.answer`가 조각마다 저장한다(하나가 걸려도 나머지는 남는다) · `AppWordsPolicy`(목표의 받는 사람 · 따옴표 글이 섞이면 거절). hello에 `featuresVersion`이 없는 옛 앱에는 `features`를 보내지 않는다
- 답장 지켜보기 (`watch/`, V5b 2026-12-24, docs/허브.md 5z-3): 원본은 앱이고 서버는 모습만 적는다. 대화 글을 받는 칸을 더하지 않는다. `ReplyWatchService.report`(heard면 platform `ChatFollows.heard`로 회차 하나, requestId `<watchId>:<n>`) · `greet`(hello의 `watches`에 없는 것은 `app_closed`) · `stop`(그 컴퓨터의 주인만). `ReplyWatchQuery.answers`가 회차가 끝난 뒤의 `script.local`을 받을지 정한다
- 배운 읽기 API (`site/`, 2026-12-26, docs/허브.md 8o): 배우고 부르는 곳은 앱이고 서버는 받아 두었다가 같은 컴퓨터에만 돌려준다. `SiteApiInput`이 모양을 끝까지 본다(GET · POST만, 페이지의 토큰은 값이 아니라 자리만, 읽은 글을 담는 칸을 더하지 않는다). `SiteApiService`는 받아 적은 뒤 `apis`를 보내 앱의 기다리는 것을 끝낸다. hello에 `apisVersion`이 없는 옛 앱에는 보내지 않는다
- 새것 확인 (`flow/`, 2026-12-27, docs/허브.md 8p): 확인은 앱이 하고 서버는 모습만 적는다. 읽은 글 · 번호를 받는 칸을 더하지 않는다. 켬의 원본은 스케줄이라 `SiteFlowService`가 platform `Arrivals`(task가 등록)로 열고 닫고, `task.flow.switched`를 받아 앱에 `flow.set`을 보낸다. `flow.new`는 같은 묶음이면 같은 회차(`flow.turn`)다. hello의 `flows`에 없는 것은 스케줄까지 지운다
- 더한 사이트 (`my-site/`, 2027-01-01, docs/MCP.md 13.4): 그 컴퓨터의 주인이나 앱이 이름과 주소만 더한다. 로그인 · 화면의 글을 받는 칸을 더하지 않는다
- 웹 화면용 (H1d): `HubView.now`(열린 스크립트 마지막 하나) · `ScriptSteps` 정책(사건 → 단계 줄 · 계획 단계 수) · `HubService.pauseAll`(멈추지 않은 허브를 잠가 모두 멈춤)
- 연결 (`link/`): `HubLinks`(허브마다 연결 하나 · 보내기 · 기다리기 · 결과 기억, 이 프로세스 메모리) · `HubSocket`(연결 하나: 첫 메시지는 hello, 그 뒤 event · pause · grant.off · grant.answer(허용 · 거절) · grant.give(앱에서 직접 주기, 화면 · 파일 · 고른 폴더의 셸) · state · sessions.state를 서비스 하나씩에) · `HubMessageInput`(봉투 `{type,id,ts,data}`, 모르는 칸 거절)
  - worker에서 앱으로 (`HubRelay`, 2026-12-23): 앱의 연결은 api 프로세스에만 있다. 이벤트 처리기(worker)가 앱에 시킬 일은 `HubRelay.call`로 Postgres 신호를 보내고 api가 `listen`으로 받아 보낸다. 처리기에서 `HubLinks`를 바로 부르면 아무에게도 가지 않는다
  - 주인 (O5a, docs/팀.md): `hubs.owner_id`는 앱에 로그인한 사람. 목록 · 하는 일은 팀 전체가 보고, 권한 · 멈춤 · 코드 · 사본 · 세션 탭은 `assertOwns`로 그 주인만
  - 허락 (`share/`, O5b 2026-12-23, docs/팀.md 7장): `HubShare`(사람 × 손 × 대상 × 모드 × 기한, 주인만 · `over_grant` · `shell_term`) · `ShareRequest`(draft → asked → allowed · denied · closed) · `HubShareService`(둘의 쓰기 한 곳) · `hub_share_ask`(카드만, 보내기는 사람) · `MemberSharesHandler`(내보낸 사람의 것을 끝냄). 맡기기는 `ScriptGate.checkGuest`가 `check`보다 먼저. `personId`가 null이면 관리자이고 "없음"이 아니다. 앱이 다시 보므로 옛 앱(`hello.shares` 없음)에는 보내지 않는다
  - `state.user_idle_s`(배경 창 모드 5i)는 표가 아니라 `HubLinks.noteIdle`(메모리, 끊기면 지움)에 두고 `HubView.inUse`(60초 안)로 보인다. 스크립트의 `background`는 `ScriptPlanInput`이 모양만 보고 그대로 허브에 넘긴다
  - `state.procs`(H3b)는 `Hub.noteProcs`로 `hubs.procs`에 둔다 (보내지 않으면 그대로). 끄기 `api/hubs/:id/procs/:procId/stop`은 관리자만, 허브에 `proc.stop`을 보내기만 한다 (연결 없으면 409 `offline`)
- 화면 사진 (`page-shot/`, 2026-12-29, docs/허브.md 5d-3장): 앱이 찍은 전후 사진. `PageShot`(JPEG만 · 2MB · 7일)과 `PageShotService`(대화는 앱이 보낸 값이 아니라 스크립트의 일로 `ChatTargets`가 정한다. 후보의 일이면 `rivalOf`로 `rival_id`도). 사진 내용은 `registerUse`로 7일 안의 것만 지킨다
- 파일 주고받기 (`transfer/`, H3b): `HubTransfer`(up · down, 100MB `TooLarge`, 7일 `assertLive`, 이름 다듬기) · `HubTransferService`(receive: 그 허브의 끝나지 않은 스크립트를 흘려 받기 전 · 뒤 두 번 보고 platform `BlobStore.saveStream`, offer: drive의 파일을 내려보낼 것으로, keep: drive `DriveFileService.adopt`) · `HubTransferQuery`(허브는 자기 down만 받고, Moda는 up만 읽는다) · `api/hub/transfers`(허브 기기 토큰, `ActorGuard`의 `/mcp` 밖 예외) · MCP `hub_file` · `hub_file_keep` · `hub_file_offer`
  - 파일 저장소의 해시는 `registerUse('hub.transfers.blob_hash')`로 7일 안의 것만 지킨다
  - `HubModule.onModuleInit`이 platform `SocketGate.channel('/api/hub', 'bearer', …)`로 등록하고, 허브 프로필이 아닌 기기는 연결을 열 때 막는다 (`refused` + 4003)
- 세션 탭 (`sessions/`, L1 2026-12-20, docs/허브.md 5k): `HubSessionsService`(앱이 `sessions.state`로 알린 세션 탭 상태를 이 프로세스 메모리에만, 웹 신호 `hub`는 일하는 동안 1.5초에 한 번까지 · `auto` · `importNow`는 앱에 `sessions.set` · `sessions.import`를 보내기만, 연결 없으면 409 `offline`) · `api/hubs/:id/sessions`(관리자)
- 직접 연 세션 (`direct/`, 2026-12-28, docs/허브.md 5p-4): 앱의 `direct.state`(목록 전체, 30개)를 `HubLinks`에만 둔다. 끊기면 버린다 · `GET api/direct-sessions`(팀원 모두, 도구 · 폴더 이름 · 상태 · 때만) · 웹 신호 `hub.direct`. 경로나 말이 섞이면 받지 않는다. 모인 세션은 웹이 session의 `GET api/sessions/source`로 찾는다
  - 자리를 비웠을 때 알리기 (2026-12-31, docs/허브.md 5p-8): `DirectAlertService`가 `HubSocket`에서 목록 · 쉰 초 · 끊김을 듣고 `AwayPolicy`가 정한 때에 `HubNotices.away`를 남긴다. 관리자의 컴퓨터만, 메모리와 타이머 하나, 자기 표와 API는 없다. 쓰는 중 · 아님이 바뀌면 platform `DeskUses`에도 적는다: 다른 알림이 휴대폰을 미루는 재료다 (5p-9)
- 같은 파일을 고치는 세션 (`direct/overlap.policy.ts`, 2026-12-29, docs/허브.md 5p-6): `direct.state`의 `edits` · `works`에서 찾아 바뀐 때만 `direct.overlap`으로 보낸다(`HubLinks.sendOverlaps`, `works`를 보낸 앱에만). 저장소 이름 · 겹치지 않은 파일은 밖에 내지 않는다. 일의 대화는 `ChatTargets.hostOf`로 찾고 그 컴퓨터에서 도는 일만 받는다
- 답하는 중인 직접 연 세션의 번호는 platform `HubDevices.working`으로 task가 묻는다 (이어서 하기, 2026-12-30, docs/허브.md 5p-7)
- 작업 폴더 (L1): platform `HubFolders`를 등록해 task가 "이 허브의 이 폴더에 파일 쓰기 권한이 있나 · 권한 준 폴더들"을 묻는다 (`HubQuery`)
- 작업 공간 (`workspace/`, O2 2026-12-22, docs/허브.md 5n): `Workspace`(세션 하나의 저장소 사본: making → ready · failed → removing → removed, 20개까지) · `WorkspaceService`(make: 이벤트 `task.workspace.asked`를 `WorkspaceAskedHandler`가 · retry · remove: `HubLinks.ask`로 앱의 답을 기다려 거절이면 409 · settled · resend) · `WorkspaceQuery`(repo: 앱에 그때 물음 · list · one · `assertRoom` · `pathOf`는 platform `HubFolders`로 task가) · `api/hubs/:id/repo` · `api/hubs/:id/workspaces` · `api/workspaces/:id`(관리자). 사본의 권한은 `HubQuery`가 원본의 권한에서 만든다. git은 앱만 돌린다. 나눈 일의 사본(O4a, 5s)은 `parentId`가 있고 `task.workspace.gather`를 `WorkspaceGatherHandler`가 받아 합치기를 앱에 청한다. 고르지 않은 후보의 사본(O4b, 5t)은 `task.workspace.close`를 `WorkspaceCloseHandler`가 받아 치우기를 청한다(closing → passed, 비밀 파일이 남으면 left). 웹 신호 `hub.workspace`(id = 허브)
  - 원격에서 받아 시작하기(O5c 2026-12-23, docs/팀.md 8장): `workspace.make`의 `fetch` · `repo`는 hello에 `takes`를 보낸 앱에만(409 `old_app`). platform `HubRepos`로 task가 올라간 만큼(`shipOf`)과 같은 저장소인지(`sameRepo`)를 묻는다. `repo.state`의 `ship`은 수만 받는다: 다른 칸은 입력이 버린다
- 후보의 테스트 (O4c 2026-12-23, docs/허브.md 5u): `check-command/`(폴더마다 준비 · 테스트 한 줄: `CommandLine` 정책이 낱말로 나누고 막음 · 관리자만, 도구 없음 · `api/hubs/:id/check-command`) · `check/`(`Check`: waiting → preparing → testing → passed · failed · broken · stopped · `CheckService`(start: `task.workspace.check`를 `CheckHandler`가, 사본이 비면 멈추기만 · settled: 실패가 있으면 시작한 상태에서도 · resend) · `CheckQuery`(one · `assertReady`는 platform `HubFolders`로 task가 · `assertQuiet`는 `CodeLink`가 사람의 저장 · 커밋 앞에) · `api/workspaces/:id/check`). 같은 세션의 것은 advisory 잠금 `hub.check:<세션 사본>`으로 차례로. 웹 신호 `hub.check`(id = 허브)
- 코드 (`code/`, O3a 2026-12-22, docs/허브.md 5o): `CodeLink`가 `code.ask`를 보내고 `code.state`를 20초 기다린다. `CodeQuery`(변경 · 앞뒤 · 폴더 · 파일) · `CodeService`(저장 · 되돌리기 · 커밋 · 올리기). 표도 기록도 없다: 코드 본문을 DB나 로그에 남기지 않는다. 파일 쓰기 권한이 덮는 폴더만, 되돌리기 · 커밋 · 올리기는 `ChatTargets.workingIn`이 비었을 때만(`CodeLink.assertIdle`). PR은 이 모듈이 아니라 code-github 플러그인이 연다
- 웹에서 고른 저장소를 그 컴퓨터로 받기 (`github/`, 2026-12-30, docs/허브.md 5d-8): `HubGithubService.press`가 `github.press`를 보내고 앱의 `github.state`를 5초 기다린다(없으면 `old_app`). 마지막 모습은 `GithubBoard`(메모리)에만 두고 신호 `hub.github`로 알린다. 로그인 코드 · 저장소 이름을 DB나 로그에 남기지 않는다. 컴퓨터의 주인만이고, 받아도 되는지는 앱이 그 컴퓨터 앞의 사람에게 묻는다
- 고친 커밋 올리기 (`push/`, O6a 2026-12-23, docs/허브.md 5w): `Push`(open → pushed · held · refused, 올릴 커밋의 처음과 끝 `start_sha` · `to_sha`를 함께 적어 앱이 그만큼만 올린다) · `PushDesk`(platform `ChatFollows`에 등록, 패키지의 트랜잭션 안에서 한 줄을 남기고 `HubRelay`로 알림) · `PushService`(`resend`: 연결을 쥔 서버가 열린 것을 `CodeLink.followPush`로 보낸다. 꺼짐 · 멈춤 · 답 없음 · 일하는 중이면 그대로 두고 다시 붙을 때 이어 간다). hello에 `follows`가 없는 앱이면 `old_app`

## 내보내는 이벤트 / 받는 이벤트
`hub.script.ended`(T8, `hub.events.json`): 스크립트가 끝남 → 같은 모듈의 `CommandEndHandler`. `hub.workspace.changed`(O2): 사본의 상태가 바뀜 → task의 `ChatCopyHandler` · `PartCopyHandler`(나눈 일). 받는 것은 `task.workspace.asked`(대화가 사본을 청함) · `task.task.changed` · `task.chat.paused`(끝나거나 멈춘 일의 스크립트를 멈춤, `ScriptTaskHandler`, 2026-12-24). 웹에는 변경 신호 `hub`(id = 허브 id, `Hub.SIGNAL`)를 허브 · 권한 · 스크립트 저장소의 `saveParts`가 보낸다 (H1d). 허브에 보내는 것은 트랜잭션이 끝난 뒤 `HubLinks.send`로

## 써도 되는 모듈
platform, drive (H3b: 파일 메뉴의 파일 읽기 `DriveQuery.blobOf` · 남기기 `DriveFileService.adopt`)

## 지켜야 할 것
- 화면 이름은 "Moida 앱"(M1 2026-12-20). 앱 안 러너는 허브 기기 토큰(`run`)으로 task의 `next_jobs`를 부르고, task는 platform `HubDevices.hubOf`로 허브를 안다. hub는 task를 모른다 (docs/허브.md 5h)
- 허브에 보내기 · 기다리기는 트랜잭션 밖에서 (원칙: 트랜잭션은 짧게)
- 확인(보내기 · 지우기 · 결제)은 허브의 그 컴퓨터 화면에서 사람만 푼다. 서버 · MCP에 푸는 길을 만들지 않는다
- 권한은 사람(관리자)만 준다. Moda가 권한을 주거나 넓히는 도구를 만들지 않는다 (원칙 7)
- 파일은 사람이 맡긴 일에서 하나씩만 옮긴다. 폴더 맞추기 · 아무 주소 내려받기를 만들지 않는다 (H3b)
- 메시지 모양을 바꾸면 `apps/hub/protocol.v1.json`과 허브 core 시험도 함께
