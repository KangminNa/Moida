import type { Line } from './line';
import type { Target, TargetKind, TargetVerb } from './targets';

// 회차 (context 계획 C1, docs/세션.md 10장). 세션의 색인은 사람 질문이다: 사람 말 하나에서 다음 사람 말 앞까지가 회차 하나.
// 시간 기준은 없다. 회차에는 사실(질문 · 결정 · 대상 · 동사 · 실패)만 담고, 해결됐는지는 읽을 때 TurnState가 판단한다.

export interface TurnTarget {
  kind: TargetKind;
  key: string;
  verb: TargetVerb;
  /** 무게의 합 (쓰기 3, 읽기 · 말 1 …) */
  weight: number;
  /** 몇 줄에 나왔나 */
  hits: number;
  /** 그 가운데 실패한 도구 줄 수 */
  failed: number;
  /** 처음 나온 줄의 차례 */
  firstSeq: number;
}

export interface Turn {
  /** 회차 번호 (1부터) */
  n: number;
  /** 첫 · 마지막 줄의 차례 (1부터, 끝 포함) */
  from: number;
  to: number;
  startAt: string | null;
  endAt: string | null;
  /** 사람 말 (300자). 첫 사람 말 앞의 줄만 있는 1회차는 null */
  ask: string | null;
  /** 회차의 마지막 AI 말 (200자) */
  decision: string | null;
  /** 실패 · 막힘 신호 수 */
  errors: number;
  /** 마지막 도구 줄이 실패했나 */
  endedFailed: boolean;
  /** 사람이 멈췄나 */
  interrupted: boolean;
  targets: TurnTarget[];
}

const ASK_MAX = 300;
const DECISION_MAX = 200;

export class TurnSplitter {
  /** 사람 질문인 줄: 사람 말이고 틀 글(`<…`)로 시작하지 않는다 */
  static isAsk(line: Pick<Line, 'role' | 'kind' | 'text'>): boolean {
    if (line.role !== 'user' || line.kind !== null) return false;
    const text = line.text.trim();
    return text.length > 0 && !text.startsWith('<');
  }

  /**
   * 열린 마지막 회차(open)에 새 줄을 이어 먹인다. 돌려주는 것은 이번에 바뀌거나 새로 생긴 회차들이고,
   * open이 있었으면 그 회차가 맨 앞이다 (마지막 것이 다음 open). first는 lines[0]의 차례
   */
  static continue(
    open: Turn | null,
    lines: readonly Line[],
    targets: readonly Target[],
    first: number,
  ): Turn[] {
    const out: Turn[] = [];
    let cur: Turn | null = open ? TurnSplitter.copy(open) : null;
    if (cur) out.push(cur);
    let ti = 0;
    lines.forEach((line, i) => {
      const seq = first + i;
      if (TurnSplitter.isAsk(line) && (!cur || cur.ask !== null)) {
        cur = TurnSplitter.blank((cur?.n ?? 0) + 1, seq, line.at);
        out.push(cur);
      }
      if (!cur) {
        cur = TurnSplitter.blank(1, seq, line.at);
        out.push(cur);
      }
      TurnSplitter.feed(cur, line, seq);
      for (; ti < targets.length && (targets[ti]?.seq ?? 0) <= seq; ti++) {
        const t = targets[ti];
        if (t && t.seq === seq) TurnSplitter.add(cur, t);
      }
    });
    return out;
  }

  private static feed(turn: Turn, line: Line, seq: number): void {
    turn.to = seq;
    if (line.at) {
      turn.startAt ??= line.at;
      turn.endAt = line.at;
    }
    if (TurnSplitter.isAsk(line) && turn.ask === null)
      turn.ask = TurnSplitter.clip(line.text, ASK_MAX);
    if (line.role === 'assistant') turn.decision = TurnSplitter.clip(line.text, DECISION_MAX);
    if (line.role === 'tool') turn.endedFailed = false;
    if (line.role === 'signal' && (line.kind === 'tool_error' || line.kind === 'denied')) {
      turn.errors++;
      turn.endedFailed = true;
    }
    if (line.role === 'signal' && line.kind === 'interrupted') turn.interrupted = true;
  }

  private static add(turn: Turn, t: Target): void {
    const had = turn.targets.find((x) => x.kind === t.kind && x.key === t.key && x.verb === t.verb);
    if (had) {
      had.weight += t.weight;
      had.hits++;
      if (t.failed) had.failed++;
      return;
    }
    turn.targets.push({
      kind: t.kind,
      key: t.key,
      verb: t.verb,
      weight: t.weight,
      hits: 1,
      failed: t.failed ? 1 : 0,
      firstSeq: t.seq,
    });
  }

  private static blank(n: number, seq: number, at: string | null): Turn {
    return {
      n,
      from: seq,
      to: seq,
      startAt: at,
      endAt: at,
      ask: null,
      decision: null,
      errors: 0,
      endedFailed: false,
      interrupted: false,
      targets: [],
    };
  }

  private static copy(turn: Turn): Turn {
    return { ...turn, targets: turn.targets.map((t) => ({ ...t })) };
  }

  static clip(text: string, max: number): string | null {
    const one = text.replace(/\s+/g, ' ').trim();
    if (!one) return null;
    return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
  }
}

/** 회차의 판정: 해결 · 미해결 · 이어감 · 넘어감(해결 추정, 일의 경계) · 미정(마지막 회차) */
export type TurnStateKind = 'resolved' | 'unresolved' | 'continued' | 'moved' | 'open';

export interface TurnStateView {
  state: TurnStateKind;
  /** 판정의 까닭 (화면 · 도구에 그대로) */
  why: string;
  /** 다음 회차와의 겹침 (0 ~ 1) */
  overlap: number | null;
}

type StateTurn = Pick<Turn, 'ask' | 'endedFailed' | 'interrupted'> & {
  targets: readonly Pick<TurnTarget, 'kind' | 'key'>[];
};

const APPROVE =
  /^(진행|응|ㅇㅇ|네|예|좋아|좋네|좋습니다|좋아요|ok|오케이|넣어|이대로|추천대로|고마워|감사|맞아|그래|ㄱㄱ|go\b|yes\b|lgtm)/i;
const FIX =
  /(아니|다시|안\s?돼|안\s?되|안\s?나와|왜\s|여전히|그대로네|오류|에러|틀렸|잘못|못\s?하|이상해)/;

// 다음 질문으로 앞 회차의 답을 판정한다 (검색의 "다음 질의로 만족 보기", docs/세션.md 10장).
// 거리는 낱말이 아니라 행동(만진 대상)으로 잰다. 둘 다 대상이 없으면 질문 낱말로. 상수는 여기에만 있다:
// 표에는 사실만 있어 바꿔도 다시 파싱하지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 서버 · CLI가 함께 쓰는 판정 한 곳
export class TurnState {
  static readonly NEAR = 0.2;

  /** 승인하는 말로 시작하는지 ("진행", "응 …") */
  static approves(say: string): boolean {
    return APPROVE.test(say);
  }

  static of(turn: StateTurn, next: StateTurn | null): TurnStateView {
    if (!next) return { state: 'open', why: '마지막 회차', overlap: null };
    const overlap = TurnState.overlap(turn, next);
    const near = overlap >= TurnState.NEAR;
    const say = (next.ask ?? '').trim();
    if (TurnState.approves(say)) return { state: 'resolved', why: '다음 말이 승인', overlap };
    if (near && FIX.test(say.slice(0, 60)))
      return { state: 'unresolved', why: '다음 말이 고침', overlap };
    if (near && turn.interrupted) return { state: 'unresolved', why: '멈추고 다시', overlap };
    if (near && turn.endedFailed) return { state: 'unresolved', why: '실패 뒤 같은 대상', overlap };
    if (near) return { state: 'continued', why: '같은 대상을 이어감', overlap };
    if (turn.endedFailed) return { state: 'unresolved', why: '실패로 끝나고 다른 일로', overlap };
    return { state: 'moved', why: '다른 일로 넘어감', overlap };
  }

  /** 겹침 = |A ∩ B| / min(|A|, |B|). 명령은 뺀다 */
  static overlap(a: StateTurn, b: StateTurn): number {
    const keysA = TurnState.keys(a);
    const keysB = TurnState.keys(b);
    if (keysA.size === 0 || keysB.size === 0) {
      const wa = TurnState.words(a.ask);
      const wb = TurnState.words(b.ask);
      return TurnState.ratio(wa, wb);
    }
    return TurnState.ratio(keysA, keysB);
  }

  private static keys(t: StateTurn): Set<string> {
    return new Set(t.targets.filter((x) => x.kind !== 'command').map((x) => `${x.kind}:${x.key}`));
  }

  private static words(text: string | null): Set<string> {
    return new Set(
      (text ?? '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}._/-]+/u)
        .filter((w) => w.length >= 2),
    );
  }

  private static ratio(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
    const small = Math.min(a.size, b.size);
    if (small === 0) return 0;
    let same = 0;
    for (const x of a) if (b.has(x)) same++;
    return same / small;
  }
}
