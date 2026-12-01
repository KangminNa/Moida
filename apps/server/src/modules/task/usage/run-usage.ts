import { BaseEntity, RuleViolation, ValueList } from '../../platform';
import { RUN_USAGE_METHOD, type RunUsageMethod, type RunUsageRow } from '../task.tables';

// 실행 하나의 사용량 (2026-12-01 API 키 · 비용 보기). 러너가 보고마다 지금까지의 합을 보낸다: 덮어써도 같아서
// 다시 보낸 보고 · 늦게 온 보고가 두 번 세지 않는다. 어느 실행인지는 서버가 정한다 (그 러너의 마지막 실행, RunUsageRepository).
// 토큰 한도의 원본은 여전히 실행 기록(task_events.tokens)이고, 이 표는 비용을 계산하는 쪼갠 합(입력 · 출력 · 캐시)이다.
// 실행 기록과 같이 id 대신 실행으로 찾고 버전을 세지 않는다. 그래서 TableEntity가 아니다
export class RunUsage extends BaseEntity {
  /** 한 실행의 토큰 상한 (잘못된 값으로 비용이 터무니없어지지 않게) */
  static readonly TOKENS_MAX = 10_000_000_000;
  /** 한 실행의 비용 상한 (USD micros, $100,000) */
  static readonly COST_MAX = 100_000_000_000;

  private constructor(
    readonly fields: Readonly<
      Pick<
        RunUsageRow,
        | 'method'
        | 'model'
        | 'input_tokens'
        | 'output_tokens'
        | 'cache_read_tokens'
        | 'cache_write_tokens'
        | 'cost_micros'
      >
    >,
  ) {
    super('run-usage', 1);
  }

  /** 러너가 알린 합. 어느 엔진 · 에이전트 · 실행인지는 작업이 정한다 */
  static reported(fields: Omit<RunUsage['fields'], 'method'> & { method: string }): RunUsage {
    if (!ValueList.has(RUN_USAGE_METHOD, fields.method))
      throw new RuleViolation(`로그인 방식은 ${RUN_USAGE_METHOD.join(' · ')} 중 하나예요`);
    const counts = [
      fields.input_tokens,
      fields.output_tokens,
      fields.cache_read_tokens,
      fields.cache_write_tokens,
    ];
    if (counts.some((n) => !Number.isInteger(n) || n < 0 || n > RunUsage.TOKENS_MAX))
      throw new RuleViolation('토큰 수가 맞지 않아요');
    const cost = fields.cost_micros;
    if (cost !== null && (!Number.isInteger(cost) || cost < 0 || cost > RunUsage.COST_MAX))
      throw new RuleViolation('비용이 맞지 않아요');
    return new RunUsage({ ...fields, method: fields.method as RunUsageMethod });
  }
}
