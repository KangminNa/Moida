import { BaseEntity, TableEntity, ValueList } from '../../platform';
import {
  APP_FUNCTION_CALL_RESULT,
  type AppFunctionCallNew,
  type AppFunctionCallResult,
  type AppFunctionCallRow,
  type AppFunctionCallTrigger,
} from '../community.tables';

/** 함수 칸의 답 (apps/functions의 InvokeOutcome) */
export interface FunctionOutcome {
  result: string;
  output: unknown;
  error: string | null;
  log: string;
  ms: number;
}

// 앱 함수 호출 하나의 기록 (community.app_function_calls, 추가만, docs/앱함수.md 6장). 입력 · 결과 값 · 비밀값은 남기지 않는다:
// 계기 · 버전 · 결과 · 걸린 시간 · 함수가 찍은 로그(함수 칸이 비밀값을 가린 앞 4KB) · 오류 문구만. 보관 기간이 지나면 지운다.
export class AppFunctionCall extends TableEntity<AppFunctionCallRow, AppFunctionCallNew> {
  static readonly KEEP_DAYS = 30;
  static readonly LOG_BYTES = 4096;
  static readonly ERROR_MAX = 1000;

  static record(
    spaceId: string,
    appId: string,
    fn: string,
    trigger: AppFunctionCallTrigger,
    seq: number,
    outcome: FunctionOutcome,
    started: Date,
  ): AppFunctionCall {
    const result: AppFunctionCallResult = ValueList.has(APP_FUNCTION_CALL_RESULT, outcome.result)
      ? outcome.result
      : 'error';
    return new AppFunctionCall(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        app_id: appId,
        fn,
        trigger,
        seq,
        result,
        started_at: started,
        ms: Math.max(0, Math.round(outcome.ms)),
        log: AppFunctionCall.cut(String(outcome.log ?? '')),
        error:
          outcome.error === null ? null : String(outcome.error).slice(0, AppFunctionCall.ERROR_MAX),
      },
      true,
    );
  }

  static restore(row: AppFunctionCallRow): AppFunctionCall {
    return new AppFunctionCall(row);
  }

  /** 보관 기간이 지난 기록의 기준 시각 */
  static keptSince(now: Date): Date {
    return new Date(now.getTime() - AppFunctionCall.KEEP_DAYS * 24 * 60 * 60 * 1000);
  }

  private static cut(log: string): string {
    const bytes = Buffer.from(log, 'utf8');
    return bytes.length <= AppFunctionCall.LOG_BYTES
      ? log
      : bytes.subarray(0, AppFunctionCall.LOG_BYTES).toString('utf8');
  }
}
