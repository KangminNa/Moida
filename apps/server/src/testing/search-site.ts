import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { type ApiClient, type ApiResult, TestUser } from './api-client';
import { TestMailbox } from './test-mailbox';

// 검색 API 테스트 도구 (Moida 3 S3, docs/검색.md 13b): 기본 도메인을 이 서버 주소로 두고, 약관 · 개인정보처리방침을 열고,
// 메일 코드로 가입한 사람의 브라우저를 만든다. 가입 제한이 곳(IP)마다라 가입마다 X-Forwarded-For로 다른 곳을 싣는다
export class SearchSite {
  /** 테스트 프로세스마다 다른 값: 같은 테스트 DB를 쓰는 다른 파일과 메일이 겹치지 않게 */
  private static readonly RUN = `s${randomBytes(3).toString('hex')}`;
  private static places = 0;
  /** 띄운 서버마다 메일함 하나 (가입 코드를 받는다) */
  private static readonly boxes = new WeakMap<ApiClient, TestMailbox>();

  /** 이 서버의 테스트 메일함 (처음 부르면 붙인다) */
  static mailbox(api: ApiClient): TestMailbox {
    const found = SearchSite.boxes.get(api);
    if (found) return found;
    const box = TestMailbox.install(api);
    SearchSite.boxes.set(api, box);
    return box;
  }

  /** 가입 제한이 곳(IP)마다라 요청마다 다른 곳 (테스트는 앞단 프록시로 믿는 127.0.0.1에서 온다) */
  static nextPlace(): string {
    SearchSite.places += 1;
    const n = SearchSite.places;
    return `10.30.${Math.floor(n / 250)}.${(n % 250) + 1}`;
  }

  private constructor(
    private readonly api: ApiClient,
    readonly owner: TestUser,
    readonly mailbox: TestMailbox,
  ) {}

  /** 사이트 주소를 이 서버로, 약관 둘이 없으면 한 판씩 쓴다 */
  static async open(api: ApiClient, owner: TestUser): Promise<SearchSite> {
    const space = (await api.get('/api/space')).json();
    const put = await api.request('PUT', '/api/space', owner, {
      name: space.name || '검색',
      siteUrl: api.baseUrl,
      version: space.version,
    });
    assert.equal(put.status, 200, put.text);
    const site = new SearchSite(api, owner, SearchSite.mailbox(api));
    const now = (await api.get('/api/readers/terms')).json();
    for (const kind of ['terms', 'privacy'] as const)
      if (!now[kind]) await site.addTerm(kind, `${kind} 첫 판`);
    return site;
  }

  async addTerm(kind: 'terms' | 'privacy', body: string): Promise<ApiResult> {
    const res = await this.api.request('POST', '/api/readers/terms', this.owner, {
      requestId: randomUUID(),
      kind,
      body,
    });
    assert.equal(res.status, 201, res.text);
    return res;
  }

  /** 지금 판 둘 (가입할 때 동의하는 값) */
  async agree(): Promise<{ terms: number; privacy: number }> {
    const now = (await this.api.get('/api/readers/terms')).json();
    return {
      terms: Number((now.terms as { version: number }).version),
      privacy: Number((now.privacy as { version: number }).version),
    };
  }

  static emailOf(name: string): string {
    return `${name.toLowerCase()}@${SearchSite.RUN}.example.com`;
  }

  /** 코드 보내기 → 메일함의 코드 */
  async code(email: string, ip = SearchSite.nextPlace()): Promise<string> {
    const sent = await this.api.request(
      'POST',
      '/api/readers/code',
      TestUser.visitor,
      { email },
      {
        'x-forwarded-for': ip,
      },
    );
    assert.equal(sent.status, 204, sent.text);
    return this.mailbox.codeFor(email.toLowerCase());
  }

  /** 코드 확인 (가입이자 로그인) */
  verify(email: string, code: string, agree: object | null, ip = SearchSite.nextPlace()) {
    return this.api.request(
      'POST',
      '/api/readers/verify',
      TestUser.visitor,
      { email, code, ...(agree ? { agree } : {}) },
      { 'x-forwarded-for': ip },
    );
  }

  /** 가입한 사람의 브라우저 (처음이면 지금 약관에 동의해 가입한다) */
  async reader(name: string): Promise<TestUser> {
    const email = SearchSite.emailOf(name);
    const res = await this.verify(email, await this.code(email), await this.agree());
    assert.equal(res.status, 200, res.text);
    return new TestUser(res.cookies());
  }
}
