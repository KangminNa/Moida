import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TeachFront } from './teach-front';

test('사람이 보고 있는 Chrome 창만 본다. 다른 앱 · 시크릿 창 · 알 수 없는 창은 보지 않는다', async () => {
  const win = { window: 'w1', app: 'chrome', title: '그룹웨어 - Google Chrome', front: true };
  const now = (front: object | null, tabs: object | null) =>
    new TeachFront({
      call: async (op) => {
        if (op === 'front') return front;
        if (op === 'url') return { url: 'https://gw.example/leave' };
        if (op === 'tabs' && tabs) return tabs;
        throw new Error(op);
      },
    }).now();
  const url = 'https://gw.example/leave';
  const seen = { window: 'w1', url, title: win.title };
  assert.deepEqual(await now(win, { tabs: [] }), seen);
  const mac = { ...win, app: 'Google Chrome', bundle: 'com.google.Chrome' };
  assert.deepEqual(await now(mac, { private: false, tabs: [] }), seen);
  assert.equal(await now(win, { private: true, tabs: [] }), 'private');
  assert.equal(await now(win, null), null, '시크릿 창인지 모른다');
  assert.equal(await now({ ...win, app: 'msedge' }, { tabs: [] }), null);
  assert.equal(await now({ ...mac, bundle: 'com.brave.Browser' }, { tabs: [] }), null);
  assert.equal(await now(null, { tabs: [] }), null);
});
