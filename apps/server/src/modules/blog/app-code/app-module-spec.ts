import { RuleViolation } from '../../platform';

/** 모듈 설정의 값 하나 (moida.json의 modules.<플러그인>.<칸>) */
export type AppModuleValue = string | number | boolean;

/** 선언서의 modules (2026-11-28, docs/스토어.md 15.3): 플러그인 이름 → 앱마다 설정의 모양 검사 */
export class AppModulesSpec {
  static readonly MAX = 20;
  private static readonly NAME = /^[a-z][a-z0-9-]{1,39}$/;
  private static readonly SETTING = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

  /** modules: 플러그인 이름 → 설정 객체 (칸 20개 · 값은 글자(500자) · 수 · 참거짓). 20개까지 */
  static of(raw: unknown): Record<string, Record<string, AppModuleValue>> {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new RuleViolation('모듈(modules)은 플러그인 이름 → 설정 객체로 적어요');
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length > AppModulesSpec.MAX)
      throw new RuleViolation(`모듈은 ${AppModulesSpec.MAX}개까지예요`);
    const modules: Record<string, Record<string, AppModuleValue>> = {};
    for (const [name, value] of entries) {
      const settings = value ?? {};
      if (
        !AppModulesSpec.NAME.test(name) ||
        typeof settings !== 'object' ||
        Array.isArray(settings)
      )
        throw new RuleViolation(`모듈 ${name}: 이름은 플러그인 이름, 값은 설정 객체예요`);
      const pairs = Object.entries(settings as Record<string, unknown>);
      const fits = (v: unknown) =>
        typeof v === 'number' ||
        typeof v === 'boolean' ||
        (typeof v === 'string' && v.length <= 500);
      if (pairs.length > 20 || !pairs.every(([k, v]) => AppModulesSpec.SETTING.test(k) && fits(v)))
        throw new RuleViolation(
          `모듈 ${name}의 설정은 칸 20개까지, 값은 글자(500자) · 수 · 참거짓이에요`,
        );
      modules[name] = Object.fromEntries(pairs) as Record<string, AppModuleValue>;
    }
    return modules;
  }
}
