/** 줄 하나의 비교 결과: 같음 · 새 버전에 더함 · 옛 버전에서 뺌 */
export type DiffLine = { readonly kind: 'same' | 'add' | 'del'; readonly text: string };

/** 표를 만드는 칸 수의 한도 (줄 수 × 줄 수). 넘으면 앞뒤 같은 줄만 맞추고 가운데는 통째로 뺌 · 더함 */
const CELLS_MAX = 4_000_000;

// 글 버전 둘의 줄 단위 차이 (docs/작업장.md 13.5, W2b). 앞뒤의 같은 줄을 먼저 떼고 가운데만 가장 긴 공통 줄(LCS)로 맞춘다.
// 라이브러리 없이 쓴다: 글 하나는 길어야 수천 줄이라 표 하나로 충분하다
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const same = (text: string): DiffLine => ({ kind: 'same', text });
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  return [
    ...a.slice(0, head).map(same),
    ...middle(midA, midB),
    ...a.slice(a.length - tail).map(same),
  ];
}

/** 가운데: 공통 줄 표를 뒤에서부터 채우고 앞에서부터 따라간다 */
function middle(a: readonly string[], b: readonly string[]): DiffLine[] {
  const del = (text: string): DiffLine => ({ kind: 'del', text });
  const add = (text: string): DiffLine => ({ kind: 'add', text });
  if ((a.length + 1) * (b.length + 1) > CELLS_MAX) return [...a.map(del), ...b.map(add)];
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  /** i줄 · j줄부터 끝까지의 공통 줄 수 (표 밖은 0) */
  const lcs = (i: number, j: number): number => table[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] =
        a[i] === b[j] ? lcs(i + 1, j + 1) + 1 : Math.max(lcs(i + 1, j), lcs(i, j + 1));
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    if (left !== undefined && left === right) {
      out.push({ kind: 'same', text: left });
      i++;
      j++;
    } else if (left !== undefined && (right === undefined || lcs(i + 1, j) >= lcs(i, j + 1))) {
      out.push(del(left));
      i++;
    } else {
      out.push(add(right ?? ''));
      j++;
    }
  }
  return out;
}

/** 더한 줄 · 뺀 줄 수 */
export function diffCount(lines: readonly DiffLine[]): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const line of lines) {
    if (line.kind === 'add') add++;
    else if (line.kind === 'del') del++;
  }
  return { add, del };
}
