import { RuleViolation } from '../../platform';
import ENGINES from '../engines.json';
import type { AgentTool } from '../task.tables';
import { EngineView } from './ai-login.view';

// 엔진 목록 한 파일 (리팩토링 E1, task/engines.json): 일하는 구독 CLI마다 이름 · 생각 강도 · 모델 · 사용률 창 · 로그인.
// CLI 이름을 코드에 쓰지 않고 여기서 묻는다: 강도 확인(AgentRuntime), 고르는 순서(LeasePolicy · 에이전트 기본값),
// 로그인의 모양(주소 · 코드 · 자격)과 흐름(코드 붙여 넣기 · 기기 코드), 자격의 기간 · 갱신 토큰이 바뀌는지.
// 이름이 DB 값 목록과 같은지는 engines.test가 본다. 러너 쪽(실행 · 출력 · 로그인 명령)은 러너 어댑터가 안다 (E2).

/** engines.json의 로그인 한 줄 */
interface LoginSpec {
  readonly flow: string;
  readonly urls: readonly string[];
  readonly query: boolean;
  readonly userCode: string | null;
  readonly leak: string | null;
  readonly credential: {
    readonly kind: string;
    readonly prefix?: string;
    readonly pattern?: string;
    readonly maxBytes?: number;
    readonly label: string;
  };
  readonly termYears: number | null;
  readonly rotating: boolean;
}

/** engines.json의 API 키 한 줄 (2026-12-01): 구독 로그인 대신 넣는 키의 모양 */
interface ApiKeySpec {
  readonly prefix: string;
  readonly pattern: string;
  readonly label: string;
}

/** engines.json의 엔진 한 줄 */
interface EngineSpec {
  readonly label: string;
  readonly efforts: readonly string[];
  readonly models: readonly (readonly [string, string])[] | null;
  /** 빠름 · 보통 · 최고 등급의 모델 이름 (2026-12-18). 빈 글은 CLI의 기본 */
  readonly tiers: Readonly<Record<string, string>>;
  readonly windows: readonly string[];
  readonly login: LoginSpec;
  readonly apiKey?: ApiKeySpec;
}

/** 엔진의 API 키 (2026-12-01). 키는 바뀌지 않고 만료도 모른다 (회사 콘솔에서 지우면 연결 확인이 실패한다) */
export class EngineApiKey {
  constructor(private readonly spec: ApiKeySpec) {}

  get prefix(): string {
    return this.spec.prefix;
  }

  get label(): string {
    return this.spec.label;
  }

  /** 넣는 키의 모양. 오류 문구에 키를 넣지 않는다 */
  assert(key: string): void {
    if (!new RegExp(this.spec.pattern).test(key))
      throw new RuleViolation(`${this.spec.label} 모양이 아니에요`);
  }
}

/**
 * 엔진의 로그인 (웹 로그인 · 직접 넣는 토큰 · 되돌려 쓰는 자격). 러너가 알리는 주소 · 코드 · 자격은 믿지 않는 입력이라
 * 정해진 모양일 때만 받는다
 */
export class EngineLogin {
  static readonly PASTE_CODE = 'paste_code';
  static readonly DEVICE_CODE = 'device_code';
  /** 웹 로그인 없이 토큰(API 키)을 넣기만 하는 엔진 (gemini, 2026-11-28) */
  static readonly TOKEN_ONLY = 'token';
  private static readonly TOKEN = 'token';
  /** 사람이 브라우저에서 붙여 넣는 코드: 공백 없는 보이는 글자 */
  private static readonly BROWSER_CODE = /^[\x21-\x7E]{4,1024}$/;

  constructor(private readonly spec: LoginSpec) {}

  get flow(): string {
    return this.spec.flow;
  }

  /** 사람이 브라우저에 나온 코드를 붙여 넣는 로그인인가 (아니면 사람이 주소에서 코드를 입력하고 CLI가 스스로 끝난다) */
  get pastesCode(): boolean {
    return this.spec.flow === EngineLogin.PASTE_CODE;
  }

  /** 러너가 로그인 명령을 대신 돌리는 웹 로그인이 있는가 (토큰만 넣는 엔진은 없다) */
  get signsIn(): boolean {
    return this.spec.flow !== EngineLogin.TOKEN_ONLY;
  }

  /** 관리자가 토큰을 직접 넣을 수 있는가 (자격이 토큰 한 줄) */
  get takesToken(): boolean {
    return this.spec.credential.kind === EngineLogin.TOKEN;
  }

  /** 직접 넣는 토큰의 앞부분 (없으면 null): 입력의 모양 검사가 쓴다 */
  get tokenPrefix(): string | null {
    return this.spec.credential.prefix ?? null;
  }

  /** 쓸 때마다 갱신 토큰이 바뀌는 자격인가 (러너가 실행 뒤 되돌려 쓰고, 서버의 로그인으로는 한 번에 하나만 돈다) */
  get rotating(): boolean {
    return this.spec.rotating;
  }

  /** 자격의 만료: 정해진 기간이면 저장한 날부터 (CLI가 남은 기간을 알려 주지 않는다), 스스로 갱신하면 null */
  termFrom(now: Date): Date | null {
    if (this.spec.termYears === null) return null;
    const end = new Date(now);
    end.setUTCFullYear(end.getUTCFullYear() + this.spec.termYears);
    return end;
  }

  /** 관리자에게 보여 줄 로그인 주소. 정해진 출처 · 경로만, 사용자 정보 · 포트 · 조각 없이 */
  assertUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new RuleViolation('로그인 주소의 모양이 아니에요');
    }
    const base = `${parsed.origin}${parsed.pathname}`;
    const plain = !parsed.username && !parsed.password && !parsed.port && !parsed.hash;
    const known = this.spec.urls.includes(base) && (this.spec.query || !parsed.search);
    const leaks = this.spec.leak !== null && url.toLowerCase().includes(this.spec.leak);
    if (!plain || !known || leaks) throw new RuleViolation('알 수 없는 로그인 주소예요');
  }

  /** 화면의 한 번 쓰는 코드: 기기 코드 흐름은 꼭 있고, 그 밖에는 없다 */
  assertUserCode(userCode: string | null): void {
    const pattern = this.spec.userCode;
    const ok =
      pattern === null
        ? userCode === null
        : userCode !== null && new RegExp(pattern).test(userCode);
    if (!ok) throw new RuleViolation('로그인 코드의 모양이 아니에요');
  }

  /** 저장할 자격: 토큰은 정해진 모양, JSON은 크기 안의 객체 */
  assertCredential(credential: string): void {
    const { kind, pattern, maxBytes, label } = this.spec.credential;
    if (kind === EngineLogin.TOKEN) {
      if (!pattern || !new RegExp(pattern).test(credential))
        throw new RuleViolation(`${label} 모양이 아니에요`);
      return;
    }
    if (credential.length > (maxBytes ?? 0)) throw new RuleViolation(`${label}이 너무 커요`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(credential);
    } catch {
      throw new RuleViolation(`${label}의 모양이 아니에요`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      throw new RuleViolation(`${label}의 모양이 아니에요`);
  }

  /**
   * 실행 뒤 되돌려 쓰는 자격이 같은 계정의 것인가 (2026-12-25): 저장된 자격에 적힌 계정 · 사용자와 달라지면 RuleViolation.
   * 자격 파일은 AI가 도는 자리에 있어, 다른 계정으로 로그인한 파일이 서버의 로그인을 바꾸지 못하게 한다.
   * 저장된 자격에 없는 값은 견주지 않는다
   */
  assertSameAccount(before: string, after: string): void {
    const [was, now] = [EngineLogin.accountOf(before), EngineLogin.accountOf(after)];
    if (was.some((id, i) => id !== null && id !== now[i]))
      throw new RuleViolation(
        '다른 계정의 로그인이에요. 바꾸려면 설정 › AI에서 다시 로그인해 주세요',
      );
  }

  /** 자격(JSON)에 적힌 계정과 사용자: tokens.account_id, id_token의 sub. 없거나 읽지 못하면 null */
  private static accountOf(credential: string): readonly (string | null)[] {
    const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
    try {
      const { tokens } = JSON.parse(credential) as { tokens?: Record<string, unknown> };
      const claims = text(tokens?.id_token)?.split('.')[1];
      return [text(tokens?.account_id), claims ? EngineLogin.subOf(claims) : null];
    } catch {
      return [null, null];
    }
  }

  private static subOf(claims: string): string | null {
    try {
      const { sub } = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
      return typeof sub === 'string' && sub !== '' ? sub : null;
    } catch {
      return null;
    }
  }

  /** 사람이 붙여 넣은 브라우저 코드 (엔진과 상관없이 같은 모양) */
  static assertBrowserCode(code: string): void {
    if (!EngineLogin.BROWSER_CODE.test(code))
      throw new RuleViolation('공백 없이 브라우저에 나온 코드를 그대로 붙여 넣어 주세요');
  }
}

/** 일하는 구독 CLI 하나 */
export class Engine {
  readonly login: EngineLogin;
  /** API 키로도 돌 수 있으면 그 모양, 아니면 null */
  readonly apiKey: EngineApiKey | null;

  constructor(
    readonly name: AgentTool,
    private readonly spec: EngineSpec,
  ) {
    this.login = new EngineLogin(spec.login);
    this.apiKey = spec.apiKey ? new EngineApiKey(spec.apiKey) : null;
  }

  /** API 키를 받는 엔진의 키 모양. 아니면 RuleViolation */
  requireApiKey(): EngineApiKey {
    if (this.apiKey === null) throw new RuleViolation(`${this.name}는 API 키를 받지 않아요`);
    return this.apiKey;
  }

  /** 화면에 보일 이름 */
  get label(): string {
    return this.spec.label;
  }

  get efforts(): readonly string[] {
    return this.spec.efforts;
  }

  /** 고를 수 있는 모델 (CLI 기본인 빈 글은 빼고). 모델을 고르지 않는 엔진이면 빈 목록 */
  get models(): readonly string[] {
    return (this.spec.models ?? []).map(([value]) => value).filter((v) => v !== '');
  }

  /**
   * CLI에 넘길 모델 이름: 등급(fast · normal · best)이면 이 엔진의 그 등급 모델, 아니면 받은 그대로 (2026-12-18).
   * 대화 · 맡기기는 엔진과 상관없이 등급으로 고르고, 이름은 일을 내줄 때 여기서 바꾼다
   */
  modelFor(model: string): string {
    return Engines.isTier(model) ? (this.spec.tiers[model] ?? '') : model;
  }

  /** 이 엔진이 이 생각 강도를 받는가 (빈 글은 CLI의 기본이라 늘 받는다). 아니면 RuleViolation */
  assertEffort(effort: string): void {
    if (effort !== '' && !this.spec.efforts.includes(effort))
      throw new RuleViolation(`${this.name}의 생각 강도는 ${this.spec.efforts.join(' · ')}만 돼요`);
  }

  view(): EngineView {
    const s = this.spec;
    return new EngineView(
      this.name,
      s.label,
      s.efforts,
      s.models,
      s.tiers,
      s.windows,
      s.login.flow,
      this.login.takesToken,
      this.apiKey === null ? null : { label: this.apiKey.label, prefix: this.apiKey.prefix },
    );
  }
}

// biome-ignore lint/complexity/noStaticOnlyClass: 엔진 목록을 한 파일에서 읽는 한 곳
export class Engines {
  private static readonly ALL: readonly Engine[] = Object.entries(
    ENGINES.engines as unknown as Readonly<Record<string, EngineSpec>>,
  ).map(([name, spec]) => new Engine(name as AgentTool, spec));

  /** 모델 등급 (낮은 것부터): 모든 엔진이 같은 이름으로 고른다 */
  static readonly TIERS = ['fast', 'normal', 'best'] as const;

  static isTier(model: string): model is (typeof Engines.TIERS)[number] {
    return (Engines.TIERS as readonly string[]).includes(model);
  }

  /** 파일 순서 = 고르는 순서 */
  static list(): readonly Engine[] {
    return Engines.ALL;
  }

  static names(): readonly AgentTool[] {
    return Engines.ALL.map((e) => e.name);
  }

  /** 기본 엔진 (첫 줄): 새 에이전트, 에이전트 없는 일을 돌릴 서버의 로그인을 고를 때 먼저 */
  static preferred(): AgentTool {
    return Engines.ALL[0]?.name ?? ('' as AgentTool);
  }

  /** 갱신 토큰이 바뀌는 자격의 엔진들 */
  static rotating(): readonly string[] {
    return Engines.ALL.filter((e) => e.login.rotating).map((e) => e.name);
  }

  /** 이름으로 엔진. 목록에 없으면 null (입력의 모양 검사가 쓴다) */
  static find(name: string): Engine | null {
    return Engines.ALL.find((e) => e.name === name) ?? null;
  }

  /** 이름으로 엔진. 목록에 없으면 RuleViolation */
  static of(name: string): Engine {
    const engine = Engines.find(name);
    if (!engine) throw new RuleViolation(`AI 도구는 ${Engines.names().join(' · ')} 중 하나예요`);
    return engine;
  }
}
