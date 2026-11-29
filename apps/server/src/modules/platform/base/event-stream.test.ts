import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { describe, test } from 'node:test';
import { EventStream, type StreamEvent } from './event-stream';

// 흘려보내기 (플러그인 API 0.18, 2026-11-29): SSE 글자 · 끝 · 오류 · 연결 유지, 그리고
// 받는 쪽이 느리면 다음 사건을 만들지 않는지 (밀린 것을 쌓지 않는다)

/** 부를 때마다 번호를 하나씩 올려 주는 흘려보내기. 끝(last)이 있으면 그 뒤 null, fail이면 그 번호에서 던진다 */
class Counter extends EventStream {
  asked = 0;
  aborted = false;
  constructor(
    private readonly last = Number.POSITIVE_INFINITY,
    private readonly fail = 0,
    private readonly waitMs = 0,
  ) {
    super();
  }
  protected async next(signal: AbortSignal): Promise<StreamEvent | null> {
    if (this.asked === 0)
      signal.addEventListener('abort', () => {
        this.aborted = true;
      });
    this.asked += 1;
    if (this.waitMs) await new Promise((r) => setTimeout(r, this.waitMs));
    if (this.asked === this.fail) throw new Error('탭과의 연결이 끊겼어요');
    if (this.asked > this.last) return null;
    return { event: 'n', data: { n: this.asked } };
  }
}

async function all(stream: EventStream, keepAliveMs?: number): Promise<string> {
  let text = '';
  for await (const chunk of stream.readable(keepAliveMs)) text += String(chunk);
  return text;
}

describe('EventStream', () => {
  test('사건을 SSE 글자로 내고, null이면 끝낸다', async () => {
    const text = await all(new Counter(2));
    assert.equal(text, ': 연결됨\n\nevent: n\ndata: {"n":1}\n\nevent: n\ndata: {"n":2}\n\n');
  });

  test('던지면 problem 사건(그 글)을 보내고 끝낸다', async () => {
    const text = await all(new Counter(5, 2));
    assert.match(text, /event: problem\ndata: \{"message":"탭과의 연결이 끊겼어요"\}\n\n$/);
    assert.equal((text.match(/event: n/g) ?? []).length, 1);
  });

  test('사건을 기다리는 동안 연결 유지 주석을 보낸다', async () => {
    const text = await all(new Counter(1, 0, 80), 20);
    assert.ok(text.includes(': 연결 유지\n\n'), text);
  });

  test('받는 쪽이 느리면 다음 사건을 묻지 않는다 (쌓지 않는다)', async () => {
    const stream = new Counter();
    const source = stream.readable();
    let written = 0;
    // 한 번 받는 데 30ms 걸리는 받는 쪽 (느린 연결)
    const slow = new Writable({
      highWaterMark: 1,
      write(_chunk, _encoding, done) {
        written += 1;
        setTimeout(done, 30);
      },
    });
    source.pipe(slow);
    await new Promise((r) => setTimeout(r, 300));
    source.unpipe(slow);
    source.destroy();
    // 바로 답하는 next라도 받는 쪽이 가져간 만큼만 (+ 버퍼 한두 개) 묻는다
    assert.ok(stream.asked <= written + 3, `물음 ${stream.asked} · 받음 ${written}`);
    assert.ok(written >= 5, `받음 ${written}`);
  });

  test('끊으면(destroy) next의 signal이 끝난다', async () => {
    const stream = new Counter(Number.POSITIVE_INFINITY, 0, 1_000);
    const source = stream.readable();
    source.resume();
    await new Promise((r) => setTimeout(r, 20));
    source.destroy();
    assert.equal(stream.aborted, true);
  });

  test('MCP 도구의 답(JSON)으로는 쓰지 않는다', () => {
    assert.throws(() => JSON.stringify(new Counter()), /SSE/);
  });
});
