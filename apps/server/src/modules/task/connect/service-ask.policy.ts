import { RuleViolation } from '../../platform';
import { RegistryServer } from '../tool-finder/registry-server.policy';
import NAMES from './service-names.json';

interface ServiceName {
  readonly key: string;
  readonly title: string;
  readonly domains: readonly string[];
  readonly names: readonly string[];
  readonly site?: string;
  readonly preset?: string;
  /** 둘러보기의 분류와 한 줄. 회사가 직접 만든 MCP가 있는 것에만 */
  readonly kind?: string;
  readonly does?: string;
}

// 사람이 넣은 이름이나 주소 읽기 (docs/MCP.md 13장). 아는 이름이면 그 서비스의 도메인까지, 주소면 그 주소의 도메인을 안다
export class ServiceAsk {
  static readonly SERVICES: readonly ServiceName[] = NAMES.services;
  static readonly KINDS: readonly { readonly key: string; readonly title: string }[] = NAMES.kinds;
  static readonly MAX = 300;
  /** 나라 도메인의 두 번째 자리 (example.co.kr은 세 마디가 한 이름이다) */
  private static readonly SECOND = /^(co|com|or|org|ne|net|go|gov|ac|edu|re|pe)$/;

  /** 누구나 하위 주소를 받는 곳. 앞 마디가 서비스 이름이어도 그 회사의 것이라고 볼 수 없다 */
  private static readonly SHARED = new Set(
    'vercel.app github.io workers.dev pages.dev netlify.app herokuapp.com fly.dev onrender.com web.app firebaseapp.com run.app appspot.com azurewebsites.net cloudfront.net amazonaws.com replit.app repl.co railway.app deno.dev lovable.app glitch.me ngrok.app ngrok.io ngrok-free.app trycloudflare.com hf.space gitlab.io surge.sh'.split(
      ' ',
    ),
  );

  private constructor(
    readonly text: string,
    /** 넣은 주소. 이름을 넣었으면 null */
    readonly url: URL | null,
    private readonly known: ServiceName | null,
  ) {}

  static read(raw: string): ServiceAsk {
    const text = raw.trim();
    const url = ServiceAsk.urlOf(text);
    if (!url) {
      const plain = ServiceAsk.plain(text);
      if (plain === '') throw new RuleViolation('서비스 이름이나 주소를 넣어 주세요');
      const known = ServiceAsk.SERVICES.find((s) =>
        [s.key, ServiceAsk.plain(s.title), ...s.names].includes(plain),
      );
      return new ServiceAsk(text, null, known ?? null);
    }
    const all = ServiceAsk.SERVICES.flatMap((s) => s.domains.map((domain) => ({ s, domain })));
    const [best] = all
      .filter(({ domain }) => RegistryServer.under(ServiceAsk.hostOf(url), domain))
      .sort((a, b) => b.domain.length - a.domain.length);
    return new ServiceAsk(text, url, best?.s ?? null);
  }

  /** 이름은 소문자로, 띄어쓰기 · 점 · 줄을 뺀다 */
  static plain(text: string): string {
    return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  }

  /** 회사 하나의 도메인: mcp.notion.com → notion.com, a.example.co.kr → example.co.kr */
  static rootOf(host: string): string {
    const parts = host.split('.');
    const long = (parts.at(-1)?.length ?? 0) === 2 && ServiceAsk.SECOND.test(parts.at(-2) ?? '');
    const root = parts.slice(long ? -3 : -2).join('.');
    return ServiceAsk.SHARED.has(root) ? parts.slice(-3).join('.') : root;
  }

  /** 누구나 받는 하위 주소인가 */
  static shared(host: string): boolean {
    return ServiceAsk.SHARED.has(host.split('.').slice(-2).join('.'));
  }

  private static urlOf(text: string): URL | null {
    if (/\s/.test(text) || !/[./]/.test(text)) return null;
    const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
    if (!URL.canParse(full)) return null;
    const url = new URL(full);
    if (!/^https?:$/.test(url.protocol)) return null;
    return RegistryServer.DOMAIN.test(url.hostname) || /^https?:\/\//i.test(text) ? url : null;
  }

  private static hostOf(url: URL): string {
    return url.hostname.replace(/^www\./, '');
  }

  get title(): string | null {
    return this.known?.title ?? null;
  }

  get preset(): string | null {
    return this.known?.preset ?? null;
  }

  /** 이름이나 도메인으로 아는 서비스인가 */
  get isKnown(): boolean {
    return this.known !== null;
  }

  /** 이 서비스의 도메인들. 모르는 이름이면 비어 있다 */
  get domains(): readonly string[] {
    if (this.known) return this.known.domains;
    return this.url ? [ServiceAsk.rootOf(ServiceAsk.hostOf(this.url))] : [];
  }

  /** 사본에서 찾을 낱말. 아는 이름이면 영어 이름으로도 */
  get words(): readonly string[] {
    if (this.known) return [this.known.key];
    if (this.url) return [this.domains[0]?.split('.')[0] ?? ''].filter((w) => w.length > 1);
    return this.text.split(/\s+/).filter(Boolean).slice(0, 5);
  }

  /** 사이트로 쓸 주소: 넣은 주소가 먼저 */
  get site(): string | null {
    if (this.url && !this.looksMcp) return this.url.toString();
    return this.known?.site ?? null;
  }

  /** 넣은 주소가 MCP의 주소처럼 생겼는가 */
  private get looksMcp(): boolean {
    return (
      this.url !== null && /(^|[./-])(mcp|sse)([./-]|$)/.test(this.url.host + this.url.pathname)
    );
  }

  /** 레지스트리에 없을 때 물어볼 주소: 넣은 주소, 그리고 그 도메인의 mcp. */
  get guesses(): readonly string[] {
    const typed = this.url?.protocol === 'https:' && this.looksMcp ? [this.url.toString()] : [];
    const own = this.domains.filter((d) => !ServiceAsk.shared(d));
    const roots = own.map(ServiceAsk.rootOf).filter((d, i, all) => all.indexOf(d) === i);
    const made = roots.slice(0, 2).flatMap((d) => [`https://mcp.${d}/mcp`, `https://mcp.${d}/`]);
    return [...new Set([...typed, ...made])];
  }
}
