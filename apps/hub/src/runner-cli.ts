import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 찾은 프로그램 하나 (러너의 CliCommand에서 쓰는 만큼) */
export interface FoundCli {
  readonly file: string;
  readonly bin: string;
  args(args: readonly string[]): string[];
  pathFor(path: string | undefined): string;
}

// Windows는 이름만 주면 지금 폴더(작업 폴더의 저장소)에 든 git.exe · claude.exe를 먼저 띄운다. 지금 폴더를 보지 않게 한다 (자식도 물려받는다)
process.env.NoDefaultCurrentDirectoryInExePath ??= '1';

// 함께 실은 러너의 CLI 찾기를 빌려 쓴다: Windows의 npm은 claude.cmd · pnpm.cmd를 깔아 이름만으로는 못 띄우고,
// 앱으로 켜면 PATH에 Homebrew 같은 폴더가 빠진다 (runner/cli-command.ts)
// biome-ignore lint/complexity/noStaticOnlyClass: 러너의 파일을 빌리는 자리
export class RunnerCli {
  static find(name: string): FoundCli | null {
    if (!RunnerCli.at('cli-command')) return null;
    const { CliCommand } = RunnerCli.part<{
      CliCommand: { find(name: string): FoundCli | null };
    }>('cli-command');
    return CliCommand.find(name);
  }

  /** 러너의 파일 하나 (이름은 이 앱의 코드만 준다) */
  static part<T>(name: string): T {
    const at = RunnerCli.at(name);
    if (!at) throw new Error(`앱에 러너가 없어요 (${name})`);
    return require(at) as T;
  }

  private static at(name: string): string | undefined {
    return [
      join(__dirname, `../runner/${name}.js`),
      join(__dirname, `../../runner/src/${name}.ts`),
    ].find((p) => existsSync(p));
  }
}
