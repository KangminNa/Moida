import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { ExternalMcp } from './external-mcp';

// Moida 앱 안의 러너 (M2 2026-12-20, docs/허브.md 5h): 앱의 로그인 토큰은 1시간마다 바뀐다.
// 앱(허브 core)이 표준 입력으로 "token <값>" 줄을 보내고, 바뀔 때마다 다시 보낸다. 러너는 부를 때마다 마지막 값을 쓴다.
// 토큰을 파일 · 환경 변수에 남기지 않는다 (환경 변수는 자식 AI CLI에 물려진다).
// 앱의 로컬 MCP(M3, docs/허브.md 5j)도 같은 길로: "local <주소> <비밀>" 줄. 앱이 켤 때마다 새 포트 · 비밀이다
// 작업 폴더(L1, docs/허브.md 5k)의 권한도: "folders <JSON 글자 목록>" 줄. 파일 쓰기 권한의 폴더들이고 바뀔 때마다 다시 온다
// 터미널에서 연 세션의 파일(이어서 하기, docs/허브.md 5p-7)은 러너가 "fork <JSON { id, session, tool }>" 줄로 묻고 같은 머리의 줄 { id, paths }로 듣는다
// 지난 세션 붙이기(F1, docs/세션.md 11장)의 부탁도: "context <JSON>" 줄. onContext로 듣는다
export class TokenFeed {
  private value = '';
  private pc: { url: string; secret: string } | null = null;
  private writable: readonly string[] = [];
  private hear: ((body: string) => void) | null = null;
  /** 듣기 전에 온 부탁 (러너가 막 뜨는 동안) */
  private early: string[] = [];
  /** 답을 기다리는 터미널 세션의 자리 */
  private readonly forks = new Map<string, (paths: readonly string[]) => void>();
  private static readonly FORK_MS = 10_000;

  private constructor() {}

  /** 첫 토큰이 올 때까지 기다린다. 입력이 닫히면 null */
  static read(input: Readable): Promise<TokenFeed | null> {
    const feed = new TokenFeed();
    return new Promise((resolve) => {
      const lines = createInterface({ input });
      lines.on('line', (line) => {
        const local = TokenFeed.localOf(line);
        if (local !== null) feed.pc = local;
        const folders = TokenFeed.foldersOf(line);
        if (folders !== null) feed.writable = folders;
        if (line.startsWith('context ')) feed.context(line.slice('context '.length));
        if (line.startsWith('fork ')) feed.forked(line.slice('fork '.length));
        const token = TokenFeed.tokenOf(line);
        if (token === null) return;
        const first = feed.value === '';
        feed.value = token;
        if (first) resolve(feed);
      });
      lines.on('close', () => {
        if (feed.value === '') resolve(null);
      });
    });
  }

  /** 지난 세션 붙이기의 부탁을 듣는다. 듣기 전에 온 것도 준다 */
  onContext(hear: (body: string) => void): void {
    this.hear = hear;
    for (const body of this.early.splice(0)) hear(body);
  }

  private context(body: string): void {
    if (this.hear) this.hear(body);
    else if (this.early.length < 8) this.early.push(body);
  }

  /** 그 번호의 터미널 세션 파일들을 앱에 묻는다 (본 세션이 먼저). 답이 없으면 빈 목록 */
  forkFiles(
    session: string,
    tool: string,
    write: (line: string) => void,
  ): Promise<readonly string[]> {
    const id = randomUUID();
    return new Promise((resolve) => {
      const done = (paths: readonly string[]) => {
        clearTimeout(timer);
        this.forks.delete(id);
        resolve(paths);
      };
      const timer = setTimeout(() => done([]), TokenFeed.FORK_MS);
      this.forks.set(id, done);
      write(`fork ${JSON.stringify({ id, session, tool })}\n`);
    });
  }

  private forked(body: string): void {
    try {
      const { id, paths } = JSON.parse(body) as { id?: unknown; paths?: unknown };
      const told = Array.isArray(paths) ? paths : [];
      this.forks.get(String(id))?.(told.filter((p) => typeof p === 'string' && p !== ''));
    } catch {}
  }

  /** "token <값>" 줄의 값 (빈 값 · 다른 줄은 null) */
  static tokenOf(line: string): string | null {
    const match = /^token (\S+)$/.exec(line.trim());
    return match?.[1] ?? null;
  }

  /** "local http://127.0.0.1:<포트>/mcp <비밀>" 줄 (이 컴퓨터의 주소만). 다른 줄은 null */
  static localOf(line: string): { url: string; secret: string } | null {
    const match = /^local (http:\/\/127\.0\.0\.1:\d{1,5}\/mcp) ([A-Za-z0-9_-]{32,128})$/.exec(
      line.trim(),
    );
    return match?.[1] && match[2] ? { url: match[1], secret: match[2] } : null;
  }

  /** "folders ["/Users/me/code"]" 줄의 폴더들 (빈 글자는 모든 폴더). 다른 줄 · 틀린 모양은 null */
  static foldersOf(line: string): string[] | null {
    const match = /^folders (\[.*\])$/.exec(line.trim());
    if (!match?.[1]) return null;
    try {
      const list: unknown = JSON.parse(match[1]);
      if (!Array.isArray(list) || !list.every((one) => typeof one === 'string')) return null;
      return list.map(TokenFeed.pathOf);
    } catch {
      return null;
    }
  }

  /** 앱의 Permits.covers와 같은 규칙: 빈 글자는 모두, 아니면 같거나 그 아래 */
  static covers(granted: readonly string[], path: string): boolean {
    const want = TokenFeed.pathOf(path);
    return granted
      .map(TokenFeed.pathOf)
      .some((g) => g === '' || want === g || want.startsWith(g === '/' ? '/' : `${g}/`));
  }

  /** 서버의 HubFolders.normalize와 같게: \ → /, 끝 / 빼기. 드라이브 글자 경로는 대소문자를 가리지 않는다 */
  private static pathOf(raw: string): string {
    const path = raw.replaceAll('\\', '/').replace(/\/+$/, '') || (raw === '' ? '' : '/');
    return /^[A-Za-z]:(\/|$)/.test(path) ? path.toLowerCase() : path;
  }

  /** 작업 폴더에서 일해도 되는가: 쓰기 권한 안이고 지금 있는 폴더 */
  folderOk(path: string): boolean {
    if (!TokenFeed.covers(this.writable, path)) return false;
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  }

  get current(): string {
    return this.value;
  }

  /** 이 일에 붙일 앱의 로컬 MCP (x-pc). 앱이 아직 알리지 않았으면 null */
  pcFor(taskId: string): ExternalMcp | null {
    return this.pc === null ? null : ExternalMcp.pc(this.pc.url, this.pc.secret, taskId);
  }
}
