import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { killTree, OWN_GROUP } from '../process-tree';
import type { FoundCli } from '../runner-cli';
import { RunnerCli } from '../runner-cli';

/** 러너의 로그인 화면 읽기에서 쓰는 만큼 (runner/codex-signin · signin-screen) */
interface CodexParts {
  readonly CodexSignin: new () => {
    readonly args: readonly string[];
    prepare(home: string): Promise<void>;
    read(text: string): { readonly url: string; readonly userCode: string | null } | null;
  };
  readonly SigninScreen: new () => { add(chunk: string): void; readonly text: string };
}

/** 브라우저가 열리지 않았을 때 누를 주소. code가 있으면 그 화면에 넣는다 */
export interface CodexPrompt {
  readonly url: string;
  readonly code: string | null;
}

/** 로그인의 끝: auth.json이거나 까닭 한 줄. 멈췄으면 둘 다 null */
export interface CodexEnd {
  readonly auth: string | null;
  /** 로그인한 뒤 짧은 질문에 답했는가 */
  readonly answered: boolean;
  readonly error: string | null;
}

// 이 컴퓨터 사람의 Codex 로그인: 공식 명령 `codex login`을 앱이 대신 돌린다 (2026-12-26, docs/허브.md 처음 준비).
// 브라우저는 명령이 직접 열고, 승인하면 스스로 끝나 auth.json을 남긴다. 이 명령은 먼저 앞의 로그인을 지우므로
// 늘 빈 임시 CODEX_HOME에서 돌리고, 답하는지도 거기서 확인한 뒤의 auth.json을 준다 (확인하는 동안 토큰이 바뀔 수 있다).
// 주소를 내지 못하고 끝나면(받을 포트가 없음) 코드로 하는 로그인을 한 번 더 해 본다
export class CodexLogin {
  private static readonly LIMIT_MS = 5 * 60_000;
  private static readonly ASK_MS = 90_000;
  private static readonly URL = /https:\/\/auth\.openai\.com\/oauth\/authorize\?\S+(?=\s)/;
  /** 로그인 명령이 다른 자격 · 폴더를 쓰지 않게 뺀다 */
  private static readonly DROPPED = /^(?:OPENAI_|CODEX_)/i;
  private static readonly ASK = [
    'exec',
    '--skip-git-repo-check',
    '--ephemeral',
    '--sandbox',
    'read-only',
    '준비됐으면 "네"라고만 답해 주세요',
  ];

  constructor(private readonly limitMs = CodexLogin.LIMIT_MS) {}

  async run(
    cli: FoundCli,
    onPrompt: (prompt: CodexPrompt) => void,
    onCheck: () => void,
    stop: AbortSignal,
  ): Promise<CodexEnd> {
    const { CodexSignin } = RunnerCli.part<Pick<CodexParts, 'CodexSignin'>>('codex-signin');
    const signin = new CodexSignin();
    const home = await mkdtemp(join(tmpdir(), 'moida-codex-'));
    const left = AbortSignal.any([stop, AbortSignal.timeout(this.limitMs)]);
    const none = (error: string | null): CodexEnd => ({ auth: null, answered: false, error });
    try {
      await signin.prepare(home);
      let told = false;
      const tell = (prompt: CodexPrompt | null) => {
        if (told || !prompt) return;
        told = true;
        onPrompt(prompt);
      };
      let code = await this.spawn(cli, ['login'], home, left, (text) => {
        const url = CodexLogin.URL.exec(text)?.[0];
        tell(url ? { url, code: null } : null);
      });
      if (code !== 0 && !told && !left.aborted)
        code = await this.spawn(cli, signin.args, home, left, (text) => {
          const seen = signin.read(text);
          tell(seen && { url: seen.url, code: seen.userCode });
        });
      if (stop.aborted) return none(null);
      if (left.aborted) return none('5분 안에 로그인을 마치지 못했어요');
      if (code === null) return none('로그인 명령을 실행하지 못했어요');
      if (code !== 0)
        return none(told ? '로그인을 마치지 못했어요' : '로그인 주소를 받지 못했어요');
      onCheck();
      const asking = AbortSignal.any([stop, AbortSignal.timeout(CodexLogin.ASK_MS)]);
      const answered = (await this.spawn(cli, CodexLogin.ASK, home, asking)) === 0;
      if (stop.aborted) return none(null);
      const auth = await readFile(join(home, 'auth.json'), 'utf8').catch(() => null);
      return auth === null
        ? none('로그인을 마치지 못했어요')
        : { auth, answered: answered && !asking.aborted, error: null };
    } finally {
      await rm(home, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    }
  }

  /** 명령 하나를 끝까지. 끝난 코드, 띄우지 못했으면 null. 화면에는 주소가 있어 어디에도 적지 않는다 */
  private spawn(
    cli: FoundCli,
    args: readonly string[],
    home: string,
    stop: AbortSignal,
    onText?: (text: string) => void,
  ): Promise<number | null> {
    const { SigninScreen } = RunnerCli.part<Pick<CodexParts, 'SigninScreen'>>('signin-screen');
    const screen = new SigninScreen();
    const child: ChildProcess = spawn(cli.bin, cli.args(args), {
      cwd: home,
      env: { ...CodexLogin.env(cli), CODEX_HOME: home },
      stdio: onText ? ['ignore', 'pipe', 'pipe'] : 'ignore',
      detached: OWN_GROUP,
      windowsHide: true,
    });
    for (const out of [child.stdout, child.stderr]) {
      out?.setEncoding('utf8');
      out?.on('data', (chunk: string) => {
        screen.add(chunk);
        onText?.(screen.text);
      });
    }
    return new Promise((resolve) => {
      const kill = () => killTree(child, 'SIGKILL');
      const end = (code: number | null) => {
        stop.removeEventListener('abort', kill);
        resolve(code);
      };
      child.once('error', () => end(null));
      child.once('exit', (code) => end(code ?? -1));
      if (stop.aborted) kill();
      else stop.addEventListener('abort', kill, { once: true });
    });
  }

  private static env(cli: FoundCli): NodeJS.ProcessEnv {
    const kept = Object.entries(process.env).filter(
      ([name]) => !CodexLogin.DROPPED.test(name) && name.toUpperCase() !== 'PATH',
    );
    return { ...Object.fromEntries(kept), PATH: cli.pathFor(process.env.PATH) };
  }
}
