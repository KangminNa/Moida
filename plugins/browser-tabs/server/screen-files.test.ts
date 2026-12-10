import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { FakeCdp } from './fake-cdp';
import { BrowserScreenGateway } from './screen.gateway';
import { ScreenCastGateway } from './screen-cast.gateway';
import { ScreenFilesPut } from './screen-files';
import { ScreenStream } from './screen-stream';

// 사람이 콘솔 화면에서 파일 올리기 (2026-12-10): 화면 연결이 파일 고르기 창을 가로채고, 뜬 칸을 흘려받기로 알리고,
// 받은 조각을 그 칸에 넣는다. 번호가 다르거나 페이지가 바뀌면 넣지 않는다

let cdp: FakeCdp;
let cast: ScreenCastGateway;
const A = 'A'.repeat(32);
const waitFor = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(ok());
};
/** A 탭에 붙은 연결 (번호는 흘려받기 없이 연결에서 읽는다) */
const liveCast = () =>
  (
    cast as unknown as {
      casts: Map<string, Promise<{ chooser: { id: number; node: number } | null }>>;
    }
  ).casts.get(A);
/** 흘려받기에서 chooser 사건이 올 때까지 */
async function chooserEvent(stream: ScreenStream, signal: AbortSignal) {
  for (;;) {
    const event = await (
      stream as unknown as { next(s: AbortSignal): Promise<{ event: string; data: unknown }> }
    ).next(signal);
    if (event.event === 'chooser') return event.data as { id: number | null; multiple: boolean };
  }
}

before(async () => {
  cdp = await FakeCdp.start();
  cast = new ScreenCastGateway(new BrowserScreenGateway('127.0.0.1', cdp.port));
});
after(() => cdp.close());

describe('파일 고르기 (사람)', () => {
  test('붙으면 파일 고르기 창을 가로채고, 뜬 칸을 chooser 사건으로 알린다', async () => {
    await cast.frame(A, 0, 2_000);
    await waitFor(() =>
      cdp.calls.some(
        (c) => c.method === 'Page.setInterceptFileChooserDialog' && c.params.enabled === true,
      ),
    );
    const stream = new ScreenStream(
      new BrowserScreenGateway('127.0.0.1', cdp.port),
      cast,
      A,
      ScreenCastGateway.fitOf(null, false),
    );
    const stop = new AbortController();
    const seen = chooserEvent(stream, stop.signal);
    cdp.emit(A, 'Page.fileChooserOpened', {
      frameId: 'F',
      mode: 'selectMultiple',
      backendNodeId: 7,
    });
    const opened = await seen;
    assert.equal(opened.multiple, true);
    assert.ok(typeof opened.id === 'number' && opened.id > 0);
    stop.abort();
  });

  test('조각을 넣고 done이면 그 칸에 넣고 끝낸다. 끝난 번호로는 다시 넣지 못한다', async () => {
    cdp.emit(A, 'Page.fileChooserOpened', { frameId: 'F', mode: 'selectSingle', backendNodeId: 9 });
    const put = new ScreenFilesPut(cast);
    const live = await liveCast();
    await waitFor(() => live?.chooser?.node === 9);
    const id = live?.chooser?.id ?? 0;
    cdp.called = 4;
    const data = Buffer.from('사진').toString('base64');
    const part = put.input({
      tab: A,
      chooser: id,
      step: 'part',
      name: 'a.jpg',
      type: 'image/jpeg',
      data,
      last: true,
    });
    assert.deepEqual((await put.run(null, null as never, part)).toJSON(), {
      ok: true,
      placed: null,
    });
    const call = cdp.calls.findLast((c) => c.method === 'Runtime.callFunctionOn');
    const args = ((call?.params.arguments ?? []) as { value: unknown }[]).map((a) => a.value);
    assert.deepEqual(args.slice(0, 6), ['part', 'a.jpg', 'image/jpeg', data, true, false]);
    assert.equal(
      cdp.calls.findLast((c) => c.method === 'DOM.resolveNode')?.params.backendNodeId,
      9,
    );
    cdp.called = 1;
    const done = put.input({ tab: A, chooser: id, step: 'done' });
    assert.deepEqual((await put.run(null, null as never, done)).toJSON(), { ok: true, placed: 1 });
    assert.equal(live?.chooser, null);
    await assert.rejects(put.run(null, null as never, done), /파일 고르기가 닫혔어요/);
    cdp.called = null;
  });

  test('한도를 넘으면 422로 알리고 끝낸다', async () => {
    cdp.emit(A, 'Page.fileChooserOpened', {
      frameId: 'F',
      mode: 'selectSingle',
      backendNodeId: 11,
    });
    const live = await liveCast();
    await waitFor(() => live?.chooser?.node === 11);
    const id = live?.chooser?.id ?? 0;
    cdp.called = 'bytes';
    const put = new ScreenFilesPut(cast);
    const part = put.input({
      tab: A,
      chooser: id,
      step: 'part',
      name: 'big.pdf',
      data: 'QQ==',
      last: false,
    });
    await assert.rejects(put.run(null, null as never, part), /MB까지 올려요/);
    assert.equal(live?.chooser, null);
    cdp.called = null;
  });

  test('맨 위 페이지가 바뀌면 파일 고르기가 없어진다', async () => {
    cdp.emit(A, 'Page.fileChooserOpened', {
      frameId: 'F',
      mode: 'selectSingle',
      backendNodeId: 12,
    });
    const live = await liveCast();
    await waitFor(() => live?.chooser?.node === 12);
    cdp.emit(A, 'Page.frameNavigated', { frame: { id: 'F', url: 'https://example.com/next' } });
    await waitFor(() => live?.chooser === null);
  });

  test('입력: 모르는 걸음 · base64가 아닌 조각은 400', () => {
    const put = new ScreenFilesPut(cast);
    assert.throws(() => put.input({ tab: A, chooser: 1, step: 'open' }));
    assert.throws(() =>
      put.input({ tab: A, chooser: 1, step: 'part', name: 'a', data: '<script>', last: true }),
    );
  });
});
