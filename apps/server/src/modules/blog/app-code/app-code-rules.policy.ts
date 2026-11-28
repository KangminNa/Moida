import { resolve } from 'node:path';
import { RuleViolation } from '../../platform';

/** 검사할 파일 하나 (app-check.cjs의 입력). text는 글 파일(HTML · CSS · JS · JSON · md)의 내용, 아니면 null */
export interface AppRuleFile {
  name: string;
  size: number;
  text: string | null;
}

/** app-check.cjs가 돌려주는 어긋난 곳 하나 */
interface AppRuleProblem {
  level: 'error' | 'warn';
  rule: string;
  file: string;
  message: string;
}

/** app-check.cjs가 내보내는 것 가운데 서버가 쓰는 것 */
interface AppRuleScript {
  check(files: readonly AppRuleFile[]): AppRuleProblem[];
}

// 앱 코드 규칙 (docs/스토어.md 15장, skills/moida-make/references/app-rules.md). 규칙은 저장소의
// skills/moida-make/scripts/app-check.cjs 한 파일이고 러너 · CLI · AI도 같은 파일을 쓴다. 서버 이미지에도 skills/가 함께 든다 (Dockerfile).
// 서버는 오류(꼭 지킬 것)만 막는다: 경고(디자인 · 접근성)는 이미 만든 앱이 깨지지 않게 막지 않는다.
// 콘솔에서 쌓은 스킬 버전이 아니라 저장소 판을 읽는다: AI가 고친 검사가 서버의 검사를 바꾸지 못한다.
// biome-ignore lint/complexity/noStaticOnlyClass: 앱 코드 규칙 판단 한 곳
export class AppCodeRulesPolicy {
  private static readonly SCRIPT = resolve(
    process.cwd(),
    '../../skills/moida-make/scripts/app-check.cjs',
  );
  /** 422에 싣는 어긋난 곳 수 */
  private static readonly SHOWN = 30;
  private static loaded: AppRuleScript | null = null;

  /** 묶음 전체가 규칙에 맞는가. 오류가 있으면 RuleViolation (problems: "파일: 문구 [규칙]") */
  static assertFits(files: readonly AppRuleFile[]): void {
    const errors = AppCodeRulesPolicy.script()
      .check(files)
      .filter((p) => p.level === 'error');
    if (errors.length === 0) return;
    const lines = errors
      .slice(0, AppCodeRulesPolicy.SHOWN)
      .map((p) => `${p.file ? `${p.file}: ` : ''}${p.message} [${p.rule}]`);
    throw new RuleViolation(
      `앱 코드 규칙에 맞지 않는 곳 ${errors.length}개: ${lines[0] ?? ''}${errors.length > 1 ? ' 외' : ''}`,
      lines,
    );
  }

  private static script(): AppRuleScript {
    // 서버 · 러너 · CLI가 함께 쓰는 CommonJS 검사 파일을 경로로 읽는다 (처음 한 번)
    AppCodeRulesPolicy.loaded ??= require(AppCodeRulesPolicy.SCRIPT) as AppRuleScript;
    return AppCodeRulesPolicy.loaded;
  }
}
