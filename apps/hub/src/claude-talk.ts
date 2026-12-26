import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { RunnerCli } from './runner-cli';

// 떠 있는 `claude -p --input-format stream-json` 하나와의 대화 (docs/허브.md 1 · 5m장).
// 프로세스를 띄우는 비용 없이 턴마다 메시지 한 줄을 보내고, 앞의 턴(글 · 그림)을 기억한다. 도구는 없다: 답은 글뿐이고 실행은 core가 한다.
// 사람의 설정(훅 · MCP · CLAUDE.md)은 읽지 않는다: 지난 세션 붙이기(F1)의 훅이 이 물음에도 붙으면 한 턴이 몇 초씩 늦어진다. 로그인만 쓴다

/** 메시지의 내용: 글 하나 또는 그림과 글 (stream-json의 content) */
export type TalkContent = string | readonly Readonly<Record<string, unknown>>[];

export class ClaudeTalk {
  private child: ChildProcessWithoutNullStreams | null;
  private waiting: ((text: string | null) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    model: string,
    system: string,
    options: {
      readonly command?: string;
      readonly args?: readonly string[];
      readonly onExit?: () => void;
      /** 이 컴퓨터 사람의 로그인 (OwnClaude). 없으면 claude 자신의 로그인 */
      readonly env?: NodeJS.ProcessEnv;
    } = {},
  ) {
    const command = options.command ?? 'claude';
    const args = [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      model,
      '--no-session-persistence',
      '--strict-mcp-config',
      '--setting-sources',
      '',
      '--system-prompt',
      system,
      '--tools',
      '',
      ...(options.args ?? []),
    ];
    const cli = RunnerCli.find(command);
    const env = { ...process.env, ...options.env };
    const child = spawn(cli?.bin ?? command, cli ? cli.args(args) : args, {
      cwd: tmpdir(),
      env: cli ? { ...env, PATH: cli.pathFor(process.env.PATH) } : env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    createInterface({ input: child.stdout }).on('line', (line) => this.line(line));
    child.stderr.resume();
    // 끝난 프로세스에 쓰면 EPIPE: 답이 없는 것으로 다룬다
    child.stdin.on('error', () => {});
    const gone = () => {
      if (this.child === null) return;
      this.child = null;
      this.answer(null);
      options.onExit?.();
    };
    child.on('exit', gone);
    child.on('error', gone);
  }

  get alive(): boolean {
    return this.child !== null;
  }

  close(): void {
    this.child?.kill();
  }

  /**
   * 한 턴씩 차례로 (모델 하나에 두 물음을 겹치지 않는다). 꺼졌거나 멈췄거나 오류면 null.
   * 물은 쪽이 멈춰도 CLI는 그 답을 끝까지 쓴다: 그 답이 나온 뒤에 다음 물음을 보내야 답이 하나씩 밀리지 않는다
   */
  ask(content: TalkContent, signal: AbortSignal): Promise<string | null> {
    return new Promise((resolve) => {
      let told = false;
      const tell = (text: string | null) => {
        told = true;
        signal.removeEventListener('abort', stop);
        resolve(text);
      };
      const stop = () => tell(null);
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop, { once: true });
      this.queue = this.queue.then(async () => {
        if (!told) tell(await this.turn(content));
      });
    });
  }

  /** 이 물음의 답이 나오거나 CLI가 꺼질 때까지 */
  private turn(content: TalkContent): Promise<string | null> {
    const child = this.child;
    if (!child) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.waiting = resolve;
      child.stdin.write(
        `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`,
      );
    });
  }

  private answer(text: string | null): void {
    const told = this.waiting;
    this.waiting = null;
    told?.(text);
  }

  /** stream-json의 한 줄: 턴 끝(result)의 글만 쓴다 */
  private line(line: string): void {
    let msg: { type?: unknown; result?: unknown; is_error?: unknown };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type !== 'result') return;
    this.answer(typeof msg.result === 'string' && msg.is_error !== true ? msg.result : null);
  }

  /** 지시문: 빌드한 앱은 dist/<built>, 저장소에서는 skills의 원본. 틀 표시(mark) 앞의 설명은 뺀다 */
  static prompt(built: string, source: string, mark: string): string {
    const packed = join(__dirname, '..', built);
    const origin = join(__dirname, '../../../skills/moida-runner/references', source);
    const text = readFileSync(existsSync(packed) ? packed : origin, 'utf8');
    const tag = `<!-- ${mark} -->`;
    return text.includes(tag) ? text.slice(text.indexOf(tag) + tag.length).trim() : text;
  }
}
