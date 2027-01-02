import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Browser, chromium, type Page } from 'playwright-core';
import { BookFile } from '../book-file';
import { ChromeLink } from '../page/chrome-link';
import { clearHome } from '../page/clear-home';
import { type Routine, RoutineBook, type RoutineStep } from '../routine-book';
import { type AfterView, type Ended, TeachAfter } from './teach-after';

// 사람이 고친 것으로 정답지가 나아진다 (docs/허브.md 8r-3장): 사람의 손은 playwright가 실제 Chromium에서 대신한다

const exe = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const skip = existsSync(exe) ? false : '브라우저가 없어요';
const FORM = `<!doctype html><meta charset="utf-8"><title>그룹웨어</title>
<a id="out" href="">급여</a> <button>공지</button>
<form onsubmit="event.preventDefault();said.textContent='';setTimeout(()=>{said.textContent='임시 보관했습니다'},60)">
<label>시간 <select id="half"><option>오후</option><option>오전</option></select></label>
<label>사유 <input id="why"></label><label>비고 <input id="memo"></label>
<label>근무지 * <select id="place" required><option value="">고르세요</option><option>본사</option><option>판교</option></select></label>
<button>임시 보관</button></form><p id="said" role="status"></p>
<script>out.href='http://localhost:'+location.port+'/pay'</script>`;

const WHY = '비밀스러운 사유 7788';
const SHEET: readonly RoutineStep[] = [
  { press: '오후', from: '시간', of: ['오후', '오전'] },
  { type: '사유' },
  { press: '임시 보관' },
];
const FULL: RoutineStep[] = [
  ...SHEET.slice(0, 2),
  { press: '본사', from: '근무지 *', of: ['고르세요', '본사', '판교'] },
  { press: '임시 보관' },
];
const DID: RoutineStep[] = [{ press: '오후', from: '시간' }, { type: '사유' }];
const dir = mkdtempSync(join(tmpdir(), 'teach-after-'));
let server: Server;
let origin = '';
let chrome: ChildProcess;
let link: ChromeLink;
let person: Browser;

before(async () => {
  if (skip) return;
  server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(FORM);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const args = ['--headless=new', '--no-sandbox', '--no-first-run', '--remote-debugging-port=0'];
  chrome = spawn(exe, [...args, `--user-data-dir=${join(dir, 'chrome')}`, 'about:blank'], {
    stdio: 'ignore',
  });
  const file = join(dir, 'chrome', 'DevToolsActivePort');
  for (let i = 0; i < 200 && !existsSync(file); i++) await sleep(50);
  const [port, path] = readFileSync(file, 'utf8').split('\n');
  const address = async () => `ws://127.0.0.1:${port}${path}`;
  link = new ChromeLink(join(dir, 'page.json'), { address } as never, () => {});
  await link.set(true);
  await link.connect(5000, true);
  person = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
});

after(async () => {
  await person?.close();
  link?.close();
  chrome?.kill();
  server?.close();
  clearHome(dir);
});

/** 그 정답지로 일하던 탭 하나. Moda가 어디까지 했는지는 run이 정한다 */
async function made(t: TestContext, name: string, steps = SHEET) {
  const routines = new RoutineBook(new BookFile(join(dir, `${name}-book.json`), 'routines'));
  const site = new URL(origin).hostname;
  routines.teach({ app: '', site }, '반차 임시 보관', steps);
  const [context] = person.contexts();
  const page = (await context?.newPage()) as Page;
  page.setDefaultTimeout(5000);
  await page.goto(`${origin}/leave`);
  const cdp = await page.context().newCDPSession(page);
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  let last: AfterView = { now: null, learned: null, note: null };
  const teach = new TeachAfter({
    ...{ wire: () => link.open, alive: () => link.open !== null, used: () => {}, check: () => {} },
    ...{ labels: () => [], eyes: null, now: Date.now },
    // 배웠다는 말을 지우는 1분은 시험을 붙잡지 않는다
    wait: (ms) => sleep(Math.min(ms, 60_000), undefined, { ref: ms < 1000 }),
  });
  teach.changed = (view) => {
    last = view;
  };
  teach.use(routines);
  t.after(async () => {
    teach.close();
    await page.close().catch(() => null);
  });
  const until = async (ok: (v: AfterView) => boolean) => {
    for (let i = 0; i < 100; i++) {
      if (ok(last)) return last;
      await sleep(60);
    }
    return assert.fail(`기다린 모습이 오지 않았다: ${JSON.stringify(last)}`);
  };
  const sheet = () => routines.list[0] as Routine;
  /** Moda가 여기까지 하고 멈췄거나 끝냈다. 듣기 시작할 때까지 기다린다 */
  const run = async (did: RoutineStep[], more: Partial<Ended> = {}) => {
    const trail = { shown: sheet(), known: [], steps: did, lost: new Set<string>() };
    const tab = targetInfo.targetId;
    teach.end({ tab, trail, done: false, stuck: '', chatId: 'c1', ...more });
    return await until((v) => v.now !== null);
  };
  const save = () => page.getByRole('button', { name: '임시 보관' }).click();
  return { routines, teach, page, sheet, run, until, save, view: () => last };
}

const over = (v: AfterView) => v.now === null;
const written = () =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n');

test('막힌 데서 이어서 끝내면 빠진 칸을 그 자리에 넣고, 되돌리면 다시 넣지 않는다. 쓴 글은 남지 않는다', {
  skip,
}, async (t) => {
  const { routines, page, sheet, run, until, save } = await made(t, 'stuck');
  const { now } = await run(DID, { stuck: '근무지 칸을 무엇으로 할지 몰라요' });
  assert.deepEqual(now, {
    ...{ name: '반차 임시 보관', stuck: '근무지 칸을 무엇으로 할지 몰라요', lines: [] },
  });
  await page.locator('#why').fill('');
  await page.locator('#why').click();
  await page.keyboard.type(WHY);
  await page.locator('#place').focus();
  await page.keyboard.press('ArrowDown');
  await save();
  const { learned } = await until((v) => v.learned !== null);
  assert.match(learned?.say ?? '', /^근무지 칸이 새로 생겨서 근무지에서 본사 고르기를 더했어요$/);
  assert.deepEqual(
    sheet().steps.map((s) => Object.values(s)[0]),
    ['오후', '사유', '본사', '임시 보관'],
  );
  assert.deepEqual([sheet().fresh, sheet().fixes?.[0]?.how], [true, 'continued']);
  assert.ok(!written().includes(WHY));

  routines.undo(learned?.id ?? '');
  assert.deepEqual([sheet().steps, sheet().before, sheet().fresh], [SHEET, undefined, undefined]);
  await page.reload();
  await run(DID, { stuck: '근무지 칸을 무엇으로 할지 몰라요' });
  await page.locator('#place').focus();
  await page.keyboard.press('ArrowDown');
  await save();
  await until(over);
  assert.deepEqual(sheet().steps, SHEET, '되돌린 것은 다시 넣지 않는다');
});

test('끝낸 뒤 늘 고르던 것을 바꾸면 한 번은 적어만 두고, 두 번째에 할 때마다 정함으로 바꾼다', {
  skip,
}, async (t) => {
  const { page, sheet, run, until, save } = await made(t, 'value', FULL);
  const fix = async () => {
    await page.reload();
    await page.locator('#place').selectOption('본사');
    await run(FULL, { done: true });
    await page.locator('#half').focus();
    await page.keyboard.press('ArrowDown');
    await save();
    return await until(over);
  };
  assert.equal((await fix()).learned, null);
  assert.deepEqual(sheet().steps, FULL);
  const [eyed] = sheet().eyed ?? [];
  assert.deepEqual([eyed?.kind, eyed?.on, eyed?.was, eyed?.now], ['value', '시간', '오후', '오전']);
  assert.match((await fix()).learned?.say ?? '', /^시간: 두 번 고치셔서/);
  const [half] = sheet().steps;
  assert.deepEqual(half && 'press' in half && [half.each, half.was], [true, '오후']);
  assert.equal(sheet().eyed, undefined);
});

test('꼭 채울 칸이 아니면 두 번 봐야 넣는다', { skip }, async (t) => {
  const { page, sheet, run, until, save } = await made(t, 'field', FULL);
  const fill = async () => {
    await page.reload();
    await run(DID, { stuck: '더 못 했어요' });
    await page.locator('#memo').click();
    await page.keyboard.type(WHY);
    await page.locator('#place').focus();
    await page.keyboard.press('ArrowDown');
    await save();
    await until(over);
  };
  await fill();
  assert.deepEqual(sheet().steps, FULL);
  assert.deepEqual([sheet().eyed?.[0]?.kind, sheet().eyed?.[0]?.on], ['field', '비고']);
  await fill();
  assert.ok(sheet().steps.some((s) => 'type' in s && s.type === '비고'));
  assert.ok(!written().includes(WHY));
});

test('Moda가 다시 움직이거나, 그만두거나, 탭을 닫거나, 다른 사이트로 가면 배우지 않는다', {
  skip,
}, async (t) => {
  const { teach, page, sheet, run, until, save, view } = await made(t, 'none');
  const stuck = { stuck: '근무지 칸을 무엇으로 할지 몰라요' };
  const pick = async () => {
    await page.locator('#place').focus();
    await page.keyboard.press('ArrowDown');
  };
  for (const stop of ['begin', 'close'] as const) {
    await page.reload();
    await run(DID, stuck);
    await pick();
    teach[stop]();
    await save();
    await sleep(400);
    assert.deepEqual([view().now, view().learned, sheet().steps], [null, null, SHEET], stop);
  }
  await page.reload();
  await run(DID, stuck);
  await pick();
  await page.locator('#out').click();
  await until(over);
  await page.goto(`${origin}/leave`);
  await run(DID, stuck);
  await pick();
  // 끝내지 않고 다 했다고 하면 확인하지 못한 것이다
  await sleep(400);
  teach.done();
  assert.match((await until((v) => v.note !== null)).note ?? '', /확인하지 못해서/);
  await run(DID, stuck);
  await pick();
  await page.close();
  await until(over);
  assert.deepEqual([sheet().steps, sheet().eyed], [SHEET, undefined]);
});

test('고친 차례로 두 번 잇달아 막히면 전으로 돌아가고, 한 번 해내면 남는다', () => {
  const book = (name: string) => {
    const routines = new RoutineBook(new BookFile(join(dir, `${name}-book.json`), 'routines'));
    const r = routines.teach({ app: '', site: 'gw.example' }, '반차', SHEET);
    const fix = { how: 'continued', what: '근무지를 더했어요' } as const;
    routines.fixed(r, FULL, fix, { added: ['근무지 *'], fresh: true });
    const miss = () => routines.miss(routines.list[0] as Routine, null);
    return { routines, miss, steps: () => routines.list[0]?.steps };
  };
  const back = book('back');
  back.miss();
  assert.deepEqual(back.steps(), FULL);
  back.miss();
  assert.deepEqual(back.steps(), SHEET);
  const [now] = back.routines.list;
  assert.deepEqual([now?.fixes?.[0]?.how, now?.undone], ['failed', undefined]);
  const held = book('held');
  held.routines.hit(held.routines.list[0] as Routine);
  held.miss();
  held.miss();
  assert.deepEqual(held.steps(), FULL);
});
