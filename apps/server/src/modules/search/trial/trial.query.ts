import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import type { RuleRow, TrialRow } from '../search.tables';
import type { TrialIdInput } from './trial.input';
import { TrialListView, TrialView } from './trial.view';

// 견주기 읽기 (콘솔 › 검색 › 성적, docs/검색.md 13c). 관리자만
@Injectable()
export class TrialQuery extends BaseQuery {
  private static readonly LIST_MAX = 30;

  async list(actor: Actor): Promise<TrialListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<TrialRow[]>`
      SELECT * FROM search.trials WHERE space_id = ${spaceId}
      ORDER BY created_at DESC LIMIT ${TrialQuery.LIST_MAX}`;
    const rules = await this.rulesOf(
      spaceId,
      rows.flatMap((r) => r.retire_rule_ids),
    );
    return new TrialListView(rows.map((r) => TrialQuery.view(r, rules)));
  }

  async get(actor: Actor, req: TrialIdInput): Promise<TrialView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [row] = await this.sql<TrialRow[]>`
      SELECT * FROM search.trials WHERE space_id = ${spaceId} AND id = ${req.id}`;
    if (!row) throw new NotFound('견주기가 없어요');
    return TrialQuery.view(row, await this.rulesOf(spaceId, row.retire_rule_ids));
  }

  /** 끝나지 않은 견주기 (서버 자신 · 관리자) */
  async open(actor: Actor, spaceId: string): Promise<TrialRow | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<TrialRow[]>`
      SELECT * FROM search.trials
      WHERE space_id = ${spaceId} AND status IN ('comparing', 'piloting', 'won') LIMIT 1`;
    return row ?? null;
  }

  private async rulesOf(
    spaceId: string,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, Pick<RuleRow, 'id' | 'kind' | 'term' | 'created_by'>>> {
    if (ids.length === 0) return new Map();
    const rows = await this.sql<Pick<RuleRow, 'id' | 'kind' | 'term' | 'created_by'>[]>`
      SELECT id, kind, term, created_by FROM search.rules
      WHERE space_id = ${spaceId} AND id = ANY(${ids as string[]}::uuid[])`;
    return new Map(rows.map((r) => [r.id, r]));
  }

  private static view(
    row: TrialRow,
    rules: ReadonlyMap<string, Pick<RuleRow, 'id' | 'kind' | 'term' | 'created_by'>>,
  ): TrialView {
    return new TrialView(
      row,
      row.retire_rule_ids.flatMap((id) => {
        const r = rules.get(id);
        return r ? [r] : [];
      }),
    );
  }
}
