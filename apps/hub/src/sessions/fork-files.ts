import { basename } from 'node:path';
import { SessionFiles } from '@moida/transcript';
import type { SessionSkip } from './session-skip';

// 터미널에서 연 세션의 파일 찾기 (이어서 하기, docs/허브.md 5p-7). 서버는 세션의 번호만 알고 자리는 이 컴퓨터가 찾는다.
// 사람이 "모으지 않을 폴더"로 뺀 세션은 주지 않는다. 하위 에이전트의 파일은 세션이 아니다
export class ForkFiles {
  private static readonly ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

  constructor(
    private readonly skip: Pick<SessionSkip, 'skips'>,
    private readonly files: Pick<SessionFiles, 'find'> = new SessionFiles(),
  ) {}

  /** Claude Code 세션의 파일. 없거나 뺀 폴더의 것이면 null */
  find(session: string): string | null {
    if (!ForkFiles.ID.test(session)) return null;
    const found = this.files
      .find('claude_code')
      .filter((f) => basename(f.path) === `${session}.jsonl` && !f.key.includes('/subagents/'))
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())[0];
    return found && !this.skip.skips(found) ? found.path : null;
  }
}
