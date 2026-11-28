import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { CliError, type Terminal } from './terminal';

/** app-check.cjs가 돌려주는 어긋난 곳 하나 */
interface AppRuleProblem {
  level: 'error' | 'warn';
  rule: string;
  file: string;
  message: string;
}

interface AppRuleScript {
  checkFolder(dir: string): { root: string; problems: AppRuleProblem[] };
  lines(problems: readonly AppRuleProblem[]): string[];
}

// moida app check <폴더> (docs/스토어.md 15장): 앱 코드 규칙(skills/moida-make/references/app-rules.md)대로인지 본다.
// 규칙은 저장소의 skills/moida-make/scripts/app-check.cjs 한 파일이고 서버(올릴 때 422) · 러너(만들기 일 끝)가 같은 것을 쓴다.
// vite.config가 있는 폴더면 빌드한 dist/를 본다. 오류가 있으면 CliError, 경고는 보여 주기만 한다.
// moida app deploy도 올리기 전에 이것을 돌린다 (서버가 받지 않을 묶음을 올리지 않게).
export class AppCheckCommand {
  private static readonly SCRIPT = resolve(
    __dirname,
    '../../../skills/moida-make/scripts/app-check.cjs',
  );
  private static loaded: AppRuleScript | null = null;

  constructor(private readonly terminal: Terminal) {}

  /** 검사하고 올릴 폴더(빌드 앱이면 dist/)를 돌려준다 */
  run(folder: string): string {
    const dir = resolve(folder);
    if (!existsSync(dir) || !statSync(dir).isDirectory())
      throw new CliError(`폴더가 아니에요: ${folder}`);
    const script = AppCheckCommand.script();
    const { root, problems } = script.checkFolder(dir);
    for (const line of script.lines(problems)) this.terminal.say(`  ${line}`);
    const errors = problems.filter((p) => p.level === 'error').length;
    if (errors > 0)
      throw new CliError(
        `앱 코드 규칙에 맞지 않는 곳 ${errors}개 (references/app-rules.md). 고친 뒤 다시 해 주세요`,
      );
    const warns = problems.length;
    this.terminal.done(
      warns > 0 ? `앱 코드 규칙: 오류 없음 · 경고 ${warns}개` : '앱 코드 규칙에 맞아요',
    );
    return root;
  }

  private static script(): AppRuleScript {
    // 서버 · 러너와 함께 쓰는 CommonJS 검사 파일을 경로로 읽는다 (처음 한 번)
    AppCheckCommand.loaded ??= require(AppCheckCommand.SCRIPT) as AppRuleScript;
    return AppCheckCommand.loaded;
  }
}
