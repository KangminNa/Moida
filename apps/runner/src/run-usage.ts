// 실행 하나의 쪼갠 사용량 (2026-12-01 API 키 · 비용 보기): 입력 · 출력 · 캐시 읽기 · 캐시 쓰기 토큰과 CLI가 알린 비용.
// 서버는 report_progress의 run_usage로 받아 실행마다 덮어쓴다 (지금까지의 합이라 다시 보내도 같다).
// 토큰 한도는 여전히 실행 기록의 tokens로 센다: 여기 값은 비용을 계산하는 데만 쓴다.

/** 지금까지의 합 하나 */
export class RunUsage {
  static readonly NONE = new RunUsage(0, 0, 0, 0, null, null);

  constructor(
    readonly input: number,
    readonly output: number,
    readonly cacheRead: number,
    readonly cacheWrite: number,
    /** CLI가 알린 비용 (USD). 모르면 null: 서버가 가격표로 계산한다 */
    readonly costUsd: number | null,
    readonly model: string | null,
  ) {}

  get empty(): boolean {
    return this.input + this.output + this.cacheRead + this.cacheWrite === 0 && !this.costUsd;
  }

  /** 두 합을 더한다 (한 실행에서 AI를 한 번 더 띄웠다). 한쪽이라도 비용을 모르면 모른다 */
  plus(other: RunUsage): RunUsage {
    if (this.empty) return other;
    if (other.empty) return this;
    const cost =
      this.costUsd === null || other.costUsd === null ? null : this.costUsd + other.costUsd;
    return new RunUsage(
      this.input + other.input,
      this.output + other.output,
      this.cacheRead + other.cacheRead,
      this.cacheWrite + other.cacheWrite,
      cost,
      other.model ?? this.model,
    );
  }

  /** 토큰은 더하고 비용은 뒤의 값으로 (비용만 지금까지의 합으로 오는 CLI) */
  plusTokens(other: RunUsage): RunUsage {
    return new RunUsage(
      this.input + other.input,
      this.output + other.output,
      this.cacheRead + other.cacheRead,
      this.cacheWrite + other.cacheWrite,
      other.costUsd,
      other.model ?? this.model,
    );
  }

  same(other: RunUsage): boolean {
    return JSON.stringify(this.toJSON('x')) === JSON.stringify(other.toJSON('x'));
  }

  /** report_progress의 run_usage. method는 이 일의 로그인 방식 (subscription · api_key) */
  toJSON(method: string): object {
    const whole = (n: number) => Math.max(0, Math.trunc(n));
    return {
      method,
      ...(this.model ? { model: this.model.slice(0, 120) } : {}),
      input_tokens: whole(this.input),
      output_tokens: whole(this.output),
      cache_read_tokens: whole(this.cacheRead),
      cache_write_tokens: whole(this.cacheWrite),
      ...(this.costUsd !== null && Number.isFinite(this.costUsd) && this.costUsd >= 0
        ? { cost_usd: this.costUsd }
        : {}),
    };
  }
}

/**
 * 출력을 읽으며 합을 센다. 같은 메시지가 여러 줄에 같은 usage를 싣는 CLI(Claude)는 메시지마다 가장 큰 값만,
 * 끝에 CLI가 알린 합계(Claude의 result · modelUsage)가 오면 그 값이 이긴다
 */
export class UsageMeter {
  private readonly byMessage = new Map<string, RunUsage>();
  private added = RunUsage.NONE;
  private final: RunUsage | null = null;
  model: string | null = null;

  /** 메시지 하나의 usage (같은 id는 가장 큰 값) */
  message(id: string, usage: RunUsage): void {
    const before = this.byMessage.get(id);
    const total = (u: RunUsage) => u.input + u.output + u.cacheRead + u.cacheWrite;
    if (!before || total(usage) >= total(before)) this.byMessage.set(id, usage);
  }

  /** 차례마다 따로 오는 usage (Codex의 turn.completed): 더한다 */
  add(usage: RunUsage): void {
    this.added = this.added.plus(usage);
  }

  /** CLI가 알린 이 실행의 합계 */
  settle(usage: RunUsage): void {
    this.final = usage;
  }

  get usage(): RunUsage {
    const counted =
      this.final ?? [...this.byMessage.values()].reduce((a, b) => a.plus(b), this.added);
    return counted.empty
      ? counted
      : new RunUsage(
          counted.input,
          counted.output,
          counted.cacheRead,
          counted.cacheWrite,
          counted.costUsd,
          counted.model ?? this.model,
        );
  }
}
