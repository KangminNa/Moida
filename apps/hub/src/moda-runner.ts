import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Tool } from '@moida/transcript';
import type { RunnerAnswer, RunnerAsk } from './share/context-maker';

/** 러너를 띄우는 길 (시험이 바꿔 끼운다) */
export type RunnerSpawn = (
  node: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
) => Pick<ChildProcess, 'stdin' | 'stdout' | 'stderr' | 'on' | 'kill'>;

/** 터미널에서 연 세션의 번호로 그 파일들 (5p-7, ForkFiles) */
export type FindFork = (session: string, tool: Tool) => readonly string[];

/** 앱에 함께 실은 러너의 자리 (build-core가 dist/runner · dist/skills로 싣는다) */
export interface RunnerFiles {
  readonly main: string;
  readonly skills: string;
}

// 앱 안의 Moda (M2 2026-12-20, docs/허브.md 5h): 생각은 세션을 쥔 컴퓨터에서, 세션은 서버가.
// 로그인하면 함께 실은 러너(apps/runner)를 이 컴퓨터에서 띄운다. 러너는 이 허브 기기의 토큰(run)으로 서버에서
// 이 컴퓨터를 대상으로 한 대화의 일만 빌려 이 컴퓨터의 AI CLI(claude)로 한다. 다른 일은 서버 러너가 한다 (서버의 lockNext).
// 토큰은 1시간마다 바뀌어 표준 입력으로 "token <값>"을 보내고(러너의 TokenFeed), 러너가 끝나면 조금 기다려 다시 띄운다.
// 지난 세션 붙이기(F1, docs/세션.md 11장)의 고르기도 이 러너에 맡긴다: "context <JSON>" 줄로 묻고 같은 모양의 줄로 답을 받는다.
// 러너의 출력은 앱 화면 통로(표준 출력)를 더럽히지 않게 core의 표준 오류로 돌린다
export class ModaRunner {
  /** 토큰을 다시 보내는 간격. 앱의 로그인은 끝나기 5분 전에 새 토큰을 받는다 (HubLogin) */
  static readonly FEED_MS = 60_000;
  private static readonly RETRY_MS = [5_000, 15_000, 60_000] as const;

  private child: ReturnType<RunnerSpawn> | null = null;
  private feeder: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private failures = 0;
  private stopped = true;
  /** 앱의 로컬 MCP (M3): 띄울 때마다 표준 입력으로 "local <주소> <비밀>" */
  private localLine: string | null = null;
  /** 작업 폴더의 쓰기 권한 (L1): "folders <JSON>" 줄. 바뀔 때만 다시 보낸다 */
  private foldersLine = 'folders []\n';
  /** 답을 기다리는 부탁 (F1) */
  private readonly asks = new Map<string, (answer: RunnerAnswer) => void>();
  private static readonly FAILED: RunnerAnswer = { state: 'failed', text: '' };
  /** 터미널에서 연 세션의 파일을 찾는 길 (이어서 하기, 5p-7) */
  private forkFiles: FindFork = () => [];

  constructor(
    private readonly files: RunnerFiles | null,
    private readonly server: string,
    private readonly token: () => Promise<string>,
    private readonly log: (line: string) => void,
    private readonly launch: RunnerSpawn = (node, args, env) =>
      spawn(node, [...args], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }),
    private readonly node: string = process.execPath,
    /** 따라다니는 O.D(V2)에: 러너의 "live <JSON>" 줄의 본문. 러너가 끝나면 null */
    private readonly live: (body: string | null) => void = () => {},
    /** 이 컴퓨터 사람의 Claude 로그인 (O5a, OwnClaude) */
    private readonly own: () => NodeJS.ProcessEnv = () => ({}),
  ) {}

  /** 앱에 실은 러너 (core의 dist/src 옆). 개발 빌드처럼 없으면 null: Moda는 서버가 한다 */
  static bundled(coreDir: string): RunnerFiles | null {
    const main = join(coreDir, '../runner/main.js');
    const skills = join(coreDir, '../skills');
    return existsSync(main) && existsSync(skills) ? { main, skills } : null;
  }

  /** 앱의 로컬 MCP 주소 · 비밀을 러너에 건넨다 (지금 도는 러너와 다음에 띄울 러너 모두) */
  useLocal(url: string, secret: string): void {
    this.localLine = `local ${url} ${secret}\n`;
    this.child?.stdin?.write(this.localLine);
  }

  /** 파일 쓰기 권한의 폴더들을 러너에 건넨다 (L1, docs/허브.md 5k): 러너가 작업 폴더의 일을 할지 본다 */
  useFolders(folders: readonly string[]): void {
    const line = `folders ${JSON.stringify(folders)}\n`;
    if (line === this.foldersLine) return;
    this.foldersLine = line;
    this.child?.stdin?.write(line);
  }

  /** 터미널에서 연 세션의 파일을 찾아 줄 곳을 알린다 (5p-7, ForkFiles) */
  useForks(find: FindFork): void {
    this.forkFiles = find;
  }

  /** 러너가 물은 세션의 파일을 같은 모양의 줄로 답한다 */
  private answerFork(body: string): void {
    try {
      const { id, session, tool } = JSON.parse(body) as Record<string, unknown>;
      const known = tool === 'claude_code' || tool === 'codex';
      const paths = typeof session === 'string' && known ? this.forkFiles(session, tool) : [];
      this.child?.stdin?.write(`fork ${JSON.stringify({ id, paths })}\n`);
    } catch {}
  }

  /** 사람의 질문에 붙일 지난 세션을 고르게 한다 (F1). 러너가 없거나 끝나면 failed */
  context(ask: RunnerAsk): Promise<RunnerAnswer> {
    const stdin = this.child?.stdin;
    if (!stdin) return Promise.resolve(ModaRunner.FAILED);
    const id = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.settle(id, ModaRunner.FAILED), ask.ms);
      this.asks.set(id, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      stdin.write(`context ${JSON.stringify({ id, ...ask })}\n`);
    });
  }

  private settle(id: string, answer: RunnerAnswer): void {
    const done = this.asks.get(id);
    this.asks.delete(id);
    done?.(answer);
  }

  private failAsks(): void {
    for (const id of [...this.asks.keys()]) this.settle(id, ModaRunner.FAILED);
  }

  /** 러너의 표준 출력 한 줄: 부탁의 답 · O.D의 줄이면 건네고, 아니면 로그 */
  private heard(line: string): void {
    if (line.startsWith('live ')) {
      this.live(line.slice('live '.length));
      return;
    }
    if (line.startsWith('fork ')) {
      this.answerFork(line.slice('fork '.length));
      return;
    }
    if (!line.startsWith('context ')) {
      if (line.trim()) this.log(line);
      return;
    }
    try {
      const got = JSON.parse(line.slice('context '.length)) as Record<string, unknown>;
      const state = got.state === 'attached' || got.state === 'none' ? got.state : 'failed';
      this.settle(String(got.id), { state, text: typeof got.text === 'string' ? got.text : '' });
    } catch {}
  }

  get running(): boolean {
    return this.child !== null;
  }

  start(): void {
    if (!this.files || !this.stopped) return;
    this.stopped = false;
    this.spawn();
  }

  /** 로그아웃 · 앱 끄기: 러너가 도는 일을 서버에 돌려주고 끝난다 (SIGTERM) */
  stop(): void {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    if (this.feeder) clearInterval(this.feeder);
    this.retry = null;
    this.feeder = null;
    this.child?.kill('SIGTERM');
    this.child = null;
    this.failAsks();
    this.live(null);
  }

  private spawn(): void {
    const files = this.files;
    if (!files || this.stopped) return;
    const child = this.launch(this.node, [files.main], {
      ...process.env,
      ...this.own(),
      MOIDA_RUNNER_URL: this.server,
      MOIDA_RUNNER_TOKEN_STDIN: '1',
      MOIDA_SKILLS_DIR: files.skills,
      // 나눈 일은 나란히 돈다 (O4a). 같은 폴더의 일은 서버가 하나씩만 빌려준다
      MOIDA_RUNNER_CONCURRENCY: process.env.MOIDA_RUNNER_CONCURRENCY ?? '3',
    });
    this.child = child;
    if (child.stdout) createInterface({ input: child.stdout }).on('line', (l) => this.heard(l));
    if (child.stderr)
      createInterface({ input: child.stderr }).on('line', (l) => l.trim() && this.log(l));
    if (this.localLine) child.stdin?.write(this.localLine);
    child.stdin?.write(this.foldersLine);
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      this.failAsks();
      this.live(null);
      if (this.feeder) clearInterval(this.feeder);
      this.feeder = null;
      if (this.stopped) return;
      const wait = ModaRunner.RETRY_MS[Math.min(this.failures, ModaRunner.RETRY_MS.length - 1)];
      this.failures += 1;
      this.log(
        `Moda 러너가 끝났어요 (${code ?? '신호'}). ${Math.round((wait ?? 0) / 1000)}초 뒤 다시 띄워요`,
      );
      this.retry = setTimeout(() => this.spawn(), wait);
    });
    void this.feed(child, false);
    this.feeder = setInterval(() => void this.feed(child, true), ModaRunner.FEED_MS);
  }

  /** 지금 토큰을 보낸다. 토큰을 받지 못하면(로그아웃 중) 이번은 건너뛴다. steady: 한 간격을 살아 있었으니 다시 띄우는 간격을 처음으로 */
  private async feed(child: ReturnType<RunnerSpawn>, steady: boolean): Promise<void> {
    try {
      const token = await this.token();
      if (this.child !== child) return;
      child.stdin?.write(`token ${token}\n`);
      if (steady) this.failures = 0;
    } catch {}
  }
}
