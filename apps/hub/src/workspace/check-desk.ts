import type { FileUndo } from '../files/file-undo';
import type { CopyFolder } from '../permits';
import type { Envelope } from '../protocol';
import { SecretMask } from '../secret-mask';
import { ShellPolicy } from '../shell/shell-policy';
import { CheckCommand, type CommandEnd } from './check-command';
import type { CheckFence } from './check-fence';
import { CheckTree } from './check-tree';
import type { Gather } from './gather';
import type { Git } from './git';
import type { WorkspaceBook } from './workspace-book';

type State = 'waiting' | 'preparing' | 'testing' | 'passed' | 'failed' | 'broken' | 'stopped';
type Reply = (data: Readonly<Record<string, unknown>>) => void;

interface CheckAsk {
  readonly checkId: string;
  readonly workspaceId: string;
  readonly prepare: readonly string[] | null;
  readonly test: readonly string[];
}

/** 지금 도는 것 하나 */
interface Running {
  readonly ask: CheckAsk;
  command: CheckCommand | null;
  readonly abort: AbortController;
  readonly done: Promise<void>;
}

// 후보마다 같은 테스트 (O4c 2026-12-23, docs/허브.md 5u): 서버의 workspace.check · check.stop.
// 사람이 정한 명령을 사본에서 하나씩 차례로 돌리고 종료 코드로만 답한다. 커밋 → 준비 → 테스트 → 남긴 것 되돌리기.
// git을 고치는 앞뒤는 작업 공간의 줄(serial)에서 하고, 명령이 도는 몇 분은 그 줄을 막지 않는다
export class CheckDesk {
  static readonly TYPES: readonly string[] = ['workspace.check', 'check.stop'];
  private static readonly TAIL = 4000;
  private static readonly KEEP = 50;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 터미널 색 · 커서 글자를 지운다
  private static readonly ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007|\u0000/g;
  private readonly tree: CheckTree;
  private readonly waiting: CheckAsk[] = [];
  /** 마지막으로 알린 것: 끊긴 사이 끝난 것을 서버가 다시 물으면 그대로 답한다 */
  private readonly said = new Map<string, Readonly<Record<string, unknown>>>();
  private now: Running | null = null;
  private quitting = false;
  private reply: Reply = () => {};

  constructor(
    git: Git,
    private readonly book: WorkspaceBook,
    private readonly gather: Pick<Gather, 'freeze'>,
    undo: Pick<FileUndo, 'keep'>,
    /** 파일 쓰기와 셸 쓰기를 모두 준 폴더인가 */
    private readonly allowed: (source: string) => boolean,
    private readonly serial: <T>(act: () => Promise<T>) => Promise<T>,
    /** 격리. 없으면(시험) 그대로 돈다 */
    private readonly fence: CheckFence | null = null,
    private readonly maxMs = 10 * 60_000,
  ) {
    this.tree = new CheckTree(git, undo);
    // 테스트를 돌리다 앱이 꺼졌으면 남긴 것부터 되돌린다
    for (const entry of book.ready)
      if (entry.checking)
        void this.serial(() => this.clean(entry.id, Number.POSITIVE_INFINITY)).catch(() => {});
  }

  handle({ type, data }: Envelope, reply: Reply): void {
    this.reply = reply;
    if (type === 'check.stop') {
      const ids = data.checkIds as readonly string[];
      void this.stop((ask) => ids.includes(ask.checkId));
      return;
    }
    const ask = data as unknown as CheckAsk;
    const last = this.said.get(ask.checkId);
    if (last) {
      reply(last);
      return;
    }
    this.say(ask, 'waiting');
    this.waiting.push(ask);
    this.next();
  }

  /** 이 사본들의 테스트를 멈추고 뒷정리까지 기다린다 (합치기 · 치우기 앞) */
  halt(workspaceIds: readonly unknown[]): Promise<void> {
    return this.stop((ask) => workspaceIds.includes(ask.workspaceId));
  }

  /** 모두 멈춘다 (멈춤 단축키 · 권한을 거둠) */
  haltAll(): void {
    void this.stop(() => true);
  }

  /** 앱이 꺼진다: 답하지 않는다. 다시 켜지면 서버가 다시 보낸다 */
  quit(): void {
    this.quitting = true;
    this.waiting.length = 0;
    this.now?.command?.kill();
  }

  private async stop(which: (ask: CheckAsk) => boolean): Promise<void> {
    for (const ask of this.waiting.filter(which)) {
      this.waiting.splice(this.waiting.indexOf(ask), 1);
      this.say(ask, 'stopped');
    }
    const now = this.now;
    if (!now || !which(now.ask)) return;
    now.abort.abort();
    now.command?.stop();
    await now.done;
  }

  private next(): void {
    if (this.now || this.quitting) return;
    const ask = this.waiting.shift();
    if (!ask) return;
    let finish = () => {};
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const now: Running = { ask, command: null, abort: new AbortController(), done };
    this.now = now;
    void this.run(now)
      .catch((error: Error) => this.say(ask, 'broken', { error: error.message }))
      .finally(() => {
        this.now = null;
        finish();
        this.next();
      });
  }

  private async run(now: Running): Promise<void> {
    const { ask } = now;
    const refused = this.refused(ask);
    if (refused) return this.say(ask, 'broken', { error: refused });
    const { entry, commit, testFiles } = await this.serial(async () => {
      await this.clean(ask.workspaceId, Number.POSITIVE_INFINITY);
      const frozen = await this.gather.freeze(ask.workspaceId, '테스트 전');
      const count = await this.tree.tests(frozen.entry, frozen.commit);
      this.mark(ask.workspaceId, frozen.commit);
      return { ...frozen, testFiles: count };
    });
    const { state, more } = await this.commands(now, entry, { commit, testFiles });
    if (this.quitting) return;
    const until = Date.now();
    const left = await this.serial(() => this.clean(ask.workspaceId, until)).catch(
      (error: Error) => `테스트가 남긴 것을 되돌리지 못했어요: ${error.message}`,
    );
    this.say(ask, state, { ...more, error: more.error ?? left });
  }

  private async commands(
    now: Running,
    entry: Pick<CopyFolder, 'path' | 'source'>,
    seen: { readonly commit: string; readonly testFiles: number },
  ): Promise<{ state: State; more: Readonly<Record<string, unknown>> }> {
    const { prepare, test } = now.ask;
    if (prepare) {
      this.say(now.ask, 'preparing', seen);
      const end = await this.one(now, prepare, entry, true);
      if (end.why === 'stopped') return { state: 'stopped', more: seen };
      if (end.code !== 0) {
        const error = CheckDesk.why(end, prepare, this.maxMs) ?? `준비가 실패했어요 (${end.code})`;
        return { state: 'broken', more: { ...seen, tail: CheckDesk.tail(end.out), error } };
      }
    }
    this.say(now.ask, 'testing', seen);
    const from = Date.now();
    const end = await this.one(now, test, entry, false);
    const more = { ...seen, ms: Date.now() - from, tail: CheckDesk.tail(end.out) };
    if (end.why === 'stopped') return { state: 'stopped', more };
    if (end.why !== null)
      return { state: 'broken', more: { ...more, error: CheckDesk.why(end, test, this.maxMs) } };
    return { state: end.code === 0 ? 'passed' : 'failed', more: { ...more, exit: end.code } };
  }

  private async one(
    now: Running,
    argv: readonly string[],
    { path: cwd, source }: Pick<CopyFolder, 'path' | 'source'>,
    prepare: boolean,
  ): Promise<CommandEnd> {
    const stopped: CommandEnd = { code: null, why: 'stopped', out: '' };
    const { signal } = now.abort;
    if (signal.aborted) return stopped;
    // 사람의 답을 기다리는 동안에도 멈춘다
    const halted = new Promise<null>((resolve) =>
      signal.addEventListener('abort', () => resolve(null), { once: true }),
    );
    const pass = await Promise.race([
      this.fence?.pass({ argv, cwd, source, prepare }) ?? null,
      halted,
    ]);
    if (signal.aborted) return stopped;
    if (typeof pass === 'string') throw new Error(pass);
    now.command = new CheckCommand(argv, cwd, this.maxMs, pass);
    try {
      return await now.command.run();
    } finally {
      now.command = null;
    }
  }

  private refused(ask: CheckAsk): string | null {
    const entry = this.book.get(ask.workspaceId);
    if (entry?.state !== 'ready') return '사본 폴더가 없어요';
    if (!this.allowed(entry.source)) return '파일 쓰기와 셸 쓰기 권한이 있어야 해요';
    for (const argv of [ask.prepare ?? ask.test, ask.test])
      if (argv.length === 0 || ShellPolicy.blocked(argv) || ShellPolicy.risky(argv))
        return `돌리지 않는 명령이에요: ${ShellPolicy.line(argv)}`;
    return null;
  }

  /** 앱이 테스트를 돌리던 사본만 되돌린다. 하지 못한 까닭을 준다 */
  private async clean(id: string, until: number): Promise<string | null> {
    const entry = this.book.get(id);
    if (entry?.state !== 'ready' || !entry.checking) return null;
    const left = await this.tree.revert(entry, until);
    this.mark(id, null);
    return left;
  }

  private mark(id: string, checking: string | null): void {
    const entry = this.book.get(id);
    if (entry) this.book.put({ ...entry, checking });
  }

  private say(ask: CheckAsk, state: State, more: Readonly<Record<string, unknown>> = {}): void {
    if (this.quitting) return;
    const blank = { commit: null, exit: null, ms: null, tail: null, testFiles: null, error: null };
    const error = typeof more.error === 'string' ? more.error.slice(0, 500) : null;
    const data = { checkId: ask.checkId, state, ...blank, ...more, error };
    this.said.delete(ask.checkId);
    this.said.set(ask.checkId, data);
    for (const id of [...this.said.keys()].slice(0, -CheckDesk.KEEP)) this.said.delete(id);
    this.reply(data);
  }

  private static tail(out: string): string {
    const plain = new SecretMask().hide(out.replace(CheckDesk.ANSI, '')).trimEnd();
    return plain.slice(-CheckDesk.TAIL);
  }

  private static why(end: CommandEnd, argv: readonly string[], maxMs: number): string | null {
    if (end.why === 'missing') return `프로그램을 찾지 못했어요: ${argv[0]}`;
    if (end.why === 'timeout')
      return `${Math.round(maxMs / 60_000)}분 안에 끝나지 않아 멈췄어요: ${ShellPolicy.line(argv)}`;
    if (end.why === 'killed') return `중간에 꺼졌어요: ${ShellPolicy.line(argv)}`;
    return null;
  }
}
