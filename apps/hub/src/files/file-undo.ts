import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { FilePaths } from './file-paths';

// 덮어쓰기 전에 원래 파일을 남긴다 (H3, docs/허브.md 8f장). 확인 창 대신 되돌릴 길을 둔다.
// ~/.moida/undo/<날짜>/<시각>-<이름>에 복사하고, 7일 지난 날짜 폴더는 지운다 (허브가 만든 사본만).
// ~/.moida는 비밀 폴더라 Moda는 이 사본을 읽지 못한다. 되돌리기는 그 컴퓨터의 사람이 한다

const KEEP_DAYS = 7;

export class FileUndo {
  constructor(private readonly dir: string = join(homedir(), '.moida', 'undo')) {}

  /** 원래 파일을 복사해 두고 그 경로를 돌려준다 */
  async keep(real: string, now = new Date()): Promise<string> {
    const day = now.toISOString().slice(0, 10);
    const time = now.toISOString().slice(11, 23).replace(/[:.]/g, '');
    const folder = join(this.dir, day);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const copy = join(folder, `${time}-${FilePaths.baseName(real)}`);
    await copyFile(real, copy);
    return copy.replace(/\\/g, '/');
  }

  /** 7일 지난 날짜 폴더를 지운다. 폴더가 없으면 그대로 */
  async prune(now = new Date()): Promise<void> {
    const oldest = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    const days = await readdir(this.dir).catch(() => [] as string[]);
    for (const day of days)
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < oldest)
        await rm(join(this.dir, day), { recursive: true, force: true });
  }
}
