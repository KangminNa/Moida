import type { ActingLock, Lane } from './acting-lock';
import type { Confirm, Hands } from './hands';
import type { L2 } from './l2';
import type { Permits } from './permits';
import type { Emit, EndStatus, StepSpec } from './script';

// 스크립트 하나(ScriptRun)가 쓰는 것과 끝나는 까닭

export interface RunDeps {
  readonly hands: Hands;
  readonly l2: L2;
  readonly confirm: Confirm;
  /** 지금 권한 (grants가 오면 바뀐다) */
  readonly permits: () => Permits;
  readonly emit: Emit;
  /** expect를 기다리는 시간 (기본 2초) */
  readonly expectMs?: number;
  /** 손을 대는 스크립트의 줄 (없으면 줄 세우지 않는다: 시험) */
  readonly lock?: ActingLock;
  /** 이 단계들이 설 줄. 없으면 모두와 차례대로 */
  readonly lane?: (steps: readonly StepSpec[]) => Lane;
  /** 확인 창이 기다리는 시간 (confirm.wait의 until) */
  readonly confirmMs?: number;
  /** 이 컴퓨터의 미리 보기 모드 (H4h): 켜져 있으면 쓰기 동작은 대상만 표시하고 하지 않는다 */
  readonly preview?: () => boolean;
  /** 허락받은 남이 시킨 일이면 그 사람의 이름 (O5b). permits는 이미 그 사람의 허락까지 본다 */
  readonly guest?: string;
  /** 사람이 이미 글과 상대를 보고 누른 보내기인가 (V5b) */
  readonly sends?: (to: string, text: string) => boolean;
  /** 이 스크립트를 시킨 대화 (모르면 일 하나). 없으면 스크립트 하나로 본다 */
  readonly chat?: () => string;
}

/** 스크립트를 끝내는 것 (멈춤 · 시간 · 권한) */
export class RunEnd extends Error {
  constructor(
    readonly status: EndStatus,
    readonly summary: string,
  ) {
    super(summary);
  }
}

/** 다시 해 보거나 L2에게 넘길 손의 실패 (나머지는 묻거나 끝낸다) */
export const RETRY = new Set(['not_found', 'ambiguous', 'stale_target', 'timeout', 'error']);

/** 권한이 없어 바로 끝내는 실패 */
export const STOP = new Set([
  'out_of_scope',
  'own_console',
  'no_grant',
  'not_shared',
  'owner_only',
  'no_hand',
  'locked',
]);

/** 그때 Moda에게 돌려주는 말 */
export function stopLine(code: string, message: string): string {
  if (code !== 'locked') return `권한이 없어요: ${message}`;
  return `${message}. 잠금을 풀면 앱이 이 대화에 이어서 하라고 알려요. 다른 방법으로 다시 하지 말고 run_result에 held로 남기고 끝내세요`;
}
