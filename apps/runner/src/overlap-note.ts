import { readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Job } from './job';
import type { JobNote } from './job-notes';

/**
 * 다른 세션이 같은 파일을 고치고 있다는 글 (docs/허브.md 5p-6). Moida 앱이 대화마다 파일 하나에 두고(MOIDA_RUNNER_NOTES_DIR), 먼저 읽은 쪽이 지운다:
 * 차례를 시작할 때 있으면 지시문에 붙이고, Claude가 일하는 동안 온 것은 파일을 읽거나 고친 뒤의 훅(overlap-hook-main)이 붙인다.
 * 훅이 없는 엔진은 다음 차례에 안다
 */
export class OverlapNote implements JobNote {
  /** 이보다 오래된 글은 지금 일이 아니다 */
  static readonly FRESH_MS = 24 * 60 * 60_000;
  private static readonly MAX = 8_000;
  private static readonly TIMEOUT_S = 5;
  private static readonly CHAT = /^[0-9a-f-]{36}$/;

  private constructor(private readonly text: string) {}

  /** 와 있는 글을 붙인 같은 일. 없으면 그대로 */
  static onto(job: Job, dir: string | null): Job {
    const file = OverlapNote.fileOf(job, dir);
    const text = file && OverlapNote.take(file);
    return text ? job.withNote(new OverlapNote(text)) : job;
  }

  /** Claude Code settings.json의 PostToolUse에 더할 훅. 폴더에서 하는 대화 일만 */
  static hooks(job: Job, dir: string | null): object[] {
    const file = job.workDir === null ? null : OverlapNote.fileOf(job, dir);
    if (file === null) return [];
    const kind = extname(__filename);
    const loader = kind === '.ts' ? ['-r', require.resolve('@swc-node/register')] : [];
    const args = [...loader, join(__dirname, `overlap-hook-main${kind}`), file];
    const hook = { type: 'command', command: process.execPath, args };
    return [{ matcher: 'Read|Edit|Write', hooks: [{ ...hook, timeout: OverlapNote.TIMEOUT_S }] }];
  }

  /** 글을 가져가고 파일을 지운다. 이름을 먼저 바꿔 두 곳에서 읽어도 한 번만 붙는다. 없으면 '' */
  static take(file: string): string {
    const mine = `${file}.${process.pid}`;
    try {
      renameSync(file, mine);
      const fresh = Date.now() - statSync(mine).mtimeMs < OverlapNote.FRESH_MS;
      const text = fresh ? readFileSync(mine, 'utf8').trim().slice(0, OverlapNote.MAX) : '';
      rmSync(mine, { force: true });
      return text;
    } catch {
      return '';
    }
  }

  /** 덧붙인 말의 짧은 답은 파일을 고치지 않으니 본 일에 남겨 둔다 */
  private static fileOf({ chat }: Job, dir: string | null): string | null {
    if (!dir || !chat || chat.reply || !OverlapNote.CHAT.test(chat.chatId)) return null;
    return join(dir, `${chat.chatId}.txt`);
  }

  /** 글은 앱이 틀(context-overlap)로 다 채웠다 */
  part(): string {
    return this.text;
  }
}
