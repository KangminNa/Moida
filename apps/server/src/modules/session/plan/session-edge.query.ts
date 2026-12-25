import {
  type EdgeKind,
  PlanScore,
  PlanSpread,
  type SpreadEdge,
  type TargetKind,
} from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { BaseQuery } from '../../platform';

/** 세션 사이의 관계 하나: a에서 b로, b 안에서 닿는 회차(모르면 마지막 회차) */
export type SessionEdge = {
  a: string;
  b: string;
  turn: string | null;
  kind: EdgeKind;
  /** 세기 (PlanSpread.WEIGHT를 곱하기 전). 대상은 IDF 합이라 1을 넘을 수 있다 */
  strength: number;
  /** 까닭: 겹친 대상(드문 것부터) · 겹친 낱말 */
  keys: string[];
};

/** 계획의 씨앗: 기본 점수가 매겨진 회차 */
type Seed = { turnId: string; sessionId: string; score: number };

// 세션 · 회차 사이의 관계 (context 계획 C3a, docs/세션.md 10장). 표에 두지 않고 읽을 때 찾는다.
// 이어진 세션(SessionLinkQuery.relatedOf)과 계획의 넓히기(SessionPlanQuery)가 같은 관계를 쓴다.
// 무게 · 퍼짐 식은 PlanSpread(@moida/transcript, CLI 조사와 같은 것) 한 곳
@Injectable()
export class SessionEdgeQuery extends BaseQuery {
  /** 질문 윤곽을 견줄 씨앗 세션 수 */
  private static readonly ASK_SEEDS = 20;
  private static readonly ROWS = 5000;
  /** 질문 윤곽에서 견주는 회차 */
  private static readonly TURNS = 20_000;

  /** 세션들에서 나가는 관계: 부모·자식 · 같은 대화 · 함께 읽힘 · 드문 대상 · 질문 윤곽 */
  static async bySession(
    sql: BaseQuery['sql'],
    spaceId: string,
    ids: readonly string[],
    sessions: number,
  ): Promise<SessionEdge[]> {
    if (ids.length === 0) return [];
    const out: SessionEdge[] = [];
    const parents = await sql<{ a: string; b: string }[]>`
      SELECT id AS a, parent_id AS b FROM session.sessions
       WHERE space_id = ${spaceId} AND id = ANY(${ids}::uuid[]) AND parent_id IS NOT NULL
      UNION
      SELECT parent_id, id FROM session.sessions
       WHERE space_id = ${spaceId} AND parent_id = ANY(${ids}::uuid[])
      LIMIT 500`;
    for (const r of parents) out.push(SessionEdgeQuery.edge(r.a, r.b, 'parent', 1, []));
    const chats = await sql<{ a: string; b: string }[]>`
      SELECT a.id AS a, b.id AS b FROM session.sessions a
        JOIN session.sessions b ON b.space_id = a.space_id AND b.chat_id = a.chat_id AND b.id <> a.id
       WHERE a.space_id = ${spaceId} AND a.id = ANY(${ids}::uuid[]) AND a.chat_id IS NOT NULL
       LIMIT 500`;
    for (const r of chats) out.push(SessionEdgeQuery.edge(r.a, r.b, 'chat', 1, []));
    out.push(...(await SessionEdgeQuery.reads(sql, spaceId, ids)));
    out.push(...(await SessionEdgeQuery.targets(sql, spaceId, ids, sessions)));
    out.push(
      ...(await SessionEdgeQuery.asks(
        sql,
        spaceId,
        ids.slice(0, SessionEdgeQuery.ASK_SEEDS),
        sessions,
      )),
    );
    return out;
  }

  /**
   * 계획의 넓히기: 씨앗 회차에서 한 걸음. 세션 관계는 그 세션의 가장 높은 씨앗에서 나가고,
   * 나중에 고침(later)은 회차에서 나간다. stale은 나중 회차가 같은 드문 대상을 다시 쓴 씨앗
   */
  static async around(
    sql: BaseQuery['sql'],
    spaceId: string,
    seeds: readonly Seed[],
    sessions: number,
  ): Promise<{ edges: SpreadEdge[]; stale: Map<string, string> }> {
    const top = new Map<string, Seed>();
    for (const s of seeds) {
      const had = top.get(s.sessionId);
      if (!had || s.score > had.score) top.set(s.sessionId, s);
    }
    const found = await SessionEdgeQuery.bySession(sql, spaceId, [...top.keys()], sessions);
    const last = await SessionEdgeQuery.lastTurns(
      sql,
      found.filter((e) => e.turn === null).map((e) => e.b),
    );
    const edges: SpreadEdge[] = [];
    for (const e of found) {
      const from = top.get(e.a)?.turnId;
      const to = e.turn ?? last.get(e.b);
      if (!from || !to) continue;
      edges.push({
        from,
        to,
        kind: e.kind,
        strength: e.kind === 'target' ? Math.min(1, e.strength) : e.strength,
        label: e.keys.slice(0, e.kind === 'ask' ? 3 : 1).join(' · '),
      });
    }
    const stale = new Map<string, string>();
    for (const l of await SessionEdgeQuery.later(
      sql,
      spaceId,
      seeds.map((s) => s.turnId),
    )) {
      edges.push({ from: l.from_turn, to: l.to_turn, kind: 'later', strength: 1, label: l.label });
      stale.set(l.from_turn, l.label);
    }
    return { edges, stale };
  }

  /**
   * 회차마다 같은 드문 대상을 나중에 다시 쓴 가장 늦은 회차 (A1: 사람 · 모델이 고른 회차에 붙인다).
   * 숨긴 세션은 자리도 알리지 않고 그다음 것도 찾지 않는다
   */
  static async replaced(
    sql: BaseQuery['sql'],
    spaceId: string,
    turnIds: readonly string[],
    hidden: readonly string[],
  ): Promise<Map<string, { session_id: string; n: number }>> {
    const found = await SessionEdgeQuery.later(sql, spaceId, turnIds);
    if (found.length === 0) return new Map();
    const rows = await sql<{ id: string; session_id: string; n: number }[]>`
      SELECT id, session_id, n FROM session.turns
       WHERE id = ANY(${found.map((l) => l.to_turn)}::uuid[]) AND session_id <> ALL(${hidden}::uuid[])`;
    return new Map(
      found.flatMap((l) => {
        const to = rows.find((r) => r.id === l.to_turn);
        return to ? [[l.from_turn, { session_id: to.session_id, n: to.n }] as const] : [];
      }),
    );
  }

  private static edge(a: string, b: string, kind: EdgeKind, strength: number, keys: string[]) {
    return { a, b, turn: null, kind, strength, keys } satisfies SessionEdge;
  }

  /** 같은 대화에서 함께 읽힌 세션 · 그 대화의 Moda 세션 (대화 수, 2까지) */
  /** 대상마다 그 대상을 쓴 세션 수 (IDF의 df) */
  static async dfOf(
    sql: BaseQuery['sql'],
    spaceId: string,
    hits: readonly { kind: string; key: string }[],
  ): Promise<Map<string, number>> {
    const pairs = [...new Map(hits.map((h) => [`${h.kind}:${h.key}`, h])).values()];
    if (pairs.length === 0) return new Map();
    const rows = await sql<{ kind: string; key: string; df: number }[]>`
      SELECT tt.kind, tt.key, count(DISTINCT t.session_id)::int AS df
        FROM session.turn_targets tt
        JOIN session.turns t ON t.id = tt.turn_id
        JOIN session.sessions s ON s.id = t.session_id
        JOIN unnest(${pairs.map((p) => p.kind)}::text[], ${pairs.map((p) => p.key)}::text[]) AS q(kind, key)
          ON tt.kind = q.kind AND tt.key = q.key
       WHERE s.space_id = ${spaceId}
       GROUP BY tt.kind, tt.key`;
    return new Map(rows.map((r) => [`${r.kind}:${r.key}`, r.df]));
  }

  private static async reads(sql: BaseQuery['sql'], spaceId: string, ids: readonly string[]) {
    const rows = await sql<{ a: string; b: string; chats: number }[]>`
      WITH chats AS (
        SELECT DISTINCT session_id AS sid, chat_id FROM session.uses
         WHERE space_id = ${spaceId} AND session_id = ANY(${ids}::uuid[]) AND via = 'read' AND chat_id IS NOT NULL
        UNION
        SELECT id, chat_id FROM session.sessions
         WHERE space_id = ${spaceId} AND id = ANY(${ids}::uuid[]) AND origin = 'moda' AND chat_id IS NOT NULL),
      pairs AS (
        SELECT c.sid, u.session_id AS other, u.chat_id FROM chats c
          JOIN session.uses u ON u.space_id = ${spaceId} AND u.chat_id = c.chat_id AND u.via = 'read'
        UNION
        SELECT c.sid, s.id, s.chat_id FROM chats c
          JOIN session.sessions s ON s.space_id = ${spaceId} AND s.chat_id = c.chat_id AND s.origin = 'moda')
      SELECT sid AS a, other AS b, count(DISTINCT chat_id)::int AS chats FROM pairs
       WHERE other <> sid GROUP BY sid, other LIMIT 1000`;
    return rows.map((r) => SessionEdgeQuery.edge(r.a, r.b, 'read', Math.min(2, r.chats), []));
  }

  /** 겹친 드문 대상 (그 대상을 쓴 세션 ≤ DF_MAX): 세기는 Σ 종류 무게 × IDF, 닿는 회차는 겹침이 가장 큰 것 */
  private static async targets(
    sql: BaseQuery['sql'],
    spaceId: string,
    ids: readonly string[],
    sessions: number,
  ): Promise<SessionEdge[]> {
    const rows = await sql<
      { a: string; b: string; turn_id: string; kind: TargetKind; key: string; df: number }[]
    >`
      WITH mine AS (
        SELECT sid, kind, key FROM (
          SELECT tt.session_id AS sid, tt.kind, tt.key,
                 row_number() OVER (PARTITION BY tt.session_id ORDER BY sum(tt.weight) DESC) AS r
            FROM session.turn_targets tt WHERE tt.session_id = ANY(${ids}::uuid[])
           GROUP BY tt.session_id, tt.kind, tt.key) x
         WHERE r <= 100),
      df AS (
        SELECT kind, key, count(*)::int AS df FROM (
          SELECT DISTINCT m.kind, m.key, tt.session_id FROM (SELECT DISTINCT kind, key FROM mine) m
            JOIN session.turn_targets tt ON tt.kind = m.kind AND tt.key = m.key
            JOIN session.sessions s ON s.id = tt.session_id AND s.space_id = ${spaceId}) d
         GROUP BY kind, key HAVING count(*) <= ${PlanSpread.DF_MAX})
      SELECT DISTINCT m.sid AS a, tt.session_id AS b, tt.turn_id, d.kind, d.key, d.df
        FROM mine m
        JOIN df d ON d.kind = m.kind AND d.key = m.key
        JOIN session.turn_targets tt ON tt.kind = d.kind AND tt.key = d.key AND tt.session_id <> m.sid
        JOIN session.sessions s ON s.id = tt.session_id AND s.space_id = ${spaceId}
       LIMIT ${SessionEdgeQuery.ROWS}`;
    const idf = (r: { kind: TargetKind; df: number }) =>
      PlanScore.weightOf(r.kind) * PlanScore.idf(sessions, r.df);
    const pairs = new Map<string, { keys: Map<string, number>; turns: Map<string, number> }>();
    for (const r of rows) {
      const id = `${r.a} ${r.b}`;
      const p = pairs.get(id) ?? { keys: new Map(), turns: new Map() };
      const w = idf(r);
      p.keys.set(`${r.kind}:${r.key}`, w);
      p.turns.set(r.turn_id, (p.turns.get(r.turn_id) ?? 0) + w);
      pairs.set(id, p);
    }
    return [...pairs].map(([id, p]) => {
      const [a = '', b = ''] = id.split(' ');
      const keys = [...p.keys].sort((x, y) => y[1] - x[1]);
      const turn = [...p.turns].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
      const strength = keys.reduce((s, [, w]) => s + w, 0);
      return { a, b, turn, kind: 'target' as const, strength, keys: keys.map(([k]) => k) };
    });
  }

  /** 질문 윤곽: 씨앗 세션의 드문 낱말을 둘 이상 함께 가진 세션. 닿는 회차는 겹친 낱말이 가장 많은 것 */
  private static async asks(
    sql: BaseQuery['sql'],
    spaceId: string,
    ids: readonly string[],
    sessions: number,
  ): Promise<SessionEdge[]> {
    if (ids.length === 0) return [];
    const mine = await sql<{ sid: string; w: string }[]>`
      SELECT DISTINCT t.session_id AS sid, w FROM session.turns t, unnest(t.terms) AS w
       WHERE t.session_id = ANY(${ids}::uuid[])`;
    const words = [...new Set(mine.map((m) => m.w))];
    if (words.length === 0) return [];
    // 낱말이 수천 개라 배열 견주기(&& · = ANY)로 거르면 회차마다 다 훑고, count(DISTINCT)는 수십만 줄을 디스크에서 정렬한다.
    // 한 번 풀어서 낱말로 잇고, 겹치지 않게 만든 뒤 센다
    const hits = await sql<
      { b: string; turn_id: string; n: number; words: string[]; dfs: number[] }[]
    >`
      WITH found AS MATERIALIZED (
        SELECT t.session_id, t.id, t.n, w FROM session.turns t
          JOIN session.sessions s ON s.id = t.session_id CROSS JOIN LATERAL unnest(t.terms) AS x(w)
         WHERE s.space_id = ${spaceId} AND w IN (SELECT unnest(${words}::text[]))),
      rare AS (
        SELECT w, count(*)::int AS df FROM (SELECT DISTINCT session_id, w FROM found) d
         GROUP BY w HAVING count(*) BETWEEN 2 AND ${PlanSpread.rareMax(sessions)})
      SELECT f.session_id AS b, f.id AS turn_id, f.n, array_agg(w) AS words, array_agg(r.df) AS dfs
        FROM found f JOIN rare r USING (w) GROUP BY f.session_id, f.id, f.n
       LIMIT ${SessionEdgeQuery.TURNS}`;
    const rare = new Map(
      hits.flatMap((h) =>
        h.words.map((w, i) => [w, PlanScore.idf(sessions, h.dfs[i] ?? 1)] as const),
      ),
    );
    // 낱말마다 그 낱말을 가진 씨앗: 씨앗마다 회차를 모두 훑지 않는다
    const seeds = new Map(ids.map((a) => [a, new Map<string, number>()] as const));
    const owners = new Map<string, string[]>();
    for (const { sid, w } of mine) {
      const idf = rare.get(w);
      if (idf === undefined) continue;
      seeds.get(sid)?.set(w, idf);
      owners.set(w, [...(owners.get(w) ?? []), sid]);
    }
    const pairs = new Map<string, { words: Set<string>; turn: string; most: number; n: number }>();
    for (const h of hits) {
      const shared = new Map<string, string[]>();
      for (const w of h.words)
        for (const a of owners.get(w) ?? [])
          if (a !== h.b) shared.set(a, [...(shared.get(a) ?? []), w]);
      for (const [a, words] of shared) {
        const p = pairs.get(`${a} ${h.b}`) ?? { words: new Set(), turn: h.turn_id, most: 0, n: 0 };
        for (const w of words) p.words.add(w);
        if (words.length > p.most || (words.length === p.most && h.n > p.n))
          Object.assign(p, { turn: h.turn_id, most: words.length, n: h.n });
        pairs.set(`${a} ${h.b}`, p);
      }
    }
    return [...pairs].flatMap(([id, p]): SessionEdge[] => {
      const [a = '', b = ''] = id.split(' ');
      const idf = seeds.get(a) ?? new Map<string, number>();
      const strength = PlanSpread.overlap(idf, [...p.words]);
      if (strength <= 0) return [];
      const keys = [...p.words].sort((x, y) => (idf.get(y) ?? 0) - (idf.get(x) ?? 0));
      return [{ a, b, turn: p.turn, kind: 'ask', strength, keys }];
    });
  }

  /** 씨앗 회차가 쓴 드문 파일 · 저장소 · PR을 나중에 다시 쓴 가장 늦은 회차 */
  private static async later(sql: BaseQuery['sql'], spaceId: string, turnIds: readonly string[]) {
    if (turnIds.length === 0) return [];
    return sql<{ from_turn: string; to_turn: string; label: string }[]>`
      WITH seed AS (
        SELECT tt.turn_id, tt.kind, tt.key, coalesce(t.end_at, t.start_at) AS at
          FROM session.turn_targets tt JOIN session.turns t ON t.id = tt.turn_id
         WHERE tt.turn_id = ANY(${turnIds}::uuid[]) AND tt.verb = 'write' AND tt.kind IN ('file', 'repo', 'pr')),
      rare AS (
        SELECT k.kind, k.key FROM (SELECT DISTINCT kind, key FROM seed) k
          JOIN session.turn_targets tt ON tt.kind = k.kind AND tt.key = k.key
          JOIN session.sessions s ON s.id = tt.session_id AND s.space_id = ${spaceId}
         GROUP BY k.kind, k.key HAVING count(DISTINCT tt.session_id) <= ${PlanSpread.DF_MAX})
      SELECT DISTINCT ON (seed.turn_id) seed.turn_id AS from_turn, t2.id AS to_turn,
             seed.kind || ':' || seed.key AS label
        FROM seed
        JOIN rare r ON r.kind = seed.kind AND r.key = seed.key
        JOIN session.turn_targets tt
          ON tt.kind = seed.kind AND tt.key = seed.key AND tt.verb = 'write' AND tt.turn_id <> seed.turn_id
        JOIN session.turns t2 ON t2.id = tt.turn_id
        JOIN session.sessions s ON s.id = t2.session_id AND s.space_id = ${spaceId}
       WHERE coalesce(t2.end_at, t2.start_at) > seed.at
       ORDER BY seed.turn_id, coalesce(t2.end_at, t2.start_at) DESC`;
  }

  /** 세션마다 마지막 질문 회차 (질문이 없으면 마지막 회차) */
  private static async lastTurns(sql: BaseQuery['sql'], ids: readonly string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await sql<{ session_id: string; id: string }[]>`
      SELECT DISTINCT ON (session_id) session_id, id FROM session.turns
       WHERE session_id = ANY(${[...new Set(ids)]}::uuid[])
       ORDER BY session_id, (ask IS NOT NULL) DESC, n DESC`;
    return new Map(rows.map((r) => [r.session_id, r.id]));
  }
}
