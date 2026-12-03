import { RuleViolation } from '../../platform';
import type { PageFiles } from '../page/page-files';

/** 앱 화면에서 누가 부를 수 있는가 (false: 화면에서는 부르지 않는다, 스케줄 · 이벤트 · 웹훅만) */
export type AppFunctionCall = 'visitor' | 'member' | 'admin' | false;

/** 스케줄: N분마다, 또는 매일 그 지역 시각 */
export interface AppFunctionSchedule {
  every_minutes?: number;
  daily?: string;
  time_zone?: string;
}

/** 함수 하나의 선언 (moida.json의 functions.<이름>) */
export interface AppFunctionSpec {
  call: AppFunctionCall;
  schedule: Readonly<AppFunctionSchedule> | null;
  /** 앱 데이터 이벤트: "<표>.insert" · "<표>.update" */
  on: readonly string[];
  webhook: boolean;
  /**
   * 화면에서 회원이 불렀을 때의 데이터 권한 (2026-11-29). 없으면 부른 회원으로, "app"이면 앱 자신으로 돈다
   * (스케줄 · 이벤트 · 웹훅과 같은 권한, moida.member에는 부른 회원이 그대로). call: member일 때만 적는다
   */
  as: 'app' | null;
}

// 앱 함수의 선언 (moida.json의 functions · outbound · secrets, docs/앱함수.md 2장, 원칙 11).
// 함수의 코드는 묶음의 functions/<이름>.ts(또는 .js)이고 서버 본체가 아니라 함수 칸에서 호출마다 프로세스 하나로 돈다.
// outbound는 함수가 나갈 수 있는 정확한 호스트 이름, secrets는 관리자가 콘솔에서 값을 넣는 비밀의 이름만 적는다 (값은 묶음에 없다).
export class AppFunctionsSpec {
  static readonly FOLDER = 'functions/';
  static readonly FUNCTIONS_MAX = 20;
  static readonly OUTBOUND_MAX = 20;
  static readonly SECRETS_MAX = 20;
  /** functions/ 아래 파일의 크기 합 */
  static readonly CODE_BYTES_MAX = 1024 * 1024;
  static readonly EVERY_MIN = 5;
  static readonly EVERY_MAX = 24 * 60;
  static readonly CALLS: readonly string[] = ['visitor', 'member', 'admin'];
  static readonly NONE = new AppFunctionsSpec({}, [], [], {});
  private static readonly EXTENSIONS = ['.ts', '.js'];
  private static readonly NAME = /^[a-z][a-z0-9_]{0,39}$/;
  private static readonly SECRET = /^[A-Z][A-Z0-9_]{0,63}$/;
  private static readonly DAILY = /^([01]\d|2[0-3]):[0-5]\d$/;
  private static readonly EVENT = /^([a-z][a-z0-9_]{0,39})\.(insert|update)$/;

  private constructor(
    readonly functions: Readonly<Record<string, AppFunctionSpec>>,
    readonly outbound: readonly string[],
    readonly secrets: readonly string[],
    /** functions/ 아래 파일 이름 → 내용 해시 (묶음에 붙인 뒤에만, 함수 칸이 받아 간다) */
    readonly code: Readonly<Record<string, string>>,
  ) {}

  /** moida.json의 칸에서. tables: 선언한 표 이름 (이벤트 계기가 가리킬 수 있는 것), host: 정확한 호스트 이름인가 */
  static of(
    raw: Readonly<Record<string, unknown>>,
    tables: readonly string[],
    host: (name: string) => boolean,
  ): AppFunctionsSpec {
    const functions = AppFunctionsSpec.functionsOf(raw.functions ?? {}, tables);
    const outbound = AppFunctionsSpec.listOf(
      raw.outbound ?? [],
      'outbound',
      AppFunctionsSpec.OUTBOUND_MAX,
      host,
      '함수가 나갈 주소(outbound)는 정확한 호스트 이름만 적어요 (와일드카드 · IP · 포트 없이)',
    );
    const secrets = AppFunctionsSpec.listOf(
      raw.secrets ?? [],
      'secrets',
      AppFunctionsSpec.SECRETS_MAX,
      (name) => AppFunctionsSpec.SECRET.test(name),
      '비밀(secrets)의 이름은 영문 대문자로 시작하는 대문자 · 숫자 · _예요',
    );
    if (Object.keys(functions).length === 0 && (outbound.length > 0 || secrets.length > 0))
      throw new RuleViolation('outbound · secrets는 함수(functions)가 있을 때만 적어요');
    return new AppFunctionsSpec(functions, outbound, secrets, {});
  }

  get empty(): boolean {
    return Object.keys(this.functions).length === 0;
  }

  /** 묶음에 붙인다: 함수마다 파일이 있는지 보고, functions/ 아래 파일의 해시를 모은다. 아니면 RuleViolation */
  bind(files: PageFiles): AppFunctionsSpec {
    const has = (name: string) => files.find(name) !== null;
    for (const name of Object.keys(this.functions))
      if (AppFunctionsSpec.fileOf(name, has) === null)
        throw new RuleViolation(`함수 ${name}의 코드가 없어요: functions/${name}.ts (또는 .js)`);
    const code = files.toJSON().filter((f) => f.name.startsWith(AppFunctionsSpec.FOLDER));
    if (code.reduce((sum, f) => sum + f.sizeBytes, 0) > AppFunctionsSpec.CODE_BYTES_MAX)
      throw new RuleViolation(
        `함수 코드(functions/)는 합쳐 ${AppFunctionsSpec.CODE_BYTES_MAX / 1024 / 1024}MB까지예요`,
      );
    return new AppFunctionsSpec(
      this.functions,
      this.outbound,
      this.secrets,
      Object.fromEntries(code.map((f) => [f.name, f.blobHash])),
    );
  }

  /** 함수의 코드 파일 이름 (.ts가 먼저). 없으면 null */
  static fileOf(name: string, has: (file: string) => boolean): string | null {
    for (const ext of AppFunctionsSpec.EXTENSIONS) {
      const file = `${AppFunctionsSpec.FOLDER}${name}${ext}`;
      if (has(file)) return file;
    }
    return null;
  }

  /** 정리한 모양 (moida.json의 정리본 · 이벤트) */
  toJSON() {
    return {
      functions: Object.fromEntries(
        Object.entries(this.functions).map(([name, f]) => [
          name,
          {
            call: f.call,
            schedule: f.schedule === null ? null : { ...f.schedule },
            on: [...f.on],
            webhook: f.webhook,
            ...(f.as === 'app' ? { as: 'app' } : {}),
          },
        ]),
      ),
      outbound: [...this.outbound],
      secrets: [...this.secrets],
    };
  }

  private static functionsOf(raw: unknown, tables: readonly string[]) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new RuleViolation('함수(functions)는 이름 → 선언의 객체로 적어요');
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length > AppFunctionsSpec.FUNCTIONS_MAX)
      throw new RuleViolation(`함수는 ${AppFunctionsSpec.FUNCTIONS_MAX}개까지예요`);
    const functions: Record<string, AppFunctionSpec> = {};
    for (const [name, spec] of entries)
      functions[name] = AppFunctionsSpec.functionOf(name, spec, tables);
    return functions;
  }

  private static functionOf(name: string, raw: unknown, tables: readonly string[]) {
    if (!AppFunctionsSpec.NAME.test(name))
      throw new RuleViolation(
        `함수 이름은 영문 소문자로 시작하는 소문자 · 숫자 · _ 40자까지예요: ${name}`,
      );
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new RuleViolation(`함수 ${name}의 선언은 객체로 적어요`);
    const spec = raw as Record<string, unknown>;
    const call = spec.call ?? 'member';
    if (call !== false && !AppFunctionsSpec.CALLS.includes(call as string))
      throw new RuleViolation(
        `함수 ${name}의 call은 ${AppFunctionsSpec.CALLS.join(' · ')} · false 중 하나예요`,
      );
    if (spec.webhook !== undefined && typeof spec.webhook !== 'boolean')
      throw new RuleViolation(`함수 ${name}의 webhook은 true · false로 적어요`);
    // 앱 권한은 확인된 회원의 호출에만: 방문자(누구나)가 앱의 표 전체에 쓰는 길을 열지 않는다
    if (spec.as !== undefined && (spec.as !== 'app' || call !== 'member'))
      throw new RuleViolation(`함수 ${name}의 as는 "app"만, call: member인 함수에만 적어요`);
    return {
      call: call as AppFunctionCall,
      schedule: AppFunctionsSpec.scheduleOf(name, spec.schedule),
      on: AppFunctionsSpec.eventsOf(name, spec.on ?? [], tables),
      webhook: spec.webhook === true,
      as: spec.as === 'app' ? ('app' as const) : null,
    };
  }

  private static scheduleOf(name: string, raw: unknown): AppFunctionSchedule | null {
    if (raw === undefined || raw === null) return null;
    const wrong = `함수 ${name}의 schedule은 {"every_minutes": ${AppFunctionsSpec.EVERY_MIN}~${AppFunctionsSpec.EVERY_MAX}} 또는 {"daily": "HH:MM", "time_zone": "Asia/Seoul"}로 적어요`;
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new RuleViolation(wrong);
    const { every_minutes: every, daily, time_zone: zone } = raw as Record<string, unknown>;
    if (every !== undefined && daily === undefined && zone === undefined) {
      if (
        !Number.isInteger(every) ||
        (every as number) < AppFunctionsSpec.EVERY_MIN ||
        (every as number) > AppFunctionsSpec.EVERY_MAX
      )
        throw new RuleViolation(wrong);
      return { every_minutes: every as number };
    }
    if (every !== undefined || typeof daily !== 'string' || !AppFunctionsSpec.DAILY.test(daily))
      throw new RuleViolation(wrong);
    const timeZone = zone ?? 'Asia/Seoul';
    if (typeof timeZone !== 'string' || !AppFunctionsSpec.knownZone(timeZone))
      throw new RuleViolation(`함수 ${name}의 time_zone을 모르겠어요: ${String(timeZone)}`);
    return { daily, time_zone: timeZone };
  }

  private static knownZone(zone: string): boolean {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }

  private static eventsOf(name: string, raw: unknown, tables: readonly string[]): string[] {
    if (!Array.isArray(raw) || raw.length > 10)
      throw new RuleViolation(`함수 ${name}의 on은 "<표>.insert" · "<표>.update"의 목록이에요`);
    for (const event of raw) {
      const table = typeof event === 'string' ? AppFunctionsSpec.EVENT.exec(event)?.[1] : null;
      if (!table)
        throw new RuleViolation(`함수 ${name}의 on은 "<표>.insert" · "<표>.update"로 적어요`);
      if (!tables.includes(table))
        throw new RuleViolation(`함수 ${name}의 on이 선언하지 않은 표를 가리켜요: ${table}`);
    }
    return [...new Set(raw as string[])];
  }

  private static listOf(
    raw: unknown,
    field: string,
    max: number,
    ok: (value: string) => boolean,
    wrong: string,
  ): string[] {
    if (!Array.isArray(raw) || raw.length > max)
      throw new RuleViolation(`${field}는 ${max}개까지의 목록이에요`);
    for (const value of raw)
      if (typeof value !== 'string' || !ok(value)) throw new RuleViolation(`${wrong}: ${value}`);
    return [...new Set(raw as string[])];
  }
}
