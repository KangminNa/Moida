import { BaseRequest, InvalidRequest } from '../../platform';
import type { FunctionCaller, FunctionDeclared } from './app-function-set';

const NAME = /^[a-z][a-z0-9_]{0,39}$/;
const SECRET = /^[A-Z][A-Z0-9_]{0,63}$/;
/** 함수에 넘기는 입력(JSON)의 크기 */
const INPUT_BYTES = 64 * 1024;

function nameOf(raw: string, field: string, shape: RegExp): string {
  if (!shape.test(raw)) throw new InvalidRequest(new Map([[field, '이름이 틀려요']]));
  return raw;
}

function inputOf(raw: unknown): unknown {
  const value = raw === undefined ? null : raw;
  if (Buffer.byteLength(JSON.stringify(value) ?? 'null') > INPUT_BYTES)
    throw new InvalidRequest(new Map([['input', `입력은 ${INPUT_BYTES / 1024}KB까지예요`]]));
  return value;
}

/**
 * 이벤트 blog.app_code.shown의 함수 몫 (docs/앱함수.md 2장): 보이게 된 버전의 functions · outbound · secrets · code.
 * 모양은 blog가 버전을 쌓을 때 본 것이라 여기서는 칸만 고른다. 함수마다 코드 파일(functions/<이름>.ts → .js)을 붙인다.
 * 함수 칸이 없던 옛 이벤트(칸이 없음)는 빈 묶음이다
 */
export class FunctionsShownInput extends BaseRequest {
  private constructor(
    readonly appId: string,
    readonly seq: number,
    /** 보인 순서 (ShownOrder). 2026-11-29 전에 쌓인 사건에는 없다 */
    readonly order: number | null,
    readonly functions: Readonly<Record<string, FunctionDeclared>>,
    readonly outbound: readonly string[],
    readonly secrets: readonly string[],
    readonly code: Readonly<Record<string, string>>,
    /** 함수가 부를 수 있는 모듈 (moida.json modules의 플러그인 이름) */
    readonly modules: readonly string[],
  ) {
    super();
  }

  static from(raw: unknown): FunctionsShownInput {
    const data = (raw ?? {}) as Record<string, unknown>;
    const object = (v: unknown) =>
      v !== null && typeof v === 'object' && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : {};
    const strings = (v: unknown) =>
      Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [];
    const code = Object.fromEntries(
      Object.entries(object(data.code)).filter(([, hash]) => typeof hash === 'string'),
    ) as Record<string, string>;
    const functions: Record<string, FunctionDeclared> = {};
    for (const [name, spec] of Object.entries(object(data.functions))) {
      const file = [`functions/${name}.ts`, `functions/${name}.js`].find((f) => f in code);
      const s = object(spec);
      if (!NAME.test(name) || !file) continue;
      functions[name] = {
        call: (s.call === false ? false : (s.call ?? 'member')) as FunctionCaller | false,
        schedule: s.schedule ? (object(s.schedule) as FunctionDeclared['schedule']) : null,
        on: strings(s.on),
        webhook: s.webhook === true,
        // 앱 권한은 회원의 호출에만 (blog의 AppFunctionsSpec이 먼저 막는다)
        as: s.as === 'app' && s.call === 'member' ? ('app' as const) : null,
        file,
      };
    }
    return BaseRequest.read(
      data,
      (f) =>
        new FunctionsShownInput(
          f.uuid('appId'),
          f.integer('seq', 0, 2_147_483_647),
          f.optionalInteger('order', 1, 2_147_483_647),
          functions,
          strings(data.outbound),
          strings(data.secrets),
          code,
          strings(data.modules).filter((m) => /^[a-z][a-z0-9-]{1,39}$/.test(m)),
        ),
    );
  }
}

/** POST api/community/fn/:name (앱 화면) · api/community/admin/:appId/functions/:name/run (콘솔): 부를 함수와 입력(본문 그대로) */
export class FunctionCallInput extends BaseRequest {
  private constructor(
    readonly name: string,
    readonly input: unknown,
  ) {
    super();
  }

  static from(name: string, body: unknown): FunctionCallInput {
    return new FunctionCallInput(nameOf(name, 'name', NAME), inputOf(body));
  }
}

/**
 * POST api/fn-hooks/:appId/:name: 웹훅 (docs/앱함수.md 4장). 본문은 바이트 그대로 글자로(서명 확인은 함수가 비밀값으로 한다),
 * 머리글은 쿠키 · 인증 · 프록시가 붙인 것을 뺀 것만, 256KB까지 (HttpSetup)
 */
export class HookInput extends BaseRequest {
  private static readonly DROPPED =
    /^(cookie|authorization|proxy-|x-forwarded-|x-real-ip|host$|connection$|x-moida-)/;

  private constructor(
    readonly appId: string,
    readonly name: string,
    readonly request: Readonly<{
      method: string;
      headers: Readonly<Record<string, string>>;
      query: Readonly<Record<string, string>>;
      body: string;
    }>,
  ) {
    super();
  }

  static from(
    appId: string,
    name: string,
    req: { method: string; headers: unknown; query: unknown; body?: unknown },
  ): HookInput {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((req.headers ?? {}) as Record<string, unknown>))
      if (!HookInput.DROPPED.test(key.toLowerCase()) && typeof value === 'string')
        headers[key.toLowerCase()] = value.slice(0, 4096);
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries((req.query ?? {}) as Record<string, unknown>))
      if (typeof value === 'string') query[key.slice(0, 100)] = value.slice(0, 2000);
    const body = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : req.body === undefined || req.body === null
        ? ''
        : JSON.stringify(req.body);
    return BaseRequest.read(
      { appId },
      (f) =>
        new HookInput(f.uuid('appId'), nameOf(name, 'name', NAME), {
          method: req.method.toUpperCase(),
          headers,
          query,
          body,
        }),
    );
  }
}

/** api/community/admin/:appId/functions… : 관리할 앱 */
export class FunctionAppInput extends BaseRequest {
  private constructor(readonly appId: string) {
    super();
  }

  static from(appId: string): FunctionAppInput {
    return BaseRequest.read({ appId }, (f) => new FunctionAppInput(f.uuid('appId')));
  }
}

/** PUT · DELETE api/community/admin/:appId/secrets/:name: 비밀값 넣기({ value }) · 지우기 */
export class SecretInput extends BaseRequest {
  private constructor(
    readonly appId: string,
    readonly name: string,
    /** 지우기면 null */
    readonly value: string | null,
  ) {
    super();
  }

  static from(appId: string, name: string, body: unknown | null): SecretInput {
    const raw = body === null ? null : (body as { value?: unknown } | undefined)?.value;
    if (raw !== null && (typeof raw !== 'string' || raw.length === 0 || raw.length > 8192))
      throw new InvalidRequest(new Map([['value', '비밀값은 1~8192자의 글자예요']]));
    const value = typeof raw === 'string' ? raw : null;
    return BaseRequest.read(
      { appId },
      (f) => new SecretInput(f.uuid('appId'), nameOf(name, 'name', SECRET), value ?? null),
    );
  }
}

/** GET api/fn/files/:hash: 함수 칸이 받아 가는 코드 파일 */
export class FunctionFileInput extends BaseRequest {
  private constructor(readonly hash: string) {
    super();
  }

  static from(hash: string): FunctionFileInput {
    if (!/^[0-9a-f]{64}$/.test(hash))
      throw new InvalidRequest(new Map([['hash', '해시가 틀려요']]));
    return new FunctionFileInput(hash);
  }
}

/** POST api/fn/modules/:plugin/:action (함수의 moida.module(플러그인).동작(값)): 플러그인 이름 · 동작 이름 · 입력 객체 */
export class ModuleCallInput extends BaseRequest {
  private static readonly PLUGIN = /^[a-z][a-z0-9-]{1,39}$/;
  private static readonly ACTION = /^[a-zA-Z][a-zA-Z0-9_]{0,59}$/;

  private constructor(
    readonly plugin: string,
    readonly action: string,
    readonly input: object,
  ) {
    super();
  }

  static from(plugin: string, action: string, body: unknown): ModuleCallInput {
    const errors = new Map<string, string>();
    if (!ModuleCallInput.PLUGIN.test(plugin)) errors.set('plugin', '플러그인 이름 모양이 아니에요');
    if (!ModuleCallInput.ACTION.test(action)) errors.set('action', '동작 이름 모양이 아니에요');
    const input = body ?? {};
    if (typeof input !== 'object' || Array.isArray(input))
      errors.set('body', '입력은 객체여야 해요');
    if (errors.size > 0) throw new InvalidRequest(errors);
    return new ModuleCallInput(plugin, action, input as object);
  }
}

/** 이벤트 community.app_data.changed: 회원이 앱 데이터의 줄을 넣거나 고쳤다 (그 표 · 바뀜을 듣는 함수를 부른다) */
export class RowChangedInput extends BaseRequest {
  private constructor(
    readonly appId: string,
    readonly table: string,
    readonly op: string,
    readonly rowId: string,
  ) {
    super();
  }

  static from(raw: unknown): RowChangedInput {
    const data = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(data, (f) => {
      const op = f.text('op', 10);
      if (op !== 'insert' && op !== 'update') f.reject('op', 'insert · update예요');
      return new RowChangedInput(f.uuid('appId'), f.text('table', 40), op, f.uuid('rowId'));
    });
  }
}
