import { createHash } from 'node:crypto';
import type { PageView } from './page-view';

// 저장을 누른 뒤 서버의 답 (docs/허브.md 8n-8장). 화면은 먼저 "저장했습니다"를 띄우고 서버는 거절하는 사이트가 있고,
// 답이 늦으면 아무 일도 없는 것처럼 보여 한 번 더 누르게 된다. 페이지가 스스로 보낸 요청의 답만 듣는다: 앱이 요청을 만들어
// 보내지 않고, 주소와 답의 글은 남기거나 모델에게 보내지 않는다

type Json = Readonly<Record<string, unknown>>;
export type SentState = 'none' | 'waiting' | 'ok' | 'failed';

interface Write {
  readonly path: string;
  readonly session: string;
  /** 보낸 틀과 그때의 문서 */
  readonly frame: string;
  readonly page: string;
  state: SentState;
  status: number;
  marks: readonly string[];
}

const WRITES = /^(POST|PUT|PATCH|DELETE)$/;
/** 답을 기다리는 시간. 모델이 한 번 답하는 시간의 두 배쯤 (ms) */
const ANSWER_MS = 8000;
const POLL_MS = 90;
/** 이보다 긴 답은 읽지 않는다 (byte) */
const BODY_MAX = 200_000;
/** 됐는지를 말하는 칸의 이름 · 안 됐다는 값 */
const VERDICT = /^(ok|success|succeeded|result|status|code)$|(code|cd|status|result|yn)$/i;
const NO = /^(fail|error|ng$|false$)/i;
const VALUE_MAX = 20;
/** 오류 칸에 적는 "없음" */
const NONE = /^(0|n|no|none|null|false)?$/i;
/** 여러 사이트가 나눠 쓰는 주소의 끝 */
const SHARED = /^((co|or|go|ac|ne|re|pe|com|net|org|gov|edu)\.)?\w+$/;

export class PageSent {
  private readonly all = new Map<string, Write>();
  private mine: Write[] = [];
  /** 누르기 앞부터 답을 기다리던 주소: 저장이 아니라 소식을 기다리는 요청이다 */
  private polls: ReadonlySet<string> = new Set();
  private open = false;
  /** 이 저장의 답을 기다린 시간 */
  private used = 0;

  constructor(
    private readonly view: PageView,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 듣기 시작. 새 탭으로 옮겨 갔으면 그 탭을 듣는다 */
  start(): void {
    this.view.tab.net = (method, params, session) => this.heard(method, params, session);
  }

  /** 저장을 누르기 바로 앞 */
  begin(): void {
    this.start();
    this.polls = new Set([...this.all.values()].map((w) => w.path));
    this.mine = [];
    this.used = 0;
    this.open = true;
  }

  /** 저장 뒤에 다른 것을 했다: 그 뒤의 요청은 저장의 것이 아니다 */
  shut(): void {
    this.open = false;
  }

  /** 답이 올 때까지. 기다렸으면 true: 페이지를 다시 읽어야 한다 */
  async answered(signal?: AbortSignal): Promise<boolean> {
    const from = this.used;
    for (; this.state === 'waiting' && this.used < ANSWER_MS; this.used += POLL_MS) {
      signal?.throwIfAborted();
      if (this.view.tab.dialog) break;
      await this.wait(POLL_MS);
    }
    return this.used > from;
  }

  get state(): SentState {
    const has = (s: SentState) => this.mine.some((w) => w.state === s);
    return has('failed') ? 'failed' : has('waiting') ? 'waiting' : has('ok') ? 'ok' : 'none';
  }

  /** 거절한 답의 번호. 번호는 성공인데 글이 거절이면 0 */
  get status(): number {
    const status = this.mine.find((w) => w.state === 'failed')?.status ?? 0;
    return status >= 400 ? status : 0;
  }

  /** 됐는지를 말하는 칸들. 값은 견줄 수만 있게 줄여 둔다 */
  get marks(): readonly string[] {
    return [...new Set(this.mine.flatMap((w) => w.marks))];
  }

  private heard(method: string, p: Json, session: string): void {
    const id = `${session} ${p.requestId}`;
    const one = this.all.get(id);
    if (method === 'Network.requestWillBeSent') {
      // 저장하고 다른 화면으로 보냈다
      if (one && p.redirectResponse) this.done(id, one, p.redirectResponse as Json);
      else this.asked(id, p, session);
    } else if (!one) {
      // 저장한 뒤 옮겨 간 화면 (GET)
      const at = { frame: String(p.frameId), page: String(p.loaderId) };
      if (method === 'Network.responseReceived' && p.type === 'Document') this.left(at);
    } else if (method === 'Network.responseReceived') {
      const { status, mimeType } = p.response as { status: number; mimeType: string };
      one.status = status;
      if (p.type === 'Document') this.left(one);
      if (/event-stream/.test(mimeType)) this.all.delete(id);
    } else if (method === 'Network.loadingFinished') void this.read(id, one, p);
    else if (method === 'Network.loadingFailed') {
      this.all.delete(id);
      // 화면을 옮기며 그만둔 것은 됐는지 알 수 없다
      if (p.canceled === true) this.mine = this.mine.filter((w) => w !== one);
      else one.state = 'failed';
    }
  }

  private asked(id: string, p: Json, session: string): void {
    const { method, url } = p.request as { method: string; url: string };
    if (!WRITES.test(method) || !/^(XHR|Fetch|Document)$/.test(String(p.type))) return;
    if (!PageSent.near(url, String(p.documentURL))) return;
    const { origin, pathname } = new URL(url);
    const one: Write = {
      ...{ path: origin + pathname, session },
      ...{ frame: String(p.frameId), page: String(p.loaderId) },
      ...{ state: 'waiting', status: 0, marks: [] },
    };
    this.all.set(id, one);
    if (this.open && !this.polls.has(one.path)) this.mine.push(one);
  }

  /** 그 틀의 화면이 바뀌었다: 앞 화면이 보낸 것은 답이 와도 들리지 않으니 됐는지 알 수 없다 */
  private left({ frame, page }: Pick<Write, 'frame' | 'page'>): void {
    const gone = (w: Write) => w.state === 'waiting' && w.frame === frame && w.page !== page;
    for (const [id, w] of this.all) if (gone(w)) this.all.delete(id);
    this.mine = this.mine.filter((w) => !gone(w));
  }

  private async read(id: string, one: Write, p: Json): Promise<void> {
    let answer: unknown = null;
    if (this.mine.includes(one) && one.status < 400 && Number(p.encodedDataLength) <= BODY_MAX) {
      const got = await this.view.tab.answer(String(p.requestId), one.session).catch(() => null);
      try {
        answer = JSON.parse(got ?? 'null');
      } catch {
        // JSON이 아닌 답은 번호만 본다
      }
    }
    this.done(id, one, { status: one.status }, answer);
  }

  private done(id: string, one: Write, { status }: Json, answer: unknown = null): void {
    this.all.delete(id);
    one.status = Number(status);
    one.marks = PageSent.verdicts(answer).map(([k, v]) => PageSent.key(`${k}=${v}`));
    one.state = one.status >= 400 || PageSent.refuses(answer) ? 'failed' : 'ok';
  }

  /** 번호는 성공이지만 글이 거절이다 */
  static refuses(answer: unknown): boolean {
    if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) return false;
    const { error, errors } = answer as Json;
    const says = (v: unknown) =>
      Array.isArray(v) || (typeof v === 'object' && v !== null)
        ? Object.keys(v).length > 0
        : !NONE.test(String(v ?? '').trim());
    return says(error) || says(errors) || PageSent.verdicts(answer).some(([, v]) => NO.test(v));
  }

  private static verdicts(answer: unknown): readonly (readonly [string, string])[] {
    if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) return [];
    return Object.entries(answer).flatMap(([k, v]) => {
      if (!VERDICT.test(k) || !['string', 'number', 'boolean'].includes(typeof v)) return [];
      const text = String(v);
      return text.length <= VALUE_MAX ? [[k, text] as const] : [];
    });
  }

  private static key(text: string): string {
    return createHash('sha256').update(text).digest('hex').slice(0, 12);
  }

  /** 같은 사이트인가. www · api처럼 앞만 다른 것은 같다. 방문 집계는 대개 다른 사이트로 간다 */
  static near(url: string, page: string): boolean {
    const [a, b] = [URL.parse(url)?.hostname, URL.parse(page)?.hostname];
    if (!a || !b) return false;
    if (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)) return true;
    const up = (host: string) => host.split('.').slice(1).join('.');
    return up(a) === up(b) && !SHARED.test(up(a));
  }
}
