import {
  BaseEntity,
  type ColumnRules,
  RuleViolation,
  TableEntity,
  type Unchecked,
  ValueList,
} from '../../platform';
import {
  OUTSIDE_AGENT_SERVICE,
  type OutsideAgentNew,
  type OutsideAgentRow,
  type OutsideAgentService,
} from '../task.tables';
import { type OutsidePath, OutsideRoute } from './outside-route.policy';

// 바깥 에이전트 하나 (task.outside_agents, 2026-12-11 O1, docs/운영.md 13.8): 다른 회사의 에이전트를 Moda 아래 에이전트 한 줄로 두고
// 그 에이전트에게 닿는 길을 적는다. 길은 API → MCP → 브라우저 차례로 쓸 수 있는 첫 것이다 (원칙 9: 공식 길이 먼저).
// 브라우저 길은 관리자가 켜야 열리고 사이트가 있어야 한다. 비공개 참조는 관리자가 허락한 에이전트에게만 넘긴다
export class OutsideAgent extends TableEntity<OutsideAgentRow, OutsideAgentNew> {
  static readonly DAILY_MAX = 200;
  static readonly DAILY_DEFAULT = 20;

  private static readonly RULES: ColumnRules<OutsideAgentRow> = {
    api_connector_id: (value) => value,
    external_tool_id: (value) => value,
    site_id: (value) => value,
    browser_on: (value) => value,
    private_refs: (value) => value,
    daily_max: (value) => {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > OutsideAgent.DAILY_MAX)
        throw new RuleViolation(`하루 한도는 1~${OutsideAgent.DAILY_MAX}번이에요`).because(
          'daily_max',
        );
      return n;
    },
  };

  /** 관리자가 붙인 바깥 에이전트 (에이전트 한 줄과 함께 만든다) */
  static open(
    spaceId: string,
    agentId: string,
    service: string,
    changes: Partial<Unchecked<OutsideAgentRow>>,
    now: Date,
  ): OutsideAgent {
    const agent = new OutsideAgent(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        agent_id: agentId,
        service: OutsideAgent.serviceOf(service),
        browser_on: false,
        private_refs: false,
        daily_max: OutsideAgent.DAILY_DEFAULT,
        version: 1,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    agent.edit(changes, now);
    return agent;
  }

  static restore(row: OutsideAgentRow): OutsideAgent {
    return new OutsideAgent(row);
  }

  /** 관리자가 길 · 브라우저 스위치 · 비공개 허락 · 하루 한도를 고친다. 브라우저 길은 사이트가 있어야 켠다 */
  edit(changes: Partial<Unchecked<OutsideAgentRow>>, now: Date): void {
    this.accept(changes, OutsideAgent.RULES);
    if (this.row.browser_on && !this.row.site_id)
      throw new RuleViolation('브라우저 길은 사이트를 고른 뒤에 켜요').because('browser_on');
    this.put('updated_at', now);
  }

  get agentId(): string {
    return this.row.agent_id;
  }

  /** 비공개 참조를 넘겨도 되는가 */
  get privateRefs(): boolean {
    return this.row.private_refs;
  }

  /** 최근 24시간에 맡길 수 있는 일 수 */
  get dailyMax(): number {
    return this.row.daily_max;
  }

  /** 쓸 길 (OutsideRoute.pathOf). 없으면 null */
  get path(): OutsidePath | null {
    return OutsideRoute.pathOf(this.row);
  }

  private static serviceOf(service: string): OutsideAgentService {
    if (!ValueList.has(OUTSIDE_AGENT_SERVICE, service))
      throw new RuleViolation(
        `서비스는 ${OUTSIDE_AGENT_SERVICE.join(' · ')} 가운데 하나예요`,
      ).because('service');
    return service;
  }
}
