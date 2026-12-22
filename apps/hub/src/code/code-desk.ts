import { stat } from 'node:fs/promises';
import { FilePaths } from '../files/file-paths';
import type { FileUndo } from '../files/file-undo';
import type { Envelope } from '../protocol';
import { type Git, GitError } from '../workspace/git';
import { CodeError } from './code-error';
import { CodeFiles } from './code-files';
import { CodeRepo } from './code-repo';

/** 서버의 code.ask (protocol.v1) */
interface CodeAsk {
  readonly op: 'changes' | 'pair' | 'tree' | 'read' | 'save' | 'discard';
  readonly dir: string;
  readonly path: string | null;
  readonly paths: readonly string[];
  readonly since: string | null;
  readonly find: string | null;
  readonly sha: string | null;
  readonly text: string | null;
}

type Answer = Readonly<Record<string, unknown>>;

// 코드 화면의 물음에 답한다 (O3 2026-12-22, docs/허브.md 5o): 바뀐 것 · 앞뒤 내용 · 폴더 · 읽기 · 저장 · 되돌리기.
// 웹에서 사람이 연 것만 오고 AI는 끼지 않는다. 파일 쓰기를 준 폴더와 그 안 저장소의 사본만 본다.
// 읽기는 나란히, 쓰기(저장 · 되돌리기)는 하나씩
export class CodeDesk {
  /** 답 하나의 크기 (서버 SocketGate.MESSAGE_MAX보다 작게: 넘으면 연결이 닫힌다) */
  private static readonly ANSWER_MAX = 1_900_000;
  private line: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly git: Git,
    private readonly undo: Pick<FileUndo, 'keep'>,
    private readonly allowed: (path: string) => boolean,
  ) {}

  async handle(msg: Envelope, reply: (data: Answer) => void): Promise<void> {
    const ask = msg.data as unknown as CodeAsk;
    const writes = ask.op === 'save' || ask.op === 'discard';
    const work = () => this.answer(ask);
    const going = writes ? this.line.then(work) : work();
    if (writes) this.line = going;
    let answer = await going;
    if (Buffer.byteLength(JSON.stringify(answer)) > CodeDesk.ANSWER_MAX)
      answer = { refused: 'too_large', message: null, value: null };
    reply({ re: msg.id, ...answer });
  }

  private async answer(ask: CodeAsk): Promise<Answer> {
    try {
      return { refused: null, message: null, value: await this.act(ask) };
    } catch (error) {
      if (error instanceof CodeError) return { refused: error.code, message: null, value: null };
      const said = error instanceof GitError ? error.message : (error as Error).message;
      return { refused: 'failed', message: said.slice(0, 300), value: null };
    }
  }

  private async act(ask: CodeAsk): Promise<Answer> {
    const files = new CodeFiles(this.git, await this.folder(ask.dir));
    const repo = new CodeRepo(this.git, files, this.undo);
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
