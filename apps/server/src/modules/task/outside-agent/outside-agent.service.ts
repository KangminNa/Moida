import { Injectable } from '@nestjs/common';
import {
  type Actor,
  Database,
  EntityService,
  Idempotency,
  NotFound,
  type Sql,
  type Unchecked,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { AgentEdit } from '../agent/agent-edit';
import type { OutsideAgentRow } from '../task.tables';
import { OutsideAgent } from './outside-agent';
import type { CreateOutsideAgentInput, UpdateOutsideAgentInput } from './outside-agent.input';
import { OutsideAgentQuery } from './outside-agent.query';
import { OutsideAgentRepository } from './outside-agent.repository';
import type { OutsideAgentView } from './outside-agent.view';

// 바깥 에이전트 붙이기 · 고치기 (2026-12-11 O1, docs/운영.md 13.8). 붙이고 켜는 일은 사람이다 (원칙 7): 관리자만.
// 만들 때 에이전트 한 줄을 같은 줄(AgentEdit)로 함께 넣는다. 멈추기 · 지우기는 에이전트 메뉴 그대로
@Injectable()
export class OutsideAgentService extends EntityService<OutsideAgent> {
  private static readonly CREATE = 'create_outside_agent';

  constructor(
    db: Database,
    private readonly query: OutsideAgentQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): OutsideAgentRepository {
    return new OutsideAgentRepository(tx);
  }

  /** 같은 requestId는 처음 만든 것 */
  async create(actor: Actor, req: CreateOutsideAgentInput): Promise<OutsideAgentView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const id = await this.transaction(async (tx) => {
      const once = Idempotency.forActor(tx, actor, req.requestId, OutsideAgentService.CREATE);
      const before = await once.previous();
      if (before) return String(before.outsideId);
      const now = new Date();
      const outside = this.store(tx);
      await OutsideAgentService.assertOwned(outside, spaceId, req.changes);
      const agent = await new AgentEdit(tx, spaceId).open(req.agent, now);
      await new AgentRepository(tx).save(agent);
      const made = OutsideAgent.open(spaceId, agent.id, req.service, req.changes, now);
      await outside.save(made);
      await once.remember({ outsideId: made.id });
      return made.id;
    });
    return this.query.one(actor, id);
  }

  async update(actor: Actor, req: UpdateOutsideAgentInput): Promise<OutsideAgentView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const outside = this.store(tx);
      const found = await outside.lock(spaceId, req.id);
      found.assertVersion(req.version);
      await OutsideAgentService.assertOwned(outside, spaceId, req.changes);
      found.edit(req.changes, new Date());
      await outside.save(found);
    });
    return this.query.one(actor, req.id);
  }

  /** 고른 API 커넥터 · 외부 도구는 이 공간의 것이어야 한다 */
  private static async assertOwned(
    outside: OutsideAgentRepository,
    spaceId: string,
    changes: Partial<Unchecked<OutsideAgentRow>>,
  ): Promise<void> {
    const api = changes.api_connector_id;
    if (api && !(await outside.owns(spaceId, 'api', api)))
      throw new NotFound('API 커넥터를 찾을 수 없어요');
    const mcp = changes.external_tool_id;
    if (mcp && !(await outside.owns(spaceId, 'mcp', mcp)))
      throw new NotFound('MCP를 찾을 수 없어요');
  }
}
