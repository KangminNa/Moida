import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { ExternalFailure, RuleViolation } from '../../platform';
import { HtmlText } from './html-text';
import { WebPageGateway } from './web-page.gateway';
import { WebReach } from './web-reach.policy';
import { WebWall } from './web-wall.policy';

// 주소 읽기(read_url)의 목줄과 받기. 받기는 127.0.0.1의 가짜 사이트로 본다 (시험에서만 루프백을 연다).

const url = (text: string) => new URL(text);

describe('WebReach: 어디까지 열까', () => {
  test('공개 주소는 어디든 연다 (2026-11-21: 모두 비공개를 읽는 같은 에이전트라 지시에 적힌 사이트만이 아니다)', () => {
    WebReach.assertAllowed(url('https://anywhere.example.org/page'));
    WebReach.assertAllowed(url('http://www.blog.co.kr/post'));
  });

  test('아이디가 든 주소와 다른 스킴은 열지 않는다', () => {
    assert.throws(() => WebReach.assertAllowed(url('https://user:pw@example.com/')), RuleViolation);
    assert.throws(() => WebReach.assertAllowed(url('file:///etc/passwd')), RuleViolation);
  });
});

describe('WebWall: 받은 글이 본문인지 (2026-12-11)', () => {
  const long = '본문 '.repeat(200);
  test('로그인 · 사람 확인 화면은 wall', () => {
    assert.equal(WebWall.of('Just a moment...', '', true), 'wall');
    assert.equal(WebWall.of('Sign in - Example', long, true), 'wall');
    assert.equal(WebWall.of('로그인 | 네이버', long, true), 'wall');
    assert.equal(WebWall.of('글', '로그인이 필요합니다.', true), 'wall');
  });
  test('본문 안의 로그인 링크는 wall이 아니고, 짧은 HTML은 shell, 글자 파일은 page', () => {
    assert.equal(WebWall.of('여행기', `${long} 로그인하고 댓글 쓰기`, true), 'page');
    assert.equal(WebWall.of('Login Flow 설계 가이드', long, true), 'page');
    assert.equal(WebWall.of('앱', '불러오는 중', true), 'shell');
    assert.equal(WebWall.of('', 'a,b\n1,2', false), 'page');
  });
});

describe('HtmlText', () => {
  test('스크립트 · 스타일을 버리고 글자와 줄만 남긴다', () => {
    const html = `<html><head><title>제목 &amp; 부제</title><style>p{}</style></head>
      <body><script>alert(1)</script><h1>머리</h1><p>첫&nbsp;문단 &#xAC00;&#45208;</p><!-- 주석 --><ul><li>하나</li><li>둘</li></ul></body></html>`;
    assert.equal(HtmlText.title(html), '제목 & 부제');
    assert.equal(HtmlText.body(html), '머리\n\n첫 문단 가나\n\n하나\n\n둘');
  });
});

describe('HtmlText: 망가진 페이지', () => {
  test('닫히지 않은 태그가 이어져도 한 번만 훑는다 (200만 자)', () => {
    const size = 2_000_000;
    const pages = ['<', '<!--', '<script>', '<title', '<meta ', '<p', '</script ', '<svg><'];
    for (const part of pages) {
      const html = part.repeat(size / part.length);
      const started = performance.now();
      HtmlText.body(html);
      HtmlText.title(html);
      HtmlText.meta(html, ['og:title', 'og:image']);
      const took = performance.now() - started;
      assert.ok(took < 2_000, `${part}: ${Math.round(took)}ms`);
    }
  });

  test('닫히지 않은 주석 · 스크립트 뒤의 글은 남고, 대문자 태그 · 빈칸이 든 닫는 태그도 버린다', () => {
    assert.equal(HtmlText.body('앞<!-- 닫지 않음 <b>뒤</b>'), '앞뒤');
    assert.equal(HtmlText.body('앞<SCRIPT>x < 1</Script  >뒤'), '앞뒤');
    assert.equal(HtmlText.body('<header>머리</header><p>글 1 < 2'), '머리\n\n글 1 < 2');
    assert.equal(HtmlText.meta('<META name="a" content="x"><meta name=b', ['a']), 'x');
  });
});

describe('WebPageGateway: 받기와 내부망 막기', () => {
  let server: Server;
  let base: string;
  const gateway = new WebPageGateway();
  const any = () => {};

  before(async () => {
    process.env[WebPageGateway.TEST_LOOPBACK_ENV] = '1';
    server = createServer((req, res) => {
      const path = req.url ?? '/';
      if (path === '/page') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end('<title>가짜 사이트</title><p>본문 글자</p>');
      }
      if (path === '/euc-kr') {
        res.writeHead(200, { 'content-type': 'text/html' });
        // "한글"을 euc-kr로 (meta로만 알린다)
        return res.end(
          Buffer.concat([
            Buffer.from('<meta charset="euc-kr"><p>'),
            Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]),
            Buffer.from('</p>'),
          ]),
        );
      }
      if (path === '/hop') {
        res.writeHead(302, { location: '/page' });
        return res.end();
      }
      if (path === '/loop') {
        res.writeHead(302, { location: '/loop' });
        return res.end();
      }
      if (path === '/to-metadata') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      if (path === '/pdf') {
        res.writeHead(200, { 'content-type': 'application/pdf' });
        return res.end('%PDF-1.4');
      }
      if (path === '/big') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        return res.end('가'.repeat(WebPageGateway.MAX_BYTES));
      }
      if (path === '/busy') {
        res.writeHead(429, { 'retry-after': '120' });
        return res.end();
      }
      if (path === '/blocked') {
        res.writeHead(403);
        return res.end();
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    delete process.env[WebPageGateway.TEST_LOOPBACK_ENV];
    server.close();
  });

  test('페이지의 제목과 글자를 받는다. 리다이렉트를 따라가고 마지막 주소를 알린다', async () => {
    const page = await gateway.read(url(`${base}/hop`), any);
    assert.deepEqual(
      [page.url, page.title, page.text, page.truncated],
      [`${base}/page`, '가짜 사이트', '본문 글자', false],
    );
  });

  test('meta의 문자 집합(euc-kr)으로 읽는다', async () => {
    assert.equal((await gateway.read(url(`${base}/euc-kr`), any)).text, '한글');
  });

  test('리다이렉트마다 목줄을 다시 묻는다', async () => {
    const seen: string[] = [];
    await gateway.read(url(`${base}/hop`), (u) => void seen.push(u.pathname));
    assert.deepEqual(seen, ['/hop', '/page']);
    await assert.rejects(
      gateway.read(url(`${base}/hop`), (u) => {
        if (u.pathname === '/page') throw new RuleViolation('막음');
      }),
      /막음/,
    );
  });

  test('내부망 · 메타데이터 주소는 직접이든 리다이렉트든 열지 않는다', async () => {
    for (const target of [
      'http://10.0.0.5/',
      'http://169.254.169.254/',
      'http://[fd00::1]/',
      'http://192.168.0.1:8080/',
    ])
      await assert.rejects(gateway.read(url(target), any), /내부망/, target);
    await assert.rejects(gateway.read(url(`${base}/to-metadata`), any), /내부망/);
  });

  test('시험용 루프백 열기를 끄면 127.0.0.1 · localhost도 막힌다', async () => {
    delete process.env[WebPageGateway.TEST_LOOPBACK_ENV];
    try {
      await assert.rejects(gateway.read(url(`${base}/page`), any), /내부망/);
      await assert.rejects(gateway.read(url('http://localhost:9/'), any), /내부망/);
    } finally {
      process.env[WebPageGateway.TEST_LOOPBACK_ENV] = '1';
    }
  });

  test('리다이렉트가 너무 많거나, 글이 아니거나, 없는 페이지면 이유를 알린다', async () => {
    await assert.rejects(gateway.read(url(`${base}/loop`), any), /3번 넘게/);
    await assert.rejects(
      gateway.read(url(`${base}/pdf`), any),
      /글이 아닌 형식이에요 \(application\/pdf\)/,
    );
    await assert.rejects(
      gateway.read(url(`${base}/nothing`), any),
      (e: Error) => e instanceof ExternalFailure && /없는 페이지예요 \(HTTP 404\)/.test(e.message),
    );
  });

  test('막힘 · 속도 제한은 다음에 할 일과 함께 알린다 (되풀이하지 않게, 2026-12-11)', async () => {
    await assert.rejects(
      gateway.read(url(`${base}/busy`), any),
      /HTTP 429, 120초 뒤\). 이 사이트를 되풀이 열지 말고/,
    );
    await assert.rejects(
      gateway.read(url(`${base}/blocked`), any),
      /HTTP 403\). 로그인이 필요한지는 이것만으로 알 수 없어요/,
    );
  });

  test('너무 크면 앞부분만 받고 잘렸다고 알린다', async () => {
    const page = await gateway.read(url(`${base}/big`), any);
    assert.equal(page.truncated, true);
    assert.equal(page.text.length, WebPageGateway.TEXT_MAX);
  });
});
