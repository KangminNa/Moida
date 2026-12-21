// context 계획의 ⑤ 묶기 (C3b, docs/세션.md 10장). 서버의 session_plan과 C0 조사(plan-survey)가 같은 식을 쓴다.
// 고른 회차를 칸(지금 잇는 것 · 정한 것 · 비슷한 것 · 참고)으로 나누고, 일 종류의 글자 예산 안에서
// 칸마다 몫을 주어 위에서부터 원문 발췌 → 요약 → 카드 한 줄 가운데 들어가는 가장 큰 단계로 채운다. 남은 몫은 아래 칸으로 넘긴다.

export type PackSection = 'now' | 'decided' | 'similar' | 'ref';
export type PackLevel = 'raw' | 'summary' | 'card';
export type PackFor = 'chat' | 'code' | 'browser';

/** 회차 원문에서 뽑은 것 (줄에서 그대로, 비밀값은 이미 지운 글) */
export interface PackExcerpt {
  /** 사람 말 전체 */
  ask: string;
  /** 회차의 마지막 답 */
  answer: string;
  /** 바꾼 파일 */
  files: string[];
}

/** 묶을 회차 하나 (점수가 높은 차례로 넘긴다) */
export interface PackPick {
  sessionId: string;
  title: string | null;
  n: number;
  from: number;
  to: number;
  /** 회차가 끝난 때 (ms) */
  at: number | null;
  state: string | null;
  ask: string | null;
  decision: string | null;
  why: readonly string[];
  via: 'direct' | 'spread';
  /** 퍼짐을 준 관계 (C3a의 link.kind) */
  edge: string | null;
  staleBy: { sessionId: string; n: number } | null;
  excerpt: PackExcerpt | null;
}

/** 넣은 회차: 넘긴 차례의 번호 · 칸 · 단계 */
export interface Placed {
  index: number;
  section: PackSection;
  level: PackLevel;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 서버 · CLI가 함께 쓰는 묶기 한 곳
export class PlanPack {
  static readonly BUDGET: Readonly<Record<PackFor, number>> = {
    chat: 3000,
    code: 5000,
    browser: 2000,
  };
  static readonly MIN = 500;
  static readonly MAX = 8000;
  static readonly ORDER: readonly PackSection[] = ['now', 'decided', 'similar', 'ref'];
  static readonly SHARE: Readonly<Record<PackSection, number>> = {
    now: 0.4,
    decided: 0.25,
    similar: 0.2,
    ref: 0.15,
  };
  static readonly HEAD: Readonly<Record<PackSection, string>> = {
    now: '## 지금 잇는 것',
    decided: '## 정한 것',
    similar: '## 비슷한 것',
    ref: '## 참고',
  };
  /** 원문 발췌는 몇 회차까지, 한 칸의 글자 */
  static readonly RAW_MAX = 4;
  private static readonly RAW_CUT = 300;
  private static readonly CUT = 160;
  private static readonly FILES = 5;
  private static readonly OPEN = new Set(['open', 'unresolved', 'continued']);

  /** 칸: 나중에 바뀐 것은 참고, 안 끝났거나 나중에 고친 회차는 지금, 해결 + 결론은 정한 것, 관계로 닿은 것은 비슷한 것 */
  static sectionOf(p: PackPick): PackSection {
    if (p.staleBy) return 'ref';
    if (PlanPack.OPEN.has(p.state ?? 'open') || p.edge === 'later') return 'now';
    if (p.state === 'resolved' && p.decision) return 'decided';
    return p.via === 'spread' ? 'similar' : 'ref';
  }

  /** 예산 안의 묶음 글과 넣은 회차. 고른 것이 없으면 빈 글. 몫은 기본 또는 배운 몫(C3c, PlanLearn.shares) */
  static pack(
    picks: readonly PackPick[],
    budget: number,
    shares: Readonly<Record<PackSection, number>> = PlanPack.SHARE,
  ): { text: string; placed: Placed[] } {
    const groups = new Map<PackSection, number[]>(PlanPack.ORDER.map((s) => [s, []]));
    for (const [i, p] of picks.entries()) groups.get(PlanPack.sectionOf(p))?.push(i);
    const parts: string[] = [];
    const placed: Placed[] = [];
    let carry = 0;
    let raws = 0;
    for (const section of PlanPack.ORDER) {
      let room = carry + shares[section] * budget;
      const blocks: string[] = [];
      for (const index of groups.get(section) ?? []) {
        const p = picks[index] as PackPick;
        const head = blocks.length === 0 ? PlanPack.HEAD[section].length + 1 : 0;
        for (const level of PlanPack.levelsOf(p, raws)) {
          const block = PlanPack.block(p, level);
          if (head + block.length + 1 > room) continue;
          blocks.push(block);
          placed.push({ index, section, level });
          room -= head + block.length + 1;
          if (level === 'raw') raws++;
          break;
        }
      }
      if (blocks.length > 0) parts.push([PlanPack.HEAD[section], ...blocks].join('\n'));
      carry = Math.max(0, room);
    }
    return { text: parts.join('\n'), placed };
  }

  /** 예산: 넘긴 값(500~8000) 또는 일 종류의 기본 */
  static budgetOf(kind: PackFor, given: number | null = null): number {
    if (given === null) return PlanPack.BUDGET[kind];
    return Math.min(PlanPack.MAX, Math.max(PlanPack.MIN, Math.round(given)));
  }

  /** 해 볼 단계: 나중에 바뀐 것은 카드만 */
  private static levelsOf(p: PackPick, raws: number): PackLevel[] {
    if (p.staleBy) return ['card'];
    return p.excerpt && raws < PlanPack.RAW_MAX ? ['raw', 'summary', 'card'] : ['summary', 'card'];
  }

  private static block(p: PackPick, level: PackLevel): string {
    const day = p.at === null ? '날짜 모름' : new Date(p.at).toISOString().slice(0, 10);
    const card = `- ${PlanPack.cut(p.title, PlanPack.CUT) || '제목 없음'} · 회차 ${p.n} (${day}, ${p.state ?? 'open'}) session_id=${p.sessionId} from=${p.from} to=${p.to}`;
    if (level === 'card') {
      return p.staleBy
        ? `${card} · 나중에 바뀜 → session_id=${p.staleBy.sessionId} 회차 ${p.staleBy.n}`
        : card;
    }
    const why = `  까닭: ${p.why.join(', ')}`;
    if (level === 'raw' && p.excerpt) {
      const e = p.excerpt;
      return [
        card,
        `  물음(원문): ${PlanPack.cut(e.ask, PlanPack.RAW_CUT)}`,
        e.answer ? `  마지막 답: ${PlanPack.cut(e.answer, PlanPack.RAW_CUT)}` : null,
        e.files.length ? `  바꾼 파일: ${e.files.slice(0, PlanPack.FILES).join(', ')}` : null,
        why,
      ]
        .filter(Boolean)
        .join('\n');
    }
    return [
      card,
      p.ask ? `  물음: ${PlanPack.cut(p.ask, PlanPack.CUT)}` : null,
      p.decision ? `  결론: ${PlanPack.cut(p.decision, PlanPack.CUT)}` : null,
      why,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private static cut(s: string | null, max: number): string {
    const one = (s ?? '').replace(/\s+/g, ' ').trim();
    return one.length > max ? `${one.slice(0, max)}…` : one;
  }
}
