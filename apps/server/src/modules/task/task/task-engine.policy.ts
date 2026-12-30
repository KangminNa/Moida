import { RuleViolation } from '../../platform';
import { Engines } from '../ai/engines';

/** 일에 실린 실행 칸 (payload.runtime): 대화의 회차 · 맡긴 하위 작업이 정한 모델 · 생각 강도 · 엔진 */
interface Runtime {
  model?: unknown;
  effort?: unknown;
  tool?: unknown;
  /** 빌려 간 컴퓨터가 대신 쓰는 AI (TaskEngine.seat) */
  here?: Here | null;
}

interface Here {
  tool: string;
  /** 등급(fast · normal · best)만. 다른 엔진의 모델 이름은 넘기지 않는다 */
  model: string;
  effort: string;
}

// 대표가 엔진을 고른다 (2026-11-28, 사용자 "코덱스랑 제미나이랑 코파일럿까지 등록해서 쓸 수 있을라나, 그땐 대표가 에이전트들을 어떻게 관리할라나"):
// 에이전트는 Moda 하나이고(2026-12-14), 맡기는 쪽이 하위 작업마다 엔진(engine)을 고를 수 있다. 고른 엔진은 하위 작업의 payload.runtime.tool에
// 남고, 일을 빌릴 때 · 러너가 띄울 때 · 사용률을 적을 때 에이전트의 도구 대신 쓴다 (effective). 엔진을 바꾼 일은 에이전트의 모델 · 강도를
// 넘기지 않는다 (다른 엔진의 이름이라). 고를 수 있는 엔진은 최근에 닿은 러너가 돌릴 수 있다고 알린 것 (runners.engines)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. DelegationPolicy · JobService · JobView · TaskService가 쓴다
export class TaskEngine {
  /** 러너가 닿았다고 보는 시간: 이보다 오래 닿지 않은 러너의 엔진은 고를 수 없다 */
  static readonly LIVE_MS = 10 * 60_000;

  static liveSince(now: Date): Date {
    return new Date(now.getTime() - TaskEngine.LIVE_MS);
  }

  /** 일에 고른 엔진. 없으면 null (에이전트의 도구) */
  static chosen(payload: unknown): string | null {
    const tool = (payload as { runtime?: Runtime } | null)?.runtime?.tool;
    return typeof tool === 'string' && tool !== '' ? tool : null;
  }

  /** 이 일을 돌릴 엔진: 빌려 간 컴퓨터가 대신 쓰는 AI, 고른 엔진, 없으면 에이전트의 도구 */
  static effective(payload: unknown, agentTool: string): string {
    const here = (payload as { runtime?: Runtime } | null)?.runtime?.here;
    return here?.tool ?? TaskEngine.chosen(payload) ?? agentTool;
  }

  /** 에이전트 일(agentTool)은 돌릴 엔진, 에이전트 없는 일은 payload.tool */
  static toolOf(payload: Readonly<Record<string, unknown>>, agentTool: string | null) {
    if (agentTool !== null) return TaskEngine.effective(payload, agentTool);
    return typeof payload.tool === 'string' ? payload.tool : null;
  }

  /**
   * 빌려 줄 때마다 이 컴퓨터에서 쓸 엔진을 다시 정한다 (Codex 로그인 2026-12-26, docs/팀.md): Moda에 정한 AI가 그 컴퓨터에
   * 없으면 그 컴퓨터에 로그인된 AI(pick)를 runtime.here에 적는다. 터미널의 세션에서 이은 대화는 그 세션의 AI다 (5p-7). 대화 · 에이전트에 정한 값은 그대로 두어, 다른 컴퓨터가
   * 다시 빌리면 원래 AI로 돈다. 사람 · Moda가 고른 엔진은 바꾸지 않는다
   */
  static seat(
    payload: Readonly<Record<string, unknown>>,
    agent: { readonly tool: string; readonly model: string; readonly effort: string },
    pick: (wanted: string) => string | null,
  ): Record<string, unknown> {
    const { here: _, ...runtime } = (payload.runtime ?? {}) as Runtime;
    const plain = payload.runtime === undefined ? { ...payload } : { ...payload, runtime };
    if (TaskEngine.chosen(payload) !== null) return plain;
    const tool = pick(agent.tool);
    if (tool === null || tool === agent.tool) return plain;
    const model = String(runtime.model || agent.model);
    const effort = String(runtime.effort || agent.effort);
    const here: Here = {
      tool,
      model: Engines.isTier(model) ? model : '',
      effort: Engines.of(tool).efforts.includes(effort) ? effort : '',
    };
    return { ...payload, runtime: { ...runtime, here } };
  }

  /** 에이전트의 도구와 다른 엔진으로 도는가 (에이전트의 모델 · 강도를 넘기지 않는다) */
  static swapped(payload: unknown, agentTool: string): boolean {
    const chosen = TaskEngine.chosen(payload);
    return chosen !== null && chosen !== agentTool;
  }

  /** 맡길 때 고른 엔진: 모르는 이름은 RuleViolation. 에이전트의 도구와 같거나 고르지 않았으면 null (그대로) */
  static forSubtask(chosen: string | null, workerTool: string): string | null {
    if (!chosen || chosen === workerTool) return null;
    if (Engines.find(chosen) === null)
      throw new RuleViolation(`engine은 ${Engines.names().join(' · ')} 가운데 하나예요`);
    return chosen;
  }

  /** 고른 엔진으로 지금 일할 러너가 있는가 (맡길 때 한 번, TaskService). 없으면 RuleViolation */
  static assertLive(chosen: readonly (string | null)[], live: readonly string[]): void {
    const missing = chosen.find((engine) => engine !== null && !live.includes(engine));
    if (missing)
      throw new RuleViolation(
        `지금 ${missing}로 일할 러너가 없어요 (쓸 수 있는 엔진: ${live.join(' · ') || '없음'})`,
      );
  }

  /**
   * 검토 · 검증을 돌릴 엔진: 만든 쪽(made)과 다른, 지금 돌릴 수 있는 엔진 (엔진 목록의 순서로 첫 것). 없으면 null (그대로)
   * (2026-11-28: 같은 도구끼리는 검토자 짝이 되지 못하던 남은 점을 엔진으로 푼다)
   */
  static other(made: string, live: readonly string[]): string | null {
    return Engines.names().find((name) => name !== made && live.includes(name)) ?? null;
  }
}
