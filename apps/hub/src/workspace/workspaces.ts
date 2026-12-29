import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { CodeDesk } from '../code/code-desk';
import type { CodeLook } from '../code/code-look';
import type { FileUndo } from '../files/file-undo';
import { type CopyFolder, type Grant, Permits } from '../permits';
import type { Envelope, UpType } from '../protocol';
import type { ShipAsk } from '../ship/ship-run';
import { CheckDesk } from './check-desk';
import type { CheckFence } from './check-fence';
import { Gather, type GatherAnswer } from './gather';
import { Git, GitError } from './git';
import { Repo, type RepoAsk } from './repo';
import { WorkspaceBook } from './workspace-book';
import { type MakeAsk, WorkspaceMaker } from './workspace-maker';

type Reply = (type: UpType, data: Readonly<Record<string, unknown>>) => void;
type Data = Readonly<Record<string, unknown>>;

// 작업 공간 (O2 2026-12-22, docs/허브.md 5n): 서버의 repo.look · workspace.make · workspace.remove · workspace.gather(나눈 일 모으기, O4a) · workspace.close(고르지 않은 사본 치우기, O4b)를 받아 하고 답한다.
// 코드 화면의 물음(code.ask, O3)은 CodeDesk, 후보마다 같은 테스트(workspace.check · check.stop, O4c)는 CheckDesk가 한다.
// 사람이 파일 쓰기를 준 폴더의 저장소만 본다. git은 앱이 정해 둔 명령만 부르고 AI는 끼지 않는다. 한 번에 하나씩 차례로 한다
export class Workspaces {
  private static readonly TYPES: readonly string[] = [
    'code.ask',
    'repo.look',
    'workspace.make',
    'workspace.remove',
    'workspace.gather',
    'workspace.close',
    ...CheckDesk.TYPES,
  ];
  private readonly git: Git;
  private readonly book: WorkspaceBook;
  private readonly maker: WorkspaceMaker;
  private readonly gather: Gather;
  private readonly code: CodeDesk;
  private readonly checks: CheckDesk;
  private line: Promise<unknown> = Promise.resolve();
  private grants: { paused: boolean; list: readonly Grant[] } = { paused: true, list: [] };

  /** changed: 준비된 사본이 늘거나 줄었다 (러너에 폴더를 다시 알린다) */
  constructor(
    home: string,
    undo: Pick<FileUndo, 'keep'>,
    private readonly changed: () => void = () => {},
    root: string = join(homedir(), 'Moida'),
    /** 멈춘 일의 AI가 다 꺼질 때까지 두고 치운다 (러너는 3초마다 취소를 안다) */
    private readonly graceMs = 10_000,
    fence: CheckFence | null = null,
  ) {
    this.git = new Git(home);
    this.book = new WorkspaceBook(join(home, 'workspaces.json'));
    this.maker = new WorkspaceMaker(this.git, this.book, root);
    this.gather = new Gather(this.git, this.book, this.maker);
    this.code = new CodeDesk(this.git, undo, (path) => this.allowed(path));
    this.checks = new CheckDesk(
      this.git,
      this.book,
      this.gather,
      undo,
      (source) => this.allowed(source) && this.allowed(source, 'shell'),
      (act) => this.serial(act),
      fence,
    );
  }

  /** 준비된 사본들: 원본의 권한을 그대로 따른다 (Permits) */
  get copies(): readonly CopyFolder[] {
    return this.book.ready;
  }

  /** 러너가 일해도 되는 폴더: 파일 쓰기를 준 폴더와 그 안 저장소의 사본 */
  folders(paused: boolean, list: readonly Grant[]): string[] {
    this.grants = { paused, list };
    if (paused) this.checks.haltAll();
    return Permits.writableFolders(paused, list, this.copies);
  }

  /** 이 폴더의 일을 사본에서 할 수 있나 (할 일 카드, 8q장). 볼 수 없는 폴더(멈춤 · 권한 없음)면 null */
  async canCopy(path: string): Promise<boolean | null> {
    if (!this.allowed(path)) return null;
    const reason = await new Repo(this.git, path).reason();
    return reason === 'no_folder' ? null : reason === null;
  }

  /** 앱 화면이 작업의 폴더에서 보는 것 (5d-2장). 이 앱이 만든 사본이면 시작한 커밋과 견준다 */
  seeCode(dir: string, look: CodeLook): Promise<Data> {
    const since = this.book.ready.find((e) => e.path === dir)?.base ?? null;
    return this.code.look(dir, look, since);
  }

  /** 앱에서 누른 커밋 · 올리기 (5d-4장) */
  ship(dir: string, ask: ShipAsk): Promise<Data> {
    return this.code.ship(dir, ask);
  }

  /** 이 앱이 만든 사본의 폴더. 없거나 치웠으면 null */
  copyAt(id: string): string | null {
    return this.book.ready.find((e) => e.id === id)?.path ?? null;
  }

  /** 멈춤: 도는 테스트를 멈추고 서버에 알린다 */
  halt(): void {
    this.checks.haltAll();
  }

  /** 앱이 꺼진다: 도는 테스트를 바로 끈다 */
  quit(): void {
    this.checks.quit();
  }

  /** 여기서 맡는 메시지면 시작하고 true */
  take(msg: Envelope, reply: Reply): boolean {
    if (!Workspaces.TYPES.includes(msg.type)) return false;
    void this.handle(msg, reply);
    return true;
  }

  async handle(msg: Envelope, reply: Reply): Promise<void> {
    // 코드 화면(O3)은 사본을 만드는 동안에도 답한다
    if (msg.type === 'code.ask') return this.code.handle(msg, (data) => reply('code.state', data));
    if (CheckDesk.TYPES.includes(msg.type)) {
      this.checks.handle(msg, (data) => reply('check.state', data));
      return;
    }
    // 테스트가 도는 사본이면 멈추고 뒷정리가 끝난 뒤에
    const { workspaceId, parentId, parent } = msg.data;
    if (msg.type !== 'repo.look') await this.checks.halt([workspaceId, parentId, parent]);
    // 고르지 않은 사본은 기다렸다 치운다. 그동안 다른 일(고른 것 합치기)은 먼저 한다
    if (msg.type === 'workspace.close')
      return sleep(this.graceMs).then(() => this.enqueue(msg, reply));
    return this.enqueue(msg, reply);
  }

  private enqueue(msg: Envelope, reply: Reply): Promise<void> {
    return this.serial(() => this.answer(msg, reply)).catch((error: Error) =>
      console.warn(`작업 공간: ${error.message}`),
    );
  }

  /** 저장소를 고치는 일은 한 번에 하나씩 */
  private serial<T>(act: () => Promise<T>): Promise<T> {
    const next = this.line.then(act);
    this.line = next.catch(() => {});
    return next;
  }

  private async answer({ type, id, data }: Envelope, reply: Reply): Promise<void> {
    if (type === 'repo.look') reply('repo.state', { re: id, ...(await this.look(data)) });
    if (type === 'workspace.make')
      reply('workspace.state', { ...Workspaces.blank(data, id), ...(await this.make(data)) });
    if (type === 'workspace.remove')
      reply('workspace.state', { ...Workspaces.blank(data, id), ...(await this.remove(data)) });
    if (type === 'workspace.gather')
      reply('workspace.state', { ...Workspaces.blank(data, id), ...(await this.merge(data)) });
    if (type === 'workspace.close')
      reply('workspace.state', { ...Workspaces.blank(data, id), ...(await this.close(data)) });
  }

  private async look(data: Data): Promise<object> {
    const path = data.path as string;
    if (!this.allowed(path)) return { ...Repo.NONE, reason: 'not_granted' };
    return new Repo(this.git, path).lookFor(data as unknown as RepoAsk);
  }

  private async make(data: Data): Promise<object> {
    const ask = data as unknown as MakeAsk;
    if (!this.allowed(ask.source))
      return { state: 'failed', error: '파일 쓰기 권한이 없는 폴더예요' };
    try {
      const from = ask.parent ? await this.gather.before(ask.parent) : ask.from;
      const { path, base } = await this.maker.make({ ...ask, from });
      this.changed();
      return { state: 'ready', path, base };
    } catch (error) {
      const none = error instanceof GitError && error.missing;
      const said = none ? Repo.REASONS.no_git : (error as Error).message;
      return { state: 'failed', error: (said ?? '').slice(0, 500) };
    }
  }

  /** 앱이 만든 사본만 지운다. 장부에 없으면 만들지 못했거나 이미 지운 것이다 */
  private async remove(data: Data): Promise<object> {
    const entry = this.book.get(data.workspaceId as string);
    if (!entry || entry.state === 'removed') {
      const left = data.path as string | null;
      return left && !entry
        ? {
            state: 'failed',
            error: `이 앱의 기록에 없는 사본이에요. 필요 없으면 직접 지워 주세요: ${left}`,
          }
        : { state: 'removed' };
    }
    const refused = await this.maker.remove(entry, data.confirm as boolean);
    if (refused) return { state: 'ready', path: entry.path, base: entry.base, refused };
    this.changed();
    return { state: 'removed' };
  }

  /** 나눈 일의 사본을 세션의 사본에 합친다 (O4a). 다 합친 사본의 폴더는 치운다 */
  private merge(data: Data): Promise<object> {
    const id = data.workspaceId as string;
    return this.gathered(id, () =>
      this.gather.merge(id, data.parentId as string, data.check as boolean),
    );
  }

  /** 고르지 않은 후보의 사본: 남은 변경을 커밋하고 폴더만 치운다 (O4b) */
  private close(data: Data): Promise<object> {
    const id = data.workspaceId as string;
    return this.gathered(id, () => this.gather.close(id));
  }

  private async gathered(id: string, act: () => Promise<GatherAnswer>): Promise<object> {
    const entry = this.book.get(id);
    if (entry && !this.allowed(entry.source))
      return {
        state: 'ready',
        path: entry.path,
        base: entry.base,
        merge: { state: 'failed', files: [] },
        error: '파일 쓰기 권한이 없는 폴더예요',
      };
    const { merge, removed, error } = await act();
    if (removed || !entry) {
      this.changed();
      return { state: 'removed', merge, error };
    }
    return { state: 'ready', path: entry.path, base: entry.base, merge, error };
  }

  private allowed(path: string, hand: 'files' | 'shell' = 'files'): boolean {
    const { paused, list } = this.grants;
    return Permits.writableFolders(paused, list, this.copies, hand).some((f) =>
      Permits.covers('files', f, path),
    );
  }

  private static blank(data: Data, re: string) {
    const { workspaceId } = data;
    return { workspaceId, re, path: null, base: null, error: null, refused: null };
  }
}
