// 끝까지 모드의 화면 글 (2026-12-11): 상태 · 멈춘 까닭 · 끝 조건 한 줄. 대화의 제안 카드와 프로젝트의 끝까지 칸이 함께 쓴다

export const RUN_STATUS: Record<string, string> = {
  running: '도는 중',
  waiting_human: '승인 기다림',
  passed: '끝 조건 통과',
  stopped: '멈춤',
};

export const RUN_STOP: Record<string, string> = {
  budget_hours: '시간 예산을 다 씀',
  budget_turns: '회차 예산을 다 씀',
  stall: '나아지지 않음',
  human: '관리자가 멈춤',
};

/** 끝 조건 한 줄 */
export function criterionLabel(c: {
  kind: string;
  ids?: readonly string[];
  items?: readonly string[];
  name?: string;
}): string {
  if (c.kind === 'command') return `명령 ${c.name ?? ''} 통과`;
  if (c.kind === 'review') return `검토 통과: ${(c.items ?? []).join(' / ')}`;
  if (c.kind === 'work_items')
    return c.ids?.length ? `일감 ${c.ids.length}개 끝` : '프로젝트의 일감 모두 끝';
  return c.kind;
}
