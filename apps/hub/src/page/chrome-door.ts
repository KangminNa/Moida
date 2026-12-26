import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

// 사람이 쓰는 Chrome의 원격 디버깅 문 (docs/허브.md 8n장). Chrome 설정(chrome://inspect/#remote-debugging)에서 사람이 켜면
// Chrome이 사용자 폴더의 DevToolsActivePort에 포트와 경로를 적는다. 이 파일만 읽고, 설정은 앱이 바꾸지 않는다

export interface Door {
  /** 연결할 주소. 설정이 꺼져 있거나 Chrome이 꺼져 있으면 null */
  address(): Promise<string | null>;
}

export class ChromeDoor implements Door {
  constructor(private readonly dir = ChromeDoor.home()) {}

  async address(): Promise<string | null> {
    if (!this.dir) return null;
    let lines: string[];
    try {
      lines = readFileSync(join(this.dir, 'DevToolsActivePort'), 'utf8').trim().split('\n');
    } catch {
      return null;
    }
    const port = Number(lines[0]);
    const path = lines[1]?.trim() ?? '';
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
    if (!/^\/devtools\/browser\/[\w-]+$/.test(path)) return null;
    // Chrome이 갑자기 꺼지면 파일이 남는다: 듣고 있는지 본다
    return (await ChromeDoor.open(port)) ? `ws://127.0.0.1:${port}${path}` : null;
  }

  private static open(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = connect({ port, host: '127.0.0.1' });
      const end = (ok: boolean) => {
        socket.destroy();
        resolve(ok);
      };
      socket.setTimeout(1000, () => end(false));
      socket.once('connect', () => end(true));
      socket.once('error', () => end(false));
    });
  }

  /** 평소 쓰는 Chrome(stable)의 사용자 폴더 */
  private static home(): string | null {
    if (process.platform === 'darwin')
      return join(homedir(), 'Library/Application Support/Google/Chrome');
    if (process.platform !== 'win32') return null;
    const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local');
    return join(local, 'Google/Chrome/User Data');
  }
}
