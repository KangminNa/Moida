import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';

// 허브 기기 로그인 (H1): 서버의 OAuth(PKCE)로 scope "hub"를 요청한다 (packages/cli의 DeviceLogin과 같은 흐름).
// 스스로 등록 → 브라우저의 승인 화면 → 이 컴퓨터(127.0.0.1)로 돌아온 코드 → 토큰.
// 지난 세션 붙이기(F1)는 같은 흐름으로 지난 세션 읽기(memory)만 하는 기기를 따로 만든다 (LoginProfile).
// 받은 권한이 허브 모양(hub sessions, T7부터 delegate, M2부터 run까지)이 아니면 버린다: 옛 서버가 넓은 토큰을 주는 일을 막는다.
// 열쇠는 이 컴퓨터의 파일(0600) 하나에 두고, 연결할 때마다 끝나 가면 새로 받는다.

/** 서버가 허브 기기에 주는 권한 (account DeviceScopes.PROFILES.hub). delegate는 T7부터, run은 M2부터, 옛 서버는 없다 */
const GRANTED = new Set(['hub', 'sessions', 'delegate', 'run']);
/** 받은 권한이 허브 모양인가: hub · sessions가 있고 그 밖에는 delegate · run뿐 */
const hubShaped = (scope: unknown): boolean => {
  if (typeof scope !== 'string') return false;
  const got = scope.split(' ');
  return got.includes('hub') && got.includes('sessions') && got.every((s) => GRANTED.has(s));
};

/** 어떤 기기를 만드나: 요청할 권한 이름, 받은 권한이 맞는지, 화면에 쓸 이름 */
export interface LoginProfile {
  readonly scope: string;
  readonly fits: (scope: unknown) => boolean;
  readonly what: string;
}
export const HUB_PROFILE: LoginProfile = { scope: 'hub', fits: hubShaped, what: '허브' };
/** 지난 세션 읽기만 하는 기기 (F1, docs/세션.md 11장) */
export const MEMORY_PROFILE: LoginProfile = {
  scope: 'memory',
  fits: (scope) => scope === 'memory',
  what: '지난 세션 읽기',
};
const WAIT_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;
/** 끝나기 이만큼 전이면 새로 받는다 */
const EARLY_MS = 5 * 60_000;

export class LoginError extends Error {}

/** 허브의 열쇠 파일 한 개 */
export interface HubCredential {
  readonly site: string;
  readonly tokenEndpoint: string;
  readonly clientId: string;
  readonly device: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
}

/** 승인 화면을 여는 길 (셸이 주거나, 없으면 운영체제의 기본 브라우저) */
export type OpenBrowser = (url: string) => void;

export const systemBrowser: OpenBrowser = (url) => {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? // cmd /c start는 주소의 &를 명령 구분자로 읽어 client_id 앞에서 잘랐다 (2026-12-18)
          ['rundll32', ['url.dll,FileProtocolHandler', url]]
        : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
  } catch {
    // 열지 못하면 사람이 출력된 주소를 연다
  }
};

export class HubLogin {
  /** 같은 때 여럿이 물어도 갱신 토큰은 한 번만 내민다: 두 번 내밀면 서버가 훔친 것으로 보고 기기를 끊는다 */
  private refreshing: Promise<string> | null = null;

  constructor(
    private readonly file: string,
    private readonly openBrowser: OpenBrowser = systemBrowser,
    private readonly waitMs = WAIT_MS,
    private readonly profile = HUB_PROFILE,
  ) {}

  /** 서버에 허브 기기를 만든다. 승인 주소는 say로도 알린다 (브라우저가 안 열릴 때) */
  async login(site: string, device: string, say: (line: string) => void): Promise<HubCredential> {
    const origin = new URL(site).origin;
    const meta = await send(`${origin}/.well-known/oauth-authorization-server`, { method: 'GET' });
    const endpoint = (key: string) => {
      const value = meta[key];
      if (typeof value !== 'string') throw new LoginError(`서버의 OAuth 안내에 ${key}가 없어요`);
      return value;
    };
    const { what } = this.profile;
    const back = await Loopback.open(what);
    try {
      const client = await send(
        endpoint('registration_endpoint'),
        json({ client_name: device, redirect_uris: [back.uri] }),
      );
      const clientId = String(client.client_id ?? '');
      const verifier = randomBytes(32).toString('base64url');
      const state = randomBytes(16).toString('base64url');
      const url = new URL(endpoint('authorization_endpoint'));
      // 운영체제에 그대로 넘기는 주소다: 웹 주소가 아니면 서버가 이 컴퓨터의 파일이나 앱을 열 수 있다
      if (!/^https?:$/.test(url.protocol))
        throw new LoginError('서버가 알려 준 승인 주소가 웹 주소가 아니에요');
      for (const [key, value] of Object.entries({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: back.uri,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        state,
        scope: this.profile.scope,
      }))
        url.searchParams.set(key, value);
      say(`브라우저에서 ${what} "${device}"를 승인해 주세요. 열리지 않으면 이 주소: ${url}`);
      this.openBrowser(url.toString());
      const answer = await back.wait(this.waitMs);
      if (answer.get('state') !== state)
        throw new LoginError('승인 응답이 이 요청의 것이 아니에요');
      const issuer = answer.get('iss');
      if (issuer && issuer !== meta.issuer)
        throw new LoginError('다른 서버가 보낸 승인 응답이에요');
      if (answer.get('error'))
        throw new LoginError(
          `${what} 기기를 만들지 못했어요: ${answer.get('error_description') ?? answer.get('error')}`,
        );
      const token = await send(
        endpoint('token_endpoint'),
        form({
          grant_type: 'authorization_code',
          code: answer.get('code') ?? '',
          redirect_uri: back.uri,
          client_id: clientId,
          code_verifier: verifier,
        }),
      );
      if (!this.profile.fits(token.scope))
        throw new LoginError(`서버가 ${what}를 모르는 버전이에요. 서버를 새 버전으로 올려 주세요`);
      const credential = this.credentialOf(token, {
        site: origin,
        tokenEndpoint: endpoint('token_endpoint'),
        clientId,
        device,
        refreshToken: '',
      });
      this.save(credential);
      return credential;
    } finally {
      back.close();
    }
  }

  /** 저장한 열쇠. 없으면 null */
  read(): HubCredential | null {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as HubCredential;
    } catch {
      return null;
    }
  }

  /** 연결에 쓸 토큰: 끝나 가면 새로 받아 저장한다. 열쇠가 없거나 거절되면 LoginError (다시 로그인) */
  async token(now = Date.now()): Promise<string> {
    const saved = this.read();
    if (!saved) throw new LoginError(`${this.profile.what} 로그인이 없어요`);
    if (Date.parse(saved.expiresAt) - now > EARLY_MS) return saved.accessToken;
    this.refreshing ??= this.refresh(saved, now).finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async refresh(saved: HubCredential, now: number): Promise<string> {
    const token = await send(
      saved.tokenEndpoint,
      form({
        grant_type: 'refresh_token',
        refresh_token: saved.refreshToken,
        client_id: saved.clientId,
      }),
    );
    const credential = this.credentialOf(token, saved, now);
    // 받는 사이 로그아웃했거나 다른 계정으로 로그인했으면 그 파일을 덮지 않는다
    if (this.read()?.refreshToken === saved.refreshToken) this.save(credential);
    return credential.accessToken;
  }

  private credentialOf(
    token: Record<string, unknown>,
    base: Pick<HubCredential, 'site' | 'tokenEndpoint' | 'clientId' | 'device' | 'refreshToken'>,
    now = Date.now(),
  ): HubCredential {
    return {
      site: base.site,
      tokenEndpoint: base.tokenEndpoint,
      clientId: base.clientId,
      device: base.device,
      accessToken: String(token.access_token ?? ''),
      refreshToken:
        typeof token.refresh_token === 'string' ? token.refresh_token : base.refreshToken,
      expiresAt: new Date(now + Number(token.expires_in ?? 3600) * 1000).toISOString(),
    };
  }

  /** 로그아웃: 열쇠 파일을 지운다 (서버의 기기는 웹에서 지운다). 없으면 그대로 */
  forget(): void {
    rmSync(this.file, { force: true });
  }

  /** 다른 사람이 읽지 못하게 (0600), 반쯤 쓴 파일이 남지 않게 옮겨 쓴다 */
  private save(credential: HubCredential): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(credential, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}

/** 브라우저가 돌아올 127.0.0.1의 빈 포트. 한 번 받으면 닫는다 */
class Loopback {
  private constructor(
    private readonly server: ReturnType<typeof createServer>,
    private readonly answer: Promise<URLSearchParams>,
  ) {}

  static async open(what: string): Promise<Loopback> {
    let deliver: (query: URLSearchParams) => void = () => {};
    const answer = new Promise<URLSearchParams>((done) => {
      deliver = done;
    });
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const ok = url.searchParams.has('code');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><meta charset="utf-8"><title>Moida</title><p>${ok ? `${what} 연결이 끝났어요. 이 창을 닫아도 돼요.` : '연결하지 못했어요. Moida 앱을 봐 주세요.'}</p>`,
      );
      deliver(url.searchParams);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return new Loopback(server, answer);
  }

  get uri(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/callback`;
  }

  async wait(waitMs: number): Promise<URLSearchParams> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new LoginError('승인을 기다리다 그만뒀어요')), waitMs);
    });
    try {
      return await Promise.race([this.answer, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  close(): void {
    this.server.close();
    this.server.closeAllConnections();
  }
}

function json(body: object): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function form(values: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(values).toString(),
  };
}

/** 4xx는 LoginError(다시 로그인할 일), 닿지 않음 · 5xx는 Error(나중에 다시) */
async function send(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`서버에 닿지 않아요: ${new URL(url).origin} (${(error as Error).message})`);
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status >= 500) throw new Error(`서버가 답하지 못했어요 (${res.status})`);
  if (!res.ok) {
    const why = body.error_description ?? body.message ?? body.error ?? res.status;
    throw new LoginError(`로그인이 거절됐어요: ${String(why)}`);
  }
  return body;
}
