import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { weights } from '../search.schema';
import type { RuleRow } from '../search.tables';
import { ListRulesInput } from './rule.input';
import { RuleListView, WeightsListView } from './rule.view';
import { Weights } from './weights';

// 규칙 · 가중치 판 읽기 (콘솔, 관리자만). 검색 흐름이 쓰는 규칙 · 판은 query/의 SearchQuery가 읽는다
@Injectable()
export class RuleQuery extends BaseQuery {
  /** 규칙 목록 (최근 것부터, 종류 · 상태로 거름) */
  async list(actor: Actor, req: ListRulesInput): Promise<RuleListView> {
    actor.assertOwner();
    const kind = req.kind === null ? this.sql`` : this.sql`AND kind = ${req.kind}`;
    const status = req.status === null ? this.sql`` : this.sql`AND status = ${req.status}`;
    const rows = await this.sql<RuleRow[]>`
      SELECT * FROM search.rules WHERE space_id = ${actor.requireSpace()} ${kind} ${status}
      ORDER BY id DESC LIMIT ${ListRulesInput.MAX}`;
    return new RuleListView(rows);
  }

  /** 가중치: 지금 쓰는 값과 판 목록 */
  async weights(actor: Actor): Promise<WeightsListView> {
    actor.assertOwner();
    const rows = await this.rows(
      weights,
      { space_id: actor.requireSpace() },
      { order: ['seq desc'], limit: 50 },
    );
    const [latest] = rows;
    return new WeightsListView(
      { seq: latest?.seq ?? 0, values: Weights.valuesOf(latest ?? null) },
      rows,
    );
  }
}
