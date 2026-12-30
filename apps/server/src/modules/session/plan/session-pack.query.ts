import {
  type PackExcerpt,
  type PackNote,
  type PackPick,
  type PackSection,
  PlanPack,
} from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { BaseQuery, type TeamNames } from '../../platform';
import type { PlanPickRow } from './session-plan.view';

/** 원문 발췌에 쓰는 줄 (사람 말 · 답 · 바꾼 파일) */
type ExcerptLine = { k: string; role: string; kind: string; text: string };

// context 계획 C3b의 묶기 (docs/세션.md 10장). 고른 회차를 칸(지금 · 정한 것 · 비슷한 것 · 참고)으로 나누고 글자 예산 안에서
// 원문 발췌 → 요약 → 카드 가운데 들어가는 가장 큰 단계로 채운다 (pack, 빠른 모델이 고른 것은 fill, PlanPack, CLI의 plan-survey와 같은 식).
// 원문 발췌는 정리본 줄에서 바로 뽑는다 (비밀값은 넣을 때 이미 지웠다, AI 없음)
@Injectable()
export class SessionPackQuery extends BaseQuery {
  /** 원문 발췌를 읽어 볼 회차 수 (점수 차례로, 나중에 바뀐 것 빼고) */
  private static readonly EXCERPTS = 8;
  private static readonly LINE_CUT = PlanPack.FULL_CUT + 100;

  static async pack(
    sql: BaseQuery['sql'],
    picks: readonly PlanPickRow[],
    budget: number,
    names: TeamNames,
    shares: Readonly<Record<PackSection, number>> = PlanPack.SHARE,
  ): Promise<{ picks: PlanPickRow[]; text: string }> {
    const items = await SessionPackQuery.items(sql, picks, SessionPackQuery.EXCERPTS, names);
    return SessionPackQuery.placed(picks, items, PlanPack.pack(items, budget, shares));
  }

  /** 빠른 모델이 고른 계획의 묶음 (C4b): 고른 세션의 결론(13장), 그다음 모두 한 줄씩 넣고 중요한 것부터 자세히 (PlanPack.fill) */
  static async fill(
    sql: BaseQuery['sql'],
    picks: readonly PlanPickRow[],
    budget: number,
    names: TeamNames,
    notes: readonly PackNote[],
  ): Promise<{ picks: PlanPickRow[]; text: string }> {
    const items = await SessionPackQuery.items(sql, picks, picks.length, names);
    return SessionPackQuery.placed(picks, items, PlanPack.fill(items, budget, notes));
  }

  private static async items(
    sql: BaseQuery['sql'],
    picks: readonly PlanPickRow[],
    excerptMax: number,
    names: TeamNames,
  ): Promise<PackPick[]> {
    const excerpts = await SessionPackQuery.excerpts(
      sql,
      picks.filter((p) => !p.stale_by || p.via === 'choose').slice(0, excerptMax),
    );
    const owners = new Map(
      (
        await sql<{ id: string; owner_id: string | null }[]>`
          SELECT id, owner_id FROM session.sessions
           WHERE id = ANY(${picks.map((p) => p.session_id)}::uuid[])`
      ).map((s) => [s.id, s.owner_id]),
    );
    return picks.map((p) => ({
      sessionId: p.session_id,
      who: names.nameOf(owners.get(p.session_id) ?? null),
      title: p.title,
      n: p.n,
      from: p.seq_from,
      to: p.seq_to,
      at: p.at ? p.at.getTime() : null,
      state: p.state,
      ask: p.ask,
      decision: p.decision,
      why: p.why,
      via: p.via,
      role: p.role ?? null,
      edge: p.link?.kind ?? null,
      staleBy: p.stale_by && { sessionId: p.stale_by.session_id, n: p.stale_by.n },
      excerpt: excerpts.get(SessionPackQuery.key(p)) ?? null,
    }));
  }

  private static placed(
    picks: readonly PlanPickRow[],
    items: readonly PackPick[],
    { text, placed }: ReturnType<typeof PlanPack.pack>,
  ): { picks: PlanPickRow[]; text: string } {
    const level = new Map(placed.map((x) => [x.index, x.level]));
    return {
      picks: picks.map((p, i) => ({
        ...p,
        section: PlanPack.sectionOf(items[i] as PackPick),
        level: level.get(i) ?? null,
      })),
      text,
    };
  }

  /** 회차마다 첫 사람 말 · 마지막 답 · 바꾼 파일 */
  private static async excerpts(
    sql: BaseQuery['sql'],
    picks: readonly PlanPickRow[],
  ): Promise<Map<string, PackExcerpt>> {
    if (picks.length === 0) return new Map();
    const rows = await sql<ExcerptLine[]>`
      SELECT q.k, l.role, l.kind, left(l.text, ${SessionPackQuery.LINE_CUT}) AS text
        FROM unnest(${picks.map((p) => p.session_id)}::uuid[], ${picks.map((p) => p.seq_from)}::int[],
                    ${picks.map((p) => p.seq_to)}::int[], ${picks.map(SessionPackQuery.key)}::text[])
             AS q(sid, f, t, k)
        JOIN session.lines l ON l.session_id = q.sid AND l.seq BETWEEN q.f AND q.t
       WHERE (l.kind = 'say' AND l.role IN ('user', 'assistant')) OR l.kind = 'files_changed'
       ORDER BY q.k, l.seq`;
    const out = new Map<string, PackExcerpt>();
    for (const r of rows) {
      const e = out.get(r.k) ?? { ask: '', answer: '', files: [] };
      if (r.kind === 'files_changed') {
        const file = r.text.replace(/^\S+\s+/, '');
        if (!e.files.includes(file)) e.files.push(file);
      } else if (r.role === 'user' && !e.ask) e.ask = r.text;
      else if (r.role === 'assistant') e.answer = r.text;
      out.set(r.k, e);
    }
    for (const [k, e] of out) if (!e.ask) out.delete(k);
    return out;
  }

  private static key(p: Pick<PlanPickRow, 'session_id' | 'n'>): string {
    return `${p.session_id}:${p.n}`;
  }
}
