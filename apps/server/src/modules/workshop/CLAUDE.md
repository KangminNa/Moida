# workshop 모듈

## 하는 일
작업장 (Moida 4, [작업장](../../../../../docs/작업장.md) 12장). 작업(room)마다 사람(주인 · 회원)과 에이전트가 결과물을 판으로 쌓는다.
이름: 모듈은 `workshop`, 작업 하나는 `room` (`space`는 공간(테넌트), `task`는 에이전트의 일이라 겹친다). 화면 말은 "작업".

- `room/`: 작업 (`Room`: 종류 blog · design은 만들 때 정하고 바꾸지 않는다(DB 트리거도), 이름 60자 · 목표 500자, 프로젝트는 `task.projects`의 id만(보관하지 않은 것, task `ProjectQuery.assertLive`), 보관 archived).
  관리자 `api/rooms`(목록 · 만들기 requestId · 하나(참여 · 살아 있는 참여 링크) · 고치기 version · 보관). 권한 `RoomAccess`(작업의 참여가 있으면 그것, 없으면 프로젝트의 참여. view < comment < edit < request < talk), 회원의 읽기 `RoomQuery.mine` · `forMember` · `memberAccess`(참여하지 않았거나 보관했으면 404)
- `grant/`: 참여 (`Grant`: 회원 한 사람의 프로젝트 하나 또는 작업 하나의 권한) · 초대 (`Invite`, 7일, 한 번, 초대한 주소의 회원만) · 참여 링크 (`JoinLink`, 30일, 대상마다 살아 있는 것 하나). 토큰은 `AccessToken`(원문은 응답 · 메일에 한 번, DB에는 sha256).
  **승인은 참여할 때만** (W-D11): 주인이 보낸 초대가 승인이라 회원이 받으면 바로 active, 참여 링크로 청한 것(requested)은 주인이 approve해야 active.
  관리자 `GrantService` · `api/grants`(목록 · 초대 · 권한 바꾸기 · 빼기 · approve · reject) · `api/join-links`(열기 · 끄기). 회원 `JoinService`(받기 · 청하기)
- `item/`: 결과물 (`Item`: 종류 post(블로그 작업만) · file · draft(디자인 작업의 HTML), 판 `item_versions`는 추가만, 판을 더할 때마다 결과물의 version이 오른다. 번호는 결과물 잠금 안에서 `ItemRepository.nextN`). 파일 형식 · 한도는 `ItemFiles`(그림 · PDF는 앞부분으로, .md · .txt · .html은 이름으로, 20MB · 작업 2GB · 회원 1GB), 올리기는 트랜잭션 밖에서 `BlobStore.saveStream` → 잠금(`lockFiles`: 작업 → 회원) 안에서 한도를 다시 센다. 주인은 내 결과물(task `OutputQuery.blobOf`)을 판으로 가져온다(같은 해시). 내려주기는 `ItemFile`(nosniff · sandbox CSP, HTML 시안은 `view=1`일 때만 격리). 길은 주인 · 회원 함께 `ItemController`(`api/rooms/:id/board` · `posts` · `files` · `outputs`, `api/room-items`, `api/room-versions/:id/file`), 누가 무엇을 하는지는 `RoomSeat`(`RoomQuery.seat`: 주인은 모두, 회원은 참여 권한만큼, 보관한 작업의 쓰기 422)
- `comment/`: 댓글 (`Comment`: 작업 전체나 그 작업의 판 하나에, 자리 `anchor`는 화면이 정한 객체 1000자. 지우지 않고 끝냄만). comment 이상이 쓰고, 끝내기는 주인 · edit 이상 · 쓴 사람 (`RoomSeat.assertMayResolve`). `CommentController`(`api/rooms/:id/comments`, `api/room-comments/:id`)
- MCP (W1b-3, `workshop-tools.ts` `WorkshopTools`, 글은 `workshop.tools.ko.json`, mcp가 모은다): `room { item_id? }`(`ItemQuery.forWork`) · `room_put`(`ItemService.put`: 글이나 이 일 · 그 아래 일이 낸 결과물 task `TaskRoomQuery.outputOf`, 판은 쌓기만이라 version을 묻지 않음, `request_id`로 한 번) · `room_comment`(`CommentService.createForWork`) · `room_brief`(W3a, `brief/`) · `room_design*` 다섯(W3f-1, `design/` · 댓글 묶음). 작업 토큰은 그 일이 가리키는 작업에만(`RoomQuery.workRoom` → task `TaskRoomQuery.roomOf`, 없으면 422 `no_room`), 자리는 `RoomSeat.agent`(쓴 사람 agent, 다른 작업은 404)
- `draft/`: 글 같이 쓰기의 쓰는 중 상태 (W2a, `item_drafts`, [작업장](../../../../../docs/작업장.md) 13장). `WorkshopCollab`이 platform `CollabHub.registerDocs('item', …)`로 문서 `item:<결과물 id>`의 열기를 등록한다: `ItemDraftQuery.seat`(글 결과물이 아니면 404) · `readOnly`(보관한 작업 · edit 미만), 저장은 `ItemDraftService.keep`(edit 이상 · 에이전트 아님, 한 줄을 덮어쓴다, 2MB 넘으면 422 `draft_too_long`). 판이 아니다: 판은 "버전 저장"이 지금 길 `POST api/room-items/:id/versions`로 만든다. 출발한 판 번호는 문서의 `meta.baseN`을 함께 적는다
- `penpot/`: Penpot 맞추기 (W2c, [작업장](../../../../../docs/작업장.md) 13.7). 디자인 작업 하나 = Penpot 팀 하나 + 프로젝트 하나(`rooms.penpot_*`, `RoomRepository.linkPenpot`: 처음 한 번, version 그대로). 설정 `PenpotSetting`(공간마다, 접근 토큰 암호화 · 연결 확인, `PenpotSettingService` · `api/penpot-settings`, 관리자만), 맞춘 상태 `PenpotMember`(작업 · 회원마다, 반영한 역할 · 들어옴 · 초대 토큰 암호화 · 오류). 누구를 어떤 역할로는 `PenpotPlan`(`RoomAccess`의 권한: edit 이상 editor, 나머지 viewer, 보관했거나 디자인이 아니면 아무도). `PenpotSyncService.sync`는 늘 Penpot의 지금 멤버 · 초대와 비교해 빼기 · 초대 · 역할을 맞추고(두 번 불려도 같다) 결과를 짧은 트랜잭션으로 적는다. Penpot 호출은 `PenpotGateway`(RPC `/api/main/methods/<이름>`, 트랜잭션 밖, W2d의 파일 · 내보내기 · 썸네일도). 열기 `GET api/rooms/:id/penpot`(`RoomPenpotController`, 주인 · 회원, `RoomQuery.seat`)는 팀을 만들고 맞춘 뒤 302. 회원의 Penpot 로그인 자리는 platform `MemberSeats`에 `PenpotQuery.seat`(도구 `penpot`)로 등록한다. Moda 에이전트의 Penpot 계정 (W3f-0, [작업장](../../../../../docs/작업장.md) 14.7): `PenpotSettingService.connectModa`(`POST api/penpot-settings/moda`, 관리자, 한 프로세스에 하나씩)가 platform `AgentLogins`에 로그인 표를 만들고 `ModaBrowserGateway`(서버 브라우저의 조종 중계에 CDP, 새 브라우저 컨텍스트, AI 없음)로 Penpot에 Moda로 들어가 접근 토큰 · MCP 키를 받아 `PenpotSetting.connectModa`로 잠근다 (트랜잭션 밖에서 받고 짧게 적는다). 맞추기는 Moda가 연결돼 있으면 살아 있는 디자인 작업 팀마다 Moda를 editor로(`PenpotPlan.moda`, 관리자 토큰으로 초대 → Moda 토큰으로 `verify-token`), 회원 줄은 없다
- `design/`: AI의 Penpot 디자인 (W3f-1, [작업장](../../../../../docs/작업장.md) 14.7). `DesignFile`(`design_files`: 결과물마다 사본 파일 "<이름> · AI 제안" 하나) · `DesignRun`(`design_runs`, 추가만). `DesignQuery.target`(그 일 · 토큰의 작업, edit 이상, Penpot 결과물만: 404 · 422 `not_design`). `DesignService`(`look` · `shot` · `code` · `api`): `PenpotQuery.moda`(Moda 키, 없으면 422 `moda_off`) → 사본이 없으면 관리자 토큰으로 `duplicate-file` → Moda 탭(`ModaBrowserGateway.openDesign`, 한 프로세스에서 줄 세움, 60초 넘으면 409 `design_busy`, 새로 열면 플러그인을 30초 기다리고 안 되면 502 `design_tab`) → `PenpotMcpGateway.tool`(platform `McpRemote`). 모두 트랜잭션 밖이고 실행 기록 · 사본 줄만 짧은 트랜잭션. MCP `room_design*` 넷은 `design.tool.ts`, 원본 보드의 댓글 `room_design_comment`는 댓글 묶음(`CommentService.createDesign`: Penpot 댓글을 Moda 토큰으로 먼저, 되면 Moida 댓글 `anchor.penpot`). 가져오기 목록의 `aiFor`(`ItemQuery.penpotItems`)
- Penpot 버전 (W2d, [작업장](../../../../../docs/작업장.md) 13.8, `item/penpot-import.service.ts` `PenpotImportService`, 결과물 묶음의 쓰기라 item/에): `GET api/rooms/:id/penpot/files`(보기 이상) · `POST api/rooms/:id/penpot/import`(edit 이상, `ItemController`). Penpot 프로젝트 · 토큰은 `PenpotQuery.access`(토큰을 푸는 읽기, View에 싣지 않음), 파일 목록 · 내보내기(`export-binfile`: SSE면 끝의 받을 주소를 Penpot과 같은 출처일 때만 받는다) · 썸네일은 `PenpotGateway`(트랜잭션 밖). 결과물 종류 penpot(`items.penpot_file_id`, 파일마다 하나), 판은 `Item.snapshot`(.penpot 묶음 `source_blob_hash` · 썸네일 `blob_hash`(그림이 아니거나 없으면 null) · `penpot_revn`, 제목은 Penpot 파일 이름). 마지막 판과 같은 revn은 409 `penpot_same`(받기 전과 결과물 잠금 안에서 두 번 본다), 같은 `requestId`는 처음 결과물(받기 전 `Idempotency.peek`). 묶음 한도 `ItemFiles.PENPOT_MAX`(200MB), 작업 · 회원 한도는 `bytes + source_bytes`. 내려받기 `api/room-versions/:id/file?part=source`
- `brief/`: 작업 기억 (W3a, [작업장](../../../../../docs/작업장.md) 14.1). `BriefLine`(`brief_lines`: 칸 여섯 · 300자 · 작업 6000자 `brief_full`(`BriefRepository.liveLength`가 작업 잠금 안에서 센다), 추가만: 글은 트리거가 막고 바뀐 사실은 끝내고 새로 쓴다). 관리자 `BriefService.add` · `end` · `settle`(끝낼 것 제안 받기 · 버리기), 회원은 보기만 `BriefQuery.forRoom`(`RoomQuery.seat`, writable은 관리자만). `BriefController`(`api/rooms/:id/brief`, `api/brief-lines/:id/end` · `proposal`). MCP `room_brief`(`BriefService.work`: 그 일의 작업에만, 에이전트 줄은 끝내고 관리자 줄은 reason과 함께 `BriefLine.propose`, `request_id`로 한 번). 일에 싣기: `WorkshopModule`이 platform `JobRooms`에 `BriefQuery.forJob`(작업 · 끝내지 않은 줄 · 에이전트가 마지막으로 쓴 뒤(없으면 14일) 새 판 · 댓글 20)을 등록하고, task의 `JobService`가 `next_jobs`의 `room`으로 싣는다
- `request/`: 회원의 요청 (W3b, [작업장](../../../../../docs/작업장.md) 14.2). `RoomRequest`(`room_requests`: 2000자, pending → approved · rejected · withdrawn 한 번만, 본문은 트리거가 지킨다, 회원마다 기다리는 것 20개 `request_pending_max`(`RequestRepository.pendingOf`가 회원 잠금 안에서 센다)). 회원(요청 권한 이상, `RoomSeat.member`가 없으면 403) `RequestService.create` · `withdraw`(자기 것, 남의 것 404), 관리자 `decide`: 승인하면 같은 트랜잭션에서 platform `PluginChats.send(…, room)`으로 그 작업에 묶인 작업장 범위의 대화를 연다(요청 id `room-request:<id>`, 첫 메시지 `RoomRequest.chatText`: 회원 주소 없이). 읽기 `RequestQuery`(관리자는 주소 · 대화와 함께, 회원은 자기 것). `RequestController`(`api/rooms/:id/requests`, `api/room-requests`, `…/withdraw` · `approve` · `reject`)
- `talk/`: 회원의 대화 (W3c, [작업장](../../../../../docs/작업장.md) 14.3). 예산은 작업의 칸 `talk_budget_micros`(`Room` RULES, 1~`BUDGET_MAX`, null이면 닫힘, `EditRoomInput`의 `talkBudget` USD), 문은 `TalkGate`(예산 없음 `talk_closed` → API 키 엔진 없음 `talk_no_engine` → 이번 달(UTC) 다 씀 `talk_budget`, 422). 회원 자리는 `RoomQuery.talkSeat`(관리자 · 에이전트 403 `member`, 대화 권한 미만 403 `room_role`). 읽기 `TalkQuery.read`, 보내기 `TalkService.send`(문을 본 트랜잭션에서 platform `RoomTalks.send`). 대화 · 일 · 쓴 돈은 task가 가지고 platform `RoomTalks`로 부른다. task가 하위 작업을 맡길 때의 예산은 `JobRooms.talkBudget`에 `TalkQuery.budget`(보관하지 않은 작업만)을 등록한다. `RoomDetailView`의 `talk { budget, spent, month }`. `TalkController`(`api/rooms/:id/talk`)
- `key/`: 참여자의 AI 토큰 (W3d, [작업장](../../../../../docs/작업장.md) 14.4). `RoomKey`(`room_keys`: 이름 40자 · 90일 · 회원 × 작업마다 3개 `room_key_max`(`RoomKeyRepository.liveOf`가 advisory lock 안에서 센다), 지우지 않고 `revoke`). `RoomKeyService`(만들기: 편집 권한 이상의 회원만, 원문은 응답에 한 번 · 끊기: 자기 것 · 관리자), `RoomKeyQuery`(목록, `open`: 해시로 찾아 살아 있고 탈퇴하지 않은 회원이면 자리 · 5분마다 `last_used_at`). `open`은 platform `RoomKeys`에 등록하고, `RoomKeyActor`의 도구 호출은 `RoomQuery.seat`가 그 작업만 · 지금 권한으로 · 키마다 한 시간 쓰기 120번으로 보고 버전에 `engine = own_ai`를 남긴다
- `suggestion/`: AI 제안 (W3e-1, [작업장](../../../../../docs/작업장.md) 14.5). 만들기는 결과물이 한다: `ItemService.put`(MCP `room_put`)이 이미 있는 글이면 `Item.suggest`(판이 아니라 제안, 결과물의 version은 그대로, 글마다 열린 것 `SUGGESTION_OPEN_MAX` 10 `suggestion_full`)로 `ItemRepository.saveParts`가 넣는다. 이 폴더는 닫기만: `Suggestion.close`(사람만, 받은 · 버린 수) · `SuggestionService` · `api/room-suggestions/:id/close`. 읽기는 `ItemQuery`(결과물 하나의 열린 제안은 글까지, 판 목록은 글 없이). 비교 · 받기는 웹 편집기가 한다
- `review/`: 검토 먼저 (W3e-2, [작업장](../../../../../docs/작업장.md) 14.6). `Review`(`reviews`: 버전마다 하나, queued → open → done · failed, queued → skipped(newer · daily_limit · off), 앞으로만). 작업의 칸 `review_first` · `review_daily`(`Room` RULES, 1~100, 기본 20). `ReviewQueueHandler`(`workshop.item.versioned` → `ReviewService.queue`: 관리자 버전 · 꺼진 작업은 건너뜀, 하루 수는 `ReviewQuery.today`) · `ReviewJob`(1분마다, `Review.WAIT_MS` 2분 뒤 마지막 버전이면 `task.task.requested` kind `room_review`, `OVERDUE_MS` 30분 지나면 failed). 교정은 `room_put` · `room_comment`의 `review_id`(`ReviewQuery.openFor`: 그 검토 일의 토큰 · 열린 검토만, 줄에 `review_id`), 판정 MCP `room_review_done`(`ReviewService.finish`, fix · reject는 교정이 있어야 `review_empty`). 읽기는 `ItemQuery`가 버전마다 붙인다. `RoomDetailView.review { on, daily, today }`
- `member/`: 회원의 입구 `api/w` (invites/accept · join · rooms · rooms/:id). 요청자는 account `ActorGuard`의 platform `MemberActor`, 쓰기는 platform `SameSiteGuard`

## 소유 데이터
스키마 `workshop`: rooms, grants, invites, join_links, items, item_versions(추가만), item_drafts(쓰는 중 상태, 덮어씀), comments, brief_lines(추가만, 끝냄 · 제안만 바뀜), room_requests(지우지 않음, 상태는 한 번만), room_keys(지우지 않고 끊음), suggestions(글은 고치지 않음 · 지우지 않음, 닫기만), reviews(지우지 않음, 상태는 앞으로만), penpot_settings, penpot_members(맞추기의 사본, 덮어씀 · 지움), design_files(결과물마다 AI 사본 하나), design_runs(추가만)

## 데이터 묶음
- 작업: rooms
- 참여: grants + invites + join_links (초대 · 링크가 참여를 만든다)
- 결과물: items + item_versions (판은 결과물과 함께 저장한다)
- 쓰는 중 상태: item_drafts (결과물마다 한 줄)
- 댓글: comments
- 작업 기억: brief_lines
- 요청: room_requests
- 검토: reviews (교정은 댓글 · 제안의 `review_id`)
- Penpot 설정: penpot_settings / 맞춘 상태: penpot_members (작업 · 회원마다)
- AI 디자인: design_files + design_runs (W3f-1)

## 내보내는 이벤트
- `workshop.room.changed` `{ roomId }` (만들기 · 고치기 · 보관)
- `workshop.grant.changed` `{ grantId, state, roomId, projectId }` (초대 · 받기 · 청함 · 정함 · 권한 · 빼기)
- `workshop.item.versioned` `{ roomId, itemId, n, byKind }` (결과물의 새 판)
- `workshop.comment.changed` `{ roomId, commentId }` (댓글 쓰기 · 끝냄)
- `workshop.brief.changed` `{ roomId, lineId }` (기억 줄 더함 · 끝냄 · 제안 · 정함)
- `workshop.request.changed` `{ requestId, roomId, memberId, state }` (요청 · 정함 · 거둠)
- `workshop.review.changed` `{ roomId, itemId, reviewId, state }` (검토 줄 섬 · 열림 · 끝남)
- `task.task.requested` (task의 주제): 검토를 열 때 `{ requestId: room-review:<검토>, kind: room_review, payload: { room_id, reviewId, itemId, itemVersionId }, priority: -3 }`
- 알림 (`WorkshopNotices`): 참여 청함(즉시, `workshop.grant.changed`의 state requested, 정하면 읽음으로), 작업장 요청(즉시 `workshop.request.pending`, 정하거나 거두면 읽음으로)

## 받는 이벤트
- `workshop.item.versioned` → `ReviewQueueHandler`: 검토 먼저를 켠 작업의 회원 · 에이전트 버전이면 검토 한 줄 (버전마다 하나)
- `workshop.grant.changed` · `workshop.room.changed` → `PenpotSyncHandler`: 그 작업(프로젝트면 그 아래 디자인 작업들)의 Penpot 팀을 맞춘다. 팀이 없으면 건너뛰고, 실패하면 던져 다시 시도

## 써도 되는 모듈
platform, task (`ProjectQuery`: 프로젝트가 살아 있는지, `OutputQuery.blobOf`: 가져올 결과물의 파일, `TaskRoomQuery`: 작업 토큰의 일이 가리키는 작업 · 그 일이 낸 결과물). 회원 주소는 platform 등록부 `MemberDirectory`로 (account를 가져오지 않는다), 회원의 Penpot 자리는 platform `MemberSeats`에 등록, 일에 실을 작업 기억은 platform `JobRooms`에 등록, 승인한 요청의 대화는 platform `PluginChats`로 연다, 회원의 대화는 platform `RoomTalks`로 (W3c), 참여자의 AI 토큰은 platform `RoomKeys`에 등록 (W3d), 초대 링크의 사이트 주소는 `HostGate.siteOrigin`

## 지켜야 할 것
- 참여하지 않은 작업은 있는지도 알리지 않는다 (회원에게 404). 초대 · 링크가 끝났거나 · 썼거나 · 다른 주소면 모두 같은 404
- 살아 있는 참여(requested · active)는 (회원, 대상)마다 하나 (DB 유일 색인 `grants_live`, 409 `already_joined`). 같은 대상의 참여 쓰기는 `GrantRepository.lockTarget`으로 줄 세운다
- 초대한 주소는 받으면 지운다 (CHECK `invites_used`). 회원 주소는 이 모듈의 표에 옮겨 두지 않는다
- 판이 가리키는 파일은 `BlobStore.registerUse(['workshop.item_versions.blob_hash', 'workshop.item_versions.source_blob_hash'])`로 등록한다 (`ItemQuery.usedBlobs`)
- 회원은 권한이 없다: 관리 길(`api/rooms` · `api/grants` · `api/join-links`)은 `assertOwner()`
