// 같이 하기 (browser.site.help, 2026-11-30): 러너가 적는 요청 메모 "같이 하기: 까닭 · 물음: 물을 것"에서 까닭 · 물음을 읽는다
// (apps/runner browse-help.ts와 같은 모양). 기다리는 동안만 요청 메모다: 정한 뒤에는 결정의 말로 바뀐다
const NOTE = /^같이 하기: (.+?)(?: · 물음: (.+))?$/s;

export function helpOf(note: string | null): { reason: string; ask: string | null } | null {
  const m = NOTE.exec(note ?? '');
  return m ? { reason: m[1] ?? '', ask: m[2] ?? null } : null;
}

/** "이어서 하기"에 보낼 말: 적은 말, 비었으면 기본 말 (수정 요청에는 말이 꼭 있어야 한다) */
export function continueNote(said: string, fallback: string): string {
  return said.trim() || fallback;
}
