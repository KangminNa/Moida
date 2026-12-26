import { AppPlacePolicy } from '../note/app-place.policy';
import type { ScriptDid, ScriptWhy } from './script.view';

// 앱이 script.end에 실어 보낸 화면 일의 결과 (D1c-1 2026-12-24, docs/허브.md 5m장). 정한 칸만 남긴다:
// 앱이 다른 것(친 글 · 받는 사람 · 모델의 말)을 실어도 저장하지 않고, 모르는 까닭은 gave_up으로 센다
export class ScriptDidPolicy {
  private static readonly WHY: readonly ScriptWhy[] = [
    'not_found',
    'no_change',
    'loading',
    'loop',
    'gave_up',
    'timeout',
    'blocked',
    'no_answer',
  ];
  private static readonly MODEL = /^[a-z0-9.-]{1,60}$/i;

  /** 사건의 data에서 did만 걸러 새로 쓴다. 읽을 수 없으면 뺀다 */
  static keep(data: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
    const { did, ...rest } = data;
    const clean = ScriptDidPolicy.clean(did);
    return clean ? { ...rest, did: clean } : rest;
  }

  private static clean(raw: unknown): ScriptDid | null {
    const did = raw as Readonly<Record<string, unknown>> | null | undefined;
    if (typeof did?.done !== 'boolean') return null;
    const { done, model } = did;
    const steps = did.steps as { done?: unknown; total?: unknown } | null | undefined;
    return {
      done,
      ...(done ? {} : { why: ScriptDidPolicy.WHY.find((w) => w === did.why) ?? 'gave_up' }),
      ...AppPlacePolicy.nameOf(did.app, did.site),
      turns: ScriptDidPolicy.count(did.turns, 1000),
      ms: ScriptDidPolicy.count(did.ms, 86_400_000),
      ...(typeof model === 'string' && ScriptDidPolicy.MODEL.test(model) ? { model } : {}),
      ...(did.way === 'page' || did.way === 'both' ? { way: did.way } : {}),
      ...(typeof did.pressed === 'number'
        ? {
            pressed: ScriptDidPolicy.count(did.pressed, 10_000),
            named: ScriptDidPolicy.count(did.named, 10_000),
            routine: ScriptDidPolicy.count(did.routine, 10_000),
          }
        : {}),
      ...(steps
        ? {
            steps: {
              done: ScriptDidPolicy.count(steps.done, 100),
              total: ScriptDidPolicy.count(steps.total, 100),
            },
          }
        : {}),
    };
  }

  private static count(v: unknown, max: number): number {
    return typeof v === 'number' && v > 0 ? Math.min(Math.round(v), max) : 0;
  }
}
