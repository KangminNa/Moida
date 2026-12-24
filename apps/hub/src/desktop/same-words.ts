// 친 글과 화면에 뜬 글이 같은가 (V5a, docs/허브.md 5z-1장). 모델에게 맡기지 않고 앱이 견준다.
// 띄어쓰기 · 줄바꿈은 보지 않고, 긴 글은 메신저가 접어 보이므로 앞부분만 같아도 된다

/** 이만큼은 보여야 앞부분만으로 같다고 본다 (글자) */
const HEAD = 60;
/** 잘못 읽은 글자를 봐주는 몫 */
const SLIP = 0.1;
const LONG = 1000;

export function sameWords(typed: string, shown: string): boolean {
  const a = plain(typed);
  const b = plain(shown);
  if (!a || !b) return false;
  const whole = b.length >= a.length * (1 - SLIP);
  if (b.length > a.length * (1 + SLIP) || (!whole && b.length < HEAD)) return false;
  const head = whole ? a : a.slice(0, b.length);
  return distance(head, b) <= Math.floor(head.length * SLIP);
}

function plain(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, '').slice(0, LONG);
}

/** 한 글을 다른 글로 바꾸는 데 고칠 글자 수 */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(
        Math.min(
          (row[j] ?? 0) + 1,
          (next[j - 1] ?? 0) + 1,
          (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    row = next;
  }
  return row.at(-1) ?? 0;
}
