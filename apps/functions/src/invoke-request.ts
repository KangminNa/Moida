/** 요청이 틀렸다 (400) */
export class BadInvoke extends Error {}

// 서버가 보내는 호출 하나 (POST /invoke, docs/앱함수.md 3장). 모양만 본다: 이 함수를 불러도 되는지는 서버가 정했다.
// 파일 이름은 코드 자리(functions/ 아래) 밖으로 나가지 못하게, 해시는 sha256 16진 64자만 받는다.
// 비밀값 · 토큰은 Deno의 표준 입력으로만 넘기고 어디에도 적지 않는다.
export class InvokeRequest {
  static readonly NAME = /^[a-z][a-z0-9_]{0,39}$/;
  static readonly HASH = /^[0-9a-f]{64}$/;
  /** functions/ 아래 상대 이름: 마디마다 점으로 시작하지 않는 글자 · 숫자 · _ · - · . */
  static readonly PATH =
    /^functions\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\/){0,8}[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;
  static readonly HOST =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  static readonly FILES_MAX = 200;
  static readonly TIMEOUT_MAX_MS = 60_000;

  private constructor(
    readonly app: string,
    readonly fn: string,
    readonly file: string,
    readonly code: Readonly<Record<string, string>>,
    readonly outbound: readonly string[],
    readonly timeoutMs: number,
    /** Deno에 표준 입력으로 넘길 것 (토큰 · 비밀값 · 입력 · 계기 · 회원) */
    readonly job: Readonly<{
      input: unknown;
      trigger: unknown;
      member: { id: string } | null;
      secrets: Readonly<Record<string, string>>;
      token: string;
    }>,
  ) {}

  static from(raw: unknown): InvokeRequest {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new BadInvoke('본문은 객체예요');
    const body = raw as Record<string, unknown>;
    const app = InvokeRequest.text(body.app, 'app', InvokeRequest.UUID);
    const fn = InvokeRequest.text(body.fn, 'fn', InvokeRequest.NAME);
    const file = InvokeRequest.text(body.file, 'file', InvokeRequest.PATH);
    const code = InvokeRequest.codeOf(body.code);
    if (!(file in code)) throw new BadInvoke('file이 code에 없어요');
    const outbound = InvokeRequest.listOf(body.outbound, 'outbound', InvokeRequest.HOST, 20);
    const timeoutMs = Number(body.timeoutMs ?? 10_000);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > InvokeRequest.TIMEOUT_MAX_MS)
      throw new BadInvoke('timeoutMs가 틀려요');
    const token = InvokeRequest.text(body.token, 'token', /^[A-Za-z0-9._-]{16,2048}$/);
    const secrets = InvokeRequest.secretsOf(body.secrets);
    const member = body.member as { id?: unknown } | null | undefined;
    if (member != null && (typeof member.id !== 'string' || !InvokeRequest.UUID.test(member.id)))
      throw new BadInvoke('member가 틀려요');
    return new InvokeRequest(app, fn, file, code, outbound, timeoutMs, {
      input: body.input ?? null,
      trigger: body.trigger ?? { kind: 'call' },
      member: member ? { id: member.id as string } : null,
      secrets,
      token,
    });
  }

  /** 비밀값 목록 (로그에서 가린다) */
  get secretValues(): readonly string[] {
    return Object.values(this.job.secrets);
  }

  private static text(value: unknown, name: string, shape: RegExp): string {
    if (typeof value !== 'string' || !shape.test(value)) throw new BadInvoke(`${name}가 틀려요`);
    return value;
  }

  private static codeOf(raw: unknown): Record<string, string> {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new BadInvoke('code는 파일 이름 → 해시예요');
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length === 0 || entries.length > InvokeRequest.FILES_MAX)
      throw new BadInvoke('code의 파일 수가 틀려요');
    for (const [path, hash] of entries)
      if (
        !InvokeRequest.PATH.test(path) ||
        path.split('/').some((part) => part === '..' || part === '.') ||
        typeof hash !== 'string' ||
        !InvokeRequest.HASH.test(hash)
      )
        throw new BadInvoke(`code가 틀려요: ${path}`);
    return Object.fromEntries(entries) as Record<string, string>;
  }

  private static listOf(raw: unknown, name: string, shape: RegExp, max: number): string[] {
    const list = raw ?? [];
    if (!Array.isArray(list) || list.length > max) throw new BadInvoke(`${name}가 틀려요`);
    for (const value of list)
      if (typeof value !== 'string' || !shape.test(value)) throw new BadInvoke(`${name}가 틀려요`);
    return list as string[];
  }

  private static secretsOf(raw: unknown): Record<string, string> {
    const secrets = raw ?? {};
    if (secrets === null || typeof secrets !== 'object' || Array.isArray(secrets))
      throw new BadInvoke('secrets가 틀려요');
    for (const [name, value] of Object.entries(secrets))
      if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name) || typeof value !== 'string' || value.length > 8192)
        throw new BadInvoke('secrets가 틀려요');
    return secrets as Record<string, string>;
  }
}
