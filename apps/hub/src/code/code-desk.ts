import { stat } from 'node:fs/promises';
import { FilePaths } from '../files/file-paths';
import type { FileUndo } from '../files/file-undo';
import type { Envelope } from '../protocol';
import type { ShipAsk } from '../ship/ship-run';
import { type Git, GitError } from '../workspace/git';
import { CodeError } from './code-error';
import { CodeFiles } from './code-files';
import { type CodeLook, CodeLooker } from './code-look';
import { CodeRepo } from './code-repo';
import { CodeShip } from './code-ship';

/** 서버의 code.ask (protocol.v1) */
interface CodeAsk {
  readonly op:
    | 'changes'
    | 'pair'
    | 'tree'
    | 'read'
    | 'save'
    | 'discard'
    | 'ship'
    | 'commit'
    | 'push'
    | 'push_fix';
  readonly dir: string;
  readonly path: string | null;
  readonly paths: readonly string[];
  readonly since: string | null;
  readonly find: string | null;
  readonly sha: string | null;
  readonly text: string | null;
  /** push_fix만: 회차를 시작할 때의 커밋 */
  readonly start?: string;
}

type Answer = Readonly<Record<string, unknown>>;

// 코드 화면의 물음에 답한다 (O3 2026-12-22, docs/허브.md 5o): 바뀐 것 · 앞뒤 내용 · 폴더 · 읽기 · 저장 · 되돌리기.
// 웹과 앱에서 사람이 연 것만 오고 AI는 끼지 않는다. 파일 쓰기를 준 폴더와 그 안 저장소의 사본만 본다.
// 커밋 · 올리기(O3b)도 여기로 온다. 읽기는 나란히, 쓰기(저장 · 되돌리기 · 커밋)는 하나씩.
// 올리기는 오래 걸려도 저장을 막지 않게 줄 밖에서 하고, 같은 폴더에서 또 누르면 하던 것을 함께 기다린다
export class CodeDesk {
  /** 답 하나의 크기 (서버 SocketGate.MESSAGE_MAX보다 작게: 넘으면 연결이 닫힌다) */
  private static readonly ANSWER_MAX = 1_900_000;
  private line: Promise<unknown> = Promise.resolve();
  private readonly pushing = new Map<string, Promise<Answer>>();

  constructor(
    private readonly git: Git,
    private readonly undo: Pick<FileUndo, 'keep'>,
    private readonly allowed: (path: string) => boolean,
  ) {}

  async handle(msg: Envelope, reply: (data: Answer) => void): Promise<void> {
    let answer = await this.take(msg.data as unknown as CodeAsk);
    if (Buffer.byteLength(JSON.stringify(answer)) > CodeDesk.ANSWER_MAX)
      answer = { refused: 'too_large', message: null, value: null };
    reply({ re: msg.id, ...answer });
  }

  /** 앱에서 누른 커밋 · 올리기 (5d-4장). 웹에서 온 것과 같은 줄을 서고, 도는 올리기는 함께 기다린다 */
  ship(dir: string, { op, paths = [], text }: ShipAsk): Promise<Answer> {
    const none = { path: null, since: null, find: null, sha: null };
    return this.take({ ...none, op, dir, paths, text: text ?? null });
  }

  private take(ask: CodeAsk): Promise<Answer> {
    const writes = ['save', 'discard', 'commit'].includes(ask.op);
    const work = () =>
      ask.op === 'push' || ask.op === 'push_fix' ? this.push(ask) : this.answer(ask);
    const going = writes ? this.line.then(work) : work();
    if (writes) this.line = going;
    return going;
  }

  /** 앱 화면이 보는 것 (5d-2장). 읽기라 줄을 서지 않는다 */
  look(dir: string, look: CodeLook, since: string | null): Promise<Answer> {
    return this.guarded(async () => {
      const files = new CodeFiles(this.git, await this.folder(dir));
      const repo = new CodeRepo(this.git, files, this.undo);
      return new CodeLooker(this.git, files, repo).see(look, since);
    });
  }

  private push(ask: CodeAsk): Promise<Answer> {
    const key = `${ask.op}:${ask.dir}`;
    const going = this.pushing.get(key);
    if (going) return going;
    const push = this.answer(ask).finally(() => this.pushing.delete(key));
    this.pushing.set(key, push);
    return push;
  }

  private answer(ask: CodeAsk): Promise<Answer> {
    return this.guarded(() => this.act(ask));
  }

  private async guarded(act: () => Promise<Answer>): Promise<Answer> {
    try {
      return { refused: null, message: null, value: await act() };
    } catch (error) {
      if (error instanceof CodeError) {
        const message = error.message === error.code ? null : error.message.slice(0, 300);
        return { refused: error.code, message, value: null };
      }
      const said = error instanceof GitError ? error.message : (error as Error).message;
      return { refused: 'failed', message: said.slice(0, 300), value: null };
    }
  }

  private async act(ask: CodeAsk): Promise<Answer> {
    const files = new CodeFiles(this.git, await this.folder(ask.dir));
    const repo = new CodeRepo(this.git, files, this.undo);
    const ship = new CodeShip(this.git, files, repo);
    const path = ask.path ?? '';
    switch (ask.op) {
      case 'changes':
        return { ...(await repo.list(ask.since)) };
      case 'pair':
        return { ...(await repo.pair(path, ask.since)) };
      case 'tree':
        return { ...(ask.find ? await files.find(ask.find) : await files.list(path)) };
      case 'read':
        return { file: await files.read(path) };
      case 'save':
        return { file: await files.save(path, ask.sha ?? '', ask.text ?? '') };
      case 'discard':
        await repo.discard(ask.paths);
        return { done: true };
      case 'ship':
        return { ship: await ship.state() };
      case 'commit':
        return { ship: await ship.commit(ask.paths, ask.text ?? '') };
      case 'push':
        return { ship: await ship.push() };
      case 'push_fix':
        return {
          ship: await ship.pushFix(ask.find ?? '', ask.text ?? '', {
            from: ask.since ?? '',
            start: ask.start ?? '',
            to: ask.sha ?? '',
          }),
        };
    }
  }

  /** 권한이 덮는 폴더의 실제 경로. 링크로 권한 밖을 가리키면 보지 않는다 */
  private async folder(dir: string): Promise<string> {
    if (!FilePaths.absolute(dir) || !this.allowed(dir)) throw new CodeError('not_granted');
    const real = await FilePaths.real(dir);
    if (!this.allowed(real) || FilePaths.secret(real)) throw new CodeError('not_granted');
    if (!(await stat(real).catch(() => null))?.isDirectory()) throw new CodeError('no_folder');
    return real;
  }
}
