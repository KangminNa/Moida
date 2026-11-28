import { resolve } from 'node:path';
import { StageCheck } from './stage-check';

/** 검사할 파일 하나 (app-check.cjs의 입력) */
interface AppRuleFile {
  readonly name: string;
  readonly size: number;
  readonly text: string | null;
}

/** app-check.cjs가 돌려주는 어긋난 곳 하나 */
interface AppRuleProblem {
  level: 'error' | 'warn';
  rule: string;
  file: string;
  message: string;
}

interface AppRuleScript {
  check(files: readonly AppRuleFile[], only?: ReadonlySet<string>): AppRuleProblem[];
}

// 앱 코드 규칙 (docs/스토어.md 15장, skills/moida-make/references/app-rules.md). 규칙은 저장소의 skills/moida-make/scripts/app-check.cjs
// 한 파일이고 서버(올릴 때 422) · CLI(moida app check)도 같은 파일을 쓴다. 러너 이미지에도 skills/가 /app/skills에 든다 (Dockerfile).
// 서버가 보낸 스킬 버전이 아니라 저장소 판을 읽는다: AI가 고친 스킬이 검사를 바꾸지 못한다.
// 오류가 있으면 떨어져 JobRun이 AI에게 한 번 더 맡기고, 그래도 떨어지면 MakeStage가 일을 실패로 끝낸다 (서버도 같은 오류로 버전을 만들지 않는다).
// biome-ignore lint/complexity/noStaticOnlyClass: 앱 코드 규칙 검사 한 곳. AppCodeCheck가 부른다
export class AppRulesCheck {
  /** 검사 이름: 일을 실패로 끝낼 것 */
  static readonly NAME = '앱 코드 규칙';
  /** 글로 읽어 검사하는 파일 (app-check.cjs의 TEXT와 같다) */
  static readonly TEXT = /\.(html?|css|m?js|json|md)$/i;
  private static readonly SCRIPT = resolve(
    __dirname,
    '../../../skills/moida-make/scripts/app-check.cjs',
  );
  /** AI에게 보일 문제 줄 수 */
  private static readonly SHOWN = 20;
  private static loaded: AppRuleScript | null = null;

  /** all: 묶음 전체, only: 파일마다의 규칙을 볼 파일 (null이면 모두) */
  static check(all: readonly AppRuleFile[], only: ReadonlySet<string> | null): StageCheck {
    const problems = AppRulesCheck.script().check(all, only ?? undefined);
    const errors = problems.filter((p) => p.level === 'error');
    const warns = problems.length - errors.length;
    if (errors.length === 0)
      return StageCheck.seen(AppRulesCheck.NAME, true, warns > 0 ? `경고 ${warns}개` : '통과', '');
    const line = (p: AppRuleProblem) =>
      `- ${p.level === 'error' ? '오류' : '경고'} ${p.file ? `${p.file}: ` : ''}${p.message} [${p.rule}]`;
    const shown = [...errors, ...problems.filter((p) => p.level === 'warn')].slice(
      0,
      AppRulesCheck.SHOWN,
    );
    const why = [
      '앱 코드 규칙(references/app-rules.md)의 오류를 모두 고쳐 주세요. 경고는 고치거나 답에 까닭을 적어요',
      ...shown.map(line),
      problems.length > shown.length ? `- 외 ${problems.length - shown.length}개` : '',
    ]
      .filter(Boolean)
      .join('\n');
    return StageCheck.seen(AppRulesCheck.NAME, false, `오류 ${errors.length}개`, why);
  }

  private static script(): AppRuleScript {
    // 서버 · CLI와 함께 쓰는 CommonJS 검사 파일을 경로로 읽는다 (처음 한 번)
    AppRulesCheck.loaded ??= require(AppRulesCheck.SCRIPT) as AppRuleScript;
    return AppRulesCheck.loaded;
  }
}
