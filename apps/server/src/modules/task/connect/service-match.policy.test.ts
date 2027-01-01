import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ConnectorPresets } from '../external-tool/connector-preset.policy';
import { RegistryServer } from '../tool-finder/registry-server.policy';
import { ServiceAsk } from './service-ask.policy';
import { ServiceMatch } from './service-match.policy';

// 이름이나 주소 하나로 공식 MCP 가르기 (docs/MCP.md 13장)

/** 사본의 서버 하나. 이름은 레지스트리의 것, 주소의 호스트 */
const server = (name: string, host: string, title = name, transport = 'streamable-http') =>
  RegistryServer.page({
    servers: [
      { server: { name, title, remotes: [{ type: transport, url: `https://${host}/mcp` }] } },
    ],
  }).servers[0] as RegistryServer;

const of = (q: string, ...servers: RegistryServer[]) => {
  const { official, others } = ServiceMatch.of(ServiceAsk.read(q), servers);
  return [official?.name ?? null, others.map((o) => o.name)];
};

describe('ServiceAsk', () => {
  test('둘러보기에 나오는 서비스는 분류와 한 줄이 함께 있고, 추천 목록의 것은 모두 나온다', () => {
    const kinds = ServiceAsk.KINDS.map((k) => k.key);
    for (const s of ServiceAsk.SERVICES) {
      assert.equal(s.kind === undefined, s.does === undefined, s.key);
      if (s.kind) assert.ok(kinds.includes(s.kind), s.key);
      if (s.preset) assert.ok(s.kind, s.key);
    }
  });

  test('이름 · 한글 이름 · 주소로 같은 서비스를 안다', () => {
    for (const q of ['Jira', '지라', 'atlassian', 'https://myteam.atlassian.net/browse/A-1'])
      assert.equal(ServiceAsk.read(q).title, 'Jira · Confluence', q);
    assert.equal(ServiceAsk.read('네이버 메일').title, '네이버 메일');
    assert.equal(ServiceAsk.read('mail.naver.com').title, '네이버 메일', '더 긴 도메인이 먼저');
    assert.equal(ServiceAsk.read('notnotion.com').title, null);
  });

  test('모르는 주소는 회사의 도메인을 쓰고, 누구나 받는 하위 주소는 그 앱만', () => {
    assert.deepEqual(ServiceAsk.read('https://app.example.co.kr/a').domains, ['example.co.kr']);
    assert.deepEqual(ServiceAsk.read('notion.vercel.app').domains, ['notion.vercel.app']);
    assert.deepEqual(ServiceAsk.read('notion.vercel.app').guesses, []);
  });

  test('사이트 주소는 넣은 것을 그대로, MCP 주소를 넣으면 그 주소에 먼저 묻는다', () => {
    const wiki = ServiceAsk.read('https://wiki.example.com/home');
    assert.equal(wiki.site, 'https://wiki.example.com/home');
    assert.deepEqual(wiki.guesses, ['https://mcp.example.com/mcp', 'https://mcp.example.com/']);
    const mcp = ServiceAsk.read('https://api.example.com/v1/mcp');
    assert.equal(mcp.site, null);
    assert.equal(mcp.guesses[0], 'https://api.example.com/v1/mcp');
    assert.equal(ServiceAsk.read('http://intra.example.com/').site, 'http://intra.example.com/');
    assert.throws(() => ServiceAsk.read(' - '), /이름이나 주소/);
  });

  test('둘러보기의 더하기는 화면에 보이는 이름으로 찾는다', () => {
    for (const s of ServiceAsk.SERVICES) assert.equal(ServiceAsk.read(s.title).title, s.title);
  });

  test('추천 목록의 서비스는 모두 이름으로 찾을 수 있다', () => {
    const keys = new Set(ServiceAsk.SERVICES.map((s) => s.preset).filter(Boolean));
    assert.deepEqual([...keys].sort(), ConnectorPresets.ALL.map((p) => p.key).sort());
    const names = ServiceAsk.SERVICES.flatMap((s) => [...new Set([s.key, ...s.names])]);
    assert.deepEqual(
      names.filter((n, i) => names.indexOf(n) !== i),
      [],
      '같은 이름이 둘',
    );
    assert.deepEqual(
      names.filter((n) => ServiceAsk.plain(n) !== n),
      [],
      '소문자 · 띄어쓰기 없이',
    );
  });
});

describe('ServiceMatch', () => {
  const real = server('com.stripe/mcp', 'mcp.stripe.com', 'Stripe');
  const fake = server('io.github.someone/stripe', 'stripe-mcp.example.com', 'Stripe');

  test('게시자와 주소가 모두 그 회사의 것이면 공식, 나머지는 따로', () => {
    assert.deepEqual(of('stripe', fake, real), ['com.stripe/mcp', ['io.github.someone/stripe']]);
    assert.deepEqual(of('스트라이프', real), ['com.stripe/mcp', []]);
  });

  test('아는 서비스의 이름을 쓴 다른 도메인은 공식이 아니다', () => {
    const squat = server('app.stripe/mcp', 'mcp.stripe.app', 'Stripe');
    const hosted = server('com.stripe/old', 'stripe.hostco.ai', 'Stripe');
    assert.deepEqual(of('stripe', squat, hosted), [null, ['app.stripe/mcp', 'com.stripe/old']]);
  });

  test('모르는 이름: 같은 이름의 도메인이 하나면 위에 올리되 공식이라고 하지 않는다. 둘이거나 누구나 받는 하위 주소면 올리지 않는다', () => {
    const one = server('com.acmely/mcp', 'mcp.acmely.com', 'Acmely');
    const two = server('io.acmely/mcp', 'mcp.acmely.io', 'Acmely');
    const shared = server('app.vercel.acmely/mcp', 'acmely.vercel.app', 'Acmely');
    assert.equal(of('acmely', one)[0], 'com.acmely/mcp');
    assert.equal(ServiceMatch.of(ServiceAsk.read('acmely'), [one]).sure, false);
    assert.equal(ServiceMatch.of(ServiceAsk.read('acmely.com'), [one]).sure, true);
    assert.equal(of('acmely', one, two)[0], null);
    assert.equal(of('acmely', shared)[0], null);
  });

  test('공식이 여럿이면 새 방식이 먼저, 설명에만 나온 것은 남의 것으로도 보이지 않는다', () => {
    const sse = server('com.stripe/a', 'mcp.stripe.com', 'Stripe', 'sse');
    assert.equal(of('stripe', sse, real)[0], 'com.stripe/mcp');
    assert.deepEqual(of('stripe', server('com.other/pay', 'mcp.other.com', 'Pay')), [null, []]);
  });
});
