import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pause } from './backoff';
import {
  BrowserPages,
  type BrowserTab,
  ButtonRef,
  type BrowserPages as Pages,
} from './browser-page';
import { DevToolsSession } from './browser-tabs';
import { BrowserUploads } from './browser-upload';
import { TestChromium } from './testing/test-chromium';

// 승인 뒤 파일 올리기의 브라우저 쪽 (실제 Chromium, 2026-11-30): 붙잡은 파일 칸에 승인 뒤 러너가 넣는다.
// 표준 <input type=file>(숨겨도)과 파일 고르기 창을 띄우는 단추 둘 다. 칸이 바뀌면 넣지 않는다 (사이트에 아무것도 가지 않는다)

const PAGE = `<!doctype html><meta charset="utf-8"><title>글쓰기</title>
<input id="plain" type="file" aria-label="첨부" multiple>
<input id="hidden" type="file" aria-label="숨긴 칸" style="display:none" multiple>
<button id="photo" onclick="document.getElementById('hidden').click()">사진</button>
<p id="got"></p>
<script>
  for (const id of ['plain', 'hidden'])
    document.getElementById(id).addEventListener('change', (e) => {
      document.getElementById('got').textContent = id + ':' + [...e.target.files].map((f) => f.name + '/' + f.size).join(',');
    });
</script>`;

describe('승인 뒤 파일 넣기 (실제 Chromium)', { skip: TestChromium.skip }, () => {
  let chromium: TestChromium;
  let pages: Pages;
  let site: Server;
  let url = '';
  let file = '';
  const signal = () => AbortSignal.timeout(15_000);

  before(async () => {
    chromium = await TestChromium.start();
    pages = new BrowserPages(chromium.endpoint);
    site = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE));
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(site.address() as AddressInfo).port}/write`;
    const dir = mkdtempSync(join(tmpdir(), 'moida-upload-test-'));
    file = join(dir, 'img1.png');
    writeFileSync(file, Buffer.from('89504e470d0a1a0a0000', 'hex'));
  });

  after(async () => {
    await chromium.stop();
    site.close();
  });

  /** 새 탭에 글쓰기 화면을 열고 다 뜰 때까지 */
  const page = async (): Promise<BrowserTab> => {
    const tab = await pages.open(url, signal());
    for (let i = 0; i < 150; i++) {
      const now = (await pages.tabs(signal())).find((t) => t.id === tab.id);
      if (now?.url === url) return now;
      await pause(100);
    }
    return tab;
  };
  /** 화면에 적힌 받은 파일 */
  const got = async (tab: BrowserTab): Promise<string> => {
    const s = await DevToolsSession.open(tab.socket, signal());
    try {
      const r = await s.send('Runtime.evaluate', {
        expression: "document.getElementById('got').textContent",
        returnByValue: true,
      });
      return String((r.result as { value?: unknown }).value ?? '');
    } finally {
      s.close();
    }
  };
  const held = async (tab: BrowserTab, field: ButtonRef) => {
    const h = await pages.hold(tab, field, signal(), { field: true });
    return { tabId: tab.id, pageUrl: h.pageUrl, button: field, fingerprint: h.fingerprint };
  };

  test('표준 파일 칸: 승인 뒤 그 칸에 넣는다', async () => {
    const tab = await page();
    const field = new ButtonRef('button', '첨부', 0);
    const approved = await held(tab, field);
    const result = await new BrowserUploads(pages).put(approved, [file], signal());
    assert.equal(result.outcome, 'clicked', result.reason ?? '');
    assert.equal(await got(tab), 'plain:img1.png/10');
    assert.ok(result.image, '넣은 뒤 화면');
  });

  test('파일 고르기 창을 띄우는 단추: 창을 가로채 숨긴 칸에 넣는다', async () => {
    const tab = await page();
    const approved = await held(tab, new ButtonRef('button', '사진', 0));
    const result = await new BrowserUploads(pages).put(approved, [file], signal());
    assert.equal(result.outcome, 'clicked', result.reason ?? '');
    assert.equal(await got(tab), 'hidden:img1.png/10');
  });

  test('칸이 바뀌었으면 넣지 않는다', async () => {
    const tab = await page();
    const approved = await held(tab, new ButtonRef('button', '첨부', 0));
    const result = await new BrowserUploads(pages).put(
      { ...approved, fingerprint: '0'.repeat(64) },
      [file],
      signal(),
    );
    assert.equal(result.outcome, 'changed');
    assert.equal(await got(tab), '', '아무 파일도 들어가지 않았다');
  });

  test('주소가 다르거나 탭이 닫혔으면 넣지 않는다', async () => {
    const tab = await page();
    const approved = await held(tab, new ButtonRef('button', '첨부', 0));
    const moved = await new BrowserUploads(pages).put(
      { ...approved, pageUrl: `${url}?other` },
      [file],
      signal(),
    );
    assert.equal(moved.outcome, 'changed');
    assert.match(String(moved.reason), /주소/);
    const gone = await new BrowserUploads(pages).put(
      { ...approved, tabId: 'NOSUCHTAB' },
      [file],
      signal(),
    );
    assert.equal(gone.outcome, 'changed');
  });
});
