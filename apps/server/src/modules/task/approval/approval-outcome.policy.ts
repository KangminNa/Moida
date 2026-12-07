import { HookAsk } from '../hook/hook-ask.policy';
import { DecisionAsk } from './decision-ask.policy';

/**
 * 승인 뒤 실행 결과 (2026-12-07, 코드작업.md 9f): 승인하면 그 자리에서 끝나는 동작은 실행할 다른 모듈이 없어
 * 승인할 때 결과(done)를 적는다. 결과 카드 · 판단 · 훅 · 한도 올리기. 다른 동작은 대상 모듈의 결과 이벤트가 적는다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. Approval이 쓴다
export class ApprovalOutcome {
  private static readonly IN_CORE: readonly string[] = [
    'task.chat.result',
    DecisionAsk.ACTION,
    HookAsk.ACTION,
    'task.agent.raise_limit',
  ];

  private static readonly ERROR_MAX = 4000;

  /** 실패의 까닭 (성공이면 null). 모듈이 까닭을 주지 않았으면 기본 문구 */
  static errorOf(succeeded: boolean, error: string | null): string | null {
    return succeeded ? null : (error ?? '실행하지 못했어요').slice(0, ApprovalOutcome.ERROR_MAX);
  }

  static doneOnApprove(action: string): boolean {
    return ApprovalOutcome.IN_CORE.includes(action);
  }
}
