import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, NotFound, TeamPeople } from '../../platform';
import { SessionReadQuery } from '../read/session-read.query';
import type { SessionRulesInput } from './session-rule.input';
import { type RuleListRow, SessionRuleListView, SessionRulesView } from './session-rule.view';

/** 모델에게 견줄 것으로 줄 규칙 하나 */
export type KnownRule = { id: string; rule: string; place: string | null };

/**
 * 되풀이된 지적의 읽기 (docs/세션.md 12장). 내가 한 말의 규칙은 나에게만, 팀 규칙은 그 저장소에서 모두에게.
 * 자리는 저장소가 같거나, 저장소를 모르던 때 적은 폴더 안이다
 */
@Injectable()
export class SessionRuleQuery extends BaseQuery {
  private static readonly KNOWN = 60;
  private static readonly LISTED = 200;
  private static readonly PROOFS = 5;

  constructor(
    db: Database,
    private readonly people: TeamPeople,
  ) {
    super(db);
  }

  /** 이 자리에서 지킬 규칙 (기기 · Moda). AI 없이 목록만 읽는다 */
  async rules(actor: Actor, req: SessionRulesInput): Promise<SessionRulesView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const repo = req.repo ?? (await this.repoOf(spaceId, req.cwd));
    return new SessionRulesView(
      await this.sql`
        SELECT r.id, r.rule, r.team FROM session.rules r
          LEFT JOIN LATERAL (SELECT count(DISTINCT talk_id) AS talks, max(said_at) AS last
                 FROM session.rule_proofs WHERE rule_id = r.id) p ON true
         WHERE r.space_id = ${spaceId} AND r.state = 'active'
           AND (r.team OR r.owner_id IS NOT DISTINCT FROM ${actor.ownerId})
           AND (r.place IS NULL OR ${this.at(repo, req.cwd)})
         ORDER BY (r.written_by = 'person') DESC, p.talks DESC, p.last DESC NULLS LAST, r.id
         LIMIT 50`,
    );
  }

  /** 새 말과 견줄 규칙: 내 것 · 이 저장소의 팀 것 · 이 저장소에서 다른 사람이 한 말 (두 사람이 같은 말이면 팀 규칙) */
  async known(
    spaceId: string,
    ownerId: string | null,
    repo: string | null,
    cwd: string | null,
  ): Promise<readonly KnownRule[]> {
    return await this.sql`
      SELECT r.id, r.rule, r.place FROM session.rules r
       WHERE r.space_id = ${spaceId} AND r.replaced_by IS NULL
         AND ((r.place IS NULL AND r.owner_id IS NOT DISTINCT FROM ${ownerId})
              OR ${this.at(repo, cwd)})
       ORDER BY (r.state = 'active') DESC, r.updated_at DESC, r.id LIMIT ${SessionRuleQuery.KNOWN}`;
  }

  /** 설정 › 규칙: 내 것과 팀 것. 켜진 뒤에 또 말한 것부터. 새 글로 바뀐 옛 줄은 근거만 새 줄에 이어 보인다 */
  async list(actor: Actor): Promise<SessionRuleListView> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<RuleListRow[]>`
      WITH RECURSIVE line AS (
        SELECT id AS top, id FROM session.rules
         WHERE space_id = ${spaceId} AND replaced_by IS NULL
           AND (team OR owner_id IS NOT DISTINCT FROM ${actor.ownerId})
        UNION ALL
        SELECT line.top, old.id FROM line JOIN session.rules old ON old.replaced_by = line.id
         WHERE old.closed_by = 'person')
      SELECT r.id, r.rule, r.team, r.owner_id, r.place, r.state, r.written_by, r.version,
             count(DISTINCT p.talk_id)::int AS talks,
             (count(p.id) FILTER (WHERE p.kind = 'broken'))::int AS broken,
             coalesce((jsonb_agg(jsonb_build_object('sessionId', p.session_id, 'line', t.seq_from, 'said', p.said,
                                                    'at', p.said_at, 'kind', p.kind)
                                 ORDER BY p.said_at DESC, p.id) FILTER (WHERE p.id IS NOT NULL)), '[]') AS proofs
        FROM session.rules r JOIN line ON line.top = r.id
        LEFT JOIN session.rule_proofs p ON p.rule_id = line.id
        LEFT JOIN session.turns t ON t.session_id = p.session_id AND t.n = p.n
       GROUP BY r.id
       ORDER BY array_position(ARRAY['active', 'candidate', 'off'], r.state), broken DESC, talks DESC, r.updated_at DESC, r.id
       LIMIT ${SessionRuleQuery.LISTED}`;
    return new SessionRuleListView(
      rows.map((r) => ({ ...r, proofs: r.proofs.slice(0, SessionRuleQuery.PROOFS) })),
      await this.people.of(actor),
      actor.ownerId === null,
    );
  }

  /** 고칠 수 있는 규칙인가: 내 것이거나, 팀 것이면 관리자. 남의 것은 없는 것으로 */
  async assertEditable(actor: Actor, id: string): Promise<void> {
    actor.assertPerson();
    const [row] = await this.sql<{ team: boolean; owner_id: string | null }[]>`
      SELECT team, owner_id FROM session.rules WHERE space_id = ${actor.requireSpace()} AND id = ${id}`;
    if (!row || (!row.team && row.owner_id !== actor.ownerId))
      throw new NotFound('규칙을 찾을 수 없어요');
    if (row.team) actor.assertOwner();
  }

  /** 자리가 이 저장소이거나, 이 폴더를 담은 폴더인가 */
  private at(repo: string | null, cwd: string | null) {
    const path = cwd?.replace(/[\\/]+$/, '') ?? null;
    return this
      .sql`(r.place = ${repo} OR (${path}::text IS NOT NULL AND starts_with(r.place, 'dir:')
      AND (substr(r.place, 5) = ${path} OR starts_with(${path}, substr(r.place, 5) || '/')
           OR starts_with(${path}, substr(r.place, 5) || '\\'))))`;
  }

  /** 저장소를 모르고 물으면 그 폴더에서 한 마지막 세션의 것 (Moda의 폴더 대화) */
  private async repoOf(spaceId: string, cwd: string | null): Promise<string | null> {
    if (cwd === null) return null;
    const [row] = await this.sql<{ repo: string }[]>`
      SELECT repo FROM session.sessions
       WHERE space_id = ${spaceId} AND cwd = ${cwd} AND repo IS NOT NULL
       ORDER BY last_at DESC NULLS LAST LIMIT 1`;
    return row?.repo ?? null;
  }
}
