import { type PackLevel, type PackPick, type PackSection, PlanPack } from './plan-pack';
import type { PlanQuestion } from './plan-question';
import { type Pick, PlanSurvey } from './plan-survey';

/** 질문 하나를 묶은 결과: 글자 수 · 칸마다 든 회차 수 · 정답이 든 칸과 단계 (C3b) */
export interface SurveyPacked {
  chars: number;
  sections: Record<PackSection, number>;
  /** 정답 세션의 회차가 묶음에 든 첫 칸 · 단계. 정답이 없거나 묶음 밖이면 null */
  expect: { section: PackSection; level: PackLevel } | null;
}

// C0 조사에서 서버와 같은 묶기(PlanPack)를 메모리로 (C3b, docs/세션.md 10장). 원문 발췌는 회차의 물음 · 마지막 말 · 쓴 파일
// biome-ignore lint/complexity/noStaticOnlyClass: 조사의 묶기 한 곳
export class SurveyPack {
  static of(picks: readonly Pick[], q: PlanQuestion, budget: number): SurveyPacked {
    const items = picks.map(SurveyPack.item);
    const { text, placed } = PlanPack.pack(items, budget);
    const sections: Record<PackSection, number> = { now: 0, decided: 0, similar: 0, ref: 0 };
    for (const p of placed) sections[p.section]++;
    const hit = placed.find((p) => {
      const s = picks[p.index]?.session;
      return s ? q.expect.some((e) => PlanSurvey.is(s, e)) : false;
    });
    return {
      chars: text.length,
      sections,
      expect: hit ? { section: hit.section, level: hit.level } : null,
    };
  }

  private static item(p: Pick): PackPick {
    const extra = p.why.extra ?? [];
    const direct = p.why.targets.length > 0 || Object.keys(p.why.terms).length > 0;
    const at = p.turn.endAt ?? p.turn.startAt;
    return {
      sessionId: p.session.sourceId ?? p.session.key,
      title: p.session.title,
      n: p.turn.n,
      from: p.turn.from,
      to: p.turn.to,
      at: at ? Date.parse(at) : null,
      state: p.session.states[p.turn.n - 1] ?? null,
      ask: p.turn.ask,
      decision: p.turn.decision,
      why: [...p.why.targets, ...extra],
      via: direct ? 'direct' : 'spread',
      edge: extra.some((w) => w.startsWith('나중에 고침')) ? 'later' : null,
      staleBy: extra.some((w) => w.startsWith('나중에 바뀜')) ? { sessionId: '-', n: 0 } : null,
      excerpt: p.turn.ask
        ? {
            ask: p.turn.ask,
            answer: p.turn.decision ?? '',
            files: p.turn.targets
              .filter((t) => t.kind === 'file' && t.verb === 'write')
              .map((t) => t.key),
          }
        : null,
    };
  }
}
