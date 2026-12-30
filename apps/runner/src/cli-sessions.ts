import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** CLI가 세션 파일을 두는 법 (엔진마다 하나). 세션을 남기고 다시 여는 엔진만 갖는다 (EngineAdapter.sessions) */
export interface CliSessions {
  /** 서버가 부르는 이름 (session_push의 tool) */
  readonly tool: 'claude_code' | 'codex';
  /** 설정 폴더 안에서 실행 사이에 남기는 폴더 하나 */
  readonly dir: string;
  /** 그 세션의 파일들 (dir에서 본 경로). 본 세션이 먼저. 본 세션이 없으면 빈 목록 */
  find(dir: string, session: string): Promise<string[]>;
  /** 다른 자리의 세션 파일들을 갈라 열 수 있게 dir에 둔다 (터미널에서 연 세션, 허브.md 5p-7) */
  bring(dir: string, files: readonly string[]): Promise<void>;
}

const names = (dir: string, recursive = false): Promise<string[]> =>
  readdir(dir, { recursive }).catch(() => []);

/** projects/<작업 폴더>/<세션>.jsonl과 그 아래 하위 에이전트의 <세션>/subagents/*.jsonl */
class ClaudeSessions implements CliSessions {
  readonly tool = 'claude_code';
  readonly dir = 'projects';

  async find(dir: string, session: string): Promise<string[]> {
    const found: string[] = [];
    for (const folder of await names(dir)) {
      const main = join(folder, `${session}.jsonl`);
      if (!existsSync(join(dir, main))) continue;
      const subs = join(folder, session, 'subagents');
      const files = (await names(join(dir, subs))).filter((name) => name.endsWith('.jsonl'));
      found.push(main, ...files.map((name) => join(subs, name)));
    }
    return found;
  }

  /** 파일의 자리를 바로 주면 열린다 (--resume <파일> --fork-session) */
  async bring(): Promise<void> {}
}

/** sessions/<년>/<월>/<일>/rollout-<때>-<세션>.jsonl. 다시 열어도 같은 파일에 뒤로만 이어 쓴다 (0.164.0 · 0.180.0) */
class CodexSessions implements CliSessions {
  readonly tool = 'codex';
  readonly dir = 'sessions';
  private static readonly BROUGHT = 'terminal';

  async find(dir: string, session: string): Promise<string[]> {
    const main = (await names(dir, true)).find((path) => {
      const name = path.split(/[\\/]/).at(-1) ?? '';
      return name.startsWith('rollout-') && name.endsWith(`-${session}.jsonl`);
    });
    return main === undefined ? [] : [main];
  }

  /**
   * 사본을 둔다: 가른 세션은 앞 대화를 번호로 가리켜 원본이 같은 sessions/ 아래에 있어야 열린다. 다음 회차도 읽으므로
   * 이 자리와 함께 남고 함께 지워진다. 터미널의 원본은 읽기만 한다
   */
  async bring(dir: string, files: readonly string[]): Promise<void> {
    if (files.length === 0) return;
    const to = join(dir, CodexSessions.BROUGHT);
    await mkdir(to, { recursive: true, mode: 0o700 });
    for (const file of files) await copyFile(file, join(to, basename(file)));
  }
}

export const CLAUDE_SESSIONS: CliSessions = new ClaudeSessions();
export const CODEX_SESSIONS: CliSessions = new CodexSessions();
