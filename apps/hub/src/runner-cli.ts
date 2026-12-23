import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 찾은 프로그램 하나 (러너의 CliCommand에서 쓰는 만큼) */
export interface FoundCli {
  readonly file: string;
  readonly bin: string;
  args(args: readonly string[]): string[];
  pathFor(path: string | undefined): string;
}

// 함께 실은 러너의 CLI 찾기를 빌려 쓴다: Windows의 npm은 claude.cmd · pnpm.cmd를 깔아 이름만으로는 못 띄우고,
// 앱으로 켜면 PATH에 Homebrew 같은 폴더가 빠진다 (runner/cli-command.ts)
// biome-ignore lint/complexity/noStaticOnlyClass: 찾기 하나뿐인 자리
export class RunnerCli {
  static find(name: string): FoundCli | null {
    const places = [
      join(__dirname, '../runner/cli-command.js'),
      join(__dirname, '../../runner/src/cli-command.ts'),
    ];
    const at = places.find((p) => existsSync(p));
    if (!at) return null;
    const { CliCommand } = require(at) as {
      CliCommand: { find(name: string): FoundCli | null };
    };
    return CliCommand.find(name);
  }
}
