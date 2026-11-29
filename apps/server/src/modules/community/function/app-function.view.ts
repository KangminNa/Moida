import type { AppFunctionCallRow, AppFunctionRow, AppSecretRow } from '../community.tables';

/** 호출 하나의 답 (앱 화면의 moida.fn · 콘솔의 시험 호출). 로그는 앱 화면에 보이지 않는다 */
export class FunctionCallView {
  constructor(
    private readonly result: string,
    private readonly output: unknown,
    private readonly error: string | null,
  ) {}

  toJSON() {
    return { result: this.result, output: this.output, error: this.error };
  }
}

/** 웹훅의 답: 함수가 돌려준 값을 그대로 (없으면 { ok }) */
export class HookAnswerView {
  constructor(
    private readonly ok: boolean,
    private readonly output: unknown,
  ) {}

  toJSON() {
    return this.output !== null && typeof this.output === 'object'
      ? (this.output as object)
      : { ok: this.ok };
  }
}

/** 나가는 프록시가 묻는 그 호출 앱의 나갈 주소 */
export class FunctionEgressView {
  constructor(private readonly outbound: readonly string[]) {}

  toJSON() {
    return { outbound: [...this.outbound] };
  }
}

/** 콘솔의 함수 탭 (관리자만): 함수 · 계기 · 다음 스케줄, 나갈 주소, 비밀 이름과 값이 있는지(값은 없다), 최근 호출 */
export class AppFunctionsView {
  constructor(
    private readonly set: Readonly<AppFunctionRow> | null,
    private readonly secrets: readonly Pick<AppSecretRow, 'name' | 'updated_at'>[],
    private readonly calls: readonly Readonly<AppFunctionCallRow>[],
  ) {}

  toJSON() {
    const functions = (this.set?.functions ?? {}) as Record<
      string,
      {
        call: string | false;
        schedule: { every_minutes?: number; daily?: string; time_zone?: string } | null;
        on: string[];
        webhook: boolean;
        file: string;
      }
    >;
    const due = (this.set?.due ?? {}) as Record<string, string>;
    const declared = this.set?.secrets ?? [];
    return {
      seq: this.set?.applied_seq ?? null,
      functions: Object.entries(functions).map(([name, f]) => ({
        name,
        file: f.file,
        call: f.call,
        schedule: f.schedule,
        on: [...f.on],
        webhook: f.webhook,
        nextRunAt: due[name] ?? null,
      })),
      outbound: [...(this.set?.outbound ?? [])],
      secrets: declared.map((name) => {
        const kept = this.secrets.find((s) => s.name === name);
        return { name, hasSecret: kept !== undefined, updatedAt: kept?.updated_at ?? null };
      }),
      calls: this.calls.map((c) => ({
        id: c.id,
        fn: c.fn,
        trigger: c.trigger,
        seq: c.seq,
        result: c.result,
        startedAt: c.started_at,
        ms: c.ms,
        log: c.log,
        error: c.error,
      })),
    };
  }
}
