// 좁힌 범위의 일 (docs/바깥연결.md): 바깥 요청이 연 대화(chats.service_key_id)의 회차 · 하위 작업.
// 관리자가 시키지 않은 일은 그 작업만 본다 (2026-12-09까지는 작업장 회원의 대화도 이 범위였다): 작업 토큰은 아래 도구만 쓰고(보관함 · 검색 · 설정 · 커넥터 · 프로젝트 · 받은 편지함 없음),
// 따로 허락한 읽기(재료 위키 · 참조)를 싣지 않으며, 맡기는 하위 작업은 KINDS만 (브라우저 · 코드는 관리자의 로그인 · 저장소를 쓴다)
export class NarrowScope {
  static readonly TOOLS: readonly string[] = [
    // 작업장 (workshop)
    'room',
    'room_put',
    'room_comment',
    'room_brief',
    // 맡기기 · 계획 · 진행
    'delegate_task',
    'wait_subtasks',
    'ask_lead',
    'reply_worker',
    'set_plan',
    'note_progress',
    'report_progress',
    'post_update',
    'agent_updates',
    'ask_brief',
    'set_deliver',
    // 결과 · 승인
    'submit_result',
    'request_approval',
    'list_outputs',
    'get_output',
    'begin_upload',
    'begin_download',
    'offer_drafts',
    // 바깥 공개 페이지 읽기 · 스킬
    'read_url',
    'use_skill',
    'release_job',
  ];
  static readonly KINDS: readonly string[] = ['general', 'make'];

  /** 작업 종류가 정한 도구(only, null이면 권한대로 모두)를 좁힌 범위로 좁힌다 */
  static narrow(only: ReadonlySet<string> | null): ReadonlySet<string> {
    return new Set(NarrowScope.TOOLS.filter((name) => only === null || only.has(name)));
  }

  /** 좁힌 범위에서 맡길 수 없는 종류가 있는가 */
  static outside(kinds: readonly string[]): boolean {
    return kinds.some((kind) => !NarrowScope.KINDS.includes(kind));
  }
}
