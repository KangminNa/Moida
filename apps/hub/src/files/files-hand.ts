import { constants } from 'node:fs';
import { cp, mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { type Condition, type HandDriver, HandError, type Verb, type VerbContext } from '../hands';
import type { Mode } from '../permits';
import { SecretMask } from '../secret-mask';
import type { TransferClient } from '../transfers';
import { FilePaths } from './file-paths';
import { FileTransfer } from './file-transfer';
import { FileUndo } from './file-undo';
import { FileWalk } from './file-walk';

// 파일 손 (H3, docs/허브.md 8f장). 권한 준 폴더 안에서 읽기(list · stat · read · find · send) · 쓰기(write · receive · mkdir · move).
// send · receive는 서버와 파일 하나를 주고받는다 (H3b, FileTransfer)
// 지우기는 없다 (원칙 7). 덮어쓸 때는 원래 파일을 FileUndo에 남긴다. 비밀 파일은 손대지 않고(secure),
// 읽은 글은 SecretMask로 가려서 돌려준다. 대상은 경로이고, 실행 전에 실제 경로(링크를 따라간)로 권한을 다시 본다.
// .git · .claude처럼 git과 AI 도구가 그대로 따르는 설정에는 쓰지 않는다 (ObeyedPaths): 다음 git · 다음 일이 그 안의 명령을 돌린다

type Args = Readonly<Record<string, unknown>>;

const READ_DEFAULT = 32_768;
const READ_MAX = 65_536;
const FIND_DEFAULT = 50;
const FIND_MAX = 200;

export class FilesHand implements HandDriver {
  readonly name = 'files' as const;
  readonly verbs: Readonly<Record<string, Verb>>;
  /** 스크립트마다 마지막으로 읽은 글과 본 경로 (expect의 text · glance) */
  private readonly last = new Map<string, { path: string; text: string }>();

  constructor(
    private readonly paths = new FilePaths(),
    private readonly undo = new FileUndo(),
    private readonly mask = new SecretMask(),
    transfers: TransferClient | null = null,
  ) {
    const moves = new FileTransfer(transfers, undo);
    const verb = (
      mode: Mode,
      key: string,
      run: (real: string, args: Args, ctx: VerbContext) => Promise<unknown>,
    ): Verb => ({
      mode,
      target: (args) => this.paths.target(args[key]),
      confirm: () => false,
      run: async (args, ctx) => {
        const real = await this.paths.check(args[key], ctx, mode);
        const text = this.last.get(ctx.scriptId)?.text ?? '';
        this.last.set(ctx.scriptId, { path: real, text });
        return run(real, args, ctx).catch((error: NodeJS.ErrnoException) => {
          throw FilesHand.fail(error, real);
        });
      },
    });
    const own = (v: Verb): Verb => ({ ...v, ownerOnly: true });
    this.verbs = {
      list: verb('read', 'path', async (real, args) => {
        const depth = Math.min(Math.max(Number(args.depth ?? 1) || 1, 1), 3);
        return { path: real, ...(await FileWalk.list(real, depth)) };
      }),
      stat: verb('read', 'path', async (real) => {
        const info = await stat(real).catch(() => null);
        if (!info) return { path: real, exists: false };
        const type = info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other';
        return {
          path: real,
          exists: true,
          type,
          size: info.size,
          modifiedAt: info.mtime.toISOString(),
        };
      }),
      read: verb('read', 'path', (real, args, ctx) => this.read(real, args, ctx)),
      find: verb('read', 'path', async (real, args, ctx) => {
        const name = typeof args.name === 'string' && args.name ? FileWalk.glob(args.name) : null;
        const text = typeof args.text === 'string' && args.text ? args.text : null;
        if (!name && !text) throw new HandError('not_found', 'name이나 text가 있어야 해요');
        const max = Math.min(
          Math.max(Number(args.max ?? FIND_DEFAULT) || FIND_DEFAULT, 1),
          FIND_MAX,
        );
        const found = await FileWalk.find(real, name, text, max, ctx.signal);
        const matches = found.matches.map((m) =>
          m.text ? { ...m, text: this.mask.hide(m.text) } : m,
        );
        return { path: real, matches, truncated: found.truncated };
      }),
      write: verb('write', 'path', (real, args) => this.write(real, args)),
      send: own(verb('read', 'path', (real, _args, ctx) => moves.send(real, ctx))),
      receive: own(verb('write', 'to', (real, args, ctx) => moves.receive(real, args, ctx))),
      mkdir: verb('write', 'path', async (real) => {
        await mkdir(real, { recursive: true });
        return { path: real };
      }),
      move: verb('write', 'from', async (real, args, ctx) => {
        const to = await this.paths.check(args.to, ctx, 'write');
        const there = await stat(to).catch(() => null);
        if (there?.isDirectory()) throw new HandError('exists', `옮길 곳에 폴더가 있어요: ${to}`);
        if ((await stat(real)).isDirectory())
          for (const at of [real, to]) await this.paths.assertCarry(at);
        const undo = there ? await this.undo.keep(to) : undefined;
        await FilesHand.still(real, to);
        await rename(real, to).catch(async (error: NodeJS.ErrnoException) => {
          if (error.code !== 'EXDEV') throw error;
          await FilesHand.still(real, to);
          await cp(real, to, { recursive: true, errorOnExist: false });
          await FilesHand.still(real);
          await rm(real, { recursive: true });
        });
        return { from: real, to, ...(undo ? { undo } : {}) };
      }),
    };
  }

  async matches(cond: Condition, _signal: AbortSignal, scriptId: string): Promise<boolean> {
    if (cond.path === undefined && cond.text === undefined) return false;
    if (cond.path !== undefined) {
      const path = this.paths.target(cond.path);
      if (path === null || !FilePaths.absolute(path) || FilePaths.secret(path)) return false;
      if (!(await stat(path).catch(() => null))) return false;
    }
    const text = this.last.get(scriptId)?.text ?? '';
    return cond.text === undefined || text.includes(cond.text);
  }

  async glance(_signal: AbortSignal, scriptId: string): Promise<string> {
    const last = this.last.get(scriptId);
    if (!last) return '아직 본 파일이 없어요';
    return `마지막으로 본 경로: ${last.path}${last.text ? `\n${last.text.slice(0, 1500)}` : ''}`;
  }

  settle(scriptId: string): void {
    this.last.delete(scriptId);
  }

  private async read(real: string, args: Args, ctx: VerbContext): Promise<unknown> {
    const offset = Math.max(Number(args.offset ?? 0) || 0, 0);
    const bytes = Math.min(
      Math.max(Number(args.bytes ?? READ_DEFAULT) || READ_DEFAULT, 1),
      READ_MAX,
    );
    const handle = await open(real, 'r');
    try {
      const info = await handle.stat();
      if (info.isDirectory()) throw new HandError('not_text', `폴더예요. list를 쓰세요: ${real}`);
      const head = Buffer.alloc(Math.min(8192, info.size));
      await handle.read(head, 0, head.length, 0);
      if (FileWalk.binary(head))
        throw new HandError('not_text', `글이 아닌 파일이에요 (${info.size}바이트): ${real}`, {
          path: real,
          size: info.size,
          text: false,
        });
      const buffer = Buffer.alloc(Math.max(Math.min(bytes, info.size - offset), 0));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      const end = FilesHand.charEnd(buffer, bytesRead, offset + bytesRead < info.size);
      const text = this.mask.hide(buffer.subarray(0, end).toString('utf8'));
      this.last.set(ctx.scriptId, { path: real, text });
      const next = offset + end;
      return { path: real, size: info.size, offset, text, ...(next < info.size ? { next } : {}) };
    } finally {
      await handle.close();
    }
  }

  private async write(real: string, args: Args): Promise<unknown> {
    if (typeof args.text !== 'string') throw new HandError('not_found', 'text가 없어요');
    if (SecretMask.marked(args.text))
      throw new HandError(
        'secure',
        '가려진 비밀값의 이름표가 들어 있어 쓰지 않았어요. 그대로 쓰면 원래 값이 지워져요. 그 줄을 빼고 쓰세요',
      );
    const mode = args.mode ?? 'create';
    if (mode !== 'append' && mode !== 'create' && mode !== 'replace')
      throw new HandError('not_found', `모르는 mode예요: ${String(mode)}`);
    const there = mode === 'replace' ? await stat(real).catch(() => null) : null;
    if (there?.isDirectory()) throw new HandError('exists', `폴더예요: ${real}`);
    const undo = there ? await this.undo.keep(real) : undefined;
    const how = { append: constants.O_APPEND, create: constants.O_EXCL, replace: 0 }[mode];
    const file = await FilePaths.open(real, constants.O_CREAT | how);
    try {
      if (mode === 'replace') await file.truncate(0);
      await file.writeFile(args.text);
    } finally {
      await file.close();
    }
    return { path: real, bytes: Buffer.byteLength(args.text), ...(undo ? { undo } : {}) };
  }

  /** 검사한 뒤로 폴더가 다른 곳을 가리키게 바뀌었으면 옮기지 않는다 */
  private static async still(...paths: readonly string[]): Promise<void> {
    for (const path of paths)
      if (!(await FilePaths.same(path)))
        throw new HandError('out_of_scope', `그사이 다른 곳을 가리켜요: ${path}`);
  }

  /** 글자 중간에서 자르지 않게: 잘린 UTF-8 글자의 앞에서 끝낸다 (뒤가 더 있을 때만) */
  private static charEnd(buffer: Buffer, length: number, more: boolean): number {
    if (!more) return length;
    for (let back = 1; back <= 3 && back <= length; back++) {
      const byte = buffer[length - back] as number;
      if (byte < 0x80) return length;
      if (byte >= 0xc0) {
        const need = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2;
        return need > back ? length - back : length;
      }
    }
    return length;
  }

  /** fs 오류를 공통 code로 */
  private static fail(error: NodeJS.ErrnoException, path: string): Error {
    if (error instanceof HandError) return error;
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR')
      return new HandError('not_found', `없어요: ${path}`);
    if (error.code === 'EEXIST') return new HandError('exists', `이미 있어요: ${path}`);
    if (error.code === 'EISDIR') return new HandError('not_text', `폴더예요: ${path}`);
    if (error.code === 'EFBIG') return new HandError('too_large', `너무 커요: ${path}`);
    if (error.code === 'ELOOP') return new HandError('out_of_scope', `링크로 바뀌었어요: ${path}`);
    return error;
  }
}
