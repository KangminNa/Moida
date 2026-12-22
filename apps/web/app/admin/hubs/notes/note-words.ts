import type { AppNote } from '../../../_hub/types';

const OS_LABEL = { windows: 'Windows', macos: 'macOS', linux: 'Linux' } as const;

/** 앱 이름이나 사이트 */
export function noteName(note: AppNote): string {
  return note.site ?? note.app ?? '';
}

/** 어디의 사용법인가: 사이트는 어느 컴퓨터에서나 하나 */
export function notePlace(note: AppNote): string {
  return note.os === null ? '사이트' : OS_LABEL[note.os as keyof typeof OS_LABEL];
}

/** 줄의 표시. 고정한 버전은 자꾸 실패해도 계속 쓴다 */
export function noteMarks(note: AppNote): { text: string; strong: boolean }[] {
  const marks: { text: string; strong: boolean }[] = [];
  if (note.disabled) marks.push({ text: '끔', strong: false });
  else if (note.shaky)
    marks.push({ text: note.live ? '자꾸 실패' : '실패가 쌓여 쉬는 중', strong: true });
  if (note.pinned) marks.push({ text: `v${note.revision} 고정`, strong: false });
  if (note.newer > 0) marks.push({ text: `새 버전 ${note.newer}`, strong: false });
  return marks;
}

/** 해낸 일의 평균: "화면 4.2번 · 38초 (3건 평균)" */
export function noteEffect(effect: AppNote['withNote']): string {
  if (!effect) return '아직 없음';
  const turns = Math.round(effect.turns * 10) / 10;
  return `화면 ${turns}번 · ${Math.round(effect.ms / 1000)}초 (${effect.runs}건 평균)`;
}

/** 입력 칸의 글 → 줄. 빈 줄은 뺀다 */
export function noteLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}
