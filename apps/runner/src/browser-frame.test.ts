import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { pause } from './backoff';
import { BrowserPages, type BrowserTab, ButtonProblem, ButtonRef } from './browser-page';
import { DevToolsSession } from './browser-tabs';
import { TestChromium } from './testing/test-chromium';

// iframe 안 버튼 (2026-11-30, 실제 Chromium): 글쓰기 화면이 통째로 iframe 안에 있는 사이트(블로그 편집기처럼)에서
// 같은 출처 iframe · 다른 출처 iframe(OOPIF) 안의 버튼을 붙잡고, 승인 뒤 같은 프레임 · 같은 버튼일 때만 누른다.
// 누른 자리는 탭 화면 기준이라 iframe의 자리(여백 · 테두리)를 더해야 맞는다. 사이트에 요청이 갔는지로 눌렀는지를 본다.

const EDITOR = (
  action: string,
) => `<!doctype html><html><head><meta charset="utf-8"><title>편집</title></head><body>
<p>본문 편집기</p><form action="${action}" method="post" target="_top"><input id="title" name="title" value="시험 글">
<button type="submit" style="margin:60px 0 0 80px">발행</button></form></body></html>`;

const frame = (src: string, name: string, left: number) =>
  `<iframe name="${name}" src="${src}" style="position:absolute;left:${left}px;top:150px;width:420px;height:320px;border:7px solid #ccc;padding:5px"></iframe>`;

describe('iframe 안 버튼 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let site: Server;
  let url: string;
  let away: string;
  let pages: BrowserPages;
  const posts: string[] = [];
  const signal = () => AbortSignal.timeout(20_000);
  const publish = new ButtonRef('button', '발행', 0);

  before(async () => {
    site = createServer((req, res) => {
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (c) => {
          body += c;
        });
        req.on('end', () => {
          posts.push(`${req.headers.host}${req.url} ${body}`);
          res
            .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
            .end('<p>발행했어요</p>');
        });
        return;
      }
      const port = (site.address() as AddressInfo).port;
      const html = (body: string) =>
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
      if (req.url === '/editor') return html(EDITOR('/publish'));
      if (req.url === '/editor2') return html(EDITOR('/elsewhere'));
      if (req.url === '/same') return html(`<h1>블로그</h1>${frame('/editor', 'mainFrame', 120)}`);
      if (req.url === '/cross')
        return html(`<h1>블로그</h1>${frame(`http://localhost:${port}/editor`, 'mainFrame', 200)}`);
      if (req.url === '/plain') return html('<p>광고</p>');
      if (req.url === '/nest')
        return html(
          `<iframe src="/plain"></iframe><iframe></iframe>${frame('/editor', 'editor', 0)}`,
        );
      if (req.url === '/crossnest')
        return html(`<h1>지도</h1>${frame(`http://localhost:${port}/nest`, 'entry', 40)}`);
      if (req.url === '/two')
        return html(`${frame('/editor', 'first', 0)}${frame('/editor', 'second', 500)}`);
      html('<p>없음</p>');
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    const port = (site.address() as AddressInfo).port;
    url = `http://127.0.0.1:${port}`;
    away = `http://localhost:${port}`;
    chromium = await TestChromium.start();
    pages = new BrowserPages(chromium.endpoint);
  });

  after(async () => {
    await chromium.stop();
    site.closeAllConnections();
    site.close();
  });

  async function opened(path: string): Promise<BrowserTab> {
    const tab = await pages.open(`${url}${path}`, signal());
    await pause(1200);
    return (await pages.tabs(signal())).find((t) => t.id === tab.id) as BrowserTab;
  }

  async function run(tab: BrowserTab, expression: string): Promise<unknown> {
    const s = await DevToolsSession.open(tab.socket, signal());
    const read = await s.send('Runtime.evaluate', { expression, returnByValue: true });
    s.close();
    return (read.result as { value?: unknown } | undefined)?.value;
  }

  const press = (tab: BrowserTab, held: { pageUrl: string; fingerprint: string }) =>
    pages.press(
      { tabId: tab.id, pageUrl: held.pageUrl, button: publish, fingerprint: held.fingerprint },
      signal(),
    );

  test('같은 출처 iframe 안의 버튼을 붙잡고, 승인 뒤 iframe 자리를 더한 곳을 눌러 보낸다', async () => {
    posts.length = 0;
    const tab = await opened('/same');
    const held = await pages.hold(tab, publish, signal(), { origins: [url], checks: ['시험 글'] });
    assert.ok(held.box.x > 120, `탭 화면 기준 자리: ${JSON.stringify(held.box)}`);
    assert.equal(held.frame, `${url}/editor`, '붙잡은 프레임을 기록한다');
    const result = await press(tab, held);
    assert.equal(result.outcome, 'clicked', result.reason ?? '');
    await pause(300);
    assert.deepEqual(posts, [
      `127.0.0.1:${url.split(':')[2]}/publish title=%EC%8B%9C%ED%97%98+%EA%B8%80`,
    ]);
  });

  test('다른 출처 iframe(OOPIF) 안의 버튼: 그 출처도 허용돼야 붙잡고, 승인 뒤 누른다', async () => {
    posts.length = 0;
    const tab = await opened('/cross');
    await assert.rejects(pages.hold(tab, publish, signal(), { origins: [url] }), (e: unknown) => {
      assert.ok(e instanceof ButtonProblem);
      assert.match(e.message, /허용 출처 밖/);
      return true;
    });
    const held = await pages.hold(tab, publish, signal(), { origins: [url, away] });
    assert.ok(held.box.x > 200, JSON.stringify(held.box));
    const result = await press(tab, held);
    assert.equal(result.outcome, 'clicked', result.reason ?? '');
    await pause(300);
    assert.equal(posts.length, 1, '다른 출처 프레임의 버튼이 눌렸다');
    assert.match(posts[0] ?? '', /^localhost:\d+\/publish /);
  });

  test('다른 출처 iframe 안에 iframe이 여럿이어도(접근성 트리가 멈춤) DOM으로 찾아 붙잡고 누른다', async () => {
    posts.length = 0;
    const tab = await opened('/crossnest');
    const held = await pages.hold(tab, publish, signal(), { origins: [url, away] });
    const result = await press(tab, held);
    assert.equal(result.outcome, 'clicked', result.reason ?? '');
    await pause(300);
    assert.equal(posts.length, 1, '품은 iframe 안의 버튼이 눌렸다');
    assert.match(posts[0] ?? '', /^localhost:\d+\/publish /);
  });

  test('승인 뒤 iframe이 다른 문서로 바뀌면(같은 이름 버튼이라도) 누르지 않는다', async () => {
    posts.length = 0;
    const tab = await opened('/same');
    const held = await pages.hold(tab, publish, signal(), { origins: [url] });
    await run(tab, "document.querySelector('iframe').src = '/editor2'");
    await pause(800);
    const result = await press(tab, held);
    assert.equal(result.outcome, 'changed');
    assert.match(result.reason ?? '', /버튼이 달라요/);
    assert.deepEqual(posts, [], '사이트에 요청이 가지 않았다');
  });

  test('여러 프레임에 같은 버튼이 있으면 frame 없이는 붙잡지 않고, frame을 적으면 그 프레임에서 붙잡는다', async () => {
    posts.length = 0;
    const tab = await opened('/two');
    await assert.rejects(pages.hold(tab, publish, signal(), { origins: [url] }), (e: unknown) => {
      assert.ok(e instanceof ButtonProblem);
      assert.match(e.message, /여러 프레임.*first.*second/);
      return true;
    });
    const second = new ButtonRef('button', '발행', 0, 'second');
    const held = await pages.hold(tab, second, signal(), { origins: [url] });
    assert.ok(held.box.x > 500, JSON.stringify(held.box));
    // 누를 때는 frame 없이 온다 (서버에 남는 것은 역할 · 이름 · 순번): 지문이 맞는 프레임의 버튼을 누른다
    const result = await press(tab, held);
    assert.equal(result.outcome, 'clicked', result.reason ?? '');
    await pause(300);
    assert.equal(posts.length, 1);
  });
});
