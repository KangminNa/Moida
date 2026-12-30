import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Git } from '../workspace/git';
import { RepoRemote } from '../workspace/repo-remote';

/** 이 컴퓨터에 이미 있는 저장소: 허락한 폴더와 받는 폴더의 바로 아래까지만 본다 */
export class ReposHere {
  private static readonly MAX = 200;
  private static readonly SIDE = 6;

  constructor(private readonly git: Git) {}

  /** 호스트/owner/이름(소문자) → 폴더. 앞의 폴더가 먼저다 */
  async find(roots: readonly string[]): Promise<Map<string, string>> {
    const dirs: string[] = [];
    for (const root of new Set(roots)) {
      const inside = await readdir(root, { withFileTypes: true }).catch(() => []);
      const own = inside.filter((e) => e.isDirectory()).map((e) => join(root, e.name));
      dirs.push(...[root, ...own].filter((d) => existsSync(join(d, '.git'))));
    }
    const rows = [...new Set(dirs)].slice(0, ReposHere.MAX);
    const keys: (string | null)[] = [];
    let next = 0;
    const work = async () => {
      while (next < rows.length) {
        const n = next++;
        const at = new RepoRemote(this.git, rows[n] as string);
        keys[n] = await at.key().catch(() => null);
      }
    };
    await Promise.all(Array.from({ length: ReposHere.SIDE }, work));
    const here = new Map<string, string>();
    rows.forEach((dir, n) => {
      const key = keys[n]?.toLowerCase();
      if (key && !here.has(key)) here.set(key, dir);
    });
    return here;
  }
}
