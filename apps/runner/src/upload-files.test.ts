import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { BrowserPages } from './browser-page';
import { BrowserTab, type ButtonRef, HeldButton } from './browser-page';
import { BrowserStop } from './browser-stop';
import { ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import { StopHold } from './stop-hold';
import { UploadFiles, UploadPlace } from './upload-files';

// 승인 뒤 파일 올리기의 러너 쪽 (2026-11-30): 파일 칸을 붙잡고, 올릴 결과물을 이 일의 임대로 받아 두고, 파일 목록과 함께 붙잡는다.
// 받지 못하는 결과물(같은 대화가 아님 · 형식)이면 붙잡지 않는다. 승인 뒤에는 받아 둔 자리에서 꺼내고, 넣은 뒤 지운다

const TASK = '00000000-0000-7000-8000-0000000000a1';
const PNG = '00000000-0000-7000-8000-0000000000b1';
const ZIP = '00000000-0000-7000-8000-0000000000b2';
const OTHER = '00000000-0000-7000-8000-0000000000b3';
const CLICK = '00000000-0000-7000-8000-0000000000c1';
const PAGE = 'https://blog.example.com/write';
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const files: Record<string, { name: string; mime: string; body: Buffer }> = {
  [PNG]: { name: 'img1.png', mime: 'image/png', body: Buffer.from('png-bytes') },
  [ZIP]: { name: 'all.zip', mime: 'application/zip', body: Buffer.from('zip-bytes') },
};
let http: Server;
let url: string;
let root: string;

function setup(place = new UploadPlace(root, root)) {
  const held: Record<string, unknown>[] = [];
  const server = {
    async beginDownload(_task: string, id: string) {
      const f = files[id];
      if (!f) throw new ToolRefused('rule_violation', '같은 대화의 결과물도 아니에요');
      return {
        path: `/dl/${id}`,
        header: 'x-moida-download',
        token: id,
        name: f.name,
        size: f.body.length,
        sha256: sha(f.body),
        mime: f.mime,
      };
    },
    async holdClick(_task: string, _held: HeldButton, extra: Record<string, unknown>) {
      held.push(extra);
      return { clickId: CLICK, version: 1 };
    },
  } as unknown as MoidaServer;
  const tab = new BrowserTab('tab-1', PAGE, '글쓰기', 'ws://x');
  const pages = {
    async hold(t: BrowserTab, field: ButtonRef, _s: AbortSignal, opts: { field?: boolean }) {
      assert.equal(opts.field, true, '파일 칸으로 붙잡는다');
      return new HeldButton(
        t,
        PAGE,
        field,
        { x: 0, y: 0, width: 1, height: 1 },
        'f'.repeat(64),
        'img',
      );
    },
  } as unknown as BrowserPages;
  const uploads = new UploadFiles(place);
  return { hold: new StopHold(server, pages, TASK, url, uploads), held, tab, uploads };
}
const stopOf = (ids: string[]) =>
  BrowserStop.of({
    stop: 'upload',
    page_url: PAGE,
    field: { role: 'button', name: '사진' },
    files: ids,
    note: '그림',
  });

describe('승인 뒤 파일 올리기 붙잡기 (StopHold.upload · UploadFiles)', () => {
  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'moida-uploads-test-'));
    http = createServer((req, res) => {
      const id = String(req.headers['x-moida-download'] ?? '');
      const f = files[id];
      if (!f) return res.writeHead(404).end();
      res.writeHead(200).end(f.body);
    });
    await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });

  after(async () => {
    http.close();
    await rm(root, { recursive: true, force: true });
  });

  test('파일 칸을 붙잡고 받아 둔 뒤 파일 목록과 함께 승인을 준비한다', async () => {
    const { hold, held, tab, uploads } = setup();
    const out = await hold.upload(tab, stopOf([PNG]), AbortSignal.timeout(5000));
    assert.ok('approval' in out, JSON.stringify(out));
    assert.equal(out.approval.targetKind, 'browser_click');
    assert.equal(out.approval.targetId, CLICK);
    assert.match(out.approval.note, /사진 칸에 img1\.png/);
    assert.deepEqual(held[0]?.files, [
      { output_id: PNG, name: 'img1.png', size: 9, mime: 'image/png' },
    ]);
    const paths = await uploads.paths(CLICK, ['img1.png']);
    assert.ok(paths, '클릭 id의 자리에 받아 두었다');
    await uploads.drop(CLICK);
    assert.equal(await uploads.paths(CLICK, ['img1.png']), null, '넣은 뒤 지운다');
  });

  test('서버 브라우저와 함께 보는 폴더: Chrome 쪽 경로로 넘기고 Chrome이 읽게 연다 (2026-12-06)', async () => {
    const { hold, tab, uploads } = setup(new UploadPlace(root, '/home/chrome/moida-uploads'));
    const out = await hold.upload(tab, stopOf([PNG]), AbortSignal.timeout(5000));
    assert.ok('approval' in out, JSON.stringify(out));
    const paths = await uploads.paths(CLICK, ['img1.png']);
    assert.deepEqual(paths, [`/home/chrome/moida-uploads/${CLICK}/img1.png`]);
    assert.equal((await stat(join(root, CLICK))).mode & 0o777, 0o755);
    assert.equal((await stat(join(root, CLICK, 'img1.png'))).mode & 0o777, 0o644);
    await uploads.drop(CLICK);
  });

  test('같은 대화의 결과물이 아니거나 형식이 다르면 붙잡지 않고, 받은 것도 남기지 않는다', async () => {
    for (const ids of [[OTHER], [PNG, ZIP]]) {
      const { hold, held, tab } = setup();
      const out = await hold.upload(tab, stopOf(ids), AbortSignal.timeout(5000));
      assert.ok('error' in out, JSON.stringify(out));
      assert.equal(held.length, 0, '붙잡지 않았다');
    }
    const left = (await readdir(root)).filter((n) => n.startsWith('staged-'));
    assert.deepEqual(left, [], '받다 만 자리를 지웠다');
  });

  test('탭이 없으면 붙잡지 않는다', async () => {
    const { hold } = setup();
    const out = await hold.upload(null, stopOf([PNG]), AbortSignal.timeout(5000));
    assert.ok('error' in out);
  });

  test('받아 둔 파일이 없으면(러너가 다시 뜸) null', async () => {
    const uploads = new UploadFiles(new UploadPlace(root, root));
    assert.equal(await uploads.paths('00000000-0000-7000-8000-0000000000d1', ['img1.png']), null);
  });
});
