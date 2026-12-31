import { basename } from 'node:path';
import { inside } from '../shot/shot-page';
import type { Json, Stack } from './cdp-shapes';
import { mentions } from './file-mention';
import type { Heard, Place } from './problem';
import type { SourceFinder } from './source-finder';

// 페이지에서 나는 문제를 듣는다 (docs/허브.md 5d-10장): 던져진 오류 · 콘솔 오류 · 실패한 요청.
// 같은 일이 여러 모양으로 온다: React는 같은 오류를 다시 던지고 콘솔에 "The above error occurred…"를 더 적는다

interface Asked {
  readonly url: string;
  readonly type: string;
  readonly stack: Stack | undefined;
}

/** 콘솔에 넘긴 것 하나. preview는 객체의 앞의 몇 칸 */
interface Shown {
  readonly value?: unknown;
  readonly description?: string;
  readonly preview?: {
    readonly description?: string;
    readonly properties?: readonly { readonly name: string; readonly value?: string }[];
  };
}

const TEXT_MAX = 300;
/** 브라우저가 스스로 받는 것 */
const OWN = /^\/(favicon\.ico|apple-touch-icon.*|\.well-known\/.*)$|\.map$/;
const NOT_JSON = /Unexpected token '?<|is not valid JSON|JSON\.parse: unexpected character/;
/** 앞의 요청이 까닭일 만큼 가까운 시간 */
const NEAR_MS = 4000;
const SAME_MS = 1500;
const BUILD = /^\[(vite|hmr|webpack|turbopack|svelte|fast refresh)/i;
const FILE_IN =
  /((?:[A-Za-z]:)?[\\/][^\s:"'()]+\.(?:tsx?|jsx?|mjs|vue|svelte|astro|css|scss)):(\d+)(?::\d+)?/;

export class ProblemEar {
  private readonly asked = new Map<string, Asked>();
  /** 마지막으로 HTML이 온 데이터 요청 */
  private html: { readonly path: string; readonly stack: Stack | undefined; at: number } | null =
    null;
  private last: { readonly text: string; readonly at: number } | null = null;

  constructor(
    private readonly finder: SourceFinder,
    private readonly folder: string,
    private readonly hide: (text: string) => string,
    private readonly tell: (heard: Heard) => void,
  ) {}

  heard(method: string, p: Json): void {
    switch (method) {
      case 'Debugger.scriptParsed':
        this.finder.parsed(p);
        return;
      case 'Runtime.exceptionThrown':
        this.thrown(p.exceptionDetails as Json | undefined);
        return;
      case 'Runtime.consoleAPICalled':
        if (p.type === 'error') this.logged(p);
        return;
      case 'Network.requestWillBeSent': {
        const from = p.initiator as { stack?: Stack } | undefined;
        const url = String((p.request as Json | undefined)?.url);
        this.asked.set(String(p.requestId), { url, type: String(p.type), stack: from?.stack });
        return;
      }
      case 'Network.responseReceived':
        this.answered(p);
        return;
      case 'Network.loadingFinished':
        this.asked.delete(String(p.requestId));
        return;
      case 'Network.loadingFailed':
        this.failed(p);
    }
  }

  private thrown(d: Json | undefined): void {
    const thrown = d?.exception as Json | undefined;
    const text = this.line(
      String(thrown?.description ?? thrown?.value ?? d?.text ?? '알 수 없는 오류'),
    );
    const stack = d?.stackTrace as Stack | undefined;
    if (NOT_JSON.test(text) && this.html && Date.now() - this.html.at < NEAR_MS) {
      const { path, stack: from } = this.html;
      this.say('json', `JSON이 아니라 HTML이 왔어요 · ${path}`, path, () =>
        this.finder.places(from),
      );
      return;
    }
    this.last = { text, at: Date.now() };
    this.say('throw', text, ProblemEar.own(stack), () => this.finder.places(stack));
  }

  private logged(p: Json): void {
    const whole = ProblemEar.said(p.args);
    const text = this.line(whole);
    if (!text) return;
    const { last } = this;
    if (last && Date.now() - last.at < SAME_MS)
      if (whole.includes(last.text) || /^The above error occurred/.test(text)) return;
    const stack = p.stackTrace as Stack | undefined;
    // 개발 서버가 콘솔에 적은 빌드 오류에는 파일과 줄이 글로 들어 있다
    const said = FILE_IN.exec(whole);
    this.say(
      'console',
      text,
      ProblemEar.own(stack),
      async () => {
        const file = said?.[1] ? this.finder.file(`file://${said[1].replace(/\\/g, '/')}`) : null;
        return file ? [{ file, line: Number(said?.[2]) }] : this.finder.places(stack);
      },
      BUILD.test(text),
    );
  }

  private answered(p: Json): void {
    const id = String(p.requestId);
    const res = p.response as { url?: string; status?: number; mimeType?: string } | undefined;
    const asked = this.asked.get(id);
    const at = URL.parse(res?.url ?? '');
    if (!at || !inside(at.href) || OWN.test(at.pathname)) return;
    const status = Number(res?.status);
    if (status >= 400) this.request(`응답 ${status}`, at, asked);
    else if (/^(XHR|Fetch)$/.test(String(p.type)) && res?.mimeType === 'text/html')
      this.html = { path: at.pathname, stack: asked?.stack, at: Date.now() };
  }

  private failed(p: Json): void {
    const asked = this.asked.get(String(p.requestId));
    this.asked.delete(String(p.requestId));
    const at = URL.parse(asked?.url ?? '');
    // 바깥은 일부러 막았고, 페이지를 옮기며 그만둔 것은 문제가 아니다
    if (!at || p.canceled === true || !inside(at.href) || OWN.test(at.pathname)) return;
    if (String(p.errorText) === 'net::ERR_ABORTED') return;
    this.request('답이 없음', at, asked);
  }

  private request(what: string, at: URL, asked: Asked | undefined): void {
    const path = this.hide(decodeURI(at.pathname)).slice(0, 120);
    this.say(
      'net',
      `${what} · ${path}`,
      path,
      async () => {
        const from = await this.finder.places(asked?.stack);
        // 그 주소가 저장소의 파일이면 그 파일이 까닭이다 (빌드하지 못한 모듈)
        const own = what === '답이 없음' ? null : this.finder.file(at.pathname);
        if (own && asked?.type === 'Script') return [{ file: own, line: null }, ...from];
        const code = /^(XHR|Fetch)$/.test(asked?.type ?? '');
        return from.length > 0 && code ? from : [...(await this.mention(at)), ...from];
      },
      asked?.type === 'Script',
    );
  }

  /** 그림처럼 부른 코드가 남지 않는 요청은 그 이름을 적은 줄로 */
  private mention(at: URL): Promise<Place[]> {
    return at.pathname === '/' ? Promise.resolve([]) : mentions(this.folder, basename(at.pathname));
  }

  private say(
    kind: Heard['kind'],
    text: string,
    where: string,
    places: () => Promise<readonly Place[]>,
    build = false,
  ): void {
    this.tell({ kind, text, key: `${kind}|${where}|${text}`, places, build });
  }

  private line(text: string): string {
    const first = text.split('\n').find((l) => l.trim()) ?? '';
    return this.hide(first.replace(/\s+/g, ' ').trim()).slice(0, TEXT_MAX);
  }

  /** 고친 뒤에도 같은 이름이게 줄 번호 없이 */
  private static own(stack: Stack | undefined): string {
    const frame = stack?.callFrames.find((f) => f.url && !/node_modules|\/@/.test(f.url));
    return URL.parse(frame?.url ?? '')?.pathname ?? '';
  }

  private static shown({ value, description, preview }: Shown): string {
    const has = preview?.description === 'Object' ? preview.properties : undefined;
    if (has?.length) return `{${has.map((p) => `${p.name}: ${p.value}`).join(', ')}}`;
    return String(value ?? description ?? '');
  }

  /** console.error('%s …', a): 자리마다 넣어 읽는다 */
  private static said(args: unknown): string {
    if (!Array.isArray(args)) return '';
    const [first, ...rest] = args.map((a: Shown) => ProblemEar.shown(a));
    const filled = (first ?? '').replace(/%[csdifoO]/g, (m) => {
      const next = rest.shift() ?? '';
      return m === '%c' ? '' : next;
    });
    return [filled, ...rest].join(' ');
  }
}
