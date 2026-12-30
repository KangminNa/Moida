// context 계획의 ⑤ 묶기 (C3b, docs/세션.md 10장). 서버의 session_plan과 C0 조사(plan-survey)가 같은 식을 쓴다.
// 고른 회차를 칸(지금 잇는 것 · 정한 것 · 비슷한 것 · 참고)으로 나누고, 일 종류의 글자 예산 안에서
// 칸마다 몫을 주어 위에서부터 원문 발췌 → 요약 → 카드 한 줄 가운데 들어가는 가장 큰 단계로 채운다. 남은 몫은 아래 칸으로 넘긴다 (pack).
// 빠른 모델이 고른 회차는 모두 볼 것이라, 몫 없이 모두 한 줄씩 넣고 중요한 것부터 한 단계씩 올린다 (fill, C4b).

import { type PackNote, PlanNotes } from './plan-notes';

export type PackSection = 'now' | 'decided' | 'similar' | 'ref';
/** full(C4b): 원문 발췌의 마지막 답을 길게 */
export type PackLevel = 'full' | 'raw' | 'summary' | 'card';
export type PackFor = 'chat' | 'code' | 'browser';

/** 빠른 모델이 회차에 주는 칸 (C5a): 이어서 할 것 · 정한 것 · 참고 */
export type ChooseRole = 'now' | 'decided' | 'ref';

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
  /** 누구의 세션인지 (팀일 때만, A1) */
  who?: string | null;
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
  /** 질문과 바로 맞음 · 관계로만 닿음(C3a) · 사람이 넣음(C4a: 입력의 @ · 칩의 늘 넣기) · 빠른 모델이 고름(C5a) */
  via: 'direct' | 'spread' | 'pin' | 'choose';
  /** 빠른 모델이 정한 칸 (C5a, via choose일 때) */
  role?: ChooseRole | null;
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
    chat: 4000,
    code: 5000,
    browser: 2000,
  };
  /** 관리자가 고를 수 있는 예산 (C4b). 첫 값이 기본 */
  static readonly STEPS: Readonly<Record<PackFor, readonly number[]>> = {
    chat: [PlanPack.BUDGET.chat, 5000, 6000],
    code: [PlanPack.BUDGET.code, 6500, 8000],
    browser: [PlanPack.BUDGET.browser, 3000, 4000],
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
  /** 사람이 넣은 회차는 몇 개까지, 예산의 몇 할까지 먼저 떼는지 (C4a) */
  static readonly PINS = 3;
  static readonly PIN_SHARE = 0.5;
  /** 원문 발췌는 몇 회차까지, 한 칸의 글자 */
  static readonly RAW_MAX = 4;
  private static readonly RAW_CUT = 300;
  /** 긴 답(full)의 글자 (C4b) */
  static readonly FULL_CUT = 1200;
  private static readonly RISE: readonly PackLevel[] = ['card', 'summary', 'raw', 'full'];
  private static readonly CUT = 160;
  private static readonly FILES = 5;
  private static readonly OPEN = new Set(['open', 'unresolved', 'continued']);

  /** 칸: 사람이 넣은 것은 지금, 빠른 모델이 고른 것은 그 칸(C5a), 나중에 바뀐 것은 참고, 안 끝났거나 나중에 고친 회차는 지금, 해결 + 결론은 정한 것, 관계로 닿은 것은 비슷한 것 */
  static sectionOf(p: PackPick): PackSection {
    if (p.via === 'pin') return 'now';
    if (p.via === 'choose') return p.role ?? 'ref';
    if (p.staleBy) return 'ref';
    if (PlanPack.OPEN.has(p.state ?? 'open') || p.edge === 'later') return 'now';
    if (p.state === 'resolved' && p.decision) return 'decided';
    return p.via === 'spread' ? 'similar' : 'ref';
  }

  /**
   * 점수로 고른 회차의 묶음: 예산 안의 묶음 글과 넣은 회차. 고른 것이 없으면 빈 글. 몫은 기본 또는 배운 몫(C3c, PlanLearn.shares).
   * 사람이 넣은 회차(via pin, C4a)는 먼저 지금 칸 맨 위에 적어도 요약으로 넣고(예산의 절반까지는 원문도), 남은 예산을 칸에 나눈다
   */
  static pack(
    picks: readonly PackPick[],
    budget: number,
    shares: Readonly<Record<PackSection, number>> = PlanPack.SHARE,
  ): { text: string; placed: Placed[] } {
    const groups = new Map<PackSection, number[]>(PlanPack.ORDER.map((s) => [s, []]));
    const pins: number[] = [];
    for (const [i, p] of picks.entries()) {
      if (p.via === 'pin' && pins.length < PlanPack.PINS) pins.push(i);
      else groups.get(PlanPack.sectionOf(p))?.push(i);
    }
    const blocksOf = new Map<PackSection, string[]>(PlanPack.ORDER.map((s) => [s, []]));
    const placed: Placed[] = [];
    let raws = 0;
    let used = pins.length > 0 ? PlanPack.HEAD.now.length + 1 : 0;
    for (const index of pins) {
      const p = picks[index] as PackPick;
      const levels = PlanPack.levelsOf(p, raws).filter((l) => l !== 'card');
      let block = PlanPack.block(p, 'summary');
      let level: PackLevel = 'summary';
      for (const l of levels) {
        const b = PlanPack.block(p, l);
        if (used + b.length + 1 <= budget * PlanPack.PIN_SHARE) {
          block = b;
          level = l;
          break;
        }
      }
      blocksOf.get('now')?.push(block);
      placed.push({ index, section: 'now', level });
      used += block.length + 1;
      if (level === 'raw') raws++;
    }
    const rest = Math.max(0, budget - used);
    let carry = 0;
    for (const section of PlanPack.ORDER) {
      let room = carry + shares[section] * rest;
      const blocks = blocksOf.get(section) as string[];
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
      carry = Math.max(0, room);
    }
    return { text: PlanPack.join(blocksOf), placed };
  }

  /**
   * 빠른 모델이 고른 회차의 묶음 (C4b): 모두 한 줄씩 넣고, 남은 예산으로 사람이 넣은 것 → 지금 → 정한 것 → 참고 차례로
   * 요약 → 원문 발췌 → 긴 답까지 한 단계씩 올린다. 사람이 넣은 것은 예산이 작아도 적어도 요약이다
   */
  static fill(
    all: readonly PackPick[],
    total: number,
    notes: readonly PackNote[] = [],
  ): { text: string; placed: Placed[] } {
    // 뽑아 둔 결론(13장)은 예산의 절반 아래에서 맨 앞에, 나머지는 원래 대화
    const ends = all.length ? PlanNotes.block(notes, all, total * PlanNotes.SHARE) : '';
    const budget = total - (ends ? ends.length + 1 : 0);
    // 바뀐 자리를 적느라 고른 회차가 빠지면 안 된다: 한 줄씩도 다 들어가지 않으면 적지 않는다 (A1)
    const least = all.reduce((sum, p) => sum + PlanPack.block(p, 'card').length + 1, 0);
    const titles = PlanPack.ORDER.reduce((sum, s) => sum + PlanPack.HEAD[s].length + 1, 0);
    const picks = least + titles <= budget ? all : all.map((p) => ({ ...p, staleBy: null }));
    const rank = (p: PackPick) =>
      p.via === 'pin' ? -1 : PlanPack.ORDER.indexOf(PlanPack.sectionOf(p));
    const order = picks
      .map((p, index) => ({ p, index, section: PlanPack.sectionOf(p) }))
      .sort((a, b) => rank(a.p) - rank(b.p) || a.index - b.index);
    const got = new Map<number, { level: PackLevel; block: string }>();
    const heads = new Set<PackSection>();
    let used = 0;
    for (const { p, index, section } of order) {
      const level: PackLevel = p.via === 'pin' ? 'summary' : 'card';
      const block = PlanPack.block(p, level);
      const head = heads.has(section) ? 0 : PlanPack.HEAD[section].length + 1;
      if (p.via !== 'pin' && used + head + block.length + 1 > budget) continue;
      heads.add(section);
      got.set(index, { level, block });
      used += head + block.length + 1;
    }
    for (const [i, level] of PlanPack.RISE.entries()) {
      for (const { p, index } of order) {
        const now = got.get(index);
        if (!now || now.level !== PlanPack.RISE[i - 1]) continue;
        if ((p.staleBy && p.via !== 'choose') || (level !== 'summary' && !p.excerpt)) continue;
        const block = PlanPack.block(p, level);
        if (used + block.length - now.block.length > budget) continue;
        used += block.length - now.block.length;
        got.set(index, { level, block });
      }
    }
    const blocksOf = new Map<PackSection, string[]>(PlanPack.ORDER.map((s) => [s, []]));
    const placed: Placed[] = [];
    for (const { index, section } of order) {
      const g = got.get(index);
      if (!g) continue;
      blocksOf.get(section)?.push(g.block);
      placed.push({ index, section, level: g.level });
    }
    return { text: [ends, PlanPack.join(blocksOf)].filter(Boolean).join('\n'), placed };
  }

  /** 칸 차례로 머리와 함께 */
  private static join(blocksOf: ReadonlyMap<PackSection, readonly string[]>): string {
    return PlanPack.ORDER.flatMap((section) => {
      const blocks = blocksOf.get(section) ?? [];
      return blocks.length > 0 ? [[PlanPack.HEAD[section], ...blocks].join('\n')] : [];
    }).join('\n');
  }

  /** 해 볼 단계: 나중에 바뀐 것은 카드만 */
  private static levelsOf(p: PackPick, raws: number): PackLevel[] {
    if (p.staleBy) return ['card'];
    return p.excerpt && raws < PlanPack.RAW_MAX ? ['raw', 'summary', 'card'] : ['summary', 'card'];
  }

  private static block(p: PackPick, level: PackLevel): string {
    const day = p.at === null ? '날짜 모름' : new Date(p.at).toISOString().slice(0, 10);
    const card = `- ${PlanPack.cut(p.title, PlanPack.CUT) || '제목 없음'}${p.who ? ` · ${p.who}` : ''} · 회차 ${p.n} (${day}, ${p.state ?? 'open'}) session_id=${p.sessionId} from=${p.from} to=${p.to}${PlanPack.later(p, level)}`;
    if (level === 'card') return card;
    const why = `  까닭: ${p.why.join(', ')}`;
    if ((level === 'raw' || level === 'full') && p.excerpt) {
      const e = p.excerpt;
      return [
        card,
        `  물음(원문): ${PlanPack.cut(e.ask, PlanPack.RAW_CUT)}`,
        e.answer
          ? `  마지막 답: ${PlanPack.cut(e.answer, level === 'full' ? PlanPack.FULL_CUT : PlanPack.RAW_CUT)}`
          : null,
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

  /** 나중에 바뀐 회차의 자리. 고른 회차(via choose, A1)는 원문을 보일 때도 붙인다 */
  private static later(p: PackPick, level: PackLevel): string {
    if (!p.staleBy || (level !== 'card' && p.via !== 'choose')) return '';
    const at =
      p.staleBy.sessionId === p.sessionId ? '같은 세션' : `session_id=${p.staleBy.sessionId}`;
    return ` · 나중에 바뀜 → ${at} 회차 ${p.staleBy.n}`;
  }

  private static cut(s: string | null, max: number): string {
    const one = (s ?? '').replace(/\s+/g, ' ').trim();
    return one.length > max ? `${one.slice(0, max)}…` : one;
  }
}
