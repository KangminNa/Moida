import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { MoidaServer } from './moida-server';
import { OutputUploader } from './output-uploader';
import type { RunEvent } from './progress';
import { ResultShots } from './result-shots';
import type { RunRef } from './run-ref';

// 결과 화면 (2026-11-29): 러너가 찍은 그림(.moida/shots)은 결과물 폴더 밖에서 결과 화면(shot)으로 따로 올린다.
// 만들기 일의 페이지 · 앱 코드 묶음에 섞이지 않고, 서버는 결과 카드에만 싣는다

/** 받은 PUT을 세는 테스트용 서버와, begin_upload를 적어 두는 MoidaServer */
async function harness() {
  const puts: string[] = [];
  const http = createServer((req, res) => {
    puts.push(String(req.headers['x-test-name']));
    req.resume();
    req.on('end', () => res.writeHead(200).end('{}'));
  });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const asked: { name: string; shot?: boolean }[] = [];
  const server = {
    beginUpload: async (_run: RunRef, file: { name: string; shot?: boolean }) => {
      asked.push({ name: file.name, shot: file.shot });
      return { path: '/upload', header: 'x-test-name', token: encodeURIComponent(file.name) };
    },
  } as unknown as MoidaServer;
  return { puts, asked, uploader: new OutputUploader(server, url), close: () => http.close() };
}

describe('결과 화면 올리기 (OutputUploader.shipShots)', () => {
  test('찍은 데스크톱 · 폰 그림만 결과 카드 이름으로, shot 표시와 함께 올린다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'moida-shots-up-'));
    const shots = join(root, ResultShots.DIR);
    await mkdir(shots, { recursive: true });
    for (const name of ['desktop.png', 'phone.png', 'other.png'])
      await writeFile(join(shots, name), 'png');
    const { asked, puts, uploader, close } = await harness();
    const notes: string[] = [];
    try {
      const sent = await uploader.shipShots(
        { taskId: 'task-1', runId: null },
        { workDir: root, outputsStage: null, user: null },
        new AbortController().signal,
        (e: RunEvent) => notes.push(String(e.body)),
      );
      assert.equal(sent, 2);
      assert.deepEqual(asked, [
        { name: '결과화면-데스크톱.png', shot: true },
        { name: '결과화면-폰.png', shot: true },
      ]);
      assert.equal(puts.length, 2);
      assert.ok(notes.includes('결과 화면 2장을 올렸어요'), notes.join(' | '));
    } finally {
      close();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('찍지 않았으면(폴더가 없으면) 아무것도 올리지 않는다', async () => {
    const root = await mkdtemp(join(tmpdir(), 'moida-shots-none-'));
    const { asked, uploader, close } = await harness();
    try {
      const sent = await uploader.shipShots(
        { taskId: 'task-1', runId: null },
        { workDir: root, outputsStage: null, user: null },
        new AbortController().signal,
        () => {},
      );
      assert.equal(sent, 0);
      assert.deepEqual(asked, []);
    } finally {
      close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
