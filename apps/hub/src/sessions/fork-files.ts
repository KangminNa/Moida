import { basename } from 'node:path';
import { SessionFiles, type Tool } from '@moida/transcript';
import { SessionHead } from './session-head';
import type { SessionSkip } from './session-skip';

// 터미널에서 연 세션의 파일 찾기 (이어서 하기, docs/허브.md 5p-7). 서버는 세션의 번호만 알고 자리는 이 컴퓨터가 찾는다.
// 사람이 "모으지 않을 폴더"로 뺀 세션은 주지 않는다. 하위 에이전트의 파일은 세션이 아니다
export class ForkFiles {
  private static readonly ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  /** 거슬러 볼 앞 세션의 수 */
  private static readonly CHAIN = 20;

  constructor(
    private readonly skip: Pick<SessionSkip, 'skips'>,
    private readonly files: Pick<SessionFiles, 'find' | 'rollouts'> = new SessionFiles(),
  ) {}

  /** 그 세션의 파일들: 본 세션이 먼저, Codex면 그 앞 세션들도. 없거나 뺀 폴더의 것이면 빈 목록 */
  find(session: string, tool: Tool): string[] {
    if (!ForkFiles.ID.test(session)) return [];
    return tool === 'codex' ? this.codex(session) : this.claude(session);
  }

  private claude(session: string): string[] {
    const found = this.files
      .find('claude_code')
      .filter((f) => basename(f.path) === `${session}.jsonl` && !f.key.includes('/subagents/'))
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())[0];
    return found && !this.skip.skips(found) ? [found.path] : [];
  }

  /**
   * Codex는 가른 세션의 파일에 새 말만 적고 앞 대화는 원본의 번호로 가리킨다 (0.164.0 · 0.180.0에서 잼). 앞 세션을 거슬러 모은다.
   * 앞 세션이 지워졌거나 뺀 폴더의 것이면 있는 것만 준다: 그것 없이 열 수 있는지는 Codex가 안다
   */
  private codex(session: string): string[] {
    const files = new Map(this.files.rollouts().map((f) => [SessionFiles.codexId(f), f]));
    const found: string[] = [];
    const left = [session];
    for (let id = left.shift(); id !== undefined; id = left.shift()) {
      const file = files.get(id);
      files.delete(id);
      // 본 세션이 없으면 앞 세션도 찾지 않는다
      if (!file || this.skip.skips(file)) continue;
      found.push(file.path);
      if (found.length < ForkFiles.CHAIN) left.push(...ForkFiles.parentsOf(file.path));
    }
    return found;
  }

  /** 머리 줄(session_meta)에 적힌 앞 세션의 번호들 */
  private static parentsOf(path: string): string[] {
    const pick = ([first = '']: readonly string[]) => {
      if (!first) return null;
      const { payload } = JSON.parse(first) as {
        payload?: { forked_from_id?: unknown; history_base?: { thread_id?: unknown } | null };
      };
      const ids = [payload?.forked_from_id, payload?.history_base?.thread_id];
      return ids.filter((id): id is string => typeof id === 'string');
    };
    return SessionHead.find(path, pick) ?? [];
  }
}
