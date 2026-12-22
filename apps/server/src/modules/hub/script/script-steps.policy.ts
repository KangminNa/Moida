import type { ScriptEventRow, ScriptRow } from '../hub.tables';

/** 사람이 읽는 단계 한 줄 */
export interface ScriptStepLine {
  label: string;
  state: 'run' | 'done' | 'fail';
}

// 스크립트의 사건에서 사람이 읽는 단계 줄을 만든다 (웹 컴퓨터 화면, H1d 2026-12-17, docs/허브.md 8e장).
// step.start가 한 줄을 열고(이름은 허브의 StepLabel이 data.label에 싣는다) 같은 번호의 done · fail이 닫는다.
// 화면을 보며 하는 단계(desktop.do, V1)는 하나가 몇 분이라, 모델이 차례마다 한 말(l2.turn의 say)을 줄로 쌓는다.
// Moda의 답(reply) 뒤로는 번호가 다시 0부터라 새 줄로 이어 쓴다. 스크립트가 끝났는데 열린 줄은 끝 상태를 따른다
export class ScriptSteps {
  /** 단계 이름 한도 (허브의 StepLabel과 같다) */
  private static readonly LABEL_MAX = 80;

  readonly lines: ScriptStepLine[] = [];
  /** Moda가 처음 쓴 단계 수 (남은 단계 셈) */
  readonly planned: number;

  constructor(row: Readonly<ScriptRow>, events: readonly Readonly<ScriptEventRow>[]) {
    const steps = (row.script as { steps?: unknown } | null)?.steps;
    this.planned = Array.isArray(steps) ? steps.length : 0;
    let open = new Map<number, ScriptStepLine>();
    for (const e of events) {
      const data = (e.data ?? {}) as Readonly<Record<string, unknown>>;
      const step = typeof data.step === 'number' ? data.step : -1;
      if (e.kind === 'reply') open = new Map();
      if (e.kind === 'step.start') {
        const label =
          typeof data.label === 'string' ? data.label.slice(0, ScriptSteps.LABEL_MAX) : '';
        const line: ScriptStepLine = { label: label || `${step + 1}번째 단계`, state: 'run' };
        this.lines.push(line);
        open.set(step, line);
      }
      const said = e.kind === 'l2.turn' && typeof data.say === 'string' ? data.say : '';
      const before = open.get(step);
      if (said && before) {
        before.state = 'done';
        const next: ScriptStepLine = { label: said.slice(0, ScriptSteps.LABEL_MAX), state: 'run' };
        this.lines.push(next);
        open.set(step, next);
      }
      const line = open.get(step);
      if (line && e.kind === 'step.done') line.state = 'done';
      if (line && e.kind === 'step.fail') line.state = 'fail';
    }
    const ended = row.status === 'done' || row.status === 'failed' || row.status === 'stopped';
    if (ended)
      for (const line of this.lines)
        if (line.state === 'run') line.state = row.status === 'done' ? 'done' : 'fail';
  }
}
