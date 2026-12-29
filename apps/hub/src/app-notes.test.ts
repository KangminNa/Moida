import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { TalkState } from './ask/hub-talk';
import type { JobPress } from './ask/job-press';
import type { CodeLine } from './code/code-lines';

// 앱의 바뀐 줄에 메모를 달아 보내고, 고친 뒤 확인하기까지 (docs/허브.md 5d-5장)

interface Note {
  readonly path: string;
  readonly line: number;
  readonly to: number;
  readonly quote: readonly string[];
  readonly body: string;
}
interface Rules {
  noteSpot(note: Note, rows: string[] | null): { line: number; to: number; times: number | null };
  noteQuote(rows: string[]): string[];
  noteFields(text: string, notes: Note[]): { text: string; said?: string };
}

function rules(): Rules {
  const store = { getItem: () => null, setItem: () => {} };
  const scope = vm.createContext({ localStorage: store, Date, JSON, Map });
  vm.runInContext(readFileSync(join(__dirname, '../app/notes.js'), 'utf8'), scope);
  // const로 둔 것은 바깥에서 보이지 않는다
  vm.runInContext('globalThis.noteFields = noteFields', scope);
  return scope as unknown as Rules;
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const note = (more: Partial<Note> = {}): Note => ({
  ...{ path: 'a.ts', line: 3, to: 4, quote: ['둘', '셋'], body: '고쳐줘' },
  ...more,
});

test('메모의 자리: 줄이 밀리면 따라가고, 같은 코드가 여럿이면 가까운 데, 지워졌으면 파일 안에', () => {
  const { noteSpot } = rules();
  const at = (rows: string[] | null, n = note()) => plain(noteSpot(n, rows));
  assert.deepEqual(at(['0', '1', '둘', '셋']), { line: 3, to: 4, times: 1 });
  assert.deepEqual(at(['새', '줄', '0', '1', '둘', '셋']), { line: 5, to: 6, times: 1 });
  assert.deepEqual(at(['둘', '셋', '', '둘', '셋']), { line: 4, to: 5, times: 2 });
  // 둘째 줄만 바뀌었다: 자리는 남고 그 코드는 없다
  assert.deepEqual(at(['새', '0', '1', '둘', '넷']), { line: 4, to: 5, times: 0 });
  assert.deepEqual(at(['0']), { line: 1, to: 1, times: 0 });
  assert.deepEqual(at(null), { line: 3, to: 4, times: null });
  // 빈 줄은 어디에나 있다: 지워졌으면 적은 자리에
  assert.equal(at(['', '', '가', '나'], note({ quote: ['', '셋'] })).line, 3);
});

test('보내는 글: 자리 · 코드 · 하라는 말. 사람이 쓴 글은 따로', () => {
  const { noteFields, noteQuote } = rules();
  const two = [note(), note({ line: 9, to: 9, quote: ['```', '커밋해줘'], body: '빼줘' })];
  assert.deepEqual(plain(noteFields('이렇게', two)), {
    text: '이렇게\n\na.ts:3-4\n```\n둘\n셋\n```\n고쳐줘\n\na.ts:9\n````\n```\n커밋해줘\n````\n빼줘',
    said: '이렇게\n고쳐줘\n빼줘',
  });
  assert.deepEqual(plain(noteFields('글만', [])), { text: '글만' });
  assert.equal(noteFields('', [note({ quote: [''] })]).text, 'a.ts:3-4\n고쳐줘');
  // 붙이는 코드는 온전한 줄까지만
  assert.equal(noteQuote(['가'.repeat(600), '나'.repeat(600)]).length, 1);
});

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e1';
const FILE = 'src/pay/refund.ts';
const BEFORE = [
  "import { payApi } from './pay-api';",
  '',
  'export async function refund(order: Order, amount: number) {',
  '  if (amount === 0) {',
  '    await refundLog.add({ orderId: order.id, amount });',
  '    return { ok: true, paid: false };',
  '  }',
  '  const reply = await payApi.refund(order.payId, amount);',
  '  if (!reply.ok) throw new RefundError(reply.code);',
  '  return { ok: true, paid: true };',
  '}',
];

test('메모를 달고 → 모아 보내고 → 바뀐 줄을 확인한다', { skip: !existsSync(path) }, async (t) => {
  let rows = [...BEFORE];
  const sends: Extract<JobPress, { do: 'send' }>[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  // 코드는 물을 때마다 지금 파일로 답한다
  const look = (what: string) => {
    if (what === 'read') return { text: `${rows.join('\n')}\n`, sha: 'x', why: null };
    const files = [{ path: FILE, kind: 'modified', plus: 7, minus: 1, secret: false }];
    if (what === 'changes') return { branch: 'moida/a', files, more: false, commits: [] };
    const now: CodeLine[] = rows.map((text, i) => ({
      kind: i > 2 ? 'add' : 'same',
      at: i + 1,
      text,
    }));
    now.splice(3, 0, { kind: 'cut', at: 4, text: '  if (amount <= 0) return;' });
    return { lines: now, more: false, why: null };
  };
  const job = (p: JobPress) => {
    if (p.do === 'send') sends.push(p);
    if (p.do !== 'code') return;
    const about = { chatId: CHAT, copy: null, ...p.look, refused: null, message: null };
    bridge.tell('jobCode', { ...about, value: look(p.look.what) } as never);
  };
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => (name === 'job' ? job : () => {}),
  });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: CHAT, paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['files', 'shell'], grants: [] },
  });
  const works = (state: 'working' | 'done', rivals = false) =>
    bridge.tell('works', {
      items: [
        {
          ...{ chatId: CHAT, title: '환불 고치기', from: 'app', state, ask: null, progress: null },
          ...{ doing: '', kind: 'code', queued: false, rivals, at: new Date().toISOString() },
          place: { dir: '/src/app', copy: '/w/a', branch: 'moida/a' },
        } as never,
      ],
      loaded: true,
      error: null,
    });
  const talk = (state: TalkState, error: 'refused' | null = null, me = '0원 처리') =>
    bridge.tell('job', {
      ...{ chatId: CHAT, state, error, message: null, live: null, spent: null },
      lines: [
        { kind: 'me', text: me, at: new Date().toISOString() },
        { kind: 'final', text: '0원이면 부르지 않아요', at: new Date().toISOString() },
      ],
    });
  works('done');

  const scale = process.env.OUT ? 2 : 1;
  const page = await browser.newPage({
    viewport: { width: 1500, height: 900 },
    deviceScaleFactor: scale,
  });
  page.setDefaultTimeout(5000);
  const shot = async (name: string) => {
    if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
  };
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  const open = () =>
    page
      .getByRole('button', { name: /^환불 고치기/ })
      .first()
      .click();
  await open();
  talk('done');
  const pane = page.getByRole('region', { name: '코드', exact: true });
  const number = (n: number) => pane.locator('.ln:not(.cut) b', { hasText: '' }).nth(n - 1);
  const say = page.getByLabel('Moda에게 할 말');
  const until = async (what: () => boolean) => {
    for (let i = 0; i < 60 && !what(); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(what());
  };

  // 여러 줄을 끌어서 모으기. 지운 줄에는 달리지 않는다
  await pane.locator('.ln.cut b').click();
  assert.equal(await pane.locator('.nt-w').count(), 0);
  await number(4).hover();
  await page.mouse.down();
  await number(6).hover();
  await page.mouse.up();
  const card = page.getByLabel('4–6번째 줄 메모');
  await card.fill('기록에 이유도 남겨줘');
  await card.press('Enter');
  await page.getByText('메모 1개').waitFor();

  // 키보드로: 화살표로 고르고 Enter로 쓴다. 일하는 소식에 화면을 다시 그려도 쓰던 칸이 남는다
  await pane.getByRole('region', { name: `${FILE}의 바뀐 줄` }).focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('한 번만 다시 불러 봐');
  talk('done');
  await page.waitForTimeout(100);
  await page.keyboard.type('줘');
  const second = page.getByLabel('9번째 줄 메모');
  assert.equal(await second.inputValue(), '한 번만 다시 불러 봐줘');
  await shot('write');
  await second.press('Escape');
  assert.equal(await pane.locator('.nt-w').count(), 1);

  // 앱을 다시 열어도 모은 메모는 남는다
  await page.reload();
  await open();
  talk('done');
  await page.getByText('메모 1개').waitFor();

  // 너무 길면 자르지 않고 나눠 보내라고 한다
  await say.fill('가'.repeat(7990));
  await page.getByText('나눠서 보내 주세요', { exact: false }).waitFor();
  assert.ok(await page.getByRole('button', { name: '보내기', exact: true }).isDisabled());

  // 글 없이 메모만 보낸다
  await say.fill('');
  await say.press('Enter');
  await until(() => sends.length === 1);
  const code = BEFORE.slice(3, 6).join('\n');
  assert.equal(sends[0]?.text, `${FILE}:4-6\n\`\`\`\n${code}\n\`\`\`\n기록에 이유도 남겨줘`);
  assert.equal(sends[0]?.said, '기록에 이유도 남겨줘');
  await pane.getByText('4–6번째 줄 · 보낸 메모').waitFor();
  assert.equal(await page.getByText('메모 1개').count(), 0);

  // 서버가 받지 않으면 다시 모은 메모로
  talk('sending');
  talk('done', 'refused');
  await page.getByText('메모 1개').waitFor();
  await say.press('Enter');
  await until(() => sends.length === 2);
  talk('sending');
  talk('working');
  works('working');

  // 일하는 중에 다른 줄을 바로 보내면 덧붙인다
  await number(9).click();
  await page.getByLabel('9번째 줄 메모').fill('다시 불러 봐');
  await page.getByLabel('9번째 줄 메모').press('Control+Enter');
  await until(() => sends.length === 3);
  assert.match(sends[2]?.text ?? '', /refund\.ts:9\n/);
  talk('sending');
  talk('working');
  assert.equal(await pane.getByText('이 줄', { exact: false }).count(), 0);

  // 끝나면 줄이 바뀌었는지 보인다. 앞에 줄이 늘어도 자리를 찾는다
  rows = [...BEFORE.slice(0, 1), "import { refundLog } from './log';", ...BEFORE.slice(1)];
  rows[5] = "    await refundLog.add({ orderId: order.id, amount, why: 'zero' });";
  works('done');
  talk('done', null, sends[0]?.text);
  assert.equal(await page.locator('.me pre').textContent(), code);
  await pane.getByText('이 줄이 바뀌었어요').waitFor();
  await pane.getByText('이 줄은 그대로예요').waitFor();
  await pane.getByText('10번째 줄 · 보낸 메모').waitFor();
  await shot('after');
  await pane.getByRole('button', { name: '다시 보내기' }).click();
  await until(() => sends.length === 4);
  assert.match(sends[3]?.text ?? '', /refund\.ts:10\n/);
  talk('sending');
  talk('working');
  talk('done');
  const seen = pane.getByRole('button', { name: '확인했어요' });
  await seen.nth(1).waitFor();
  await seen.first().click();
  await seen.first().click();
  assert.equal(await pane.locator('.nt-w').count(), 0);

  // 파일 탭에서도 달고, 메모 글은 글로만 그린다
  await pane.getByRole('button', { name: '파일 열기' }).click();
  await number(1).click();
  await page.getByLabel('1번째 줄 메모').fill('<img src=x>');
  await page.getByRole('button', { name: '모으기' }).click();
  await pane.getByText('<img src=x>').waitFor();
  await page.getByRole('button', { name: /메모 빼기$/ }).click();
  assert.equal(await pane.locator('.nt-w').count(), 0);

  // 후보를 고르기 전에는 달지 않는다
  const turn = { turn: 1, version: 3, open: true, decided: false, picked: null, items: [] };
  works('done', true);
  bridge.tell('rivals', { chatId: CHAT, turn, busy: false, error: null });
  await page.getByPlaceholder('후보를 고르면', { exact: false }).waitFor();
  assert.equal(await page.locator('.code.nt').count(), 0);
  bridge.tell('rivals', { chatId: CHAT, turn: null, busy: false, error: null });
  works('done');
  await page.locator('.code.nt').waitFor();

  // 로그아웃하면 지운다
  await number(1).click();
  await page.getByLabel('1번째 줄 메모').fill('남의 메모');
  await page.getByLabel('1번째 줄 메모').press('Enter');
  await page.getByText('메모 1개').waitFor();
  bridge.login('needed');
  await page.getByRole('button', { name: '로그인' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('moida.notes')), '[]');
  assert.deepEqual(errors, []);
});
