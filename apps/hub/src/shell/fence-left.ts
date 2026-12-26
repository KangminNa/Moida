import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// 격리가 잠깐 만들어 두는 것 (docs/허브.md 8f-2장): 임시 폴더와, Linux에서 아직 없는 설정 폴더(.claude 같은 것)를
// 막으려고 세우는 빈 폴더. git에는 빈 폴더가 보이지 않는다. 앱이 갑자기 꺼지면 남으므로 적어 두고 다음에 켤 때 치운다

const TEMP = /^(\/private)?\/tmp\/moda-[A-Za-z0-9]{6}$/;

export class FenceLeft {
  /** 세운 빈 폴더와 지금 쓰는 명령의 수 */
  private readonly held = new Map<string, number>();
  private tmp: string | null = null;

  constructor(private readonly file: string) {}

  temp(path: string): void {
    this.tmp = path;
    this.save();
  }

  /** 없는 폴더만 비운 채 세운다. 돌려준 함수로 치운다 (그새 무언가 들었으면 둔다) */
  hold(paths: readonly string[]): () => void {
    const mine: string[] = [];
    for (const path of paths) {
      const using = this.held.get(path);
      if (using === undefined) {
        try {
          mkdirSync(path);
        } catch {
          continue; // 이미 있다
        }
      }
      this.held.set(path, (using ?? 0) + 1);
      mine.push(path);
    }
    if (mine.length > 0) this.save();
    return () => {
      for (const path of mine) {
        const using = (this.held.get(path) ?? 1) - 1;
        if (using > 0) this.held.set(path, using);
        else {
          this.held.delete(path);
          FenceLeft.empty(path);
        }
      }
      if (mine.length > 0) this.save();
    };
  }

  /** 앱이 꺼진다 */
  drop(): void {
    for (const path of this.held.keys()) FenceLeft.empty(path);
    this.held.clear();
    if (this.tmp) FenceLeft.clear(this.tmp);
    this.tmp = null;
    this.save();
  }

  /** 지난번에 남긴 것을 치운다 */
  clean(): void {
    let last: { tmp?: unknown; dirs?: unknown };
    try {
      last = JSON.parse(readFileSync(this.file, 'utf8')) as typeof last;
    } catch {
      return;
    }
    if (typeof last.tmp === 'string') FenceLeft.clear(last.tmp);
    if (Array.isArray(last.dirs))
      for (const path of last.dirs) if (typeof path === 'string') FenceLeft.empty(path);
    this.save();
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify({ tmp: this.tmp, dirs: [...this.held.keys()] }), {
        mode: 0o600,
      });
    } catch {
      // 적지 못해도 명령은 돈다: 빈 폴더가 남을 수 있을 뿐이다
    }
  }

  /** 비어 있을 때만 지워진다 */
  private static empty(path: string): void {
    try {
      rmdirSync(path);
    } catch {}
  }

  private static clear(path: string): void {
    if (TEMP.test(path)) rmSync(path, { recursive: true, force: true });
  }
}
