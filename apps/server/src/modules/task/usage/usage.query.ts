import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import type { ChatIdInput } from '../chat/chat.input';
import { TeamRoster } from '../task/team-roster';
import { AGENT_TOOL } from '../task.tables';
import { AiPriceRepository } from './ai-price.repository';
import { PlanUsage } from './plan-usage';
import { PlanUsageRepository } from './plan-usage.repository';
import { RunCost } from './run-cost.policy';
import { RunUsageRepository } from './run-usage.repository';
import {
  AiPriceListView,
  ChatCostView,
  CostLineView,
  CostView,
  PlanWindowView,
  UsageView,
} from './usage.view';

// 사용량 읽기. 주인만. 쉬는지와 창이 유효한지는 일을 빌릴 때와 같은 규칙(Agent.holds, PlanUsage.validAt)으로 정한다.
@Injectable()
export class UsageQuery extends BaseQuery {
  async overview(actor: Actor): Promise<UsageView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    const repo = new AgentRepository(this.sql);
    const usage = await repo.usage(spaceId, now);
    const seen = await new PlanUsageRepository(this.sql).list(spaceId);
    // 성적표 (2026-11-20): 팀원 줄과 같은 SQL
    const scores = new Map((await repo.scores(spaceId, now)).map((s) => [s.agent_id, s]));
    const agents = usage.map((u) =>
      u.view().withScore(scores.get(u.agent.id) ?? null, TeamRoster.SCORE_DAYS),
    );
    // 값이 없는 창도 보낸다: 화면이 확인 전으로 보여 준다
    const tools = new Set([...usage.map((u) => u.agent.tool), ...seen.map((p) => p.tool)]);
    const plan = AGENT_TOOL.filter((tool) => tools.has(tool)).flatMap((tool) =>
      PlanUsage.WINDOWS.map(
        (window) =>
          seen.find((p) => p.covers(tool, window))?.view(now) ??
          new PlanWindowView(tool, window, null, false),
      ),
    );
    return new UsageView(agents, plan, await this.cost(spaceId, now));
  }

  /** GET /api/ai/prices: 가격표 (2026-12-01) */
  async prices(actor: Actor): Promise<AiPriceListView> {
    actor.assertOwner();
    return new AiPriceListView(await new AiPriceRepository(this.sql).rowsOf(actor.requireSpace()));
  }

  /** 대화의 일(회차 · 덧붙인 말의 답 · 검토와 그 아래)이 쓴 비용 (2026-12-01): 합계와 회차마다. 다른 공간의 대화는 0 */
  async chatCost(actor: Actor, req: ChatIdInput): Promise<ChatCostView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [rows, prices] = await Promise.all([
      new RunUsageRepository(this.sql).inChat(spaceId, req.id),
      new AiPriceRepository(this.sql).rowsOf(spaceId),
    ]);
    const turns = [...new Set(rows.flatMap((r) => (r.turn === null ? [] : [r.turn])))];
    return new ChatCostView(
      RunCost.total(rows, prices),
      turns
        .sort((a, b) => a - b)
        .map(
          (t) =>
            [
              t,
              RunCost.total(
                rows.filter((r) => r.turn === t),
                prices,
              ),
            ] as const,
        ),
    );
  }

  /** 이번 달(UTC)의 비용: 실행 사용량 × 가격표, Claude는 CLI가 알린 비용 (RunCost) */
  private async cost(spaceId: string, now: Date): Promise<CostView> {
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [rows, prices] = await Promise.all([
      new RunUsageRepository(this.sql).byAgent(spaceId, since),
      new AiPriceRepository(this.sql).rowsOf(spaceId),
    ]);
    const groups = <K extends string>(keyOf: (r: (typeof rows)[number]) => K) => {
      const map = new Map<K, typeof rows>();
      for (const r of rows) map.set(keyOf(r), [...(map.get(keyOf(r)) ?? []), r]);
      return [...map.values()];
    };
    const byEngine = groups((r) => `${r.tool}|${r.method}`).map((g) => {
      const [first] = g;
      return new CostLineView(
        { tool: first?.tool ?? null, method: first?.method ?? null },
        RunCost.total(g, prices),
      );
    });
    const byAgent = groups((r) => r.agent_id ?? '').map((g) => {
      const [first] = g;
      return new CostLineView(
        { agentId: first?.agent_id ?? null, name: first?.agent ?? null },
        RunCost.total(g, prices),
      );
    });
    return new CostView(since, RunCost.total(rows, prices), byEngine, byAgent, prices.length);
  }
}
