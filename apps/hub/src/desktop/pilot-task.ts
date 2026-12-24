// desktop.do의 일 하나와, 모델에게 주는 첫 글 (V1, docs/허브.md 5m장)

import type { PilotStep } from './pilot-steps';

export interface PilotTask {
  readonly goal: string;
  /** 나눠 할 단계 (D1b). 없으면 goal 하나로 */
  readonly steps: readonly PilotStep[];
  readonly app: string | null;
  readonly url?: unknown;
  /** 이미 열린 탭의 이름(일부). 있으면 주소 · 앱을 새로 열지 않고 그 탭으로 (V3a) */
  readonly tab: string | null;
  /** 볼 기능 카드의 이름 (V5c). 없으면 그 자리의 카드를 되는 만큼 준다 */
  readonly feature: string | null;
  /** 끝났다고 볼 모습 (글). 없으면 모델이 목표로 본다 */
  readonly until: string | null;
  readonly seconds: number;
  readonly monitor: number | null;
}

/** 할 일 · 컴퓨터 · 목록과 사용법(around) · 지금까지 한 것 · 앞 모델이 막힌 까닭 */
export function pilotBrief(
  task: PilotTask,
  around: readonly string[],
  log: readonly string[],
  before: string | null,
  steps: readonly string[] = [],
): string {
  const { goal, app, until } = task;
  const mac = process.platform === 'darwin';
  return [
    `할 일: ${goal}`,
    ...(until ? [`끝난 모습: ${until}`] : []),
    ...steps,
    `컴퓨터: ${mac ? 'macOS (단축키는 Cmd)' : 'Windows (단축키는 Ctrl)'}${app ? ` · 앱: ${app}` : ''}`,
    ...around,
    ...(log.length > 0 ? [`지금까지: ${log.slice(-12).join(' / ')}`] : []),
    ...(before ? [`앞에서 막힌 까닭: ${before}`] : []),
  ].join('\n');
}
