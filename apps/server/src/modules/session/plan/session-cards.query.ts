import {
  type CardSession,
  type CardTurn,
  PlanCards,
  type PlanQuestion,
  PlanQuestionReader,
  PlanScore,
} from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  BaseQuery,
  Database,
  type TeamNames,
  TeamPeople,
  type TeamPerson,
} from '../../platform';
import { SessionMarkQuery, type Steer } from '../mark/session-mark.query';
import { SessionNoteQuery } from '../note/session-note.query';
import { SessionPrefQuery } from '../pref/session-pref.query';
import { SessionReadQuery } from '../read/session-read.query';
import { SessionTurnQuery } from '../read/session-turn.query';
import type { TurnTargetKind } from '../session.tables';
import { SessionShareQuery } from '../share/session-share.query';
import type { SessionCardsInput } from './session-cards.input';
import { type CardsSkip, SessionCardsView } from './session-cards.view';
import { SessionEdgeQuery } from './session-edge.query';
import { SessionTakenQuery } from './session-taken.query';

type SessionRow = {
  id: string;
  parent_id: string | null;
  chat_id: string | null;
  owner_id: string | null;
};
type TurnCardRow = { session_id: string; n: number; at: Date | null; ask: string | null } & {
  decision: string | null;
};

// context 계획 C5a의 카드 (docs/세션.md 10장). 빠른 모델은 러너에 있고, 서버는 그 모델이 볼 목록만 만든다 (AI 없음):
// 세션 줄(그 세션에서 사람이 한 말들) → 고른 세션의 회차 줄. 글의 모양은 PlanCards(@moida/transcript) 한 곳.
// 이 대화의 세션(Moda가 이미 이어받는다) · 사람의 도구가 지금 하는 세션(F1) · 하위 에이전트의 세션(사람의 말이 아니다) · 사람이 뺀 것 · 기기에 보내지 않기로 한 것(F3)은 싣지 않는다
@Injectable()
export class SessionCardsQuery extends BaseQuery {
  private static readonly ASK_CUT = 2000;
  private static readonly TOUCHED = 3;
  /** 예산을 정해 부르면 세션 하나에 이만큼은 준다 */
  private static readonly SESSION_ROOM = 200;
  /** 앞 대화에서 더할 낱말 수, 드물다고 보는 세션의 몫 (넘으면 "버전" · "이미지"처럼 어디에나 나오는 말이다) */
  private static readonly BEFORE_TERMS = 6;
  private static readonly BEFORE_SHARE = 8;

  constructor(
    db: Database,
    private readonly people: TeamPeople,
    private readonly taken: SessionTakenQuery,
  ) {
    super(db);
  }

  async cards(
    actor: Actor,
    req: SessionCardsInput,
    chatId: string | null,
  ): Promise<SessionCardsView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const now = Date.now();
    const none = (skip: CardsSkip) => new SessionCardsView(PlanCards.clock(now), '', [], 0, skip);
    const agent = actor instanceof AgentActor;
    if ((agent || req.client) && PlanCards.isApproval(req.request)) return none('approval');
    if (agent) {
      if ((await SessionPrefQuery.chooseOf(this.sql, spaceId)) === 'score') return none('off');
    }
    const question = PlanQuestionReader.read({ q: req.request }, now);
    const steer = await SessionMarkQuery.steerOf(this.sql, spaceId, chatId, []);
    const hidden = [
      ...(await SessionShareQuery.hiddenFrom(this.sql, actor, spaceId)),
      ...(await this.taken.of(spaceId, chatId)),
    ];
    const names = await this.people.of(actor);
    const own = [...new Set([...req.terms, ...question.terms])];
    const terms = [...(await this.rareOf(spaceId, req.before, own, hidden, now)), ...own];
    if (req.sessions.length > 0) {
      const kept = PlanCards.keep(
        await this.load(spaceId, await this.rowsOf(spaceId, req.sessions, hidden), steer, names),
        terms,
        Math.min(req.budget ?? PlanCards.TURNS_ROOM, PlanCards.TURNS_ROOM),
      );
      const { text, refs } = PlanCards.turns(await this.detail(spaceId, kept), now);
      return new SessionCardsView(PlanCards.clock(now), text, refs, 0, null);
    }
    const { rows, left } = await this.listed(
      spaceId,
      { chatId, hidden, person: req.person === null ? null : names.find(req.person) },
      req,
      terms,
      question.window,
    );
    const list = (await this.load(spaceId, rows, steer, names)).filter((s) => s.turns.length > 0);
    if (list.length === 0) return none('empty');
    const { text, refs } = PlanCards.sessions(
      list,
      terms,
      now,
      // 예산을 정해 부르면 결론(목록 자리의 2/3)까지 그 안에
      req.budget ? Math.floor(req.budget / (1 + PlanCards.NOTES_SHARE)) : undefined,
      left,
    );
    return new SessionCardsView(PlanCards.clock(now), text, refs, left, null);
  }

  /** 앞 대화의 낱말 가운데 사람의 말에 나온 적이 있고 드문 것 (드문 것부터, Q1) */
  private async rareOf(
    spaceId: string,
    before: string | null,
    own: readonly string[],
    hidden: readonly string[],
    now: number,
  ): Promise<string[]> {
    if (before === null) return [];
    const words = PlanQuestionReader.read({ q: before }, now).terms.filter(
      (t) => t.length >= 2 && !own.includes(t),
    );
    if (words.length === 0) return [];
    const rows = await this.sql<{ word: string; n: number; total: number }[]>`
      WITH s AS (SELECT id FROM session.sessions
                  WHERE space_id = ${spaceId} AND parent_kind IS DISTINCT FROM 'subagent'
                    AND id <> ALL(${hidden}::uuid[]))
      SELECT w.word, count(DISTINCT t.session_id)::int AS n, (SELECT count(*)::int FROM s) AS total
        FROM unnest(${words}::text[]) AS w(word)
        JOIN session.turns t ON strpos(lower(t.ask), lower(w.word)) > 0
        JOIN s ON s.id = t.session_id
       GROUP BY w.word ORDER BY n, w.word`;
    return rows
      .filter((r) => r.n <= Math.max(1, r.total / SessionCardsQuery.BEFORE_SHARE))
      .slice(0, SessionCardsQuery.BEFORE_TERMS)
      .map((r) => r.word);
  }

  /** 목록에 실을 세션: 말한 날에 일한 것, 낱말이 사람 말이나 제목에 나온 것부터 자리의 절반까지, 나머지는 최근 것 */
  private async listed(
    spaceId: string,
    {
      chatId,
      hidden,
      person,
    }: { chatId: string | null; hidden: readonly string[]; person: TeamPerson | null },
    { client, budget }: SessionCardsInput,
    terms: readonly string[],
    window: PlanQuestion['window'],
  ) {
    const max = budget
      ? Math.min(PlanCards.SESSIONS, Math.floor(budget / SessionCardsQuery.SESSION_ROOM))
      : PlanCards.SESSIONS;
    const since = window && new Date(window.since);
    const until = window && new Date(window.until);
    const likes = terms
      .filter((t) => t.length >= 2)
      .map((t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`);
    const rows = await this.sql<(SessionRow & { hit: boolean; within: boolean })[]>`
      SELECT s.id, s.parent_id, s.chat_id, s.owner_id,
             (coalesce(s.given_title, s.title) ILIKE ANY(${likes}::text[])
              OR EXISTS (SELECT 1 FROM session.turns t
                          WHERE t.session_id = s.id AND t.ask ILIKE ANY(${likes}::text[]))) IS TRUE AS hit,
             EXISTS (SELECT 1 FROM session.turns t
                      WHERE t.session_id = s.id AND coalesce(t.end_at, t.start_at) >= ${since}
                        AND coalesce(t.end_at, t.start_at) < ${until}) AS within
        FROM session.sessions s
       WHERE s.space_id = ${spaceId} AND s.parent_kind IS DISTINCT FROM 'subagent'
         AND s.id <> ALL(${hidden}::uuid[])
         ${person === null ? this.sql`` : this.sql`AND s.owner_id IS NOT DISTINCT FROM ${person.ownerId}`}
         ${chatId === null ? this.sql`` : this.sql`AND s.chat_id IS DISTINCT FROM ${chatId}`}
         ${client === null ? this.sql`` : this.sql`AND (s.tool, coalesce(s.source_id, '')) <> (${client.tool}, ${client.sourceId})`}
         AND EXISTS (SELECT 1 FROM session.turns t WHERE t.session_id = s.id AND t.ask IS NOT NULL)
       ORDER BY coalesce(s.last_at, s.created_at) DESC, s.id DESC`;
    const first = [...rows.filter((r) => r.within), ...rows.filter((r) => r.hit)];
    const keep = new Set(first.slice(0, Math.ceil(max / 2)));
    for (const r of rows) if (keep.size < max) keep.add(r);
    return { rows: rows.filter((r) => keep.has(r)).reverse(), left: rows.length - keep.size };
  }

  /** 고른 세션 (넘긴 차례대로). 공간에 없는 id는 조용히 빠진다 */
  private async rowsOf(
    spaceId: string,
    ids: readonly string[],
    hidden: readonly string[],
  ): Promise<SessionRow[]> {
    const rows = await this.sql<SessionRow[]>`
      SELECT id, parent_id, chat_id, owner_id FROM session.sessions
       WHERE space_id = ${spaceId} AND id = ANY(${ids}::uuid[]) AND id <> ALL(${hidden}::uuid[])`;
    return ids.flatMap((id) => rows.find((r) => r.id === id) ?? []);
  }

  private async load(
    spaceId: string,
    rows: readonly SessionRow[],
    steer: Steer,
    names: TeamNames,
  ): Promise<CardSession[]> {
    if (rows.length === 0) return [];
    const found = await this.sql<TurnCardRow[]>`
      SELECT t.session_id, t.n, coalesce(t.end_at, t.start_at) AS at,
             left(t.ask, ${SessionCardsQuery.ASK_CUT}) AS ask, t.decision
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} AND t.session_id = ANY(${rows.map((r) => r.id)}::uuid[])
       ORDER BY t.session_id, t.n`;
    const by = SessionCardsQuery.group(found, (t) => t.session_id);
    const noted = await SessionNoteQuery.of(
      this.sql,
      spaceId,
      rows.map((r) => r.id),
    );
    const notes = SessionCardsQuery.group(noted, (n) => n.sessionId);
    return rows.map((r) => {
      const turns = by.get(r.id) ?? [];
      const times = turns.flatMap((t) => (t.at ? [t.at.getTime()] : []));
      return {
        sessionId: r.id,
        who: names.nameOf(r.owner_id),
        startAt: times[0] ?? null,
        endAt: times.at(-1) ?? null,
        count: turns.length,
        turns: turns
          .filter((t) => !SessionMarkQuery.dropped(steer, t))
          .map((t) => ({ n: t.n, at: t.at?.getTime() ?? null, ask: t.ask, decision: t.decision })),
        links: SessionCardsQuery.linksOf(r, rows),
        // 사람이 뺀 회차가 근거인 결론도 뺀다
        notes: (notes.get(r.id) ?? []).filter(
          (note) => !SessionMarkQuery.dropped(steer, { session_id: r.id, n: note.n }),
        ),
      };
    });
  }

  private static group<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
    const out = new Map<string, T[]>();
    for (const r of rows) {
      const had = out.get(keyOf(r));
      if (had) had.push(r);
      else out.set(keyOf(r), [r]);
    }
    return out;
  }

  /** 확실한 이음만: 갈라져 나온 세션 · 같은 대화 (같은 파일로 이은 것은 고르기에 도움이 되지 않았다, 세션.md 10장) */
  private static linksOf(r: SessionRow, rows: readonly SessionRow[]) {
    return rows
      .filter((o) => o.id !== r.id)
      .flatMap((o) => {
        if (o.id === r.parent_id || o.parent_id === r.id)
          return [{ sessionId: o.id, why: '갈라짐' }];
        return r.chat_id && o.chat_id === r.chat_id ? [{ sessionId: o.id, why: '같은 대화' }] : [];
      });
  }

  /** 추린 회차에 판정 · 만진 것(드문 대상 셋)을 채운다 */
  private async detail(spaceId: string, list: readonly CardSession[]): Promise<CardSession[]> {
    const keys = list.flatMap((s) => s.turns.map((t) => [s.sessionId, t.n] as const));
    if (keys.length === 0) return [...list];
    const states = await SessionTurnQuery.statesOf(this.sql, keys);
    const hits = await this.sql<
      { session_id: string; n: number; kind: TurnTargetKind; key: string; weight: number }[]
    >`
      SELECT t.session_id, t.n, tt.kind, tt.key, sum(tt.weight)::int AS weight
        FROM session.turns t JOIN session.turn_targets tt ON tt.turn_id = t.id
        JOIN unnest(${keys.map((k) => k[0])}::uuid[], ${keys.map((k) => k[1])}::int[]) AS k(sid, n)
          ON t.session_id = k.sid AND t.n = k.n
       WHERE tt.kind <> 'command'
       GROUP BY t.session_id, t.n, tt.kind, tt.key`;
    const df = await SessionEdgeQuery.dfOf(this.sql, spaceId, hits);
    const total = Math.max(2, ...df.values());
    const by = SessionCardsQuery.group(hits, (h) => `${h.session_id}:${h.n}`);
    const touched = (key: string) =>
      (by.get(key) ?? [])
        .map((h) => ({
          name: h.key.split('/').slice(-2).join('/'),
          rank: h.weight * PlanScore.idf(total, df.get(`${h.kind}:${h.key}`) ?? 1),
        }))
        .sort((a, b) => b.rank - a.rank)
        .slice(0, SessionCardsQuery.TOUCHED)
        .map((h) => h.name);
    return list.map((s) => ({
      ...s,
      turns: s.turns.map((t): CardTurn => {
        const key = `${s.sessionId}:${t.n}`;
        return { ...t, state: states.get(key) ?? null, touched: touched(key) };
      }),
    }));
  }
}
