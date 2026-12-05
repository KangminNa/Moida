import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { describe, test } from 'node:test';
import { ZipReader } from './zip-reader';
import { ZipStream } from './zip-stream';

// 흘려 쓰는 zip: 만든 것을 ZipReader(CRC · 크기 검사)가 그대로 읽는지, 미리 센 크기가 맞는지, 어긋나면 멈추는지

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const opened = (data: Buffer) => ({
  size: data.length,
  open: async () => Readable.from([data.subarray(0, 3), data.subarray(3)]),
});

describe('ZipStream', () => {
  test('글자 · 바이트 · 흘려 읽는 파일을 담고 ZipReader가 그대로 읽는다', async () => {
    const big = Buffer.alloc(200_000, 7);
    const parts = [
      { path: 'room.md', content: '# 작업\n\n한국어 이름' },
      { path: 'cards/첫 카드/01.png', content: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
      { path: 'files/big.bin', content: opened(big) },
      { path: 'empty.txt', content: '' },
    ];
    const zip = await collect(ZipStream.of(parts));
    assert.equal(zip.length, ZipStream.sizeOf(parts));
    const read = ZipReader.read(zip);
    assert.equal(read.get('room.md')?.toString('utf8'), '# 작업\n\n한국어 이름');
    assert.deepEqual(read.get('cards/첫 카드/01.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.deepEqual(read.get('files/big.bin'), big);
    assert.equal(read.get('empty.txt')?.length, 0);
  });

  test('빈 묶음도 읽힌다', async () => {
    const zip = await collect(ZipStream.of([]));
    assert.equal(zip.length, ZipStream.sizeOf([]));
    assert.equal(ZipReader.read(zip).size, 0);
  });

  test('미리 적은 크기와 다르거나 같은 경로가 둘이면 흐름이 오류로 끝난다', async () => {
    const lying = { size: 10, open: async () => Readable.from([Buffer.from('short')]) };
    await assert.rejects(collect(ZipStream.of([{ path: 'a', content: lying }])), /크기가 달라요/);
    const twice = [
      { path: 'a', content: 'x' },
      { path: 'a', content: 'y' },
    ];
    await assert.rejects(collect(ZipStream.of(twice)), /같은 경로/);
  });
});
