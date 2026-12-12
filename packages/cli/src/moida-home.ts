import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

// 이 컴퓨터의 ~/.moida (훅 · 상태 줄 스크립트와 함께 쓴다):
//   bin/*.mjs          훅 · 상태 줄 스크립트. 이 명령에 든 hooks/를 그대로 복사한다 (~/.moida/bin만으로 돈다). 늘 새로 쓴다
//   credentials.json   기기의 열쇠 (news · deploy, 0600 · 폴더 0700). 다른 키는 그대로 둔다
//   runner.env         내 컴퓨터 러너의 블로그 주소 · 기기 토큰 (moida connect --runner, 0600). 러너가 시작할 때 읽는다 (RunnerHome)
// 세션 저장(collect 기기 · outbox/ · collect.json · 그 스크립트)은 2026-12-09에 없앴다: 남아 있으면 connect가 지운다.
export class MoidaHome {
  private static readonly SCRIPTS = join(__dirname, '../hooks');
  /** 없앤 세션 저장이 남긴 것: 열쇠 이름, 파일 · 폴더 */
  private static readonly RETIRED_KEY = 'collect';
  private static readonly RETIRED_FILES = ['outbox', 'collect.json'];

  constructor(readonly dir: string) {}

  /** ~/.moida/bin의 스크립트 하나 */
  script(name: string): string {
    return join(this.dir, 'bin', name);
  }

  private get credentialsFile(): string {
    return join(this.dir, 'credentials.json');
  }

  /**
   * 스크립트는 이 명령에 든 판으로 늘 새로 쓴다 (고친 판이 다음 connect에서 들어가게).
   * 이 명령에 더는 들지 않은 스크립트(옛 moida-collect.mjs 등)는 지운다
   */
  installScripts(): void {
    const bin = join(this.dir, 'bin');
    mkdirSync(bin, { recursive: true, mode: 0o700 });
    const shipped = readdirSync(MoidaHome.SCRIPTS).filter((f) => f.endsWith('.mjs'));
    for (const file of readdirSync(bin))
      if (file.endsWith('.mjs') && !shipped.includes(file))
        rmSync(join(bin, file), { force: true });
    for (const file of shipped) copyFileSync(join(MoidaHome.SCRIPTS, file), join(bin, file));
  }

  /** 없앤 세션 저장의 열쇠 · 못 올린 세션 · 기록을 지운다. 지운 것이 있으면 true */
  retireCollect(): boolean {
    const all = this.credentials();
    const had = MoidaHome.RETIRED_KEY in all;
    if (had) {
      delete all[MoidaHome.RETIRED_KEY];
      this.writeCredentials(all);
    }
    for (const name of MoidaHome.RETIRED_FILES)
      rmSync(join(this.dir, name), { recursive: true, force: true });
    return had;
  }

  get runnerFile(): string {
    return join(this.dir, 'runner.env');
  }

  /** 러너의 연결 값 (MOIDA_RUNNER_URL · MOIDA_RUNNER_TOKEN). 없으면 빈 것 */
  runnerEnv(): Record<string, string> {
    try {
      return parseEnv(readFileSync(this.runnerFile, 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  }

  /** 러너의 연결 값을 통째로 쓴다. 나만 읽게 (0600, 폴더 0700) */
  saveRunnerEnv(values: Record<string, string>, note: string): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`);
    const temp = `${this.runnerFile}.tmp`;
    writeFileSync(temp, `# ${note}\n${lines.join('\n')}\n`, { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, this.runnerFile);
  }

  credentials(): Record<string, unknown> {
    try {
      return JSON.parse(readFileSync(this.credentialsFile, 'utf8')) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  /** 기기 하나의 열쇠를 둔다. 나만 읽게 (0600, 폴더 0700) */
  saveCredential(key: string, value: object): void {
    this.writeCredentials({ ...this.credentials(), [key]: value });
  }

  private writeCredentials(all: Record<string, unknown>): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temp = `${this.credentialsFile}.tmp`;
    writeFileSync(temp, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, this.credentialsFile);
  }
}
