// 같이 쓰기 길의 주소 (docs/작업장.md 13.4). 운영은 같은 주소의 /api/collab (Caddy가 /api/*를 서버로 넘긴다).
// 개발의 next dev는 웹소켓을 넘기지 않을 수 있어 NEXT_PUBLIC_COLLAB_URL로 서버(:4000)를 바로 가리킨다
export function collabUrl(): string {
  const fixed = process.env.NEXT_PUBLIC_COLLAB_URL;
  if (fixed) return fixed;
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/api/collab`;
}

/** 커서 색의 수 (globals.css의 --caret-1 … --caret-6) */
const CARET_COLORS = 6;

/** 커서 색의 칸 (1~6): 이름으로 늘 같은 칸. 색은 CSS의 caret-<칸> 클래스가 정한다 */
export function caretSlot(name: string): number {
  let sum = 0;
  for (const ch of name) sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return (sum % CARET_COLORS) + 1;
}

/** 다른 사람의 커서 (CollaborationCaret의 render): 색은 칸의 클래스로 (테마 토큰을 따르게) */
export function renderCaret(user: Record<string, unknown>): HTMLElement {
  const slot =
    typeof user.slot === 'number' && user.slot >= 1 && user.slot <= CARET_COLORS ? user.slot : 1;
  const cursor = document.createElement('span');
  cursor.className = `collaboration-carets__caret caret-${slot}`;
  const label = document.createElement('div');
  label.className = 'collaboration-carets__label';
  label.textContent = typeof user.name === 'string' ? user.name : '';
  cursor.append(label);
  return cursor;
}
