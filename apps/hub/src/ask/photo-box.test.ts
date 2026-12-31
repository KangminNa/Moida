import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppMessage } from '../app-message';
import type { RestAnswer } from '../ship/app-pulls';
import { PhotoBox, type PhotoView, readPhoto } from './photo-box';

// 붙인 사진을 조각으로 받아 올리기 (docs/허브.md 5d-9장)

const ID = 'p1234567-abc';
const part = (n: number, last: number, bytes: Buffer, id = ID) =>
  ({ do: 'part', id, n, last, name: 'a.png', data: bytes.toString('base64') }) as const;

function boxWith(answer: RestAnswer | Error) {
  const sent: { path: string; bytes: Buffer }[] = [];
  const told: PhotoView[] = [];
  const send = async (path: string, bytes: Buffer) => {
    sent.push({ path, bytes });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { box: new PhotoBox({ send }, (v) => told.push(v)), sent, told };
}

test('조각이 뒤섞여 와도 차례대로 이어 한 번 올리고 결과물의 id를 돌려준다', async () => {
  const { box, sent, told } = boxWith({ status: 201, body: { id: 'out-1' } });
  await box.press(part(2, 2, Buffer.from('c')));
  await box.press(part(0, 2, Buffer.from('a')));
  assert.equal(sent.length, 0);
  await box.press(part(1, 2, Buffer.from('b')));
  assert.deepEqual(
    sent.map((s) => [s.path, s.bytes.toString()]),
    [['/api/outputs/photos?name=a.png', 'abc']],
  );
  assert.deepEqual(told, [{ id: ID, output: 'out-1', why: null }]);
});

test('못 올린 까닭: 옛 서버 · 서버의 거절 · 끊김 · 10MB 넘음', async () => {
  const why = async (answer: RestAnswer | Error, bytes = Buffer.from('a')) => {
    const { box, told } = boxWith(answer);
    await box.press(part(0, 0, bytes));
    return told[0]?.why;
  };
  assert.match(String(await why({ status: 404, body: {} })), /새 버전으로/);
  const message = 'PNG · JPEG · WebP · GIF 사진만 붙여요';
  assert.equal(await why({ status: 422, body: { message } }), message);
  assert.match(String(await why(new Error('끊김'))), /닿지 않아/);
  const big = Buffer.alloc(PhotoBox.BYTES_MAX + 1);
  assert.match(String(await why({ status: 201, body: { id: 'x' } }, big)), /10MB/);
});

test('빼면 올리지 않고, 끝까지 오지 않은 것은 쌓이지 않는다', async () => {
  const { box, sent } = boxWith({ status: 201, body: { id: 'x' } });
  await box.press(part(0, 1, Buffer.from('a')));
  await box.press({ do: 'drop', id: ID });
  await box.press(part(1, 1, Buffer.from('b')));
  assert.equal(sent.length, 0);
  for (let i = 0; i < 9; i++) await box.press(part(0, 1, Buffer.from('a'), `p-other-${i}`));
  await box.press(part(1, 1, Buffer.from('b'), 'p-other-0'));
  assert.equal(sent.length, 0, '가장 오래된 것은 버렸다');
  await box.press(part(1, 1, Buffer.from('b'), 'p-other-8'));
  assert.equal(sent.length, 1);
});

test('모양이 틀린 조각은 버린다', () => {
  const read = (msg: object) =>
    readPhoto(AppMessage.read(JSON.stringify({ type: 'photo', ...msg })) as AppMessage);
  const ok = part(0, 0, Buffer.from('a'));
  assert.deepEqual(read(ok), ok);
  for (const bad of [
    { id: '../x' },
    { n: 1 },
    { n: -1 },
    { last: 400 },
    { n: 0.5 },
    { data: '' },
    { data: 'a'.repeat(64 * 1024 + 1) },
    { do: 'other' },
  ])
    assert.equal(read({ ...ok, ...bad }), null, JSON.stringify(bad).slice(0, 40));
});
