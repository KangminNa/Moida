import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';
import type { ChatOptions } from './ask/hub-options';
import type { TalkLine, TalkState } from './ask/hub-talk';
import type { JobPress } from './ask/job-press';
import { PhotoBox } from './ask/photo-box';

// 앱 화면에서 사진 붙이기 · 모델 고르기 (docs/허브.md 5d-9장)

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';
const CHAT = '0193e000-0000-7000-8000-0000000000e2';
const out = (n: number) => `0193e000-0000-7000-8000-00000000000${n}`;
const at = new Date().toISOString();
const line = (kind: TalkLine['kind'], text: string, more: Partial<TalkLine> = {}): TalkLine => ({
  ...{ kind, text, at },
  ...more,
});
const OPTIONS: ChatOptions = {
  engine: { name: 'claude', label: 'Claude Code' },
  models: [
    ...['Opus', 'Sonnet', 'Haiku'].map((l) => ({ value: l.toLowerCase(), label: `${l} 최신` })),
    ...['Opus 5.6', 'Opus 5.5', 'Sonnet 5.6', 'Sonnet 5.5'].map((label) => {
      const value = `claude-${label.toLowerCase().replace(/[ .]/g, '-')}`;
      return { value, label };
    }),
  ],
  efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  base: { model: 'sonnet', effort: '' },
  chosen: { model: '', effort: '' },
};
const scale = process.env.OUT ? 2 : 1;
const shoot = async (page: Page, name: string) => {
  if (process.env.OUT) await page.screenshot({ path: `${process.env.OUT}/${name}.png` });
};
type Send = Extract<JobPress, { do: 'send' }>;

/** 그림 파일을 클립보드에 담아 붙여 넣는다. big이면 조각이 여럿이 되는 잡음 사진 */
const paste = (page: Page, selector: string, kinds: string[]) =>
  page.evaluate(
    async ([where, list]) => {
      const data = new DataTransfer();
      for (const [i, kind] of (list as string[]).entries()) {
        if (kind === 'text') {
          data.items.add(new File(['글'], 'a.zip', { type: 'application/zip' }));
          continue;
        }
        const canvas = document.createElement('canvas');
        const side = kind === 'big' ? 2400 : 200;
        [canvas.width, canvas.height] = [side, side / 2];
        const c = canvas.getContext('2d') as CanvasRenderingContext2D;
        const image = c.createImageData(side, side / 2);
        let seed = i + 1;
        for (let n = 0; n < image.data.length; n++) {
          seed = (seed * 48271) % 2147483647;
          image.data[n] = n % 4 === 3 ? 255 : 90 + (seed % 60) + ((n >> 9) % 90);
        }
        c.putImageData(image, 0, 0);
        const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
        data.items.add(new File([blob as Blob], `image${i}.png`, { type: 'image/png' }));
      }
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: data });
      document.querySelector(where as string)?.dispatchEvent(event);
    },
    [selector, kinds] as const,
  );

async function open(t: { after(f: () => unknown): void }, old: boolean) {
  const sends: Send[] = [];
  const ups: Buffer[] = [];
  const bridge = new AppBridge({ web: (hub) => `https://moida.test/${hub}` });
  const box = new PhotoBox(
    {
      send: async (_, bytes) => {
        if (old) return { status: 404, body: {} };
        ups.push(bytes);
        return { status: 201, body: { id: out(ups.length) } };
      },
    },
    (v) => bridge.tell('photo', v),
  );
  let chosen = OPTIONS.chosen;
  const job = (p: JobPress) => {
    if (p.do === 'send') {
      sends.push(p);
      chosen = p.more.tune ?? chosen;
    }
    if (p.do !== 'options') return;
    const got = old ? null : { ...OPTIONS, chosen: p.chatId ? chosen : OPTIONS.chosen };
    bridge.tell('options', { chatId: p.chatId, old, got });
  };
  const known: Partial<AppCommands> = { job, photo: (p) => void box.press(p) };
  const commands = new Proxy({} as AppCommands, {
    get: (_, name) => known[name as keyof AppCommands] ?? (() => {}),
  });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  bridge.login('done', 'https://moida.test');
  bridge.status({
    ...{ name: '노트북', connected: true, hubId: CHAT, paused: false, running: 0 },
    ...{ refused: null, waits: [], shares: [], asks: [], hands: ['files', 'shell'], grants: [] },
  });
  const talk = (state: TalkState, lines: readonly TalkLine[]) => {
    const item = { chatId: CHAT, title: '환불 고치기', from: 'app', state, ask: null, at };
    const more = { doing: '', kind: 'code', queued: false, rivals: false, progress: null };
    const place = { dir: '/src/app', copy: null, branch: null };
    bridge.tell('works', {
      ...{ items: [{ ...item, ...more, place } as never], loaded: true, error: null },
    });
    bridge.tell('job', {
      ...{ chatId: CHAT, state, error: null, message: null, live: null, spent: null, lines },
    });
  };
  talk('working', [line('me', '환불 고쳐줘')]);
  const page = await browser.newPage({
    ...{ viewport: { width: 1200, height: 760 }, deviceScaleFactor: scale },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  await page
    .getByRole('button', { name: /^환불 고치기/ })
    .first()
    .click();
  talk('working', [line('me', '환불 고쳐줘')]);
  const sent = async (n: number) => {
    for (let i = 0; i < 60 && sends.length < n; i++) await page.waitForTimeout(50);
    return sends[n - 1];
  };
  return { page, talk, ups, sent, errors };
}

test('일하는 중에 사진만 붙여 보낸다. 큰 사진은 줄여 나눠 보내고, 네 장까지', {
  skip: !existsSync(path),
}, async (t) => {
  const { page, talk, ups, sent, errors } = await open(t, false);
  const go = page.getByRole('button', { name: '보내기' });
  assert.equal(await go.isDisabled(), true);
  await paste(page, '.box-in', ['big', 'small']);
  await page.locator('.pic.sent').nth(1).waitFor();
  assert.equal(await go.isDisabled(), false);
  // 끝나는 차례는 정해져 있지 않다: 큰 것이 첫 사진이다
  const most = Math.max(...ups.map((u) => u.length));
  const big = ups.findIndex((u) => u.length === most) + 1;
  assert.equal(ups[big - 1]?.subarray(8, 12).toString(), 'WEBP', '줄이면 WebP다');
  assert.ok(most > 45_000, '조각이 여럿이다');
  await shoot(page, 'photos');
  await page.getByRole('button', { name: 'image1.png 빼기' }).click();
  assert.equal(await page.locator('.pic').count(), 1);
  await page.getByLabel('Moda에게 할 말').press('Enter');
  const first = await sent(1);
  assert.equal(first?.text, '');
  assert.deepEqual(first?.more, { photos: [out(big)], tune: null });
  assert.equal(await page.locator('.pic').count(), 0, '보내면 비운다');
  talk('working', [
    line('me', '환불 고쳐줘', { photos: 2 }),
    line('me', '사진을 보냈어요', { photos: 1, shots: [out(big)], say: 'now' }),
  ]);
  await page.getByAltText('붙인 사진 1').waitFor();
  await page.getByText('사진 2장').waitFor();
  await shoot(page, 'photo-sent');
  await paste(page, '.box-in', ['small', 'small', 'small', 'small', 'small']);
  await page.getByText('사진은 4장까지 붙일 수 있어요').waitFor();
  assert.equal(await page.locator('.pic.sent').count(), 4);
  await paste(page, '.box-in', ['text']);
  await page.getByText('글 파일(md · txt · csv 등)과 사진만 붙일 수 있어요').waitFor();
  assert.deepEqual(errors, []);
});

test('모델과 생각 정도를 고르면 다음 말에 실려 가고, 바꾸지 않으면 싣지 않는다', {
  skip: !existsSync(path),
}, async (t) => {
  const { page, talk, sent, errors } = await open(t, false);
  talk('done', [line('me', '환불 고쳐줘'), line('final', '고쳤어요')]);
  const chip = page.locator('.tune-chip');
  await chip.getByText('Sonnet 최신', { exact: true }).waitFor();
  await chip.click();
  await page.getByRole('radio', { name: 'Opus 최신' }).click();
  await page.getByRole('radio', { name: '높음', exact: true }).click();
  await chip.getByText('Opus 최신 · 생각 높음').waitFor();
  await page.getByText('다음 답부터 바뀌어요').waitFor();
  await shoot(page, 'tune');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.tune').count(), 0);
  const say = page.getByLabel('Moda에게 할 말');
  await say.fill('이유도 남겨줘');
  await say.press('Enter');
  assert.deepEqual((await sent(1))?.more, {
    ...{ photos: [], tune: { model: 'opus', effort: 'high' } },
  });
  talk('done', [line('me', '이유도 남겨줘'), line('final', '남겼어요')]);
  await say.fill('고마워');
  await say.press('Enter');
  assert.deepEqual((await sent(2))?.more, { photos: [], tune: null });
  // 새 작업은 마지막에 고른 것으로 시작한다
  await page.getByRole('button', { name: '새 탭' }).click();
  await chip.getByText('Opus 최신 · 생각 높음').waitFor();
  await chip.click();
  await page.locator('.body.talk').click({ position: { x: 5, y: 5 } });
  await page.locator('.tune').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('옛 서버면 사진 버튼과 모델 고르기가 없고, 붙이면 까닭을 알린다', {
  skip: !existsSync(path),
}, async (t) => {
  const { page, sent, errors } = await open(t, true);
  await page.getByRole('button', { name: '보내기' }).waitFor();
  await page.waitForTimeout(200);
  assert.equal(await page.getByRole('button', { name: '사진 붙이기' }).count(), 0);
  assert.equal(await page.locator('.tune-chip').count(), 0);
  await paste(page, '.box-in', ['small']);
  await page.getByText('서버를 새 버전으로 올리면 사진을 붙일 수 있어요').waitFor();
  assert.equal(await page.locator('.pic').count(), 0);
  const say = page.getByLabel('Moda에게 할 말');
  await say.fill('그냥 글');
  await say.press('Enter');
  assert.deepEqual((await sent(1))?.more, { photos: [], tune: null });
  assert.deepEqual(errors, []);
});

test('O.D 대화창에도 사진을 붙여 보낸다', { skip: !existsSync(path) }, async (t) => {
  const browser = await chromium.launch({ executablePath: path });
  t.after(() => browser.close());
  const page = await browser.newPage({
    ...{ viewport: { width: 680, height: 620 }, deviceScaleFactor: scale },
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // 껍데기(Tauri)가 창에 주는 것만 흉내 낸다. 사진은 곧바로 올라간 것으로 답한다
  await page.addInitScript(`
    const heard = {};
    window.lines = [];
    window.hub = (m) => heard.hub({ payload: JSON.stringify(m) });
    window.setPose = (p) => heard['buddy-pose']({ payload: p });
    window.__TAURI__ = {
      core: { invoke: async (name, args) => {
        if (name !== 'hub_send') return;
        const m = JSON.parse(args.line);
        window.lines.push(m);
        if (m.type === 'photo' && m.n === m.last) hub({ type: 'photo', id: m.id, output: '${out(7)}', why: null });
      } },
      event: { listen: (name, f) => { heard[name] = f; } },
    };
  `);
  await page.goto(pathToFileURL(join(__dirname, '../app/buddy.html')).href);
  const view = { mood: 'idle', title: '', doing: '', thought: '', more: 0, chatId: null };
  await page.evaluate(`hub(${JSON.stringify({ type: 'buddy', ...view })})`);
  await page.evaluate('setPose({ hover: true, left: true, up: true, chat: true, tall: 420 })');
  await paste(page, '#text', ['small']);
  await page.locator('.pic.sent').waitFor();
  await shoot(page, 'od-photo');
  await page.locator('#go').click();
  const asked = await page.evaluate(`lines.filter((m) => m.type === 'ask')`);
  assert.deepEqual(asked, [{ type: 'ask', text: '', photos: [out(7)] }]);
  const lines = [line('me', '사진을 보냈어요', { photos: 1, shots: [out(7)] })];
  const talk = { type: 'talk', chatId: CHAT, state: 'working', lines, error: null, message: null };
  await page.evaluate(`hub(${JSON.stringify(talk)})`);
  await page.getByAltText('붙인 사진 1').waitFor();
  assert.equal(await page.locator('.pic').count(), 0);
  await shoot(page, 'od-photo-sent');
  assert.deepEqual(errors, []);
});
