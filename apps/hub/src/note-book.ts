import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** 사용법 하나 (서버의 down 메시지 notes). app과 site 가운데 하나는 빈 글자 */
export interface AppNote {
  readonly app: string;
  readonly site: string;
  readonly revision: number;
  readonly lines: readonly string[];
}

/** 사용법이 붙는 자리 */
export type NotePlace = Pick<AppNote, 'app' | 'site'>;

// 이 컴퓨터가 든 앱별 사용법 (V3b, docs/허브.md 5r장). 명령 책과 같은 방식: 파일 하나에 두고 hello에 판을 실어
// 다르면 서버가 다시 보낸다. 자취(trail)는 보낼 길(send)에 넘기고, 끊겨 있으면 그 길이 쌓아 둔다
export class NoteBook {
  /** 아직 받은 적이 없을 때의 판: 서버는 이것으로 사용법을 아는 앱인지 안다 */
  static readonly NONE = 'none';
  private version_ = NoteBook.NONE;
  private list: readonly AppNote[] = [];
  /** 자취를 서버로 (HubLink가 붙인다) */
  send: (trail: Readonly<Record<string, unknown>>) => void = () => {};

  constructor(private readonly path: string) {
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as {
        version?: unknown;
        notes?: unknown;
      };
      if (typeof saved.version === 'string' && Array.isArray(saved.notes)) {
        this.version_ = saved.version;
        this.list = saved.notes as AppNote[];
      }
    } catch {
      // 없거나 깨졌다: 빈 채로 시작하고 서버가 다시 보낸다
    }
  }

  get version(): string {
    return this.version_;
  }

  find(place: NotePlace): AppNote | null {
    return this.list.find((n) => n.app === place.app && n.site === place.site) ?? null;
  }

  /** 서버가 보낸 것으로 바꾼다 (모양은 Protocol.readDown이 이미 봤다) */
  put(version: string, notes: readonly AppNote[]): void {
    this.version_ = version;
    this.list = notes;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version, notes }), { mode: 0o600 });
      renameSync(tmp, this.path);
    } catch (error) {
      console.warn(`허브: 사용법을 저장하지 못했어요 (${(error as Error).message})`);
    }
  }
}
