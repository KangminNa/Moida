import { RuleViolation } from '../../platform';
import type { ExternalToolRow } from '../task.tables';

// 로컬(stdio) MCP 커넥터의 칸 규칙 (검색 S8 (a), docs/검색.md 13h). 아무 명령이나 받지 않는다:
// npm 패키지 하나(정확한 버전)와 그 인수만, 실행기는 러너가 정한 npx 하나다. 환경 변수는 이름만 여기서 보고 값은 잠가 둔다.
// 러너의 실행을 바꾸는 이름(PATH · NODE_OPTIONS · LD_* 등)은 받지 않는다: 패키지가 아닌 코드를 끼워 넣는 길이 된다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ExternalTool의 규칙이 쓴다
export class LocalMcp {
  static readonly ARGS_MAX = 20;
  static readonly ARG_MAX = 200;
  static readonly ENV_MAX = 10;
  static readonly ENV_VALUE_MAX = 4000;
  static readonly PACKAGE_MAX = 214;
  /** 이름@정확한 버전 (범위 · 태그 · 주소 · 파일은 안 된다) */
  private static readonly PACKAGE =
    /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;
  private static readonly ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
  private static readonly RESERVED = [
    /^PATH$/,
    /^HOME$/,
    /^SHELL$/,
    /^USER$/,
    /^NODE_/,
    /^NPM_/,
    /^npm_/,
    /^LD_/,
    /^DYLD_/,
    /^MOIDA_/,
    /^HTTPS?_PROXY$/,
    /^NO_PROXY$/,
  ];

  static packageOf(value: string): string {
    const name = value.trim();
    if (name.length > LocalMcp.PACKAGE_MAX || !LocalMcp.PACKAGE.test(name))
      throw new RuleViolation('패키지는 npm 이름@정확한 버전이에요 (예: @scope/server@1.2.3)');
    return name;
  }

  /**
   * 원격 · 로컬의 칸 짝 (DB CHECK와 같은 규칙): 로컬은 주소 · 로그인 없이 패키지가,
   * 원격은 패키지 · 인수 · 환경 변수 없이 주소가 있어야 한다
   */
  static assertShape(r: Readonly<ExternalToolRow>): void {
    if (r.transport === 'stdio') {
      if (r.url !== '' || r.auth === 'oauth' || r.header_name !== null || !r.package)
        throw new RuleViolation('로컬(npm) MCP는 주소 · 로그인 없이 패키지만 정해요');
    } else if (r.url === '') throw new RuleViolation('주소를 적어 주세요 (https)');
    else if (r.package !== null || (r.args as unknown[]).length > 0 || r.env_names.length > 0)
      throw new RuleViolation('패키지 · 인수 · 환경 변수는 로컬(npm) MCP에만 정해요');
  }

  /** 인수: 글자 목록, 한 줄씩 */
  static argsOf(value: unknown): string[] {
    if (!Array.isArray(value) || value.length > LocalMcp.ARGS_MAX)
      throw new RuleViolation(`인수는 ${LocalMcp.ARGS_MAX}개까지의 글자 목록이에요`);
    return value.map((arg) => {
      if (typeof arg !== 'string' || arg.length > LocalMcp.ARG_MAX || /[\r\n\0]/.test(arg))
        throw new RuleViolation(`인수 하나는 한 줄, ${LocalMcp.ARG_MAX}자까지예요`);
      return arg;
    });
  }

  /** 환경 변수 이름: 대문자 · 숫자 · _, 실행을 바꾸는 이름은 빼고, 겹치지 않게 */
  static envNamesOf(value: readonly string[]): string[] {
    if (value.length > LocalMcp.ENV_MAX)
      throw new RuleViolation(`환경 변수는 ${LocalMcp.ENV_MAX}개까지예요`);
    for (const name of value) {
      if (!LocalMcp.ENV_NAME.test(name))
        throw new RuleViolation(`환경 변수 이름은 대문자 · 숫자 · _예요: ${name.slice(0, 40)}`);
      if (LocalMcp.RESERVED.some((r) => r.test(name)))
        throw new RuleViolation(`러너의 실행을 바꾸는 이름은 쓰지 않아요: ${name}`);
    }
    if (new Set(value).size !== value.length)
      throw new RuleViolation('겹치는 환경 변수 이름이 있어요');
    return [...value];
  }

  /** 넣은 값: 이름마다 한 줄. 잠글 JSON 글 하나로 */
  static envValuesOf(names: readonly string[], values: Readonly<Record<string, string>>): string {
    const unknown = Object.keys(values).filter((k) => !names.includes(k));
    if (unknown.length > 0)
      throw new RuleViolation(`정하지 않은 환경 변수예요: ${unknown.join(', ').slice(0, 100)}`);
    for (const [name, value] of Object.entries(values))
      if (value.length < 1 || value.length > LocalMcp.ENV_VALUE_MAX || /[\r\n\0]/.test(value))
        throw new RuleViolation(`${name}의 값은 한 줄, ${LocalMcp.ENV_VALUE_MAX}자까지예요`);
    return JSON.stringify(values);
  }

  private static readonly INTEGRITY = /^sha(256|384|512)-[A-Za-z0-9+/=]{20,200}$/;

  /** 확인 일의 결과에 러너가 실은 패키지 · integrity (npm의 dist.integrity). 모양이 틀리면 null */
  static integrityOf(result: unknown): { pkg: string; integrity: string } | null {
    const r = (result ?? {}) as { package?: unknown; integrity?: unknown };
    if (typeof r.package !== 'string' || typeof r.integrity !== 'string') return null;
    if (!LocalMcp.INTEGRITY.test(r.integrity) || !LocalMcp.PACKAGE.test(r.package)) return null;
    return { pkg: r.package, integrity: r.integrity };
  }

  /** 잠근 JSON을 푼 글 → 값 (모양이 틀리면 빈 값) */
  static envOf(json: string | null): Record<string, string> {
    if (!json) return {};
    try {
      const parsed = JSON.parse(json) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string'),
      );
    } catch {
      return {};
    }
  }
}
