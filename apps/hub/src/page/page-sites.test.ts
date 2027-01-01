import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { realPath } from '../files/real-path';
import { HandError, type VerbContext } from '../hands';
import { clearHome } from './clear-home';
import { PageActs, type PageDid } from './page-acts';
import { readPage } from './page-answer';
import { PageTab } from './page-tab';
import { PageView } from './page-view';
import { PageWire } from './page-wire';

// 사이트에서 자주 만나는 모양 열여덟 가지를 끝까지 하는지 (docs/허브.md 8n-4장).
// 모델 없이 정해 둔 명령을 실제 Chromium의 연습 페이지에 하고, 페이지의 #out이 바뀐 것으로 확인한다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';

const EDITOR = `<!doctype html><meta charset="utf-8"><div contenteditable style="border:1px solid;min-height:60px"
  oninput="parent.postMessage(this.innerText,'*')">앞 글</div><input type="password" value="hunter2">`;
const HTML = (body: string) => `<!doctype html><meta charset="utf-8"><title>연습</title>
  <p id="out">-</p>${body}<script>addEventListener('message',e=>{out.textContent='편집 '+e.data})</script>`;
const point = (on: string, text: string) =>
  `<li style="cursor:pointer" onclick="out.textContent='${on}'">${text}</li>`;
const PAGES: Readonly<Record<string, string>> = {
  editor: EDITOR,
  sameframe: HTML('<iframe src="/editor" width="500" height="200"></iframe>'),
  otherframe: HTML(
    '<div style="height:1500px"></div><iframe src="OTHER/editor" width="500" height="200" style="border:9px solid"></iframe>',
  ),
  covered: HTML(`<iframe src="OTHER/editor" width="500" height="200"></iframe>
    <div style="position:fixed;inset:0;background:#fff">잠시만요</div>`),
  append: HTML(`<div contenteditable style="border:1px solid"
    oninput="out.textContent=this.innerText.replace(/\\n+/g,'/')"><p>첫 문단</p><p>둘째 문단</p></div>`),
  drop: HTML(`<div role="combobox" tabindex="0" style="cursor:pointer" onclick="l.hidden=false">부서</div>
    <ul id="l" hidden>${point('영업', '영업')}${point('개발', '개발')}</ul>`),
  virtual: HTML(`<div id="v" style="height:200px;overflow:auto">
    <div id="rows" style="height:20000px;position:relative"></div></div><script>
    const draw=()=>{const s=Math.floor(v.scrollTop/40);rows.innerHTML='';for(let i=s;i<s+6;i++)
    rows.innerHTML+='<button style="position:absolute;top:'+i*40+'px;height:36px" onclick="out.textContent=this.textContent">문서 '+i+'</button>'};
    v.onscroll=draw;draw()</script>`),
  infinite: HTML(`<div id="li"></div><script>let n=0;const more=()=>{for(let i=0;i<20;i++)
    li.insertAdjacentHTML('beforeend','<p style="height:60px"><button onclick="out.textContent=this.textContent">글 '+(n++)+'</button></p>')};
    more();addEventListener('scroll',()=>{if(n<100&&innerHeight+scrollY>document.body.scrollHeight-100)setTimeout(more,100)})</script>`),
  hover:
    HTML(`<style>.m ul{display:none}.m:hover ul{display:block}</style><div class="m"><span>설정</span>
    <ul><li><button onclick="out.textContent='백업함'">백업</button></li></ul></div>`),
  drag: HTML(`<div draggable="true" style="width:120px;background:#eee"
    ondragstart="event.dataTransfer.setData('text/plain','카드 A')" ondragend="out.textContent+=' 끝'">카드 A</div><br>
    <div style="width:200px;height:100px;border:1px solid" ondragover="event.preventDefault()"
    ondrop="out.textContent=event.dataTransfer.getData('text/plain')+' 옮김'">완료</div>
    <div style="width:200px;height:60px" ondragover="event.preventDefault()" ondrop="out.textContent='버림'">휴지통</div>`),
  sort: HTML(`<div id="c" style="width:120px;background:#eee;cursor:grab">카드 B</div><br>
    <div id="z" style="width:200px;height:100px;border:1px solid">완료</div><script>let on=false;
    c.onpointerdown=()=>{on=true};onpointerup=e=>{if(on&&document.elementFromPoint(e.clientX,e.clientY)===z)out.textContent='옮김';on=false}</script>`),
  file: HTML(`<button onclick="f.click()">사진 올리기</button>
    <input id="f" type="file" hidden onchange="out.textContent='받음 '+this.files[0].name">
    <button onclick="out.textContent='눌림'">그냥 단추</button>`),
  dbl: HTML(`<div style="cursor:pointer" ondblclick="out.textContent='열림'">보고서.hwp</div>`),
  right:
    HTML(`<div style="cursor:pointer" oncontextmenu="event.preventDefault();m.hidden=false">메일 제목</div>
    <button id="m" hidden onclick="out.textContent='보관함'">보관</button><div style="cursor:pointer">다른 줄</div>`),
  sheet:
    HTML(`<canvas id="k" width="600" height="300" tabindex="0"></canvas><button>지우기</button><script>let t='';
    k.onkeydown=e=>{if(e.key.length===1)t+=e.key;if(e.key==='Enter'){t+='/';out.textContent='셀 '+t}if(e.key==='Tab'&&t.length<9){t+='|';e.preventDefault()}}</script>`),
  calendar: HTML(
    `<input readonly value="2026-12-01" onclick="g.hidden=false"><table id="g" hidden><tr>${[
      1, 2, 3,
    ]
      .map((d) => `<td style="cursor:pointer" onclick="out.textContent='${d}일'">${d}</td>`)
      .join('')}</tr></table>`,
  ),
  auto: HTML(`<input aria-label="받는 사람" oninput="setTimeout(()=>s.innerHTML=x.innerHTML,300)">
    <ul id="s"></ul><template id="x">${point('김민준', '김민준 과장')}</template>`),
  shadow: HTML(`<div id="h"></div><script>const r=h.attachShadow({mode:'closed'});
    r.innerHTML='<button>안쪽 저장</button>';r.firstChild.onclick=()=>{out.textContent='저장됨'}</script>`),
  popup: HTML(
    `<button onclick="window.open('/address','p','width=300,height=200')">주소 찾기</button>`,
  ),
  address: HTML(
    `<button onclick="opener.out.textContent='주소 받음';close()">세종대로 110</button>`,
  ),
  sticky: HTML(`<div style="position:sticky;top:0;height:80px;background:#ccc">머리</div>
    <div style="height:1500px"></div><button onclick="out.textContent='눌림'">신청</button><div style="height:1500px"></div>`),
  toast: HTML(`<button onclick="t.hidden=false;setTimeout(()=>t.hidden=true,400)">저장</button>
    <div id="t" hidden>저장에 실패했어요</div>`),
};

const servers: Server[] = [];
let chrome: ChildProcess;
let wire: PageWire;
let base = '';
let other = '';
const home = mkdtempSync(join(tmpdir(), 'page-sites-'));
const work = join(home, 'work');

const serve = async (host: string): Promise<string> => {
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end((PAGES[(req.url ?? '').slice(1)] ?? '').replace('OTHER', other));
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://${host}:${(server.address() as AddressInfo).port}`;
};

before(async () => {
  if (skip) return;
  mkdirSync(work);
  writeFileSync(join(work, '영수증.png'), 'png');
  writeFileSync(join(work, '.env'), 'KEY=1');
  // 이름이 다르면 다른 사이트다: Chrome이 틀을 다른 프로세스에 둔다
  other = await serve('127.0.0.1');
  base = await serve('localhost');
  const profile = join(home, 'profile');
  chrome = spawn(
    exe,
    [
      ...['--headless=new', '--no-sandbox', '--no-first-run', '--site-per-process'],
      ...['--host-resolver-rules=MAP localhost 127.0.0.1', '--remote-debugging-port=0'],
      ...[`--user-data-dir=${profile}`, 'about:blank'],
    ],
    // 언어 설정이 없는 곳의 Chromium은 한글 파일 이름을 못 연다
    { stdio: 'ignore', env: { ...process.env, LC_ALL: 'C.UTF-8' } },
  );
  const file = join(profile, 'DevToolsActivePort');
  let address = '';
  for (let i = 0; i < 200 && !address; i++) {
    await sleep(100);
    const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    if (port && path) address = `ws://127.0.0.1:${port}${path}`;
  }
  const open = await PageWire.open(address, 5000, () => {});
  assert.ok(open, '브라우저에 붙지 못했어요');
  wire = open;
});

after(async () => {
  if (skip) return;
  wire?.close();
  const gone = new Promise((done) => chrome.once('exit', done));
  // 바로 끄면 딸린 프로세스가 폴더에 더 쓴다. 스스로 닫게 하고 3초 뒤에도 있으면 끈다
  chrome.kill();
  const late = setTimeout(() => chrome.kill('SIGKILL'), 3000);
  await gone;
  clearTimeout(late);
  for (const s of servers) s.close();
  await clearHome(home);
});

interface Set {
  /** 이 일의 범위인 사이트. 없으면 모두 */
  readonly sites?: readonly string[];
  readonly task?: string;
  readonly answer?: boolean;
  readonly folders?: readonly string[];
}

async function open(name: string, { sites, task = '', answer = true, folders = [] }: Set = {}) {
  const url = `${base}/${name}`;
  const { targetId } = await wire.send<{ targetId: string }>('Target.createTarget', { url });
  const tab = await PageTab.open(wire, targetId);
  await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const signal = AbortSignal.timeout(20_000);
  const asked: string[] = [];
  const within = (at: string) => !sites || sites.some((s) => at.startsWith(s));
  const view = new PageView(tab, sleep, Date.now, () => [], within);
  const ctx: VerbContext = {
    ...{ scriptId: 's', signal, allows: () => true, site: () => true },
    file: (path) => folders.some((f) => path.startsWith(f)),
    ask: async (what) => {
      asked.push(what);
      return answer;
    },
  };
  const guard = {
    check: (at: string) => {
      if (!within(at)) throw new HandError('out_of_scope', '범위 밖');
    },
    console: () => {},
  };
  const acts = new PageActs(view, 'chrome', guard, ctx, sleep, () => {}, task);
  while (!(await tab.url()).startsWith(url) || tab.loading) await sleep(20);
  await view.settled(1500, signal);
  const known = await tab.others();
  /** 모델의 답처럼 쓴 명령을 하나씩 한다 */
  const go = async (...list: readonly object[]): Promise<PageDid[]> => {
    const did: PageDid[] = [];
    for (const one of list) {
      const plan = readPage(JSON.stringify({ say: '', do: [one], done: false }));
      assert.ok(plan, `못 읽은 명령: ${JSON.stringify(one)}`);
      for (const act of plan.acts) did.push(await acts.one(act));
      await view.settled(700, signal);
      const fresh = await view.tab.opened(known);
      if (fresh) await view.move(fresh);
      if (fresh) await view.settled(700, signal);
    }
    return did;
  };
  const n = (re: string): number => {
    const found = view.lines.join(' ').match(new RegExp(`\\[(\\d+)\\][^\\[]*?${re}`));
    assert.ok(found, `목록에 없음 ${re}:\n${view.lines.join('\n')}`);
    return Number(found[1]);
  };
  const out = async (): Promise<string> => {
    const { sessionId } = await wire.send<{ sessionId: string }>('Target.attachToTarget', {
      ...{ targetId, flatten: true },
    });
    const { result } = await wire.send<{ result: { value: string } }>(
      'Runtime.evaluate',
      { expression: 'document.getElementById("out").textContent' },
      sessionId,
    );
    return result.value;
  };
  return { go, n, out, view, asked, acts };
}

type Page = Awaited<ReturnType<typeof open>>;

/** 모양 하나: 페이지 · #out에 떠야 하는 글 · 하는 일 · 사람에게 물은 수 */
const shape = (
  title: string,
  name: string,
  want: RegExp,
  go: (page: Page) => Promise<unknown>,
  asks = 0,
) =>
  test(title, { skip }, async () => {
    const page = await open(name);
    await go(page);
    await sleep(50);
    assert.match(await page.out(), want, page.view.lines.join('\n'));
    assert.equal(page.asked.length, asks, page.asked.join('\n'));
  });

shape('같은 사이트의 틀 안에 쓰기', 'sameframe', /새 글/, ({ go, n }) =>
  go({ fill: [{ n: n('편집기'), text: '새 글' }] }),
);
shape('다른 사이트의 틀 안에 쓰기', 'otherframe', /새 글/, async ({ go, n, view }) => {
  await go({ fill: [{ n: n('편집기'), text: '새 글' }] });
  assert.match(view.lines.join('\n'), /값="새 글"/);
  assert.ok(!view.lines.join('\n').includes('hunter2'), '틀 안의 비밀 칸도 보내지 않는다');
});
shape('문단이 있는 편집기에 이어 쓰기', 'append', /첫 문단\/둘째 문단\/끝/, ({ go, n }) =>
  go({ fill: [{ n: n('편집기'), text: '첫 문단\n둘째 문단\n끝' }] }),
);
shape('눌러서 펼치는 목록', 'drop', /개발/, async ({ go, n }) => {
  await go({ press: n('부서') });
  await go({ press: n('개발') });
});
shape('보이는 줄만 그리는 긴 목록의 아래쪽', 'virtual', /문서 120$/, async ({ go, n }) => {
  await go({ scroll: n('문서 0'), find: '문서 120' });
  await go({ press: n('문서 120') });
});
shape('내리면 더 나오는 목록', 'infinite', /글 50$/, async ({ go, n }) => {
  await go({ scroll: 'page', find: '글 50' });
  await go({ press: n('글 50') });
});
shape('올려야 나오는 메뉴', 'hover', /백업함/, async ({ go, n }) => {
  await go({ press: '설정' });
  await go({ press: n('백업') });
});
shape('끌어서 옮기기', 'drag', /카드 A 옮김 끝/, ({ go, n }) =>
  go({ drag: n('카드 A'), to: '완료' }),
);
shape('마우스로 직접 만든 끌기', 'sort', /옮김/, ({ go }) => go({ drag: '카드 B', to: '완료' }));
shape('두 번 눌러 열기', 'dbl', /열림/, ({ go, n }) => go({ double: n('보고서') }));
shape('오른쪽 클릭 메뉴', 'right', /보관함/, async ({ go, n }) => {
  const [none] = await go({ right: n('다른 줄') });
  assert.match(none?.text ?? '', /메뉴가 없습니다/);
  await go({ right: n('메일') });
  await go({ press: n('보관') });
});
shape(
  '그림으로 그린 표에 치기',
  'sheet',
  /셀 12\|3\/4\//,
  async ({ go, n }) => {
    await go({ press: n('') });
    await go({ type: '12\t3\n' }, { type: '4\n' });
  },
  1,
);
shape('달력으로만 고르는 날짜', 'calendar', /2일/, async ({ go, n, view }) => {
  assert.match(view.lines.join('\n'), /"2026-12-01" 값="2026-12-01"/);
  await go({ press: n('2026-12-01') });
  await go({ press: n('"2"') });
});
shape('치면 뜨는 추천 목록', 'auto', /김민준/, async ({ go, n }) => {
  await go({ fill: [{ n: n('받는'), text: '김' }] }, { wait: 400 });
  await go({ press: n('김민준') });
});
shape('안이 가려진 웹 컴포넌트', 'shadow', /저장됨/, ({ go, n }) => go({ press: n('안쪽') }));
shape('작은 창에서 고르기', 'popup', /주소 받음/, async ({ go, n }) => {
  await go({ press: n('주소') });
  await go({ press: n('세종') }).catch(() => {});
});
shape('위에 붙은 머리에 가리는 단추', 'sticky', /눌림/, ({ go, n }) => go({ press: n('신청') }));
test('잠깐 뜨는 알림을 본다', { skip }, async () => {
  const { go, n, view } = await open('toast');
  await go({ press: n('저장') });
  assert.match(view.lines.join('\n'), /저장에 실패했어요/);
});

const code = (e: unknown) => (e instanceof HandError ? e.code : String(e));

test('파일은 할 일에 적힌 것만, 권한이 있는 폴더에서, 묻고 넣는다', { skip }, async () => {
  const folder = await realPath(work);
  const photo = join(folder, '영수증.png');
  const task = `${photo} 를 올려 줘. ${join(folder, '.env')} 도`;
  const page = await open('file', { task, folders: [folder.replace(/\\/g, '/')] });
  const { go, n, out, asked, acts } = page;
  const button = n('사진 올리기');
  await go({ press: button });
  assert.match(acts.picked(), /파일 고르는 창이 열렸습니다/);
  await assert.rejects(go({ file: button, path: join(folder, '다른.png') }), /할 일에 적힌 파일만/);
  await assert.rejects(
    go({ file: button, path: join(folder, '.env') }),
    (e) => code(e) === 'secure',
  );
  await assert.rejects(go({ file: n('그냥 단추'), path: photo }), /파일을 고르는 단추가 아닙니다/);
  assert.equal(asked.length, 1);
  await go({ file: button, path: photo });
  assert.match(await out(), /받음 영수증\.png/);
  assert.match(asked.at(-1) ?? '', /"영수증\.png" 파일을 localhost:\d+에 올리기/);

  const none = await open('file', { task });
  await assert.rejects(
    none.go({ file: none.n('사진 올리기'), path: photo }),
    (e) => code(e) === 'out_of_scope',
  );
  const no = await open('file', { task, folders: ['/', folder.slice(0, 2)], answer: false });
  await assert.rejects(
    no.go({ file: no.n('사진 올리기'), path: photo }),
    (e) => code(e) === 'declined',
  );
  assert.equal(await no.out(), '-');
});

test('범위 밖 사이트의 틀은 읽지 않고, 덮인 틀 안은 누르지 않는다', { skip }, async () => {
  const away = await open('otherframe', { sites: [base] });
  assert.match(away.view.lines.join('\n'), /다른 사이트의 틀: 읽을 수 없음/);
  const { go, n } = await open('covered');
  await assert.rejects(
    go({ fill: [{ n: n('편집기'), text: '새 글' }] }),
    (e) => code(e) === 'stale_target',
  );
});

test('휴지통으로 끄는 것은 묻고, 그림을 누르지 않고는 치지 않는다', { skip }, async () => {
  const page = await open('drag', { answer: false });
  await assert.rejects(
    page.go({ drag: page.n('카드 A'), to: '휴지통' }),
    (e) => code(e) === 'declined',
  );
  assert.equal(await page.out(), '-');
  const sheet = await open('sheet');
  await assert.rejects(sheet.go({ type: '1' }), (e) => code(e) === 'not_found');
  // 그림에서 나가 단추로 옮겨 간 커서에는 치지 않는다
  await sheet.go({ press: sheet.n('') }, { type: '123456789' });
  await assert.rejects(sheet.go({ type: '\t ' }), (e) => code(e) === 'stale_target');
});
