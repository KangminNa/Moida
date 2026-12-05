/**
 * 문단 차이 하나: 지금 글의 [start, end) 문단을 제안의 [afterStart, afterEnd) 문단으로.
 * 바꿈(둘 다 있음) · 더함(지금 쪽이 빔) · 뺌(제안 쪽이 빔)
 */
export type BlockHunk = {
  readonly start: number;
  readonly end: number;
  readonly afterStart: number;
  readonly afterEnd: number;
  /** 같은 차이를 알아보는 열쇠 (버린 차이를 기억하고, 누를 때 아직 그대로인지 본다) */
  readonly key: string;
};

/** 표를 만드는 칸 수의 한도 (문단 수 × 문단 수). 넘으면 앞뒤 같은 문단만 맞추고 가운데는 통째로 한 차이 */
const CELLS_MAX = 1_000_000;

// AI 제안의 문단 비교 (docs/작업장.md 14.5, W3e-1): 지금 같이 쓰는 글과 제안 글을 문단(맨 위 블록)끼리 견준다.
// 앞뒤의 같은 문단을 떼고 가운데만 가장 긴 공통 문단(LCS)으로 맞춘 뒤, 붙어 있는 뺌 · 더함을 차이 하나로 묶는다.
// 문단의 글은 부르는 쪽이 같은 방법(편집기의 md 변환)으로 만들어 넘긴다: 모양만 다른 같은 문단이 차이로 나오지 않게
export function blockDiff(current: readonly string[], proposal: readonly string[]): BlockHunk[] {
  let head = 0;
  while (head < current.length && head < proposal.length && current[head] === proposal[head])
    head++;
  let tail = 0;
  while (
    tail < current.length - head &&
    tail < proposal.length - head &&
    current[current.length - 1 - tail] === proposal[proposal.length - 1 - tail]
  )
    tail++;
  const a = current.slice(head, current.length - tail);
  const b = proposal.slice(head, proposal.length - tail);
  const pairs = matches(a, b);
  const hunks: BlockHunk[] = [];
  let i = 0;
  let j = 0;
  for (const [mi, mj] of [...pairs, [a.length, b.length] as const]) {
    if (mi > i || mj > j) {
      const start = head + i;
      const end = head + mi;
      const afterStart = head + j;
      const afterEnd = head + mj;
      const key = JSON.stringify([current.slice(start, end), proposal.slice(afterStart, afterEnd)]);
      hunks.push({ start, end, afterStart, afterEnd, key });
    }
    i = mi + 1;
    j = mj + 1;
  }
  return hunks;
}

/** 가장 긴 공통 문단의 짝 (a의 자리, b의 자리), 앞에서부터 */
function matches(a: readonly string[], b: readonly string[]): (readonly [number, number])[] {
  if (a.length === 0 || b.length === 0 || a.length * b.length > CELLS_MAX) return [];
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  const at = (i: number, j: number): number => table[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] =
        a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: (readonly [number, number])[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push([i, j]);
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return out;
}
