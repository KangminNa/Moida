import { type CardNote, PlanNotes } from './plan-notes';
import { TurnState } from './turns';

// context 계획 C5a의 카드 (docs/세션.md 10장): 빠른 모델이 "카드를 보고 고르고, 고른 것만 한 단계 내려가는" 목록 글.
//   세션 줄: 번호 | 사람(팀일 때만) | 기간 | 회차 수 | 이어진 세션 | 그 세션에서 사람이 한 말들 (한 말이 색인이다)
//   세션 줄 아래: 뽑아 둔 결론 (있을 때만, 13장)
//   회차 줄: 번호 | 때 | 판정 | 사람 말 → 마지막 답 | 만진 것
// 글자 예산 안에서 말을 고르게 뽑고, 새 말의 낱말이 나온 말(★)은 늘 넣는다. 짧은 승인("진행")은 뺀다. AI는 없다

export interface CardTurn {
  n: number;
  /** 회차가 끝난 때 (ms) */
  at: number | null;
  ask: string | null;
  decision?: string | null;
  state?: string | null;
  /** 만진 드문 대상의 이름 (회차 줄에만) */
  touched?: readonly string[];
}

export interface CardSession {
  sessionId: string;
  /** 누구의 세션인지 (팀일 때만, A1) */
  who?: string | null;
  startAt: number | null;
  endAt: number | null;
  /** 모든 회차 수 */
  count: number;
  turns: readonly CardTurn[];
  /** 이어진 세션 (목록에 있는 것만 글에 나온다) */
  links?: readonly { sessionId: string; why: string }[];
  /** 뽑아 둔 결론 (13장). 근거 회차가 turns에 있는 것만 */
  notes?: readonly CardNote[];
}

/** 카드의 번호가 가리키는 것: s3은 세션(n null), s3.12는 회차 */
export interface CardRef {
  ref: string;
  sessionId: string;
  n: number | null;
}

export interface CardText {
  text: string;
  refs: CardRef[];
}

// biome-ignore lint/complexity/noStaticOnlyClass: 서버 · 견주기가 함께 쓰는 카드 한 곳
export class PlanCards {
  /** 목록 글의 글자 예산 (★는 그 위에 더한다) */
  static readonly SESSIONS_ROOM = 30_000;
  static readonly TURNS_ROOM = 24_000;
  /** 세션 목록의 자리에 견준 결론의 자리 (그 위에 더한다) */
  static readonly NOTES_SHARE = 2 / 3;
  /** 목록에 싣는 세션 수 */
  static readonly SESSIONS = 150;
  /** 고를 수 있는 세션 · 회차 수 */
  static readonly PICK_SESSIONS = 5;
  static readonly PICK_TURNS = 10;
  private static readonly ASK = 36;
  private static readonly STAR = 80;
  private static readonly STARS = 6;
  private static readonly TURN_ASK = 120;
  private static readonly TURN_DECISION = 80;
  private static readonly LINKS = 2;
  private static readonly APPROVAL = 25;

  private static readonly CHORE = /^(커밋|푸시|머지|메인|main)/i;

  /** 고를 것이 없는 말: 짧은 승인 · 마무리 시키기 ("진행", "응 커밋해줘", "main에 머지해줘") */
  static isApproval(say: string): boolean {
    const one = say.trim();
    return (
      one.length < PlanCards.APPROVAL && (TurnState.approves(one) || PlanCards.CHORE.test(one))
    );
  }

  static sessions(
    list: readonly CardSession[],
    terms: readonly string[],
    now: number,
    room = PlanCards.SESSIONS_ROOM,
    /** 목록에 싣지 못한 옛 세션 수 */
    left = 0,
  ): CardText {
    const refs = list.map((s, i) => ({ ref: `s${i + 1}`, sessionId: s.sessionId, n: null }));
    const refOf = new Map(refs.map((r) => [r.sessionId, r.ref]));
    const weights = list.map((s) => Math.sqrt(Math.max(1, s.turns.length)));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const notes = PlanNotes.fit(
      list.map((s) => s.notes ?? []),
      terms,
      room * PlanCards.NOTES_SHARE,
    );
    const lines = list.map((s, i) => {
      const says = PlanCards.says(s.turns, terms, (room * (weights[i] ?? 1)) / total);
      const links = (s.links ?? [])
        .filter((l) => refOf.has(l.sessionId))
        .slice(0, PlanCards.LINKS)
        .map((l) => `${refOf.get(l.sessionId)}(${l.why})`);
      const ends = (notes[i] ?? []).map(PlanNotes.line).join(' / ');
      const line = [
        refOf.get(s.sessionId),
        ...(s.who ? [s.who] : []),
        PlanCards.span(s.startAt, s.endAt, now),
        `회차 ${s.count}`,
        ...(links.length ? [`이어짐 ${links.join(' ')}`] : []),
        says || '(한 말 없음)',
      ].join(' | ');
      return ends ? `${line}\n  결론: ${ends}` : line;
    });
    if (left > 0) lines.push(`(목록에 없는 옛 세션 ${left}개)`);
    return { text: lines.join('\n'), refs };
  }

  /** 회차 줄에 실을 회차: 세션마다 고르게 + 낱말이 나온 것 + 마지막 둘 (예산만큼) + 결론의 근거 회차 */
  static keep(
    list: readonly CardSession[],
    terms: readonly string[],
    room = PlanCards.TURNS_ROOM,
  ): CardSession[] {
    const width = PlanCards.TURN_ASK + PlanCards.TURN_DECISION + 40;
    const each = Math.max(4, Math.floor(room / width / Math.max(1, list.length)));
    return list.map((s) => {
      const asked = s.turns.filter((t) => t.ask);
      const keep = new Set([
        ...PlanCards.spread(asked, Math.ceil(each / 2)),
        ...asked
          .filter((t) => PlanCards.hit(t.ask ?? '', terms) !== null)
          .slice(-Math.floor(each / 2)),
        ...asked.slice(-2),
        ...asked.filter((t) => s.notes?.some((note) => note.n === t.n)),
      ]);
      return { ...s, turns: asked.filter((t) => keep.has(t)) };
    });
  }

  /** 고른 세션의 회차 줄 (keep으로 추린 것에 판정 · 만진 것을 채워 넘긴다) */
  static turns(list: readonly CardSession[], now: number): CardText {
    const refs: CardRef[] = [];
    const blocks = list.map((s, i) => {
      const rows = s.turns.map((t) => {
        const ref = `s${i + 1}.${t.n}`;
        refs.push({ ref, sessionId: s.sessionId, n: t.n });
        const answer = PlanCards.clip(t.decision ?? '', PlanCards.TURN_DECISION);
        return [
          ref,
          PlanCards.day(t.at, now),
          ...(t.state === 'resolved' ? ['해결'] : []),
          ...(t.state === 'unresolved' || t.state === 'open' ? ['안 끝남'] : []),
          `${PlanCards.clip(t.ask ?? '', PlanCards.TURN_ASK)}${answer ? ` → ${answer}` : ''}`,
          ...(t.touched?.length ? [t.touched.join(', ')] : []),
        ].join(' | ');
      });
      const notes = (s.notes ?? []).map(
        (note) => `결론: ${PlanNotes.line(note)} (s${i + 1}.${note.n})`,
      );
      return [
        `## s${i + 1} (${s.who ? `${s.who} · ` : ''}회차 ${s.count})`,
        ...notes,
        ...rows,
      ].join('\n');
    });
    return { text: blocks.join('\n'), refs };
  }

  /** 예산 안의 사람 말: 고르게 뽑은 것 + 낱말이 나온 것(★), 한 말의 차례로 */
  private static says(turns: readonly CardTurn[], terms: readonly string[], room: number): string {
    const asked = turns.filter((t) => t.ask && !PlanCards.isApproval(t.ask));
    const even = PlanCards.spread(asked, Math.max(2, Math.floor(room / (PlanCards.ASK + 3))));
    const stars = new Set(
      asked.filter((t) => PlanCards.hit(t.ask ?? '', terms) !== null).slice(-PlanCards.STARS),
    );
    const keep = new Set([...even, ...stars]);
    return asked
      .filter((t) => keep.has(t))
      .map((t) => {
        const say = (t.ask ?? '').replace(/\s+/g, ' ');
        const at = stars.has(t) ? PlanCards.hit(say, terms) : null;
        if (at === null) return PlanCards.clip(say, PlanCards.ASK);
        const from = Math.max(0, at - 30);
        return `★${from ? '…' : ''}${PlanCards.clip(say.slice(from), PlanCards.STAR)}`;
      })
      .join(' / ');
  }

  /** 처음과 끝을 넣어 n개를 고르게 */
  private static spread<T>(all: readonly T[], n: number): T[] {
    if (all.length <= n) return [...all];
    if (n < 2) return all.slice(-1);
    return Array.from(
      { length: n },
      (_, k) => all[Math.round((k * (all.length - 1)) / (n - 1))] as T,
    );
  }

  private static hit(say: string, terms: readonly string[]): number | null {
    const low = say.toLowerCase();
    for (const t of terms) {
      const at = t.length >= 2 ? low.indexOf(t.toLowerCase()) : -1;
      if (at >= 0) return at;
    }
    return null;
  }

  private static span(a: number | null, b: number | null, now: number): string {
    const from = PlanCards.day(a ?? b, now);
    const to = PlanCards.day(b ?? a, now);
    return from === to ? from : `${from}~${to}`;
  }

  /** 지금: "2026-12-22 (화) 08:50" */
  static clock(now: number): string {
    const d = new Date(now);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} (${'일월화수목금토'[d.getDay()]}) ${two(d.getHours())}:${two(d.getMinutes())}`;
  }

  /** 이 서버의 시간대로 월-일 (올해가 아니면 연도도) */
  private static day(at: number | null, now: number): string {
    if (at === null) return '날짜 모름';
    const d = new Date(at);
    const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}-${md}`;
  }

  private static clip(text: string, max: number): string {
    const one = text.replace(/\s+/g, ' ').trim();
    return one.length > max ? `${one.slice(0, max)}…` : one;
  }
}
