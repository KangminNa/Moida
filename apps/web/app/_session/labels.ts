// 세션 값 → 화면 문구 (S1f)

/** 세션을 남긴 도구 (서버 SESSION_TOOL · 출처 moda) */
export const SESSION_TOOL: Record<string, string> = {
  claude_code: 'Claude Code',
  codex: 'Codex',
};

/** 화면의 도구 칩: 기기의 두 도구와 Moda가 남긴 세션 */
export const SESSION_FILTERS: readonly {
  key: string;
  name: string;
  filter: Record<string, string>;
}[] = [
  { key: 'claude_code', name: 'Claude Code', filter: { tool: 'claude_code' } },
  { key: 'codex', name: 'Codex', filter: { tool: 'codex' } },
  { key: 'moda', name: 'Moda', filter: { origin: 'moda' } },
  { key: 'hub', name: '허브', filter: { origin: 'hub' } },
];

/** 세션을 남긴 것의 이름: Moda · 허브는 출처로, 기기의 세션은 도구로 */
export function sessionSource(s: { origin: string; tool: string }): string {
  if (s.origin === 'moda') return 'Moda';
  if (s.origin === 'hub') return '허브';
  return SESSION_TOOL[s.tool] ?? s.tool;
}

/** 정리본 줄의 역할 */
export const LINE_ROLE: Record<string, string> = {
  user: '사람',
  assistant: 'AI',
  tool: '도구',
  summary: '요약',
  signal: '신호',
};

/** 신호 줄의 종류 (서버 LINE_KIND 가운데 신호) */
export const SIGNAL_KIND: Record<string, string> = {
  tool_error: '도구 오류',
  denied: '거절',
  hook_block: '훅 막음',
  hook_note: '훅 메모',
  interrupted: '끊김',
  compact: '압축',
  files_changed: '바꾼 파일',
  api_error: 'API 오류',
};

/** 하위 세션이 부모와 이어진 방식 (서버 SESSION_PARENT_KIND) */
export const PARENT_KIND: Record<string, string> = {
  subagent: '하위 에이전트',
  fork: '갈래',
  clear: '이어서',
};
