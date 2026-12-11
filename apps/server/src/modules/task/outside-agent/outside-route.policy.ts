import { Actor, Forbidden, RuleViolation } from '../../platform';
import type { Agent } from '../agent/agent';
import { DelegationPolicy } from '../task/delegation.policy';
import type { SubtaskOrder } from '../task/subtask-order.input';
import type { TaskKind } from '../task/task-kinds';
import type { TaskRefs } from '../task/task-refs.policy';
import type { OutsideAgentRow } from '../task.tables';
import type { OutsideAgent } from './outside-agent';

/** 바깥 에이전트에게 닿는 길: 종류와 그 길의 id (API 커넥터 · 외부 도구 · 브라우저 사이트) */
export interface OutsidePath {
  readonly kind: 'api' | 'mcp' | 'browser';
  readonly ref: string;
}

// 바깥 에이전트에게 맡기는 길과 규칙 (2026-12-11 O1, docs/운영.md 13.8).
// 길은 API → MCP → 브라우저(관리자가 켰을 때만) 차례로 쓸 수 있는 첫 것이다 (원칙 9: 공식 길이 먼저).
// outside 일은 바깥 에이전트에게만, 바깥 에이전트에게는 outside 일만 간다. 서버가 고르는 담당(덜 바쁜 에이전트)에서는 빠진다
// biome-ignore lint/complexity/noStaticOnlyClass: 바깥 에이전트에게 맡길 때의 판단 한 곳
export class OutsideRoute {
  static readonly DAY_MS = 24 * 60 * 60 * 1000;
  /** 바깥 에이전트의 일 종류: API · MCP · 서버 브라우저로 맡기고, 할 줄 안다고 알린 러너(next_jobs의 outside)에게만 */
  static readonly KIND: TaskKind = 'outside';

  /** 쓸 길. 없으면 null */
  static pathOf(
    row: Pick<OutsideAgentRow, 'api_connector_id' | 'external_tool_id' | 'browser_on' | 'site_id'>,
  ): OutsidePath | null {
    if (row.api_connector_id) return { kind: 'api', ref: row.api_connector_id };
    if (row.external_tool_id) return { kind: 'mcp', ref: row.external_tool_id };
    if (row.browser_on && row.site_id) return { kind: 'browser', ref: row.site_id };
    return null;
  }

  /** 서버가 담당을 고를 때 볼 에이전트: 바깥 에이전트를 뺀 것 */
  static inner(org: readonly Agent[], outside: readonly OutsideAgent[]): Agent[] {
    return org.filter((a) => !outside.some((o) => o.agentId === a.id));
  }

  /** 담당을 비운 하위 작업 고르기 (D3): 바깥 에이전트는 고르지 않는다 */
  static assign(
    manager: Agent,
    org: readonly Agent[],
    outside: readonly OutsideAgent[],
    loads: ReadonlyMap<string, number>,
    orders: readonly SubtaskOrder[],
  ): SubtaskOrder[] {
    return DelegationPolicy.assign(manager, OutsideRoute.inner(org, outside), loads, orders);
  }

  /** 하한 시각: 하루 한도는 최근 24시간에 맡긴 outside 일로 센다 */
  static since(now: Date): Date {
    return new Date(now.getTime() - OutsideRoute.DAY_MS);
  }

  /**
   * 담당을 정한 하위 작업들(DelegationPolicy.assign 뒤)이 바깥 에이전트의 규칙에 맞는가.
   * used: 에이전트마다 최근 24시간에 맡은 outside 일 수. refs: 위 작업의 참조 (넘길 것을 고르는 곳)
   */
  static assert(
    org: readonly Agent[],
    outside: readonly OutsideAgent[],
    used: ReadonlyMap<string, number>,
    orders: readonly SubtaskOrder[],
    refs: TaskRefs,
  ): void {
    const count = new Map(used);
    for (const order of orders) {
      const kind = order.fields.kind ?? 'general';
      const target = outside.find((o) => o.agentId === order.toAgentId) ?? null;
      if (kind === OutsideRoute.KIND && target === null)
        throw new RuleViolation('outside 일은 바깥 에이전트에게만 맡겨요 (to_agent_id)');
      if (target === null) continue;
      const agent = org.find((a) => a.id === target.agentId);
      if (kind !== OutsideRoute.KIND)
        throw new RuleViolation(`${agent?.name ?? '바깥 에이전트'}에게는 outside 일만 맡겨요`);
      if (!agent || agent.paused) throw new RuleViolation('꺼져 있는 바깥 에이전트예요');
      const n = (count.get(target.agentId) ?? 0) + 1;
      if (n > target.dailyMax)
        throw new RuleViolation(`${agent.name}의 하루 한도(${target.dailyMax}번)를 넘었어요`);
      count.set(target.agentId, n);
      if (target.path === null)
        throw new RuleViolation(`${agent.name}: API · MCP가 없고 브라우저 길이 꺼져 있어요`);
      if (refs.handOn(order.refs).private && !target.privateRefs)
        throw new Forbidden(
          Actor.AGENT,
          `${agent.name}에게는 비공개 참조를 넘기지 않아요 (관리자가 허락한 바깥 에이전트만)`,
        );
    }
  }
}
