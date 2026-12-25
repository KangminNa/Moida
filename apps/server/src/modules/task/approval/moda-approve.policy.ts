import { SettingKinds } from '../../platform';
import { ConnectorPresets } from '../external-tool/connector-preset.policy';
import { HookTighten } from '../hook/hook-tighten.policy';

// Moda가 정하는 승인 (2026-12-07, 사용자 "승인절차를 에이전트와 모다의 승인절차로", 기획서 결정 · 원칙 7).
// 일 안에서 끝나고 바깥에 닿지 않는 승인은 사람에게 오지 않고 서버가 Moda(대표)의 이름으로 바로 정한다 (agent_decided).
// 머지 · 배포 · 바깥 게시 · 전송 · 로그인 · 같이 하기 · 권한 · 도구 붙이기 · 설정 바꾸기 · 돈 드는 부르기는 그대로 사람.
//   code.task.start        코드 작업 열기: 브랜치 · PR까지만, main은 머지 승인(사람)
//   code.repo.create       비공개 GitHub 저장소 만들기: 대화의 프로젝트에 잇는다 (9h)
//   code.repo.create_public 공개 저장소 만들기 · code.repo.link 이어 둔 저장소 바꾸기 (2026-12-10, 사용자 "푸시만 승인받아"):
//                          git 일은 main에 반영하는 머지(code.pr.merge)만 사람. 저장소 지우기는 길이 없다
//   task.decision          중간 판단: 추천안으로 (기한이 지났을 때와 같다). 되돌리기 어려운 판단 · 멈춤 기준 "모두"로만 멈춘 판단은 사람
//   browser.site.origins   막힌 출처 더하기: 서버가 이 일에서 실제로 막힌 출처만 올린다 (StopHold.origins)
//   task.hook.tool         훅의 물어보기: 그 일의 그 호출만 지나가게 한다
//   task.agent.raise_limit 토큰 한도 올리기: 에이전트마다 한 달(UTC)에 한 번까지, 두 번째부터는 사람 (그래서 알림은 늘 간다)
//   task.setting.change    훅 설정만, 조이기만 (HookTighten: 규칙을 더하거나 ask → block). 풀기 · 명령 바꾸기 · 다른 설정은 사람
// 자동 모드 (2026-12-14, 원칙 7): 관리자가 설정 › Moda 에이전트에서 켜면(agents.auto_approve, 대표만) 붙이기 둘도 Moda가 정한다.
//   task.tool.plug  추천 목록(connector-presets.json)과 주소가 같은 원격 MCP만. 로그인 카드 · 지우는 도구 끄기는 그대로
//   task.api.plug   모든 동작이 읽기이고, 키 머리글 · OAuth가 없는 API만
// 자동 모드의 승인은 메모가 AUTO_NOTE이고 알림이 한 번 간다 (TaskNotices.AUTO). 끄기는 그 MCP · API를 끄는 길 그대로
// 정하는 곳은 ModaApproveHandler(task.approval.requested) → ApprovalService.decideForModa. 결과 카드 · 알림에 싣지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. Approval · ApprovalService · TaskNotices가 쓴다
export class ModaApprove {
  static readonly ACTIONS: readonly string[] = [
    'code.task.start',
    'code.repo.create',
    'code.repo.create_public',
    'code.repo.link',
    'task.decision',
    'browser.site.origins',
    'task.hook.tool',
    'task.agent.raise_limit',
  ];
  static readonly NOTE = 'Moda가 승인했어요';
  /** 자동 모드에서만 Moda가 정하는 승인 */
  static readonly AUTO_ACTIONS: readonly string[] = ['task.tool.plug', 'task.api.plug'];
  static readonly AUTO_NOTE = 'Moda가 자동 모드로 승인했어요';
  /** Moda가 고르는 판단의 확인 까닭. 되돌리기 어려운 판단 · 관리자가 "모두"로 멈추게 한 판단(confirm 없음)은 사람 */
  private static readonly DECIDES_CONFIRM: readonly string[] = ['repeat_limit', 'direction'];
  /** 한도 올리기를 Moda가 정하는 횟수 (에이전트마다 한 달) */
  static readonly RAISES_PER_MONTH = 1;

  /** Moda가 정할 수 있는 승인인가. payload는 승인 요청에 실린 것 (판단 승인의 confirm) */
  static covers(action: string, payload: unknown): boolean {
    if (action === SettingKinds.ACTION) return HookTighten.only(payload);
    if (!ModaApprove.ACTIONS.includes(action)) return false;
    if (action !== 'task.decision') return true;
    const confirm = (payload as { confirm?: unknown } | null)?.confirm;
    return typeof confirm === 'string' && ModaApprove.DECIDES_CONFIRM.includes(confirm);
  }

  /**
   * 자동 모드에서 Moda가 정할 수 있는 붙이기인가. payload는 승인 요청에 실린 것(API 붙이기의 ApiApproval.plug),
   * toolUrl은 MCP 붙이기의 대상 도구 주소 (서버가 표에서 읽는다, AI가 보낸 값이 아니다)
   */
  static autoCovers(action: string, payload: unknown, toolUrl: string | null): boolean {
    if (action === 'task.tool.plug')
      return toolUrl !== null && ConnectorPresets.ALL.some((p) => p.url === toolUrl);
    if (action !== 'task.api.plug') return false;
    const p = (payload ?? {}) as { keys?: unknown; oauth?: unknown; operations?: unknown };
    const ops = Array.isArray(p.operations)
      ? (p.operations as { effect?: unknown; method?: unknown }[])
      : [];
    return (
      Array.isArray(p.keys) &&
      p.keys.length === 0 &&
      (p.oauth === null || p.oauth === undefined) &&
      ops.length > 0 &&
      ops.every((op) => op.effect === 'read' && op.method === 'GET')
    );
  }

  /** 사람에게 아예 보이지 않는가 (결과 카드 · 알림에 싣지 않는다). 한도 올리기는 Moda가 못 정할 수도 있어 늘 보인다 */
  static silent(action: string, payload: unknown): boolean {
    return action !== 'task.agent.raise_limit' && ModaApprove.covers(action, payload);
  }

  /** 이번 달(UTC)의 처음 */
  static monthStart(now: Date): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }
}
