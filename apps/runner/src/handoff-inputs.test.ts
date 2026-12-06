import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { HandoffInputs, PickedDesign, ReceivedFile, ReceivedVersion } from './handoff-inputs';
import { Job } from './job';
import { JobRoom } from './job-room';
import { JobWorkItem } from './job-work-item';
import { Json } from './json';
import type { MoidaServer } from './moida-server';
import type { RunEvent } from './progress';
import { REPO_PROMPTS } from './testing/repo-prompts';

// 코드 칸에 넘겨받은 것을 내려 두기 (K3b-1, docs/작업장.md 18.6): 폴더 · 파일 이름, 10개 · 300MB 한도, 받지 못한 것은 건너뜀.
// 서버는 이 테스트의 작은 HTTP 서버(MCP room_download_begin + 받기 길)와 begin_download 흉내다

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let http: Server;
let url: string;
/** 버전 id:part → 내줄 본문 (없으면 room_download_begin이 거절) */
const files = new Map<string, Buffer>();
const asked: string[] = [];

before(async () => {
  http = createServer((req, res) => {
    if (req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => {
        raw += c;
      });
      req.on('end', () => {
        const { id, params } = JSON.parse(raw);
        const key = `${params.arguments.version_id}:${params.arguments.part}`;
        asked.push(key);
        const result = files.has(key)
          ? {
              structuredContent: {
                download_path: '/api/room-versions/download',
                header: 'x-moida-download-room',
                token: key,
              },
            }
          : { isError: true, content: [{ type: 'text', text: '받은 버전의 파일이 아니에요' }] };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
      });
      return;
    }
    const token = String(req.headers['x-moida-download-room'] ?? req.headers['x-moida-download']);
    const body = files.get(token);
    if (body === undefined) return res.writeHead(403).end();
    res.writeHead(200).end(body);
  });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
after(() => http.close());

/** begin_download 흉내: 결과물 id가 files의 열쇠 */
const device = {
  async beginDownload(_task: string, outputId: string) {
    const body = files.get(outputId);
    if (!body) throw new Error('없음');
    return {
      path: '/api/outputs/download',
      header: 'x-moida-download',
      token: outputId,
      name: 'x',
      size: body.length,
      sha256: sha(body),
      mime: '',
    };
  },
} as unknown as MoidaServer;

const version = (id: string, title: string, n: number, parts: [string, string, number | null][]) =>
  new ReceivedVersion(
    id,
    title,
    n,
    parts.map(([p, name, bytes]) => new ReceivedFile(p, name, bytes)),
  );

async function fetchInto(received: ReceivedVersion[], design: PickedDesign | null = null) {
  const base = await mkdtemp(join(tmpdir(), 'moida-handoff-'));
  const events: RunEvent[] = [];
  try {
    const got = await HandoffInputs.fetch({
      inputs: async () => base,
      received,
      design,
      taskId: 'task-1',
      runToken: 'run-token',
      server: device,
      serverUrl: url,
      mcpUrl: `${url}/mcp`,
      signal: new AbortController().signal,
      note: (e) => events.push(e),
    });
    const tree: Record<string, string[]> = {};
    for (const dir of await readdir(join(base, 'handoff')))
      tree[dir] = (await readdir(join(base, 'handoff', dir))).sort();
    return { got, tree, base, events };
  } catch (error) {
    await rm(base, { recursive: true, force: true });
    throw error;
  }
}

describe('넘겨받은 파일 내려 두기 (K3b-1)', () => {
  test('이름: 차례-결과물-v버전, 폴더 · 숨김 · 제어 문자는 뺀다, 장은 N.png', () => {
    assert.equal(HandoffInputs.folderOf(0, version('v', '첫 화면', 3, [])), '1-첫 화면-v3');
    assert.equal(HandoffInputs.folderOf(1, version('v', '../a/b\u0000c', 1, [])), '2-a b c-v1');
    assert.equal(HandoffInputs.folderOf(2, version('v', '...', 1, [])), '3-결과물-v1');
    assert.equal(HandoffInputs.fileOf(new ReceivedFile('page-12', 'x', null)), '12.png');
    assert.equal(HandoffInputs.fileOf(new ReceivedFile('main', '.env', 1)), 'env');
    assert.equal(HandoffInputs.fileOf(new ReceivedFile('source', '', 1)), 'source.bin');
    assert.equal([...HandoffInputs.safe('가'.repeat(60), '')].length, 40);
  });

  test('일의 room.received · work_item에서 받을 것을 읽는다', () => {
    const job = Job.from(
      Json.of({
        task: { id: 't', kind: 'code', title: '구현', payload: {} },
        instruction: '만들어',
        agent: { name: '개발', role: '', tool: 'claude' },
        room: {
          id: 'r1',
          received: [
            {
              from_room: { id: 'r0', name: '디자인', kind: 'design' },
              item: { id: 'i', title: '첫 화면', kind: 'penpot' },
              version: { id: 'v1', n: 2, mime: 'image/png' },
              files: [
                { part: 'main', name: '첫 화면.png', mime: 'image/png', bytes: 10 },
                { part: 'source', name: '첫 화면.penpot', mime: 'application/zip', bytes: 99 },
              ],
            },
          ],
        },
        work_item: { id: 'w', design_output_id: 'o1', design_desktop_id: 'o2' },
      }),
    );
    const [v] = JobRoom.of(job)?.versions ?? [];
    assert.deepEqual(
      [v?.versionId, v?.title, v?.n, v?.files.map((f) => f.part)],
      ['v1', '첫 화면', 2, ['main', 'source']],
    );
    assert.deepEqual(JobWorkItem.of(job)?.picked, new PickedDesign('o1', 'o2', null));
  });

  test('시안 · 받은 버전을 폴더마다 받고, 받지 못한 파일은 건너뛰어 지시문에 적는다', async () => {
    const html = Buffer.from('<html>시안</html>');
    const shot = Buffer.from('데스크톱 그림');
    const readme = Buffer.from('# 조사');
    files.set('o-html', html).set('o-desk', shot).set('v1:body', readme).set('v2:page-1', shot);
    const { got, tree, base } = await fetchInto(
      [
        version('v1', '조사', 1, [
          ['body', 'README.md', readme.length],
          ['main', '없는 것.png', 5],
        ]),
        version('v2', '카드', 4, [['page-1', '1.png', null]]),
      ],
      new PickedDesign('o-html', 'o-desk', null),
    );
    try {
      assert.deepEqual(tree, {
        시안: ['index.html', '데스크톱.png'],
        '1-조사-v1': ['README.md'],
        '2-카드-v4': ['1.png'],
      });
      assert.equal(
        await readFile(join(base, 'handoff', '1-조사-v1', 'README.md'), 'utf8'),
        '# 조사',
      );
      const brief = got?.brief(REPO_PROMPTS) ?? '';
      assert.match(brief, /# 넘겨받은 파일/);
      assert.match(brief, /시안\/: index\.html · 데스크톱\.png/);
      assert.match(brief, /- 1-조사-v1\/: README\.md/);
      assert.match(brief, /1-조사-v1\/없는 것\.png: /);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test('300MB를 넘을 파일은 받지 않고, 버전은 10개까지', async () => {
    files.set('big:main', Buffer.from('작은 그림'));
    asked.length = 0;
    const many = Array.from({ length: 12 }, (_, i) =>
      version(`big${i}`, `v${i}`, 1, [['source', '묶음.penpot', HandoffInputs.BYTES_MAX + 1]]),
    );
    const { got, tree, base } = await fetchInto([
      version('big', '디자인', 1, [
        ['main', '썸네일.png', 9],
        ['source', '디자인.penpot', HandoffInputs.BYTES_MAX],
      ]),
      ...many,
    ]);
    try {
      assert.deepEqual(tree, { '1-디자인-v1': ['썸네일.png'] });
      assert.deepEqual(asked, ['big:main'], '넘칠 파일은 표도 받지 않는다');
      const brief = got?.brief(REPO_PROMPTS) ?? '';
      assert.match(brief, /1-디자인-v1\/디자인\.penpot: 300MB 한도/);
      assert.match(brief, /9-v7-v1\/묶음\.penpot/);
      assert.doesNotMatch(brief, /11-v9/, '10개 넘는 버전은 보지 않는다');
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test('받을 것이 없으면 폴더도 단락도 없다', async () => {
    const got = await HandoffInputs.fetch({
      inputs: async () => {
        throw new Error('열지 않아야 한다');
      },
      received: [],
      design: null,
      taskId: 't',
      runToken: 'r',
      server: device,
      serverUrl: url,
      mcpUrl: `${url}/mcp`,
      signal: new AbortController().signal,
      note: () => {},
    });
    assert.equal(got, null);
  });
});
