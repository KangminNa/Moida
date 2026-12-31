---
name: moida-runner
moida-where: runner
description: AI에게 가는 지시문의 틀. 러너가 일마다 채우고 서버도 목표 실행 · read_url의 글에 쓴다. AI가 고르는 스킬이 아니다. 고치면 다음 일부터 모든 에이전트의 지시문이 바뀐다.
---

# moida-runner

AI에게 가는 지시문의 글이다. 틀은 `references/` 아래 열다섯 파일에 나눠 있다 (2026-12-08, 파일 하나가 96KB를 넘지 않게): `prompts.md` 일의 머리 · 대화 · 바깥 요청, `prompts-team.md` 맡기기 · 팀 · 대표, `prompts-work.md` 일하는 법 · 단락, `prompts-review.md` 배우기 · 검토 루프 · 서버가 여는 일, [`prompts-hub-l2.md`](references/prompts-hub-l2.md) 허브의 빠른 모델(허브 앱과 서버 러너가 함께 쓴다, 2026-12-18), [`prompts-hub-command.md`](references/prompts-hub-command.md) 명령 책의 정리 큐 · 빠른 고르기와 Moda에게 넘기기(T8), [`prompts-context.md`](references/prompts-context.md) 대화 일 앞에서 고른 지난 세션의 회차(C2, 2026-12-21), [`prompts-notes.md`](references/prompts-notes.md) 끝난 세션의 결론 뽑기(2026-12-30), [`prompts-hub-page.md`](references/prompts-hub-page.md) Chrome 페이지를 글과 번호로 다루는 모델(8n장, 2026-12-26), [`prompts-hub-api.md`](references/prompts-hub-api.md) 사이트의 요청이 읽기만 하는지 보는 모델(8o장, 2026-12-26), [`prompts-hub-icons.md`](references/prompts-hub-icons.md) 이름 없는 아이콘의 그림을 보고 이름을 붙이는 모델(8n-3장, 2026-12-31), [`prompts-hub-pilot.md`](references/prompts-hub-pilot.md) 화면을 지켜보며 끝까지 하는 모델(`hub_do` · `pc_do`, V1, 2026-12-22), [`prompts-hub-note.md`](references/prompts-hub-note.md) 앱별 사용법의 정리 큐(V3b, 2026-12-22), [`prompts-hub-watch.md`](references/prompts-hub-watch.md) 지켜보는 대화창 읽기(V5b, 2026-12-24), [`prompts-rules.md`](references/prompts-rules.md) 되풀이된 지적을 규칙으로 뽑는 정리 큐(2026-12-27).
파일은 사람이 찾기 쉽게 나눈 것일 뿐이다. 러너 · 서버는 `references/*.md`를 모두 읽어 이름으로 틀을 찾는다 (같은 이름이 둘이면 거절).
러너는 일마다 AI CLI(Claude Code · Codex)에게 줄 지시문을, 일의 내용에 맞는 틀만 골라 채우고 단락 사이를 빈 줄 하나로 잇는다.
서버도 자기가 만드는 글(read_url 답의 알림 `read-url-note`, 검토 루프의 검토 지시 `result-review`(JSON 판정) · 고치기 `result-fix`(방법 바꾸기 · 이 대화의 초안 포함) · Moda 판단 `result-accept`(JSON 판정, next), 승인 뒤 이어서 `setting-continue`(O-2) · 할 일 카드에서 시작한 세션 `todo-start`)을 여기서 채운다. 러너는 하네스 검사가 떨어지면 `check-fix`로 AI를 한 번 더 띄운다 (검증 고리 V). outputs의 HTML 화면은 러너가 찍어 기계 검사한다 (`.moida/shots/`, 2026-11-28).
어느 단락을 어떤 순서로 넣을지와 값은 코드가, 글은 모두 이 스킬이 정한다.

## 고칠 때

- 틀의 이름(`<!-- 이름 -->`)은 바꾸거나 지우지 않는다. 러너가 이름으로 찾는다. 틀을 다른 파일로 옮겨도 된다
- 새 틀은 주제에 맞는 파일에 넣는다. 한 파일이 96KB에 가까우면 파일을 하나 더 나눈다
- `{{자리}}`는 저장소 판의 그 틀에 있는 것만 쓸 수 있다. 빼는 것은 괜찮다
- `{{#자리}}…{{/자리}}`는 값이 있을 때만, `{{^자리}}…{{/자리}}`는 값이 없을 때만 들어간다. 여닫는 표시만 있는 줄은 줄째 빠진다
- 콘솔(스킬 메뉴)에서 판을 쌓으면 서버가 이름 · 자리 · 여닫는 표시를 저장소 판과 맞춰 본 뒤 다음 일부터 보낸다. 어느 판으로 돌았는지는 작업의 실행 기록에 남는다
- 위험한 동작(발행 · 전송 · 삭제)을 결재 없이 하게 하는 글은 넣지 않는다. 서버가 막지만 AI가 헤맨다
