import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { RivalItem, RivalsTurn } from './ask/hub-rivals';

// 같은 일을 후보 둘에게 맡기고 고르기까지, 앱 화면에서 (docs/허브.md 5t장)

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const id = (n: number) => `0193e000-0000-7000-8000-0000000000d${n}`;
const [CHAT, A, B, COPY_A, COPY_B] = [1, 2, 3, 4, 5].map(id) as [
  string,
  string,
  string,
  string,
  string,
];
/** 1×1 사진 */
const PIC =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';

const rival = (task: string, name: string, more: Partial<RivalItem> = {}): RivalItem => ({
  task_id: task,
  name,
  status: 'done',
  text: `${name}가 버튼 너비를 고쳤어요.`,
  error: null,
  tests: null,
  seconds: 240,
  tokens: 212_000,
  copy: task === A ? COPY_A : COPY_B,
  branch: null,
  merge: null,
  note: null,
  check: null,
  change: { files: 1, plus: 3, minus: 1 },
  screen: null,
  ...more,
});

test('후보를 고르고 → 견주고 → 하나를 고른다', { skip: !existsSync(path) }, async (t) => {
  const log: string[] = [];
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => (press: unknown) => log.push(`${String(name)}:${JSON.stringify(press)}`),
  });
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  const sent = (want: object) => log.filter((l) => l === `job:${JSON.stringify(want)}`).length;
  const pressed = async (want: object) => {
    for (let i = 0; i < 40 && !sent(want); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(sent(want), `${JSON.stringify(want)}\n${log.join('\n')}`);
  };
  const grant = (n: number, hand: 'files' | 'shell', target: string) => ({
    ...{ id: id(n), hand, target, mode: 'write' as const, localOff: false },
  });
  const both = (n: number, dir: string) => [grant(n, 'files', dir), grant(n + 1, 'shell', dir)];
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: id(9), paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['files', 'shell'] },
    grants: [...both(6, '/src/app'), ...both(8, '/doc')],
  });
  const works = (state: 'working' | 'asking') =>
    bridge.tell('works', {
      items: [
        {
          ...{ chatId: CHAT, title: '로그인 버튼', from: 'app', state, ask: null, progress: null },
          ...{ doing: '', kind: 'code', queued: false, rivals: true, at: new Date().toISOString() },
          place: { dir: '/src/app', copy: '/w/a', branch: 'moida/a' },
        } as never,
      ],
      loaded: true,
      error: null,
    });
  bridge.tell('works', { items: [], loaded: true, error: null });

  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  const go = page.getByRole('button', { name: '보내기' });
  const folder = page.getByLabel('작업할 폴더');
  await folder.selectOption('/src/app');
  await pressed({ do: 'look', folder: '/src/app' });
  bridge.tell('jobPlace', { folder: '/src/app', copy: true });
  await page.getByLabel('Moda에게 할 말').fill('버튼 고쳐줘');

  // 맡길 수 없을 때는 까닭을 보이고 보내지 않는다
  await page.getByRole('button', { name: '후보', exact: true }).click();
  await pressed({ do: 'engines' });
  const pick = page.getByRole('region', { name: '같은 일을 맡길 후보' });
  bridge.tell('engines', { items: null, why: '서버를 새 버전으로 올리면 쓸 수 있어요' });
  await pick.getByText('서버를 새 버전으로 올리면').waitFor();
  assert.ok(await go.isDisabled());
  const engine = (name: string, label: string, percent: number | null) => ({
    ...{ engine: name, label, left: [{ window: 'five_hour', percent }] },
    models: [
      { value: '', label: '에이전트 설정' },
      { value: 'big', label: '큰 모델' },
    ],
  });
  const items = [engine('claude', 'Claude Code', 41), engine('codex', 'Codex', null)];
  bridge.tell('engines', { items, why: null });
  await pick.getByText('5시간 한도 59% 남음').waitFor();
  await pick.getByText('남은 한도 모름').waitFor();
  await folder.selectOption('/doc');
  await pressed({ do: 'look', folder: '/doc' });
  bridge.tell('jobPlace', { folder: '/doc', copy: false });
  await pick.getByText('저장소가 아닌 폴더예요', { exact: false }).waitFor();
  assert.ok(await go.isDisabled());
  await folder.selectOption('/src/app');

  // 같은 AI와 모델 둘은 견줄 것이 없다
  await pick.getByLabel('후보 2의 AI').selectOption('claude');
  await pick.getByText('AI와 모델이 같은 후보가 있어요').waitFor();
  await pick.getByLabel('후보 2의 AI').selectOption('codex');
  await go.click();
  const rivals = [
    { engine: 'claude', model: '' },
    { engine: 'codex', model: '' },
  ];
  await pressed({
    ...{ do: 'send', text: '버튼 고쳐줘', said: null, redirect: false },
    place: { kind: 'code', folder: '/src/app', copy: true, rivals },
    more: { photos: [], tune: null },
  });

  // 비교 탭이 먼저 열린다
  const say = (state: 'working') =>
    bridge.tell('job', {
      ...{ chatId: CHAT, state, error: null, message: null, live: null, spent: null },
      lines: [{ kind: 'me', text: '버튼 고쳐줘', at: new Date().toISOString() }],
    } as never);
  say('working');
  works('working');
  await pressed({ do: 'rivals', chatId: CHAT });
  const turn: RivalsTurn = {
    ...{ turn: 1, version: 3, open: true, decided: false, picked: null },
    items: [
      rival(A, 'Claude Code', {
        check: { state: 'passed' },
        screen: { path: '/login', image: PIC, sizes: [] },
      }),
      rival(B, 'Codex', { status: 'running', change: null, text: '' }),
    ],
  };
  const tell = (now: RivalsTurn, busy = false) =>
    bridge.tell('rivals', { chatId: CHAT, turn: now, busy, error: null });
  tell(turn);
  const pane = page.getByRole('region', { name: '코드' });
  await pane.getByText('후보 1개가 일하는 중').waitFor();
  assert.equal(await pane.getByRole('button', { name: '이걸로 고르기' }).count(), 1);

  // 한쪽이 일하는 동안 고르면 한 번 더 묻는다
  await pane.getByRole('button', { name: '이걸로 고르기' }).click();
  await pane.getByText('아직 일하는 후보 1개는 멈춰요', { exact: false }).waitFor();
  assert.ok(!log.some((l) => l.includes('"do":"pick"')));
  await pane.getByRole('button', { name: '취소' }).click();

  const bad = { width: 390, wide: 149, status: 200, errors: [] };
  const done: RivalsTurn = {
    ...turn,
    items: [
      turn.items[0] as RivalItem,
      rival(B, 'Codex', {
        ...{ tests: '12개 통과', text: '<img src=x onerror=alert(1)>' },
        screen: { path: '/login', image: PIC, sizes: [bad] },
      }),
    ],
  };
  say('working');
  works('asking');
  tell(done);
  await pane.getByText('하나를 골라 주세요').waitFor();
  // 고르기 전의 새 말은 서버가 받지 않는다
  const more = page.getByPlaceholder('후보를 고르면 이어서 말할 수 있어요');
  await more.fill('하나 더');
  await more.press('Enter');
  assert.equal(await more.inputValue(), '하나 더');
  await pane.getByText('12개 통과 · AI가 적음').waitFor();
  await pane.getByText('옆으로 149px 넘침').waitFor();
  assert.equal(await pane.locator('img').count(), 2, '후보가 쓴 글은 글로만 그린다');
  await page.getByText('모두 끝났어요', { exact: false }).waitFor();

  // 바뀐 줄과 화면은 고른 후보의 것
  const code = pane.getByRole('article').filter({ hasText: 'Codex' });
  await code.getByRole('button', { name: '바뀐 줄' }).click();
  const look = { what: 'changes', path: '' };
  await pressed({ do: 'code', chatId: CHAT, copy: COPY_B, look });
  await pane.getByRole('button', { name: '전후 사진', exact: true }).click();
  await pressed({ do: 'shots', chatId: B, path: null, again: false });
  await pane.getByLabel('볼 후보').selectOption({ label: 'Claude Code' });
  await pressed({ do: 'shots', chatId: A, path: null, again: false });

  await pane.getByRole('button', { name: '비교', exact: true }).click();
  await pane.getByRole('button', { name: '모두 쓰지 않기' }).click();
  await pane.getByText('모두 쓰지 않을까요?', { exact: false }).waitFor();
  await pane.getByRole('button', { name: '취소' }).click();
  await pane.getByRole('button', { name: '이걸로 고르기' }).first().click();
  await pressed({ do: 'pick', chatId: CHAT, turn: 1, version: 3, taskId: A });
  tell(done, true);
  await pane.getByRole('button', { name: '이걸로 고르기', disabled: true }).first().waitFor();
  const merged = { ...done, version: 4, decided: true, picked: A };
  tell({
    ...merged,
    items: [rival(A, 'Claude Code', { merge: 'waiting' }), rival(B, 'Codex', { merge: 'closing' })],
  });
  await pane.getByText('고른 후보를 작업의 사본에 합쳐요', { exact: false }).waitFor();
  await pane.getByText('고르지 않음').waitFor();
  assert.equal(await pane.getByRole('button', { name: '이걸로 고르기' }).count(), 0);
  // 고른 뒤의 바뀐 줄은 작업의 사본에서
  await pane.getByRole('button', { name: '바뀐 줄', exact: true }).click();
  await pressed({ do: 'code', chatId: CHAT, copy: null, look });
  assert.deepEqual(errors, []);
});
