import type { Line } from './line';
import type { Target } from './targets';

// 활동 구간 (context 계획 C0, docs/세션.md 10장). 세션 하나가 몇 주씩 이어지기도 해서(한 파일 700MB)
// 고르기 · 요약의 단위를 세션이 아니라 구간으로 둔다. 줄 사이가 gap분을 넘게 비거나 compact 요약이 오면 끊는다.

export interface Span {
  /** 첫 · 마지막 줄의 차례 (1부터, 끝 포함) */
  from: number;
  to: number;
  startAt: string | null;
  endAt: string | null;
  /** 사람 말 수 */
  asks: number;
  /** 구간의 첫 사람 말 앞 80자 (구간의 이름. 긴 세션은 세션 제목이 첫 말 하나뿐이라) */
  ask: string | null;
  /** 구간의 대상 (같은 열쇠는 무게를 더한다), 무게 순 */
  targets: Target[];
}

export class SpanSplitter {
  constructor(private readonly gapMinutes = 15) {}

  split(lines: readonly Line[], targets: readonly Target[] = []): Span[] {
    const spans: Span[] = [];
    let open: Span | null = null;
    let lastAt: number | null = null;
    lines.forEach((line, i) => {
      const seq = i + 1;
      const at = line.at ? Date.parse(line.at) : Number.NaN;
      const gap = !Number.isNaN(at) && lastAt !== null && at - lastAt > this.gapMinutes * 60_000;
      if (!open || gap || line.role === 'summary') {
        open = {
          from: seq,
          to: seq,
          startAt: line.at,
          endAt: line.at,
          asks: 0,
          ask: null,
          targets: [],
        };
        spans.push(open);
      }
      open.to = seq;
      if (line.at) {
        open.startAt ??= line.at;
        open.endAt = line.at;
      }
      if (line.role === 'user' && line.kind === null) {
        open.asks++;
        open.ask ??= line.text.replace(/\s+/g, ' ').trim().slice(0, 80) || null;
      }
      if (!Number.isNaN(at)) lastAt = at;
    });
    SpanSplitter.attach(spans, targets);
    return spans;
  }

  /** 대상을 그 줄이 든 구간에 모은다 (줄 차례로 이분 탐색) */
  private static attach(spans: Span[], targets: readonly Target[]): void {
    const sums = spans.map(() => new Map<string, Target>());
    for (const t of targets) {
      let lo = 0;
      let hi = spans.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((spans[mid]?.from ?? 0) <= t.seq) lo = mid;
        else hi = mid - 1;
      }
      const sum = sums[lo];
      if (!sum) continue;
      const id = `${t.kind}:${t.key}`;
      const had = sum.get(id);
      if (had) had.weight += t.weight;
      else sum.set(id, { ...t });
    }
    spans.forEach((span, i) => {
      span.targets = [...(sums[i]?.values() ?? [])].sort((a, b) => b.weight - a.weight);
    });
  }
}
