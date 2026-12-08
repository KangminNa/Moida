import type { ApiClient } from './api-client';

type Json = Record<string, unknown>;

/**
 * 위임 시험의 설계 (2026-12-08 설계 먼저): 맨 위 일은 set_plan으로 설계를 정한 뒤 하위 작업마다 단계 번호(step)로 맡긴다.
 * 위임 자체를 보는 시험은 delegate_task 앞에 이것을 불러 설계를 정해 두고(이미 정했으면 그대로),
 * step을 비운 하위 작업은 1단계로, verify를 비웠으면 끈다 (단계 검토를 보는 시험은 verify를 비우지 않고 직접 정한다)
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 시험이 함께 쓰는 설계 한 곳
export class DesignPlan {
  /** set_plan 인자: 역할 없이 단계 8개, 완료 조건 하나 */
  static readonly ARGS: Json = {
    why: '시험의 요청',
    steps: Array.from({ length: 8 }, (_, i) => ({
      what: `${i + 1}단계`,
      why: '시험',
      goal: [`${i + 1}단계를 끝낸다`],
    })),
    criteria: ['맡긴 일이 끝난다'],
  };

  /** delegate_task면 설계를 먼저 정하고 하위 작업에 step · verify를 채운 인자를, 아니면 그대로 */
  static async before(api: ApiClient, token: string, name: string, args: Json): Promise<Json> {
    if (name !== 'delegate_task' || !Array.isArray(args.subtasks)) return args;
    await api.mcp(token, 'tools/call', { name: 'set_plan', arguments: DesignPlan.ARGS });
    const subtasks = (args.subtasks as Json[]).map((s) => ({
      ...s,
      ...(s.step === undefined ? { step: 1 } : {}),
      ...(s.verify === undefined ? { verify: false } : {}),
    }));
    return { ...args, subtasks };
  }
}
