# calendar 모듈

## 하는 일
관리자의 일정 · 반복 · 미리 알림 · 아침 알림 (캘린더 C1, 2026-12-11). AI 없이 서버가 시각에 맞춰 알린다.
자동화(스케줄) · 끝까지 모드의 시각은 가지지 않고 task가 등록한 platform `CalendarFeeds`로 읽기만 한다.
화면(C2, 웹 `admin/calendar` · `_calendar`)은 이 모듈의 길만 부른다. MCP 도구(C3)는 `CalendarTools`(mcp가 모은다). 폰 캘린더 구독 ics(C4)는 `api/calendar/feed`.

## 소유 데이터
스키마 `calendar`: events, event_revisions(추가만), reminder_marks, settings

## 데이터 묶음
- 일정(events + event_revisions, `event/`): `CalendarEvent`가 칸 규칙(제목 1~200 · 메모 ≤2000 · 시간대 · 미리 알림 0~3개 0~10080분)과
  끝 ≥ 시작 · 하루 종일은 그날 0시 ~ 다음 날 0시를 본다. 만들기 · 고치기 · 지우기(`deleted_at` 표시)마다 판 한 줄(`CalendarEventRepository.keep`).
  view의 `seriesStartsAt`은 반복의 첫 차례 시작(화면이 반복 전체를 고칠 때 처음 값). 같은 requestId는 처음 것, 제목 · 시작이 다르면 409 `request_reused`. 미리 알림을 비우면 설정의 기본값.
  Moda가 만든 일정만 Moda가 고친다 (`made_by`, 관리자가 만든 일정은 403 `owner_event`)
- 도구(C3, `calendar-event.tool.ts`, 작업 토큰만): `calendar { from, to }`(`CalendarEventQuery.forAgent`, 화면과 같은 모양) · `calendar_put`(`CalendarEventService.put`, 편집자 `CalendarEvent.moda(taskId)`). 새로 넣으면 같은 트랜잭션에서 알림 `calendar.moda_put`(기록 등급). 지우는 도구는 없다. 설명은 `calendar.tools.ko.json`
- 반복(`EventRepeat`, policy): `{ every: none·daily·weekly·monthly, weekdays?, until? }`. 매주의 요일이 없으면 시작한 요일, 매달은 시작한 날짜(없는 달은 건너뜀),
  until(YYYY-MM-DD)은 그날 포함. 차례는 벽시계 시각을 지킨다 (서머타임, platform `WallClock`). 줄로 펼쳐 저장하지 않고 읽을 때 펼친다 (기간 62일까지)
- 설정(settings, `setting/`): 공간마다 한 줄, 없으면 기본값(아침 알림 08:00 · 미리 알림 10분 · Asia/Seoul · version 0). 처음 저장은 version 0
- 구독 주소(C4, 설정 줄의 `feed_*` 칸): `CalendarSettingService.openFeed` · `closeFeed`(관리자, 설정의 version). 토큰은 `CalendarFeedSecret`(`moida_cal_` + 32바이트, DB에는 sha256만, 원문은 만든 응답에 한 번).
  받기 `GET api/calendar/feed/<토큰>.ics`(`CalendarFeedController`)는 로그인이 없어 주소의 토큰이 권한이다: `CalendarEventQuery.ics`가 해시로 공간을 찾고(없으면 404) 지난 30일 ~ 앞으로 1년의 차례를 `CalendarIcs`(policy)로 글로 만든다.
  반복은 RRULE 대신 차례마다 VEVENT(UID `<일정>-<차례 ms>@moida`), 시각은 UTC, 하루 종일은 그 시간대의 날짜. 제목과 시간만 (메모 · 프로젝트 · 자동화는 싣지 않는다)
- 알림(`notice/`): 종류 `calendar.reminder`(일정 미리 알림) · `calendar.today`(아침 일정)는 즉시, `calendar.moda_put`(Moda가 넣은 일정)은 기록.
  - `CalendarReminderJob`(1분): 시각이 된 미리 알림을 `reminder_marks`에 먼저 적고 새로 적힌 것만 알린다 (차례마다 한 번). 10분 넘게 늦으면 보내지 않는다
  - `CalendarTodayJob`(1분): 설정 시각부터 1시간 안, 그날 처음이면 그날 일정 · 자동화 · 끝까지 모드의 끝 시각 · 승인 기다림을 `TodayBrief`로 한 장. 보낼 것이 없으면 보내지 않는다.
    공간은 일정 · 설정 · `CalendarFeeds.spaces`에서. 보낸 날(`today_sent_on`)을 적을 때 설정 줄이 없으면 version 1로 만든다

## 내보내는 이벤트
- `calendar.event.changed` `{ eventId }` (만들기 · 고치기 · 지우기, 받는 모듈은 없다)

## 받는 이벤트
없음

## 써도 되는 모듈
platform (`CalendarFeeds`: task가 등록한 자동화 · 끝까지 모드의 시각 · 아침 알림의 한 줄들. `HostGate.siteOrigin`: 구독 주소의 출처)

## 지켜야 할 것
- 관리 길(`api/calendar*`)은 `assertOwner()`, 도구는 `AgentActor.require`. 알림 작업은 `SystemActor`로 부른다
- 알림은 표시(`reminder_marks` · `today_sent_on`)와 같은 트랜잭션에서 남긴다: 두 번 깨어나도 한 번
- 다른 모듈의 시각은 사본을 두지 않는다 (`CalendarFeeds`로 읽기만)
- 구독 ics에는 비공개로 둘 것(메모)을 싣지 않는다: 주소를 아는 사람은 누구나 받고 폰 캘린더로 복사된다 (원칙 5)
