import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { Protocol } from '../protocol';
import { DirectReport } from './direct-report';
import { type DirectEvent, DirectSessions, type DirectShared } from './direct-sessions';

const item = (session: string, state: DirectShared['state'], at = 1): DirectShared => ({
  tool: 'claude_code',
  session,
  folder: 'shop',
  state,
  at: new Date(at).toISOString(),
});

function make() {
  const report = new DirectReport();
  const sent: string[][] = [];
  let online = true;
  const join = () =>
    report.joined((type, data) => {
      if (!online) return null;
      Protocol.up(type, data);
      sent.push((data.items as DirectShared[]).map((i) => `${i.session} ${i.state}`));
      return 'id';
    });
  return { report, sent, join, online: (on: boolean) => (online = on) };
}

describe('직접 연 세션을 서버에 알리기', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }));
  afterEach(() => mock.timers.reset());

  test('자주 바뀌면 모아서 마지막 것만, 답을 기다림과 다 치운 것은 바로', () => {
    const { report, sent, join } = make();
    join();
    assert.deepEqual(sent, [[]], '비어 있어도 한 번: 겹친 세션을 받을 줄 안다고 알린다');
    sent.length = 0;
    report.put([item('a', 'work')]);
    report.put([item('a', 'done')]);
    report.put([item('a', 'work', 2)]);
    assert.deepEqual(sent, []);
    mock.timers.tick(DirectReport.GAP_MS);
    assert.deepEqual(sent, [['a work']]);
    report.put([item('a', 'wait', 3)]);
    assert.deepEqual(sent.at(-1), ['a wait']);
    report.put([item('a', 'wait', 3), item('b', 'work')]);
    assert.equal(sent.length, 2, '이미 알린 물음은 서두르지 않는다');
    mock.timers.tick(DirectReport.GAP_MS);
    assert.deepEqual(sent.at(-1), ['a wait', 'b work']);
    report.put([]);
    assert.deepEqual(sent.at(-1), []);
    report.put([]);
    assert.equal(sent.length, 4);
  });

  test('끊긴 사이의 것은 다시 붙을 때 지금 것 하나로', () => {
    const { report, sent, join, online } = make();
    report.put([item('a', 'work')]);
    join();
    assert.deepEqual(sent, [['a work']]);
    online(false);
    report.put([item('a', 'wait', 2)]);
    report.put([item('a', 'done', 3)]);
    mock.timers.tick(DirectReport.GAP_MS);
    assert.equal(sent.length, 1);
    online(true);
    join();
    assert.deepEqual(sent.at(-1), ['a done']);
  });

  test('종류를 모르는 옛 서버면 다시 붙을 때까지 보내지 않는다', () => {
    const { report, sent, join } = make();
    join();
    report.refused(null);
    report.put([item('b', 'wait', 2)]);
    mock.timers.tick(DirectReport.GAP_MS);
    assert.equal(sent.length, 1);
    join();
    assert.deepEqual(sent.at(-1), ['b wait']);
  });

  test('고친 파일을 모르는 옛 서버면 그 칸만 빼고 다시 보낸다', () => {
    const report = new DirectReport();
    const sent: { id: string; data: Readonly<Record<string, unknown>> }[] = [];
    const join = () =>
      report.joined((_, data) => {
        const id = `m${sent.length}`;
        sent.push({ id, data });
        return id;
      });
    const edits = [{ repo: 'h/r', tree: '0a1b2c3d4e5f', path: 'a.ts', at: '' }];
    join();
    report.put([{ ...item('a', 'wait'), edits }], [{ id: 't', state: 'work', edits }]);
    assert.equal(sent.length, 2);
    assert.equal(report.refused('other'), false, '남의 메시지');
    assert.equal(report.refused('m0'), true);
    assert.deepEqual(sent.at(-1)?.data, { items: [item('a', 'wait')] });
    assert.equal(report.refused('m1'), true, '늦게 온 거절');
    assert.equal(sent.length, 3);
    report.put([{ ...item('a', 'wait'), edits: [...edits, ...edits] }]);
    mock.timers.tick(DirectReport.GAP_MS);
    assert.equal(sent.length, 3, '상태가 그대로면 보내지 않는다');
    join();
    assert.ok(sent.at(-1)?.data.works, '다시 붙으면 새 서버일 수 있다');
  });
});

test('모으지 않을 폴더의 세션은 빼고, 전체 경로는 어디에도 싣지 않는다', () => {
  const sessions = new DirectSessions({ changed: () => {}, figure: () => {} });
  const say = (session: string, cwd: string | null, folder = 'x') =>
    sessions.heard({
      tool: 'codex',
      event: 'UserPromptSubmit',
      session,
      folder,
      cwd,
      agent: '',
      act: '',
    } satisfies DirectEvent);
  say('open', '/home/kim/shop', 'shop');
  say('hidden', '/home/kim/secret');
  say('moved', '/home/kim/secret');
  say('moved', '/home/kim/shop');
  say('into', '/home/kim/shop');
  say('into', '/home/kim/secret/a');
  say('odd', '/home/kim/shop', '/home/kim/shop');
  const skips = (cwd: string | null) => !cwd || cwd.startsWith('/home/kim/secret');
  const shared = sessions.shared(skips);
  assert.deepEqual(shared.map((s) => `${s.session} ${s.folder}`).sort(), ['odd shop', 'open shop']);
  assert.ok(!JSON.stringify([shared, sessions.items().slice(0, 4)]).includes('/home/kim/secret'));
  say('unknown', null);
  assert.ok(!sessions.shared(skips).some((s) => s.session === 'unknown'));
  assert.equal(sessions.shared(() => false).length, 6);
  sessions.clear();
});
