import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DeskClient } from '../desktop/desk-client';
import type { Eyes } from '../desktop/desk-eyes';
import { DesktopHand } from '../desktop/desktop-hand';
import { HandError, type VerbContext } from '../hands';
import { ChromeLink } from './chrome-link';
import { clearHome } from './clear-home';
import type { PlanStep } from './page-plan';
import { PageWay } from './page-way';

// Chrome 직접 연결 (docs/허브.md 8n장): 실제 Chromium의 페이지를 글로 보며 다룬다. 모델과 화면 손가락은 테스트용이다.
// 브라우저가 없는 곳에서는 건너뛴다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';

const HTML = (body: string, title = '주문') =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`;
const PAGES: Readonly<Record<string, string>> = {
  '/form': HTML(`
    <label>받는 분 <input id="who" value="옛 이름"></label>
    <label>날짜 <input id="day" type="date"></label>
    <label>비밀번호 <input id="pw" type="password" value="hunter2-secret"></label>
    <select id="size" aria-label="크기" onchange="out.textContent='크기 '+this.value">
      <option>작게</option><option>크게</option></select>
    <button onclick="out.textContent=who.value+' '+day.value+' '+size.value">담기</button>
    <button onclick="out.textContent='보냈어요'">보내기</button>
    <div style="height:3000px"></div>
    <div id="deep" style="cursor:pointer" onclick="out.textContent='아래 누름'">맨 아래</div>
    <p id="out"></p>`),
  '/ask': HTML(`
    <button onclick="out.textContent=confirm('목록을 비울까요?')?'비움':'그대로'">비우기</button>
    <a href="/next" target="_blank">새 탭 보기</a>
    <button onclick="setTimeout(()=>location='/form',50)">폼으로</button>
    <button id="del" onclick="out.textContent='지웠어요'">삭제하기</button>
    <script>setInterval(async()=>{if((await(await fetch('/swapped')).text())==='y')del.textContent='전체 삭제'},60)</script>
    <p id="out"></p>`),
  '/next': HTML(
    `<h1>새 탭</h1><button onclick="out.textContent='새 탭에서 누름'">여기</button><p id="out"></p>`,
    '다음',
  ),
  '/sheet': HTML(`<input id="box" aria-label="이름 상자 (⌘ + J)" value="A1">
    <canvas id="grid" width="700" height="300"></canvas>
    <div id="cell" contenteditable style="position:absolute;top:80px;left:20px;width:80px;height:18px"></div>
    <p id="out"></p><script>let at='';box.onkeydown=e=>{if(e.key==='Enter'){at=box.value;cell.focus()}};
    cell.onkeydown=e=>{if(e.key!=='Enter')return;e.preventDefault();window.saved=at+'='+cell.innerText;cell.textContent=''}</script>`),
  '/frame': HTML(`<iframe src="/form" width="600" height="400"></iframe>`, '틀'),
  '/chain':
    HTML(`<nav><a href="#" onclick="setTimeout(showList,300)">부재</a></nav><main id="m"></main><p id="out"></p>
    <script>
    const showList=()=>m.innerHTML='<h2>부재 목록</h2><button onclick="setTimeout(showForm,700)">등록</button>';
    const showForm=()=>m.innerHTML='<h2>부재 등록</h2><table><tr><td>구분 *</td><td><select onchange="setTimeout(showUnits,300)"><option>고르세요</option><option>연차</option></select></td></tr>'
      +'<tr><td>단위</td><td><select id="u"><option>먼저 구분</option></select></td></tr></table><label>날짜 (필수) <input id="d" type="date"></label>'
      +'<button onclick="setTimeout(()=>out.textContent=u.value+d.value+\\' 임시 보관했습니다\\',300)">임시 보관</button><button onclick="out.textContent+=\\'보냄\\'">신청 보내기</button>';
    const showUnits=()=>u.innerHTML='<option>오전</option><option>오후</option>';
    </script>`),
  '/twins':
    HTML(`<button onclick="setTimeout(open2,100)">열기</button><button onclick="out.textContent+='옛 확인'">확인</button><div id="m"></div><p id="out"></p>
    <button onclick="0">조용한 단추</button><button onclick="setTimeout(()=>alert('점검 중입니다'),150)">알림</button>
    <script>const open2=()=>m.innerHTML='<h3>수정</h3><button onclick="out.textContent+=1">수정</button><button onclick="out.textContent+=2">삭제할 줄</button><button onclick="out.textContent+=3">삭제할 줄</button>'</script>`),
  '/cover': HTML(`<button>아래 단추</button>
    <div style="position:fixed;inset:0;background:#fff">잠시만요</div>`),
};

let server: Server;
let chrome: ChildProcess;
let base = '';
let address = '';
let swapped = false;
const home = mkdtempSync(join(tmpdir(), 'page-way-'));

before(async () => {
  if (skip) return;
  server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/swap') swapped = true;
    if (req.url === '/swapped') return res.end(swapped ? 'y' : 'n');
    res.end(PAGES[req.url ?? ''] ?? HTML('없음'));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const profile = join(home, 'profile');
  chrome = spawn(
    exe,
    [
      '--headless=new',
      '--no-sandbox',
      '--no-first-run',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const file = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !address; i++) {
    await sleep(100);
    const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    if (port && path) address = `ws://127.0.0.1:${port}${path}`;
  }
  assert.ok(address, '브라우저가 켜지지 않았어요');
});

after(async () => {
  if (skip) return;
  const gone = new Promise((done) => chrome.once('exit', done));
  // 바로 끄면 딸린 프로세스가 폴더에 더 쓴다. 스스로 닫게 하고 3초 뒤에도 있으면 끈다
  chrome.kill();
  const late = setTimeout(() => chrome.kill('SIGKILL'), 3000);
  await gone;
  clearTimeout(late);
  server.close();
  await clearHome(home);
});

type Args = Readonly<Record<string, unknown>>;
type Reply = object | ((text: string) => object);

/** 앞에 Chrome 창 하나가 떠 있는 화면 */
class Screen implements DeskClient {
  readonly ops: string[] = [];
  app = 'chrome';
  locked = false;
  constructor(readonly url: string) {}
  async call(op: string, _args: Args = {}): Promise<unknown> {
    this.ops.push(op);
    const w = { window: 'w1', app: this.app, title: '주문 - Google Chrome' };
    if (op === 'idle') return { idle_s: 0, locked: this.locked };
    if (op === 'windows') return { windows: [{ ...w, front: true }] };
    if (op === 'front') return w;
    if (op === 'focus') return { front: true };
    if (op === 'url') return { url: this.url };
    if (op === 'thumb') return { gray: Buffer.alloc(96 * 60, 9).toString('base64') };
    if (op === 'cursor') return { x: 0, y: 0 };
    if (op === 'screen')
      return {
        type: 'image/jpeg',
        image: 'shot',
        width: 1000,
        height: 500,
        monitor: { n: 1, x: 0, y: 0, w: 1000, h: 500 },
      };
    return {};
  }
  close(): void {}
}

/** 페이지 하나를 열고, 정한 답을 내는 모델로 일을 시킨다 */
async function setup(
  path: string,
  page: Reply[],
  screen: object[] = [],
  over: Partial<VerbContext> = {},
  planned: (steps: readonly PlanStep[]) => void = () => {},
) {
  const { port } = new URL(address);
  const url = `${base}${path}?${Math.random()}`.replace(/\?.*$/, '');
  const made = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURI(url)}`, {
    method: 'PUT',
  });
  const { id } = (await made.json()) as { id: string };
  await sleep(400);
  const told: string[] = [];
  const looked: string[] = [];
  const asked: string[] = [];
  const desk = new Screen(url);
  const eyes: Eyes = {
    ready: true,
    models: ['fast'],
    open: () => ({
      look: async (text) => {
        looked.push(text);
        return JSON.stringify(screen.shift() ?? { do: [], stuck: '화면으로도 못 했어요' });
      },
      close: () => {},
    }),
  };
  const hand = new DesktopHand(
    desk,
    (ms) => sleep(Math.min(ms, 600)),
    () => {},
    eyes,
    () => 'https://moida.example',
  );
  const file = join(home, `${id}.json`);
  const link = new ChromeLink(file, { address: async () => address }, () => {});
  await link.set(true);
  const talk = {
    ask: async (text: string) => {
      told.push(text);
      const a = page.shift() ?? { do: [], stuck: '답이 없어요' };
      return JSON.stringify(typeof a === 'function' ? a(text) : a);
    },
    close: () => {},
  };
  const way = new PageWay(link, { model: 'words', open: () => talk });
  way.planned = (_id, steps) => planned(steps);
  hand.whole.direct(way);
  const ctx: VerbContext = {
    scriptId: 's',
    signal: new AbortController().signal,
    allows: () => true,
    site: () => true,
    ask: async (what) => {
      asked.push(what);
      return true;
    },
    ...over,
  };
  const run = async (more: Args = {}) => {
    try {
      const verb = hand.verbs.do;
      assert.ok(verb);
      return (await verb.run({ goal: '주문하기', ...more }, ctx)) as Record<string, unknown>;
    } finally {
      link.close();
      const list = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
        id: string;
        type: string;
      }[];
      for (const t of list)
        if (t.type === 'page') await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`);
    }
  };
  return { run, told, looked, asked, desk, link, file };
}

/** 받은 글에서 그 이름의 번호 */
const n = (text: string, name: string): number => {
  const found = text.match(new RegExp(`\\[(\\d+)\\][^"\\[]*"${name}`));
  assert.ok(found, `${name}이(가) 없어요:\n${text}`);
  return Number(found[1]);
};
const DONE = { say: '확인', do: [], done: true };
const code = (e: unknown) => (e instanceof HandError ? e.code : String(e));

test('칸 채우기 · 고르기 · 누르기를 사진 없이 하고, 바뀐 줄로 끝을 본다', { skip }, async () => {
  const { run, told, looked, asked } = await setup('/form', [
    (t) => ({
      say: '채우기',
      do: [
        {
          fill: [
            { n: n(t, '받는 분'), text: '김민수' },
            { n: n(t, '날짜'), text: '2026-12-31' },
          ],
        },
        { choose: { n: n(t, '크기'), text: '크게' } },
        { press: n(t, '담기') },
      ],
    }),
    DONE,
  ]);
  const out = await run();
  assert.equal(out.done, true, JSON.stringify(out));
  assert.equal(out.way, 'page');
  assert.equal(out.model, 'words');
  assert.equal(out.turns, 2);
  assert.match(told[1] ?? '', /김민수 2026-12-31 크게/);
  assert.deepEqual(looked, [], '화면을 보는 모델은 부르지 않는다');
  assert.deepEqual(asked, []);
  assert.ok(!told.join('\n').includes('hunter2'), '비밀 칸의 값은 보내지 않는다');
  assert.match(told[0] ?? '', /비밀 칸/);
  assert.ok(!JSON.stringify(out.log).includes('김민수'), '쓴 글은 기록에 싣지 않는다');
});

test('화면 밖의 글을 눌러도 굴려서 누른다', { skip }, async () => {
  const { run, told } = await setup('/form', [{ say: '아래', do: [{ press: '맨 아래' }] }, DONE]);
  assert.equal((await run()).done, true);
  assert.match(told[1] ?? '', /아래 누름/);
});

test('보내기는 쓴 글과 함께 묻고, 거절하면 거기서 끝난다', { skip }, async () => {
  const asked: string[] = [];
  const { run } = await setup(
    '/form',
    [
      (t) => ({ say: '쓰기', do: [{ fill: [{ n: n(t, '받는 분'), text: '김민수' }] }] }),
      (t) => ({ say: '보내기', do: [{ press: t.includes('보내기') ? n(t, '보내기') : '보내기' }] }),
    ],
    [],
    {
      ask: async (what) => {
        asked.push(what);
        return false;
      },
    },
  );
  await assert.rejects(run, (e) => code(e) === 'declined');
  assert.equal(asked.length, 1);
  assert.match(asked[0] ?? '', /"보내기" 누르기 · 쓴 글: .*김민수/);
});

test('비밀번호 칸에는 쓰지 않고 끝낸다', { skip }, async () => {
  const { run } = await setup('/form', [
    (t) => ({ say: '비밀번호', do: [{ fill: [{ n: n(t, '비밀번호'), text: 'x' }] }] }),
  ]);
  await assert.rejects(run, (e) => code(e) === 'secure');
});

test('확인 창을 모델에게 보이고 답한 대로 누른다', { skip }, async () => {
  const { run, told } = await setup('/ask', [
    (t) => ({ say: '비우기', do: [{ press: n(t, '비우기') }] }),
    { say: '확인', do: [{ dialog: true }] },
    DONE,
  ]);
  assert.equal((await run()).done, true);
  assert.match(told[1] ?? '', /목록을 비울까요/);
  assert.match(told[2] ?? '', /비움/);
});

test('아직 없는 것을 이름으로 적어 한 번에 끝까지 하고, 나타날 때까지 기다린다', {
  skip,
}, async () => {
  const seen: PlanStep[][] = [];
  const { run, told, asked } = await setup(
    '/chain',
    [
      (t) => ({
        say: '반차 채우기',
        do: [
          { press: n(t, '부재') },
          { press: '등록' },
          { choose: { n: '구분', text: '연차' } },
          { choose: { n: '단위', text: '오후' } },
          { fill: [{ n: '날짜', text: '2027-01-06' }] },
          { press: '임시 보관' },
          { find: '임시 보관했습니다' },
        ],
      }),
      DONE,
    ],
    [],
    {},
    (steps) => seen.push([...steps]),
  );
  const out = await run();
  assert.equal(out.done, true, JSON.stringify(out));
  assert.equal(out.turns, 2);
  assert.match(told[1] ?? '', /오후2027-01-06 임시 보관했습니다/);
  assert.deepEqual(asked, []);
  // 하는 동안 앱 화면에 보이는 것. 끝나면 비운다
  const mid = seen.find((s) => s[4]?.state === 'now');
  assert.deepEqual(
    mid?.map((s) => `${s.state} ${s.label}`),
    [
      'done 부재 누르기',
      'done 등록 누르기',
      'done 구분에서 연차 고르기',
      'done 단위에서 오후 고르기',
      'now 날짜에 2027-01-06 쓰기',
      'next 임시 보관 누르기',
      'next "임시 보관했습니다" 확인',
    ],
  );
  assert.deepEqual(seen.at(-1), []);
  assert.ok(!JSON.stringify(out.log).includes('2027-01-06'), '쓴 글은 기록에 싣지 않는다');
});

test('묶음의 중간이어도 보내기는 묻고, 거절하면 뒤의 것을 하지 않는다', { skip }, async () => {
  const asked: string[] = [];
  const { run } = await setup(
    '/chain',
    [
      {
        say: '신청',
        do: [
          { press: '부재' },
          { press: '등록' },
          { fill: [{ n: '날짜', text: '2027-01-06' }] },
          { press: '신청 보내기' },
          { press: '임시 보관' },
        ],
      },
    ],
    [],
    {
      ask: async (what) => {
        asked.push(what);
        return false;
      },
    },
  );
  await assert.rejects(run, (e) => code(e) === 'declined');
  assert.deepEqual(asked, ['"신청 보내기" 누르기 · 쓴 글: 날짜 (필수): 2027-01-06']);
});

test('같은 이름이 둘이거나 없으면 멈추고, 앞에 한 것은 되풀이하지 말라고 알린다', {
  skip,
}, async () => {
  const { run, told, looked } = await setup('/twins', [
    { say: '', do: [{ press: '열기' }, { press: '삭제할 줄' }] },
    { say: '', do: [{ press: '수정' }, { press: '없는 단추' }, { press: '수정' }] },
    DONE,
  ]);
  const out = await run();
  assert.equal(out.done, true, JSON.stringify(out));
  assert.match(told[1] ?? '', /이름이 "삭제할 줄"인 누를 것이\(가\) 2곳입니다: \[\d+\] · \[\d+\]/);
  assert.match(told[1] ?? '', /앞의 것은 이미 했으니/);
  assert.match(told[2] ?? '', /이름이 "없는 단추"인 누를 것이\(가\) 없습니다/);
  // 제목 "수정"이 아니라 단추를 한 번만
  assert.match(told[2] ?? '', /\+ 1$/m);
  assert.deepEqual(looked, []);
});

test('같은 데서 잇달아 못 하면 막힌 것으로 보고 화면을 보는 모델로 넘어간다', {
  skip,
}, async () => {
  const again = { say: '', do: [{ press: '수정' }, { press: '없는 단추' }] };
  const { run, looked } = await setup('/twins', [
    { say: '', do: [{ press: '열기' }, { press: '없는 단추' }] },
    ...Array.from({ length: 8 }, () => again),
  ]);
  await run().catch(() => {});
  assert.ok(looked.length > 0);
});

test('누른 뒤 페이지가 그대로면 앞 화면의 같은 이름을 누르지 않고, 뜻밖의 확인 창에서 멈춘다', {
  skip,
}, async () => {
  const { run, told } = await setup('/twins', [
    { say: '', do: [{ press: '조용한 단추' }, { press: '확인' }] },
    { say: '', do: [{ press: '알림' }, { press: '새 화면' }, { press: '열기' }] },
    { say: '', do: [{ dialog: true }] },
    { say: '', do: [{ press: '알림' }, { dialog: true }] },
    { say: '', do: [{ dialog: true }] },
    DONE,
  ]);
  assert.equal((await run()).done, true);
  assert.match(told[1] ?? '', /페이지가 그대로라 "확인"에는 손대지 않았습니다/);
  assert.match(told[2] ?? '', /점검 중입니다/);
  assert.match(told[4] ?? '', /확인 창의 글을 보고 답합니다/);
  assert.ok(!told.join('\n').includes('옛 확인'));
  assert.ok(!told.join('\n').includes('+ 수정'), '멈춘 뒤의 것은 하지 않는다');
});

test('여기서 열린 새 탭과 다른 페이지로 이어 간다', { skip }, async () => {
  const { run, told } = await setup('/ask', [
    (t) => ({ say: '새 탭', do: [{ press: n(t, '새 탭 보기') }] }),
    (t) => ({ say: '여기', do: [{ press: n(t, '여기') }] }),
    DONE,
  ]);
  assert.equal((await run()).done, true);
  assert.match(told[2] ?? '', /새 탭에서 누름/);
  const moved = await setup('/ask', [
    (t) => ({ say: '폼', do: [{ press: n(t, '폼으로') }] }),
    (t) => (t.includes('받는 분') ? DONE : { say: '기다림', do: [{ wait: 500 }] }),
    DONE,
  ]);
  assert.equal((await moved.run()).done, true);
  assert.match(moved.told.slice(1).join('\n'), /받는 분/);
});

test('같은 사이트의 틀 안도 다룬다', { skip }, async () => {
  const { run, told } = await setup('/frame', [
    (t) => ({ say: '담기', do: [{ press: n(t, '담기') }] }),
    DONE,
  ]);
  assert.equal((await run()).done, true);
  assert.match(told[1] ?? '', /옛 이름/);
});

test('막히면 화면을 보는 모델이 한 일을 받아 잇는다. 가려진 것은 누르지 않는다', {
  skip,
}, async () => {
  const { run, told, looked } = await setup(
    '/cover',
    [
      (t) => ({ say: '누르기', do: [{ press: n(t, '아래 단추') }] }),
      { say: '모르겠음', do: [], stuck: '가려져 있어요' },
    ],
    [DONE],
  );
  const out = await run();
  assert.equal(out.done, true);
  assert.equal(out.way, 'both');
  assert.equal(out.turns, 3);
  assert.match(told[1] ?? '', /못 함: .*덮고/);
  assert.match(looked[0] ?? '', /가려져 있어요/);
  assert.match(looked[0] ?? '', /누르기/);
});

test('글로 보이지 않는 모습은 화면으로 확인한다', { skip }, async () => {
  const { run, looked } = await setup('/form', [{ ...DONE, see: true }], [DONE]);
  const out = await run();
  assert.deepEqual([out.done, out.way, looked.length], [true, 'both', 1]);
});

test('Chrome이 아니거나, 어느 탭인지 모르거나, 범위 밖이면 처음부터 화면으로 한다', {
  skip,
}, async () => {
  const other = await setup('/form', [], [DONE]);
  other.desk.app = 'msedge';
  const edge = await other.run();
  assert.deepEqual([edge.done, edge.way, other.told.length], [true, undefined, 0]);

  const lost = await setup('/form', [], [DONE]);
  Object.assign(lost.desk, { url: `${base}/none` });
  assert.equal((await lost.run()).way, undefined);
  assert.equal(lost.told.length, 0);

  const out = await setup('/form', [], [DONE], { site: () => false });
  await out.run().catch(() => null);
  assert.equal(out.told.length, 0, '범위 밖 페이지의 글을 모델에게 보내지 않는다');
});

test('사람이 답하는 사이 바뀐 단추는 누르지 않는다', { skip }, async () => {
  const one = await setup(
    '/ask',
    [
      { say: '삭제', do: [{ press: '삭제하기' }] },
      { say: '끝', do: [], stuck: '바뀌었어요' },
    ],
    [DONE],
    {
      ask: async () => {
        // 사람이 답하는 사이 그 단추가 다른 것이 된다
        await fetch(`${base}/swap`);
        await sleep(400);
        return true;
      },
    },
  );
  const out = await one.run();
  assert.match(one.told[1] ?? '', /바뀌었습니다/);
  assert.doesNotMatch(one.told[1] ?? '', /지웠어요/);
  assert.equal(out.way, 'both');
});

test('그림으로 그린 표: 이름 상자로 칸에 가서 치고, 끝은 화면을 보는 모델이 확인한다', {
  skip,
}, async () => {
  const { run, told, looked, asked } = await setup(
    '/sheet',
    [
      (t) => ({
        say: 'B2로',
        do: [
          { fill: [{ n: n(t, '이름 상자'), text: 'B2' }] },
          { key: 'Enter', for: 'search' },
          { type: '120\n' },
        ],
      }),
      // see를 빠뜨려도 화면으로 확인한다
      DONE,
    ],
    [DONE],
  );
  const out = await run();
  assert.deepEqual([out.done, out.way, looked.length], [true, 'both', 1], JSON.stringify(out));
  assert.match(told[0] ?? '', /그림: 글로 읽을 수 없음/);
  assert.match(told[1] ?? '', /글 4자 침/);
  assert.equal(asked.length, 1, '그림 속의 Enter는 한 번 묻는다');
  assert.ok(!JSON.stringify(out.log).includes('120'), '친 글은 기록에 싣지 않는다');
});

test('직접 연결이 꺼진 채 앱의 대화에서 Chrome 일을 하면 그 대화에 켜기를 권한다', {
  skip,
}, async () => {
  const chat = await setup('/form', [], [DONE], { chat: 'chat-1' });
  await chat.link.set(false);
  rmSync(chat.file);
  assert.equal((await chat.run()).done, true);
  assert.equal(chat.link.view().offer, 'chat-1');
  // 대화를 모르는 일(서버가 시킨 스크립트)에서는 한 번뿐인 권하기를 쓰지 않는다
  const script = await setup('/form', [], [DONE], { chat: 's' });
  await script.link.set(false);
  rmSync(script.file);
  await script.run();
  assert.equal(script.link.view().offer, undefined);
});

test('화면이 잠겨 있으면 이미 이어진 Chrome에서 새 탭으로 하고 화면은 보지 않는다', {
  skip,
}, async () => {
  const { run, desk, link, looked } = await setup('/next', [
    (t) => ({ do: [{ press: n(t, '여기') }] }),
    DONE,
  ]);
  desk.locked = true;
  assert.ok(await link.connect(10_000, true), '잠기기 전에 이어져 있었다');
  const out = await run({ url: `${base}/next` });
  assert.equal(out.done, true, JSON.stringify(out));
  assert.equal(out.way, 'page');
  assert.equal(out.image, undefined);
  assert.deepEqual(looked, []);
  assert.deepEqual([...new Set(desk.ops)], ['idle']);
});

test('화면이 잠겨 있으면 새로 붙지 않고, 다른 앱의 일은 잠겼다고 바로 끝낸다', {
  skip,
}, async () => {
  const { run, desk, link } = await setup('/next', []);
  desk.locked = true;
  await assert.rejects(run({ url: `${base}/next` }), (e) => code(e) === 'locked');
  assert.equal(link.open, null);
  const other = await setup('/next', []);
  other.desk.locked = true;
  await other.link.connect(10_000, true);
  await assert.rejects(other.run({ app: '회계' }), (e) => code(e) === 'locked');
});

test('잠긴 화면에서도 허락한 사이트 밖은 열지 않는다', { skip }, async () => {
  const { run, desk, link } = await setup('/next', [], [], { site: () => false });
  desk.locked = true;
  await link.connect(10_000, true);
  await assert.rejects(run({ url: `${base}/next` }), (e) => code(e) !== 'locked');
});
