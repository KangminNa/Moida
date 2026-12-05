/** 댓글의 자리: 그림 · 시안 위의 점(0~1 비율) 이거나 글에서 고른 글자 */
export type Anchor = { readonly x: number; readonly y: number } | { readonly quote: string };

/** 인용 길이 (docs/작업장.md 13.5) */
export const QUOTE_MAX = 300;

const unit = (n: unknown): n is number => typeof n === 'number' && n >= 0 && n <= 1;

// 댓글 자리 (W2b): 서버는 anchor를 객체로만 받아 두므로(1000자) 모양은 화면이 정하고 읽을 때 다시 본다.
// 모르는 모양(W1의 { p } 등)은 자리 없는 댓글로 보인다
export function anchorOf(raw: unknown): Anchor | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  if (unit(a.x) && unit(a.y)) return { x: a.x, y: a.y };
  if (typeof a.quote === 'string' && a.quote.trim()) return { quote: a.quote.slice(0, QUOTE_MAX) };
  return null;
}

/** 누른 자리 → 점 (상자 안의 비율, 소수 넷째 자리까지) */
export function pointIn(
  box: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): Anchor | null {
  if (box.width <= 0 || box.height <= 0) return null;
  const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10_000) / 10_000;
  return { x: round((clientX - box.left) / box.width), y: round((clientY - box.top) / box.height) };
}

/** 고른 글자 → 인용 (앞뒤 빈칸을 빼고 한 줄로, 300자까지). 비었으면 null */
export function quoteOf(selected: string): Anchor | null {
  const text = selected.replace(/\s+/g, ' ').trim();
  return text ? { quote: text.slice(0, QUOTE_MAX) } : null;
}
