import type { ExactStep } from './l2';

// 같은 동작을 끝없이 되풀이하지 않게 (H3c, docs/허브.md 6장, DeskDive RepeatGuard).
// 손 · 동작 · 인자(열쇠 차례를 맞춘 JSON)가 바로 앞과 같으면 세고, LIMIT번째에 막는다.
// exact 단계의 retries는 Moda가 일부러 정한 다시 하기라 세지 않는다 (그 사이 다른 동작이 없으면 줄도 그대로).
// 막히면 ScriptRun이 repeat로 Moda에게 묻는다 (L2가 같은 답을 되풀이 · Moda의 답이 같은 단계를 다시 낼 때)
export class RepeatGuard {
  static readonly LIMIT = 4;
  private last = '';
  private streak = 0;

  /** 이 동작을 하면 같은 것을 LIMIT번 하게 되는가. retry면 세지 않는다 */
  blocks(step: ExactStep, retry: boolean): boolean {
    if (retry) return false;
    const key = RepeatGuard.key(step);
    this.streak = key === this.last ? this.streak + 1 : 1;
    this.last = key;
    return this.streak >= RepeatGuard.LIMIT;
  }

  private static key(step: ExactStep): string {
    return JSON.stringify([step.hand, step.verb, RepeatGuard.sorted(step.args ?? {})]);
  }

  /** 객체 열쇠의 차례를 맞춘다 ({a,b}와 {b,a}는 같은 동작) */
  private static sorted(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((v) => RepeatGuard.sorted(v));
    if (value === null || typeof value !== 'object') return value;
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return Object.fromEntries(entries.map(([k, v]) => [k, RepeatGuard.sorted(v)]));
  }
}
