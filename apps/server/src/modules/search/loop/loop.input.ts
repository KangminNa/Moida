import { BaseRequest } from '../../platform';

// 발전 루프 입력 (docs/검색.md 13c)

/** 루프 일 하나 (MCP search_judge_batch · search_tune_batch { run_id }) */
export class RunIdInput extends BaseRequest {
  private constructor(readonly runId: string) {
    super();
  }

  static from(raw: unknown): RunIdInput {
    return BaseRequest.read(raw, (f) => new RunIdInput(f.uuid('run_id')));
  }
}

/** 지금 돌리기 (POST api/search/loop/run { kind: judge | tune }) */
export class RunNowInput extends BaseRequest {
  private constructor(readonly kind: 'judge' | 'tune') {
    super();
  }

  static from(raw: unknown): RunNowInput {
    return BaseRequest.read(raw, (f) => {
      const kind = f.text('kind', 10);
      if (kind !== 'judge' && kind !== 'tune') f.reject('kind', 'judge · tune 중 하나예요');
      return new RunNowInput(kind === 'tune' ? 'tune' : 'judge');
    });
  }
}
