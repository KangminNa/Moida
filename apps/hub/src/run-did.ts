import type { RunEventKind, ScriptSpec } from './script';

// 화면을 보며 한 일의 결과 (D1c-1 2026-12-24, docs/허브.md 5m장). 못 끝낸 일도 스크립트는 "마쳤어요"로 끝나서,
// script.end에 해냈는지와 정한 까닭 하나를 함께 싣는다. 친 글 · 받는 사람 · 모델의 말(stuck)은 싣지 않는다.
// 사람이 거절 · 멈춤 · 자리에 없음으로 끝난 일은 싣지 않는다 (실패가 아니다)

/** 못 끝낸 까닭. 서버의 ScriptDid.WHY와 같다 */
export type Why =
  | 'not_found'
  | 'no_change'
  | 'loading'
  | 'loop'
  | 'gave_up'
  | 'timeout'
  | 'blocked'
  | 'no_answer';

type Data = Readonly<Record<string, unknown>>;

/** 누르기 하나나 단계가 못 한 까닭(code) → 일이 못 끝난 까닭 */
export function whyOf(code: string): Why {
  if (['not_found', 'ambiguous', 'stale_target'].includes(code)) return 'not_found';
  if (code === 'timeout') return 'loading';
  if (code === 'unreadable') return 'no_answer';
  const blocked = ['out_of_scope', 'own_console', 'no_grant', 'not_shared', 'owner_only'];
  return [...blocked, 'secure', 'login_needed', 'os_permission', 'needs_front'].includes(code)
    ? 'blocked'
    : 'no_change';
}

export class RunDid {
  private readonly args: Data | null;
  private failed: string | null = null;

  constructor(script: ScriptSpec, dryRun: boolean) {
    const step = script.steps.find(
      (s) => s.kind === 'exact' && s.hand === 'desktop' && s.verb === 'do',
    );
    this.args = !dryRun && step?.kind === 'exact' ? (step.args ?? {}) : null;
  }

  /** 사건 하나가 나갈 때. script.end면 결과(did)를 붙인다 */
  mark(kind: RunEventKind, data: Data, result: unknown): Data {
    if (!this.args) return data;
    if (kind === 'step.fail') this.failed = String(data.code);
    if (kind !== 'script.end') return data;
    const did = this.told(result) ?? this.untold(data.status);
    return did ? { ...data, did } : data;
  }

  /** 화면을 보는 모델까지 간 일 */
  private told(result: unknown): Data | null {
    const outputs = (result as { outputs?: unknown } | null)?.outputs;
    const out = (Array.isArray(outputs) ? (outputs as (Data | null)[]) : []).find(
      (o) => typeof o?.done === 'boolean' && typeof o.turns === 'number',
    );
    if (!out) return null;
    const { total = 0, person = 0 } = (out.ms ?? {}) as Partial<Record<string, number>>;
    const presses = out.presses as Partial<Record<'all' | 'named' | 'routine', number>> | undefined;
    const steps = out.steps as { done: number; left: readonly string[] } | undefined;
    return {
      done: out.done,
      ...(out.done ? {} : { why: out.why ?? 'gave_up' }),
      app: out.app ?? this.args?.app,
      site: out.site,
      turns: out.turns,
      ms: Math.max(0, Math.round(total - person)),
      model: out.model,
      ...(out.way ? { way: out.way } : {}),
      // 누른 수 · 그 가운데 이름이 있던 것 · 배운 순서로 누른 것 (D1c-2)
      ...(presses ? { pressed: presses.all, named: presses.named, routine: presses.routine } : {}),
      ...(steps ? { steps: { done: steps.done, total: steps.done + steps.left.length } } : {}),
    };
  }

  /** 손이 던져 결과가 없는 일. 실패로 끝난 것만 */
  private untold(status: unknown): Data | null {
    if (status !== 'failed' || this.failed === 'unconfirmed') return null;
    const why = this.failed === null ? 'timeout' : whyOf(this.failed);
    return { done: false, why, app: this.args?.app, turns: 0, ms: 0 };
  }
}
