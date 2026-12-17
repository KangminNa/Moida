import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { HandError, Hands, type VerbContext } from '../hands';
import { NO_L2 } from '../l2';
import { Permits } from '../permits';
import type { ScriptSpec } from '../script';
import { ScriptRun } from '../script-run';
import { BrowserHand } from './browser-hand';
import { BrowserSession } from './browser-session';

// 진짜 Chromium(머리 없이)과 이 컴퓨터의 시험 페이지로 브라우저 손을 본다.
// 127.0.0.1과 localhost는 같은 서버지만 호스트가 달라 범위 시험에 쓴다.
// 브라우저가 없는 곳(MOIDA_HUB_BROWSER도 없고 Chrome도 없음)에서는 건너뛴다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const pick = BrowserSession.find(exe);
let server: Server;
let base = '';
let other = '';
let session: BrowserSession;
let hand: BrowserHand;

const HOME = `<!doctype html><meta charset="utf-8"><title>홈</title>
<h1>시험</h1>
<a href="/next">다음</a>
<a id="out" href="OTHER/out">바깥</a>
<form action="/next"><label>검색 <input name="q"></label><button>찾기</button></form>
<form action="/login"><label>비밀번호 <input type="password" value="secret1"></label></form>
<form action="/sent"><label>메시지 <input name="m"></label><button>보내기</button></form>
<button onclick="document.querySelector('h1').textContent='바뀜'">바꾸기</button>
<label>첨부 <input type="file" onchange="document.title=this.files[0].name"></label>`;

/** 확인 뒤 다시 보기: "삭제" 단추가 1.5초 뒤에 "모두 삭제"로 바뀐다 */
const DEL = `<!doctype html><meta charset="utf-8"><title>지우기</title>
<button onclick="document.body.append('지움')">삭제</button>
<script>setTimeout(() => { document.querySelector('button').textContent = '모두 삭제'; }, 1500);</script>`;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/file') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="report.csv"',
      });
      res.end('a,b\n1,2\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url === '/') res.end(HOME.replace('OTHER', other));
    else if (req.url === '/del') res.end(DEL);
    else if (req.url === '/dl')
      res.end(
        '<!doctype html><meta charset="utf-8"><title>받기</title><a href="/file" download>보고서 받기</a>',
      );
    else
      res.end(
        `<!doctype html><meta charset="utf-8"><title>${req.url}</title><p>다음 쪽 ${req.url}</p>`,
      );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
  other = `http://localhost:${port}`;
  session = new BrowserSession(pick, mkdtempSync(join(tmpdir(), 'hub-browser-')), true);
  hand = new BrowserHand(session);
});

after(async () => {
  await session?.close();
  server.closeAllConnections();
  server.close();
});

/** 127.0.0.1만 되는 동작 컨텍스트. asked에 물은 것을 모은다 */
function ctx(answer = true, asked: string[] = []): VerbContext {
  return {
    scriptId: 'script-test',
    signal: new AbortController().signal,
    allows: (host) => host === '127.0.0.1',
    ask: async (what) => {
      asked.push(what);
      return answer;
    },
  };
}

const run = (verb: string, args: Record<string, unknown>, c = ctx()) => {
  const v = hand.verbs[verb];
  assert.ok(v, verb);
  return v.run(args, c);
};

const code = (error: unknown) => (error instanceof HandError ? error.code : String(error));

test('upload: files 권한 안의 파일만 파일 칸에 (H3)', { skip: !pick }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'hub-upload-'));
  writeFileSync(join(folder, 'a.txt'), '첨부');
  writeFileSync(join(folder, '.env'), 'KEY=1');
  const c: VerbContext = {
    scriptId: 'script-test',
    signal: new AbortController().signal,
    allows: (t, _mode, h) => (h === 'files' ? t.startsWith(`${folder}/`) : t === '127.0.0.1'),
    ask: async () => true,
  };
  await run('open', { url: `${base}/` });
  const done = (await run(
    'upload',
    { role: 'button', name: '첨부', path: join(folder, 'a.txt') },
    c,
  )) as {
    file: string;
  };
  assert.equal(done.file, 'a.txt');
  assert.equal(await hand.matches({ url: `${base}/` }), true);
  await assert.rejects(
    run('upload', { role: 'button', name: '첨부', path: join(folder, '.env') }, c),
    (e) => code(e) === 'secure',
  );
  await assert.rejects(
    run('upload', { role: 'button', name: '첨부', path: '/etc/hostname' }, c),
    (e) => code(e) === 'out_of_scope',
  );
});

test('download: 눌러 받은 파일을 files 권한 안의 폴더에만 (H3b)', { skip: !pick }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'hub-download-'));
  const c: VerbContext = {
    scriptId: 'script-test',
    signal: new AbortController().signal,
    allows: (t, _mode, h) =>
      h === 'files' ? t === folder || t.startsWith(`${folder}/`) : t === '127.0.0.1',
    ask: async () => true,
  };
  await run('open', { url: `${base}/dl` });
  const got = (await run('download', { role: 'link', name: '보고서 받기', to: folder }, c)) as {
    path: string;
    bytes: number;
  };
  assert.equal(got.path, `${folder}/report.csv`);
  assert.equal(readFileSync(got.path, 'utf8'), 'a,b\n1,2\n');
  await assert.rejects(
    run('download', { role: 'link', name: '보고서 받기', to: folder }, c),
    (e) => code(e) === 'exists',
  );
  await assert.rejects(
    run('download', { role: 'link', name: '보고서 받기', to: tmpdir() }, c),
    (e) => code(e) === 'out_of_scope',
  );
});

test('open · tree: 비밀 칸의 값은 표에 없고 [secure]만', { skip: !pick }, async () => {
  const opened = (await run('open', { url: `${base}/` })) as { title: string; login: boolean };
  assert.equal(opened.title, '홈');
  assert.equal(opened.login, true);
  assert.equal(hand.verbs.open?.target({ url: `${base}/` }), '127.0.0.1');
  const { tree } = (await run('tree', {})) as { tree: string };
  assert.match(tree, /link "다음"/);
  assert.match(tree, /textbox "비밀번호" \[ref=\w+\] \[secure\]/);
  assert.doesNotMatch(tree, /secret1/);
  assert.equal(await hand.matches({ text: '시험' }), true);
  assert.equal(await hand.matches({ url: `${base}/*` }), true);
});

test('press role+name → 이동, expect url', { skip: !pick }, async () => {
  await run('open', { url: `${base}/` });
  await run('press', { role: 'link', name: '다음' });
  assert.equal(await hand.matches({ url: `${base}/next` }), true);
  assert.equal(await hand.matches({ text: '다음 쪽' }), true);
});

test('비밀 칸에는 쓰지 않는다 (secure)', { skip: !pick }, async () => {
  await run('open', { url: `${base}/` });
  await assert.rejects(
    run('type', { role: 'textbox', name: '비밀번호', text: 'x' }),
    (e) => code(e) === 'secure',
  );
});

test('범위 밖으로의 이동은 끊는다 (out_of_scope)', { skip: !pick }, async () => {
  await run('open', { url: `${base}/` });
  await assert.rejects(
    run('press', { role: 'link', name: '바깥' }),
    (e) => code(e) === 'out_of_scope',
  );
  assert.equal(session.host(), '127.0.0.1');
  // 스크립트가 끝나면 사람의 창: 지킴을 푼다
  hand.settle();
});

test('위험한 이름은 실행 중에 묻고, 거절이면 declined', { skip: !pick }, async () => {
  await run('open', { url: `${base}/` });
  const asked: string[] = [];
  await assert.rejects(
    run('press', { role: 'button', name: '보내기' }, ctx(false, asked)),
    (e) => code(e) === 'declined',
  );
  assert.match(asked[0] ?? '', /보내기/);
  assert.equal(await hand.matches({ url: `${base}/` }), true);
  // 그 폼에서 Enter도 같은 확인
  await run('type', { role: 'textbox', name: '메시지', text: '안녕' });
  await assert.rejects(run('key', { key: 'Enter' }, ctx(false)), (e) => code(e) === 'declined');
  // 승인하면 누른다
  await run('press', { role: 'button', name: '보내기' }, ctx(true));
  assert.equal(await hand.matches({ url: `${base}/sent` }), true);
});

test('없는 것 · 여럿 · 바뀐 ref', { skip: !pick }, async () => {
  await run('open', { url: `${base}/` });
  await assert.rejects(
    run('press', { role: 'button', name: '없는 단추' }),
    (e) => code(e) === 'not_found',
  );
  await assert.rejects(run('press', { role: 'textbox' }), (e) => code(e) === 'ambiguous');
  const { tree } = (await run('tree', {})) as { tree: string };
  const ref = /heading "시험" \[level=1\] \[ref=(\w+)\]/.exec(tree)?.[1];
  assert.ok(ref);
  await run('press', { role: 'button', name: '바꾸기' });
  await assert.rejects(run('read', { ref }), (e) => code(e) === 'stale_target');
  await assert.rejects(run('read', { ref: 'e9999' }), (e) => code(e) === 'stale_target');
});

test('ScriptRun: exact 단계 · 범위 밖은 failed', { skip: !pick }, async () => {
  const permits = new Permits(false, [
    { id: 'g1', hand: 'browser', target: '127.0.0.1', mode: 'write', localOff: false },
  ]);
  const script = (steps: ScriptSpec['steps']): ScriptSpec => ({
    goal: '시험',
    scope: { hands: ['browser'], sites: ['127.0.0.1'] },
    steps,
    limits: { seconds: 30, retries: 0, l2_turns: 0 },
  });
  const ends: Record<string, unknown>[] = [];
  const deps = {
    hands: new Hands([hand]),
    l2: NO_L2,
    confirm: { ask: async () => false },
    permits: () => permits,
    emit: (kind: string, data: Record<string, unknown>) => {
      if (process.env.DEBUG_HUB) console.log(kind, JSON.stringify(data));
      if (kind === 'script.end') ends.push(data);
    },
  };
  const ok = await new ScriptRun(
    'r1',
    script([
      { kind: 'exact', hand: 'browser', verb: 'open', args: { url: `${base}/` } },
      {
        kind: 'exact',
        hand: 'browser',
        verb: 'type',
        args: { role: 'textbox', name: '검색', text: '모이다', submit: true },
        expect: { url: `${base}/next?q=*` },
      },
    ]),
    false,
    deps,
  ).run();
  assert.equal(ok, 'done', JSON.stringify(ends));
  const out = await new ScriptRun(
    'r2',
    script([
      { kind: 'exact', hand: 'browser', verb: 'open', args: { url: `${base}/` } },
      { kind: 'exact', hand: 'browser', verb: 'press', args: { role: 'link', name: '바깥' } },
    ]),
    false,
    deps,
  ).run();
  assert.equal(out, 'failed');
  assert.match(String(ends.at(-1)?.summary), /권한이 없어요/);
});

test('확인하는 사이 단추가 바뀌면 누르지 않는다 (H3c)', { skip: !pick }, async () => {
  const slow: VerbContext = {
    ...ctx(),
    ask: async () => {
      await new Promise((r) => setTimeout(r, 2000));
      return true;
    },
  };
  await run('open', { url: `${base}/del` });
  await assert.rejects(run('press', { role: 'button', name: '삭제' }, slow), (e) => {
    assert.equal(code(e), 'stale_target');
    return true;
  });
  const asked: string[] = [];
  await run('open', { url: `${base}/del` });
  await run('press', { role: 'button', name: '삭제' }, ctx(true, asked));
  assert.deepEqual(asked, ['"삭제" 누르기']);
  assert.equal(await hand.matches({ text: '지움' }), true);
});
