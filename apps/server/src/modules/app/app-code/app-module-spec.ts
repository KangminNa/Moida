import { type PluginAppSetting, RuleViolation } from '../../platform';

/** 모듈 설정의 값 하나 (moida.json의 modules.<플러그인>.<칸>) */
export type AppModuleValue = string | number | boolean;

/** 선언서의 modules (2026-11-28, docs/스토어.md 15.3): 플러그인 이름 → 앱마다 설정의 모양 검사 */
// biome-ignore lint/complexity/noStaticOnlyClass: 선언서 modules의 모양 · 플러그인 설정 칸 검사 한 곳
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

  /**
   * 설정 값이 들어 있는 플러그인의 설정 칸(목록 파일 app.settings)과 맞는가 (2026-11-29, 스토어 15.3: 전에는 보여 주기만).
   * catalog: 들어 있는 플러그인 이름 → 설정 칸 (앱 모듈이 아니면 null). 들어 있지 않은 플러그인은 보지 않는다
   * (콘솔이 "없는 플러그인"으로 보이고, 나중에 넣으면 그때 읽는다). 모르는 칸 · 타입이 다른 값 · 고르기 밖의 값은 RuleViolation
   */
  static assertKnown(
    modules: Readonly<Record<string, Readonly<Record<string, AppModuleValue>>>> | null,
    catalog: ReadonlyMap<string, readonly PluginAppSetting[] | null>,
  ): void {
    const problems: string[] = [];
    for (const [name, settings] of Object.entries(modules ?? {})) {
      if (!catalog.has(name)) continue;
      const fields = new Map((catalog.get(name) ?? []).map((f) => [f.key, f]));
      for (const [key, value] of Object.entries(settings)) {
        const field = fields.get(key);
        if (!field) problems.push(`${name}.${key}: 플러그인에 없는 설정 칸이에요`);
        else if (field.type === 'bool' && typeof value !== 'boolean')
          problems.push(`${name}.${key}: 참거짓(true · false)으로 적어요`);
        else if (field.type !== 'bool' && typeof value !== 'string')
          problems.push(`${name}.${key}: 글자로 적어요`);
        else if (field.type === 'select' && !field.options.includes(String(value)))
          problems.push(`${name}.${key}: ${field.options.join(' · ')} 가운데 하나예요`);
      }
    }
    if (problems.length > 0)
      throw new RuleViolation(
        `모듈 설정이 플러그인과 맞지 않아요: ${problems[0]}${problems.length > 1 ? ' 외' : ''}`,
        problems,
      );
  }
}
