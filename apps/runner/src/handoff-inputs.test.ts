import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { HandoffInputs, PickedDesign } from './handoff-inputs';
import { Job } from './job';
import { JobWorkItem } from './job-work-item';
import { Json } from './json';
import type { MoidaServer } from './moida-server';
import { REPO_PROMPTS } from './testing/repo-prompts';

// 코드 칸에 고른 시안을 내려 두기 (K3b-1): 시안/에 받고, 받지 못한 것은 건너뛰어 지시문에 적는다.
// 서버는 이 테스트의 작은 HTTP 서버(받기 길)와 begin_download 흉내다

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let http: Server;
let url: string;
/** 결과물 id → 내줄 본문 */
const files = new Map<string, Buffer>();

before(async () => {
  http = createServer((req, res) => {
    const body = files.get(String(req.headers['x-moida-download']));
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

const fetchOf = (design: PickedDesign | null, inputs: () => Promise<string>) =>
  HandoffInputs.fetch({
    inputs,
    design,
    taskId: 'task-1',
    server: device,
    serverUrl: url,
    signal: new AbortController().signal,
    note: () => {},
  });

describe('고른 시안 내려 두기 (K3b-1)', () => {
  test('일의 work_item에서 고른 시안을 읽는다', () => {
    const job = Job.from(
      Json.of({
        task: { id: 't', kind: 'code', title: '구현', payload: {} },
        instruction: '만들어',
        agent: { name: '개발', role: '', tool: 'claude' },
        work_item: { id: 'w', design_output_id: 'o1', design_desktop_id: 'o2' },
      }),
    );
    assert.deepEqual(JobWorkItem.of(job)?.picked, new PickedDesign('o1', 'o2', null));
  });

  test('시안을 받고, 받지 못한 파일은 건너뛰어 지시문에 적는다', async () => {
    files.set('o-html', Buffer.from('<html>시안</html>')).set('o-desk', Buffer.from('그림'));
    const base = await mkdtemp(join(tmpdir(), 'moida-handoff-'));
    try {
      const got = await fetchOf(new PickedDesign('o-html', 'o-desk', 'o-none'), async () => base);
      assert.deepEqual((await readdir(join(base, 'handoff', '시안'))).sort(), [
        'index.html',
        '데스크톱.png',
      ]);
      const brief = got?.brief(REPO_PROMPTS) ?? '';
      assert.match(brief, /시안\/: index\.html · 데스크톱\.png/);
      assert.match(brief, /시안의 폰\.png: /);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  test('받을 것이 없으면 폴더도 단락도 없다', async () => {
    const got = await fetchOf(null, async () => {
      throw new Error('열지 않아야 한다');
    });
    assert.equal(got, null);
  });
});
