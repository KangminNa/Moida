import type { Tool } from '@moida/transcript';

/** 화면에 보일 도구의 이름 */
export const TOOL_NAMES: Readonly<Record<Tool, string>> = {
  claude_code: 'Claude Code',
  codex: 'Codex',
};
