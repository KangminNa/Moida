import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import { AppPreview } from './app-preview';

const path = process.env.MOIDA_HUB_BROWSER ?? '/opt/pw-browsers/chromium';

test('확인 창: 두 번 눌러도 다음 확인까지 진행되지 않는다', {
  skip: !existsSync(path),
}, async (t) => {
  const bridge = new AppBridge({ thumb: async () => null });
  const commands = new Proxy({} as AppCommands, { get: () => () => {} });
  const app = new AppPreview(bridge, commands);
  const url = await app.listen();
  const browser = await chromium.launch({ executablePath: path });
  t.after(async () => {
    await browser.close();
    app.close();
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto(url);

  const answers: string[] = [];
  const ask = (name: string) => {
    const q = {
      hand: 'shell',
      verb: 'run',
      what: `명령 실행: ${name}`,
      target: null,
      goal: '빌드',
    };
    void bridge.ask({ ...q, hand: 'shell' }).then((ok) => answers.push(`${name} ${ok}`));
  };
  ask('make test');
  ask('sh evil.sh');
  await page.getByText('명령 실행: make test').waitFor();
  const go = page.getByRole('button', { name: '진행', exact: true });
  assert.equal(await go.isDisabled(), true, '막 뜬 창은 바로 눌리지 않는다');
  await go.dblclick();
  await page.getByText('명령 실행: sh evil.sh').waitFor();
  assert.deepEqual(answers, ['make test true']);
  // 잠깐 뒤에는 그대로 누를 수 있다
  await go.click();
  await page.getByText('명령 실행: sh evil.sh').waitFor({ state: 'detached' });
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(answers, ['make test true', 'sh evil.sh true']);
});
