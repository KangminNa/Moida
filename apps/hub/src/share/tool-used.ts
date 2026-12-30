import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Tool } from '@moida/transcript';

/** 로그인했거나 대화를 한 번이라도 열면 도구가 남기는 것. 훅 · MCP 설정은 우리도 만들어 보지 않는다 */
const MARKS: Readonly<Record<'claude_code' | 'codex', readonly string[]>> = {
  claude_code: ['.credentials.json', 'projects'],
  codex: ['auth.json', 'sessions'],
};

/**
 * 이 컴퓨터에서 그 도구를 쓴 적이 있는가 (docs/세션.md 11장). 쓰지 않는 도구에 훅을 넣고 "연결됨"이라고 하지 않으려고 본다.
 * 명령이 PATH에 있는지는 보지 않는다: Codex 앱 · IDE 확장으로 쓰는 사람도 있고, 깔아만 둔 것은 쓴 것이 아니다
 */
export function toolUsed(
  tool: Tool,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): boolean {
  if (tool !== 'claude_code' && tool !== 'codex') return false;
  const [key, folder] =
    tool === 'codex' ? ['CODEX_HOME', '.codex'] : ['CLAUDE_CONFIG_DIR', '.claude'];
  const root = env[key as string]?.split(',')[0]?.trim() || join(home, folder as string);
  return MARKS[tool].some((name) => existsSync(join(root, name)));
}
