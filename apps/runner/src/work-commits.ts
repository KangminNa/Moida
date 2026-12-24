import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CliCommand } from './cli-command';
import type { MoidaServer } from './moida-server';
import type { RunResult } from './progress';
import { ProgressBatch } from './progress';
import type { RunRef } from './run-ref';

// 이 실행이 작업 폴더(L1)에서 한 일의 처음과 끝 커밋 (2026-12-24, docs/허브.md 5w장). CI 실패 · 리뷰 의견을 이어 고친 뒤
// 앱이 스스로 올리는 것은 이 범위뿐이다: 사람이 같은 폴더에 따로 한 커밋은 올리지 않는다.
// 작업 폴더가 없거나 git 저장소가 아니면 null이고, 그러면 앱은 스스로 올리지 않는다
export class WorkCommits {
  private static readonly TIMEOUT_MS = 10_000;
  /** AI가 끝났을 때의 커밋. AI를 다시 띄우면 새로 적는다 */
  last: string | null = null;

  constructor(private readonly dir: string | null) {}

  /** AI가 끝났다 */
  async end(): Promise<void> {
    this.last = await this.head();
  }

  /**
   * 결과를 끝의 커밋과 함께 제출한다. 제출하지 않고 끝난 실행(승인 · 하위 작업을 기다림, 멈춤, 돌려줌)도 어디까지 했는지 알린다. 그래야 다음 실행이 시작하기 전에
   * 사람이 더한 커밋을 서버가 가린다. 실행 번호가 없는 옛 서버에는 알리지 않는다
   */
  async tell(server: MoidaServer, run: RunRef, result: RunResult | null): Promise<void> {
    if (result !== null) await server.submit(run, result, this.last);
    else if (this.last !== null && run.runId !== null)
      await server.report(run, ProgressBatch.leaving(this.last));
  }

  /** 지금 커밋. 이름만 읽어 저장소의 설정이 부르는 프로그램 · 훅은 돌지 않는다 */
  head(): Promise<string | null> {
    const { dir } = this;
    if (dir === null || !WorkCommits.inRepo(dir)) return Promise.resolve(null);
    const git = CliCommand.find('git');
    if (git === null) return Promise.resolve(null);
    const own = Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_'));
    return new Promise((resolve) => {
      execFile(
        git.bin,
        git.args(['-c', 'core.fsmonitor=false', 'rev-parse', '--verify', '--quiet', 'HEAD']),
        {
          cwd: dir,
          env: { ...Object.fromEntries(own), GIT_OPTIONAL_LOCKS: '0' },
          timeout: WorkCommits.TIMEOUT_MS,
          windowsHide: true,
        },
        (error, stdout) => {
          const sha = stdout.trim();
          resolve(!error && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null);
        },
      );
    });
  }

  /** 저장소가 아닌 폴더에서는 git을 부르지 않는다: 개발 도구가 없는 Mac은 git을 부를 때마다 설치 창을 띄운다 */
  private static inRepo(dir: string): boolean {
    for (let at = resolve(dir); ; at = dirname(at)) {
      if (existsSync(join(at, '.git'))) return true;
      if (dirname(at) === at) return false;
    }
  }
}
