import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, TeamPeople } from '../../platform';
import { SessionBudgetQuery } from '../budget/session-budget.query';
import { SessionMarkQuery } from '../mark/session-mark.query';
import { SessionNoteQuery } from '../note/session-note.query';
import { SessionReadQuery } from '../read/session-read.query';
import { SessionTurnQuery } from '../read/session-turn.query';
import type { TurnRow } from '../session.tables';
import { SessionShareQuery } from '../share/session-share.query';
import { SessionEdgeQuery } from './session-edge.query';
import { SessionPackQuery } from './session-pack.query';
import type { ChosenTurn, SessionPlanInput } from './session-plan.input';
import { type PlanPickRow, type PlanSignals, SessionPlanView } from './session-plan.view';

type ChosenRow = Pick<
  TurnRow,
  'id' | 'session_id' | 'n' | 'seq_from' | 'seq_to' | 'ask' | 'decision'
> & { title: string | null; at: Date | null };

// context 계획 C5a의 정하기 (docs/세션.md 10장): 러너의 빠른 모델이 카드를 보고 고른 회차로 계획을 만든다. 점수를 매기지 않는다.
// 길은 서버가 지킨다: 없는 회차 · 사람이 뺀 회차는 거르고, 사람이 넣은 것은 맨 위에 두고, 예산 안에서 묶는다.
// 고른 것이 없으면 빈 계획이다 ("볼 세션 없음"도 답이라 기록한다)
@Injectable()
export class SessionChooseQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly people: TeamPeople,
  ) {
    super(db);
  }

  async plan(
    actor: Actor,
    req: SessionPlanInput,
    chosen: readonly ChosenTurn[],
    chatId: string | null,
  ): Promise<SessionPlanView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const hidden = await SessionShareQuery.hiddenFrom(this.sql, actor, spaceId);
    const given = req.pins.filter((p) => !hidden.includes(p.sessionId));
    const steer = await SessionMarkQuery.steerOf(this.sql, spaceId, chatId, given);
    const found = await this.turnsOf(spaceId, chosen, hidden);
    // 먼저 고른 것이 먼저: 핀이 세션만 집으면 그 세션에서 가장 먼저 고른 회차
    const picked = chosen.flatMap((c, i) => {
      const row = found.find((t) => t.session_id === c.sessionId && t.n === c.n);
      return row ? [{ c, row, turn_id: row.id, score: chosen.length - i }] : [];
    });
    const pinIds = await SessionMarkQuery.pinTurns(
      this.sql,
      spaceId,
      steer.pins,
      picked.map((p) => ({ ...p.row, turn_id: p.turn_id, score: p.score })),
    );
    const pinRows = [...found, ...(await this.byId(pinIds))];
    const pins = pinIds.flatMap((id) => pinRows.find((t) => t.id === id) ?? []);
    const rest = picked.filter(
      (p) => !pinIds.includes(p.turn_id) && !SessionMarkQuery.dropped(steer, p.row),
    );
    const states = await SessionTurnQuery.statesOf(
      this.sql,
      [...pins, ...rest.map((p) => p.row)].map((t) => [t.session_id, t.n] as const),
    );
    const later = await SessionEdgeQuery.replaced(
      this.sql,
      spaceId,
      rest.map((p) => p.turn_id),
      hidden,
    );
    const base = (t: ChosenRow) => ({
      session_id: t.session_id,
      n: t.n,
      seq_from: t.seq_from,
      seq_to: t.seq_to,
      ask: t.ask,
      decision: t.decision,
      title: t.title,
      at: t.at,
      state: states.get(`${t.session_id}:${t.n}`) ?? null,
      score: 0,
      link: null,
      stale_by: later.get(t.id) ?? null,
      section: 'ref' as const,
      level: null,
    });
    const picks: PlanPickRow[] = [
      ...pins.map((t) => {
        const why = picked.find((p) => p.turn_id === t.id)?.c.why;
        return { ...base(t), via: 'pin' as const, why: ['사람이 넣음', ...(why ? [why] : [])] };
      }),
      ...rest.map((p) => ({
        ...base(p.row),
        via: 'choose' as const,
        role: p.c.role,
        why: p.c.why ? [p.c.why] : [],
      })),
    ].slice(0, req.limit);
    const budget = req.budget ?? (await SessionBudgetQuery.nowOf(this.sql, spaceId, req.kind));
    const notes = await SessionNoteQuery.of(this.sql, spaceId, [
      ...new Set(picks.map((p) => p.session_id)),
    ]);
    const packed = await SessionPackQuery.fill(
      this.sql,
      picks,
      budget,
      await this.people.of(actor),
      notes.filter((o) => !SessionMarkQuery.dropped(steer, { session_id: o.sessionId, n: o.n })),
    );
    const key = (k: { sessionId: string; n: number | null }) =>
      k.n === null ? k.sessionId : `${k.sessionId}#${k.n}`;
    const signals: PlanSignals = {
      by: 'model',
      terms: [...req.terms],
      targets: [],
      window: null,
      cwd: req.cwd,
      lexicon: [],
      pins: steer.pins.map(key),
      drops: steer.drops.map(key),
    };
    return new SessionPlanView(signals, packed.picks, 0, packed.text, {
      for: req.kind,
      budget,
      shares: null,
      learned: false,
    });
  }

  private async turnsOf(
    spaceId: string,
    chosen: readonly ChosenTurn[],
    hidden: readonly string[],
  ): Promise<ChosenRow[]> {
    if (chosen.length === 0) return [];
    return this.sql<ChosenRow[]>`
      SELECT ${this.columns()}
        FROM unnest(${chosen.map((c) => c.sessionId)}::uuid[], ${chosen.map((c) => c.n)}::int[]) AS q(sid, n)
        JOIN session.turns t ON t.session_id = q.sid AND t.n = q.n
        JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} AND s.id <> ALL(${hidden}::uuid[])`;
  }

  /** pinTurns가 이미 공간을 거른 회차 */
  private async byId(ids: readonly string[]): Promise<ChosenRow[]> {
    if (ids.length === 0) return [];
    return this.sql<ChosenRow[]>`
      SELECT ${this.columns()}
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE t.id = ANY(${ids}::uuid[])`;
  }

  private columns() {
    return this.sql`t.id, t.session_id, t.n, t.seq_from, t.seq_to, t.ask, t.decision,
      coalesce(s.given_title, s.title) AS title, coalesce(t.end_at, t.start_at) AS at`;
  }
}
