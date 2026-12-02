import { Injectable } from '@nestjs/common';
import { BaseGateway } from '../../platform';
import type { FunctionOutcome } from './app-function-call';

/** 함수 칸에 맡기는 호출 하나 (apps/functions의 POST /invoke 본문) */
export interface FunctionInvoke {
  app: string;
  fn: string;
  file: string;
  code: Readonly<Record<string, string>>;
  outbound: readonly string[];
  token: string;
  secrets: Readonly<Record<string, string>>;
  trigger: Readonly<Record<string, unknown>>;
  member: { id: string } | null;
  input: unknown;
  timeoutMs: number;
}

// 앱 함수 칸(apps/functions)을 부른다 (docs/앱함수.md 3장, 원칙 11). 칸은 내부망(fn-internal)에만 있어 서버 · 에이전트만 닿는다.
// 주소는 MOIDA_FUNCTIONS_URL (compose: http://functions:4100). 칸이 없거나 바쁘면 결과 refused로 돌려준다 (호출 기록에 남는다):
// 서버 본체에서 앱 코드를 돌리는 길은 없다. 본문(비밀값 · 토큰)은 로그에 남기지 않는다.
@Injectable()
export class FunctionRunnerGateway extends BaseGateway {
  protected readonly name = '앱 함수 칸';
  /** 함수의 시간 한도에 더하는 여유 (코드 받기 · 줄 서기) */
  static readonly SLACK_MS = 15_000;

  async invoke(call: FunctionInvoke): Promise<FunctionOutcome> {
    const base =
      process.env.MOIDA_FUNCTIONS_URL ?? process.env.CAIRN_FUNCTIONS_URL ?? 'http://functions:4100';
    const started = Date.now();
    let res: Response;
    try {
      res = await fetch(new URL('/invoke', base), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(call),
        signal: AbortSignal.timeout(call.timeoutMs + FunctionRunnerGateway.SLACK_MS),
      });
    } catch {
      return FunctionRunnerGateway.refused('함수 칸에 닿지 못했어요', started);
    }
    const body = (await res.json().catch(() => null)) as
      | (Partial<FunctionOutcome> & {
          message?: string;
        })
      | null;
    if (!res.ok || body === null)
      return FunctionRunnerGateway.refused(
        res.status === 503
          ? '함수 칸이 바빠요'
          : (body?.message ?? `함수 칸이 답하지 못했어요 (${res.status})`),
        started,
      );
    return {
      result: String(body.result ?? 'error'),
      output: body.output ?? null,
      error: body.error ?? null,
      log: String(body.log ?? ''),
      ms: Number(body.ms ?? Date.now() - started),
    };
  }

  private static refused(error: string, started: number): FunctionOutcome {
    return { result: 'refused', output: null, error, log: '', ms: Date.now() - started };
  }
}
