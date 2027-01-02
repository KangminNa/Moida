import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PageSent } from './page-sent';
import type { PageView } from './page-view';

// 저장을 누른 뒤 서버의 답 (docs/허브.md 8n-8장). 실제 Chromium으로 하는 것은 page-proof.test.ts

type Net = (method: string, params: object, session: string) => void;

function made(bodies: Record<string, string> = {}) {
  const tab = {
    net: null as Net | null,
    dialog: null as object | null,
    answer: async (id: string) => bodies[id] ?? '',
  };
  let waited = 0;
  const sent = new PageSent({ tab } as unknown as PageView, async () => {
    waited += 1;
  });
  sent.start();
  const say: Net = (method, params) => tab.net?.(`Network.${method}`, params, 's1');
  const ask = (requestId: string, more = {}, method = 'POST', path = '/save') =>
    say(
      'requestWillBeSent',
      {
        ...{ requestId, type: 'Fetch', documentURL: 'https://erp.example/form', ...more },
        request: { method, url: `https://erp.example${path}` },
      },
      '',
    );
  const got = (requestId: string, status: number, mimeType = 'application/json') =>
    say('responseReceived', { requestId, response: { status, mimeType } }, '');
  const end = async (requestId: string) => {
    say('loadingFinished', { requestId, encodedDataLength: 10 }, '');
    await new Promise(setImmediate);
  };
  return { sent, tab, say, ask, got, end, waited: () => waited };
}

test('번호는 성공이어도 글이 거절이면 거절로 본다', () => {
  for (const no of [
    { success: false },
    { ok: 'false' },
    { result: 'FAIL' },
    { status: 'error' },
    { error: '권한 없음' },
    { errors: [{ field: 'day' }] },
  ])
    assert.equal(PageSent.refuses(no), true, JSON.stringify(no));
  for (const yes of [
    { success: true },
    { error: null, errors: [] },
    { error: '0', errors: {} },
    { resultCode: 'E100' },
    { message: 'false' },
    [],
    null,
    '실패',
  ])
    assert.equal(PageSent.refuses(yes), false, JSON.stringify(yes));
});

test('같은 사이트의 요청만 저장으로 본다', () => {
  const near = (a: string, b: string) => PageSent.near(`https://${a}/x`, `https://${b}/`);
  assert.equal(near('erp.example', 'erp.example'), true);
  assert.equal(near('api.erp.example', 'erp.example'), true);
  assert.equal(near('api.abc.com', 'www.abc.com'), true);
  assert.equal(near('one.co.kr', 'two.co.kr'), false);
  assert.equal(near('one.com', 'two.com'), false);
  assert.equal(near('stats.example', 'erp.example'), false);
});

test('저장을 누른 뒤의 쓰는 요청만 듣는다', async () => {
  const { sent, ask, got, end } = made();
  ask('0');
  sent.begin();
  assert.equal(sent.state, 'none');
  ask('1', {}, 'GET');
  ask('2', { type: 'Ping' });
  // 누르기 앞부터 답을 기다리던 주소
  ask('3');
  assert.equal(sent.state, 'none');
  ask('4', {}, 'PUT', '/form');
  assert.equal(sent.state, 'waiting');
  got('4', 200);
  await end('4');
  assert.equal(sent.state, 'ok');
  sent.shut();
  ask('5', {}, 'POST', '/other');
  assert.equal(sent.state, 'ok');
});

test('하나라도 거절이면 거절이고, 견줄 것은 줄여서 남긴다', async () => {
  const { sent, ask, got, end } = made({ 1: '{"resultCode":"0000","name":"설치 점검"}', 2: '{}' });
  sent.begin();
  ask('1');
  got('1', 200);
  await end('1');
  assert.equal(sent.marks.length, 1);
  assert.match(sent.marks[0] ?? '', /^[0-9a-f]{12}$/);
  ask('2', {}, 'POST', '/detail');
  got('2', 409);
  await end('2');
  assert.deepEqual([sent.state, sent.status], ['failed', 409]);
});

test('다른 화면으로 보내면 된 것이고, 그만둔 요청은 세지 않고, 끊긴 것은 거절이다', () => {
  const { sent, ask, say } = made();
  sent.begin();
  ask('1', { type: 'Document' });
  ask('1', { type: 'Document', redirectResponse: { status: 303 } }, 'GET', '/list');
  assert.equal(sent.state, 'ok');
  sent.begin();
  ask('2');
  say('loadingFailed', { requestId: '2', canceled: true }, '');
  assert.equal(sent.state, 'none');
  ask('3');
  say('loadingFailed', { requestId: '3' }, '');
  assert.deepEqual([sent.state, sent.status], ['failed', 0]);
});

test('화면이 넘어가면 앞 화면이 보낸 것은 기다리지 않는다. 다른 틀의 것은 그대로다', async () => {
  const { sent, ask, say, got, end } = made();
  const at = (frameId: string, loaderId: string) => ({ frameId, loaderId });
  sent.begin();
  ask('1', at('top', 'old'), 'POST', '/log');
  ask('2', at('inner', 'old'), 'POST', '/inner');
  ask('3', { ...at('top', 'new'), type: 'Document' });
  const response = { status: 200, mimeType: 'text/html' };
  say('responseReceived', { requestId: '3', type: 'Document', response, ...at('top', 'new') }, '');
  await end('3');
  assert.equal(sent.state, 'waiting', '다른 틀의 것은 아직 기다린다');
  got('2', 200);
  await end('2');
  assert.equal(sent.state, 'ok');
});

test('답은 8초까지만 한 번 기다리고, 멈추라면 멈추고, 확인 창이 뜨면 기다리지 않는다', async () => {
  const { sent, tab, ask, waited } = made();
  sent.begin();
  ask('1');
  assert.equal(await sent.answered(), true);
  assert.equal(waited(), Math.ceil(8000 / 90));
  assert.equal(await sent.answered(), false, '같은 저장을 또 기다리지 않는다');
  sent.begin();
  ask('2', {}, 'POST', '/next');
  tab.dialog = {};
  assert.equal(await sent.answered(), false);
  tab.dialog = null;
  await assert.rejects(sent.answered(AbortSignal.abort(new Error('멈춤'))), /멈춤/);
});
