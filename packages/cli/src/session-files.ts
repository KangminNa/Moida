import { SessionFiles as Found, type Tool } from '@moida/transcript';
import { CliError } from './terminal';

export type { SessionFile } from '@moida/transcript';

// 세션 파일 찾기는 @moida/transcript에 있다 (허브 앱과 함께 쓴다, T6). 여기는 명령의 --tool · --since 읽기만 더한다
export class SessionFiles extends Found {
  /** --tool의 값 → 도구 */
  private static readonly TOOLS: Record<string, Tool> = { claude: 'claude_code', codex: 'codex' };

  /** 명령의 --tool · --since를 읽는다 */
  static pick(tool: string | null, since: string | null): { tool?: Tool; since?: Date } {
    const picked = tool === null ? undefined : SessionFiles.TOOLS[tool];
    if (tool !== null && !picked) throw new CliError('--tool은 claude · codex 중 하나예요');
    const date = since === null ? undefined : new Date(since);
    if (date && Number.isNaN(date.getTime()))
      throw new CliError('--since는 날짜로 (예: 2026-11-01)');
    return { tool: picked, since: date };
  }
}
