import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** 명령 하나 (서버의 down 메시지 commands, protocol.v1.json $defs.command) */
export interface BookCommand {
  readonly name: string;
  readonly summary: string;
  readonly params: readonly Readonly<Record<string, unknown>>[];
  readonly hands: readonly string[];
  readonly revision: number;
  readonly template: Readonly<Record<string, unknown>>;
}

// 이 허브가 들고 있는 명령 책 (T8c, docs/허브.md 5e장). 서버가 이 허브의 손 · OS에 맞는 것만 내려보내고,
// 허브는 파일 하나(~/.moida/commands-<서버 · 기기>.json)에 둔다. hello에 판(version)을 실어 같으면 서버가 다시 보내지 않는다.
// 책은 Moda가 부를 수 있는 일의 목록일 뿐이다: 허브는 책으로 스스로 돌리지 않고, 스크립트는 늘 서버에서 온다
export class CommandBook {
  private version_: string | null = null;
  private list: readonly BookCommand[] = [];

  constructor(
    private readonly path: string,
    private readonly changed: (book: CommandBook) => void = () => {},
  ) {
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as {
        version?: unknown;
        commands?: unknown;
      };
      if (typeof saved.version === 'string' && Array.isArray(saved.commands)) {
        this.version_ = saved.version;
        this.list = saved.commands as BookCommand[];
      }
    } catch {
      // 없거나 깨졌다: 빈 책으로 시작하고 서버가 다시 보낸다
    }
  }

  /** 들고 있는 판. 없으면 null (hello에 싣지 않는다) */
  get version(): string | null {
    return this.version_;
  }

  get commands(): readonly BookCommand[] {
    return this.list;
  }

  /** 서버가 보낸 책으로 바꾼다 (모양은 Protocol.readDown이 이미 봤다) */
  put(version: string, commands: readonly BookCommand[]): void {
    this.version_ = version;
    this.list = commands;
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version, commands }), { mode: 0o600 });
      renameSync(tmp, this.path);
    } catch (error) {
      // 못 써도 이번 실행에서는 쓴다. 다음 연결에서 서버가 다시 보낸다
      console.warn(`허브: 명령 책을 저장하지 못했어요 (${(error as Error).message})`);
    }
    this.changed(this);
  }
}
