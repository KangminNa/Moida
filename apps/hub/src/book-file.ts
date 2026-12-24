import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// 서버가 내려보낸 목록 하나를 파일에 두고 hello에 판을 싣는다 (앱별 사용법 V3b · 기능 카드 V5c). 판이 다르면 서버가 다시 보낸다
export class BookFile<T> {
  /** 아직 받은 적이 없을 때의 판: 서버는 이것으로 이 책을 아는 앱인지 안다 */
  static readonly NONE = 'none';
  private version_ = BookFile.NONE;
  private list_: readonly T[] = [];

  constructor(
    private readonly path: string,
    /** 파일에 담는 목록의 이름 */
    private readonly key: string,
  ) {
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      const list = saved[key];
      if (typeof saved.version === 'string' && Array.isArray(list)) {
        this.version_ = saved.version;
        this.list_ = list as T[];
      }
    } catch {
      // 없거나 깨졌다: 빈 채로 시작하고 서버가 다시 보낸다
    }
  }

  get version(): string {
    return this.version_;
  }

  get list(): readonly T[] {
    return this.list_;
  }

  /** 서버가 보낸 것으로 바꾼다 (모양은 Protocol.readDown이 이미 봤다) */
  put(version: string, list: readonly T[]): void {
    this.version_ = version;
    this.list_ = list;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version, [this.key]: list }), { mode: 0o600 });
      renameSync(tmp, this.path);
    } catch (error) {
      console.warn(`허브: 받은 목록을 저장하지 못했어요 (${(error as Error).message})`);
    }
  }
}
