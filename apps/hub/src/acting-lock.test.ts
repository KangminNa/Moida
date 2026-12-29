import assert from 'node:assert/strict';
import { test } from 'node:test';
import { laneOf } from './acting-lane';
import { ActingLock, ALONE, type Lane } from './acting-lock';
import { FilesHand } from './files/files-hand';
import { Hands } from './hands';
import type { StepSpec } from './script';
import { ShellHand } from './shell/shell-hand';

const copy = (path: string): Lane => ({ copy: path, screen: null, all: false });
const screen = (owner: string): Lane => ({ copy: null, screen: owner, all: false });
const tick = () => new Promise((r) => setTimeout(r, 0));

function lines(idleMs = 60_000) {
  const handed: number[] = [];
  const got: string[] = [];
  const ahead: Record<string, number> = {};
  const lock = new ActingLock(() => handed.push(got.length), idleMs);
  const stops = new Map<string, AbortController>();
  const take = async (id: string, lane: Lane) => {
    const stop = new AbortController();
    stops.set(id, stop);
    const turn = lock.take(id, lane, stop.signal, (n) => {
      ahead[id] = n;
    });
    turn.then(
      () => got.push(id),
      () => got.push(`-${id}`),
    );
    await tick();
  };
  const end = async (id: string) => {
    lock.release(id);
    await tick();
  };
  return { lock, got, ahead, handed, take, end, stop: (id: string) => stops.get(id)?.abort() };
}

test('사본의 테스트가 도는 동안 데스크톱 일이 바로 시작된다. 같은 사본은 차례대로', async () => {
  const s = lines();
  await s.take('test', copy('/w/a'));
  await s.take('desk', screen('1'));
  await s.take('other', copy('/w/b'));
  await s.take('same', copy('/w/a'));
  assert.deepEqual(s.got, ['test', 'desk', 'other']);
  assert.deepEqual(s.ahead, { same: 1 });
  await s.end('test');
  assert.equal(s.got.at(-1), 'same');
});

test('사본 밖의 일은 모두와 차례대로이고, 뒤에 온 사본 일에 밀리지 않는다', async () => {
  const s = lines();
  await s.take('a', copy('/w/a'));
  await s.take('all', ALONE);
  await s.take('b', copy('/w/b'));
  assert.deepEqual(s.got, ['a']);
  await s.end('a');
  assert.deepEqual(s.got, ['a', 'all']);
  await s.end('all');
  assert.deepEqual(s.got, ['a', 'all', 'b']);
});

test('화면은 작업이 빌린다: 스크립트 사이에 다른 작업이 끼어들지 못하고, 끝나면 넘어간다', async () => {
  const s = lines();
  await s.take('1a', screen('1'));
  await s.take('2a', screen('2'));
  await s.end('1a');
  assert.deepEqual(s.got, ['1a'], '작업 1이 아직 쥐고 있다');
  await s.take('1b', screen('1'));
  assert.deepEqual(s.got, ['1a', '1b']);
  // 도는 중에 작업이 끝나면 그 스크립트까지 마치고 바로 넘긴다
  s.lock.leave('1');
  await tick();
  assert.deepEqual(s.got, ['1a', '1b']);
  assert.deepEqual(s.handed, []);
  await s.end('1b');
  assert.deepEqual(s.got, ['1a', '1b', '2a']);
  assert.equal(s.handed.length, 1, '앞 작업이 본 화면을 버린다');
});

test('빌린 작업이 화면을 쓰지 않은 채 시간이 지나면 넘기고, 돌아오면 다시 선다', async () => {
  const s = lines(20);
  await s.take('1a', screen('1'));
  await s.take('2a', screen('2'));
  await s.end('1a');
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(s.got, ['1a', '2a']);
  await s.take('1b', screen('1'));
  assert.deepEqual(s.ahead, { '2a': 1, '1b': 1 });
  await s.end('2a');
  s.lock.leave('2');
  await tick();
  assert.equal(s.got.at(-1), '1b');
  assert.equal(s.handed.length, 2);
});

test('화면을 기다리는 일이 있어도 빌린 작업의 파일 일은 막히지 않는다', async () => {
  const s = lines();
  await s.take('1a', screen('1'));
  await s.take('2a', screen('2'));
  await s.end('1a');
  await s.take('1b', ALONE);
  assert.equal(s.got.at(-1), '1b');
  await s.end('1b');
  assert.equal(s.lock.waiting, 1);
});

test('멈춘 것은 줄에서 빠지고, 사람이 눌러 보낸 답은 스크립트 사이에 끼어든다', async () => {
  const s = lines();
  await s.take('1a', screen('1'));
  await s.take('2a', screen('2'));
  await s.take('reply', { ...screen('9'), now: true });
  s.stop('2a');
  await tick();
  assert.deepEqual(s.got, ['1a', '-2a']);
  await s.end('1a');
  assert.equal(s.got.at(-1), 'reply');
  await s.end('reply');
  await s.take('3a', screen('3'));
  assert.equal(s.lock.waiting, 1, '빌린 작업은 그대로 1이다');
});

test('줄은 단계가 닿는 곳으로 정한다', () => {
  const hands = new Hands([new FilesHand(), new ShellHand()]);
  const copies = [{ source: '/src/app', path: '/w/a' }];
  const lane = (steps: StepSpec[], uses: ('files' | 'shell' | 'desktop')[] = ['shell']) =>
    laneOf(steps, { hands: uses }, hands, copies, 'job');
  const run = (cwd: string): StepSpec => ({
    kind: 'exact',
    hand: 'shell',
    verb: 'run',
    args: { argv: ['npm', 'test'], cwd },
  });
  const move = (to: string): StepSpec => ({
    kind: 'exact',
    hand: 'files',
    verb: 'move',
    args: { from: '/w/a/x', to },
  });
  const look: StepSpec = { kind: 'exact', hand: 'desktop', verb: 'screen', args: {} };
  assert.deepEqual(lane([run('/w/a'), run('/w/a/web')]), copy('/w/a'));
  assert.deepEqual(lane([run('/w/a'), run('/src/app')]), ALONE);
  assert.deepEqual(lane([run('/w/ab')]), ALONE);
  assert.deepEqual(lane([move('/w/a/y')]), copy('/w/a'));
  assert.deepEqual(lane([move('/src/y')]), ALONE);
  assert.deepEqual(lane([look]), screen('job'));
  assert.deepEqual(lane([look, run('/w/a')]), { copy: null, screen: 'job', all: true });
  const intent: StepSpec = { kind: 'intent', text: '메모장에 쓰기' };
  assert.deepEqual(lane([intent], ['desktop']), screen('job'));
  assert.deepEqual(lane([intent], ['shell', 'desktop']), {
    copy: null,
    screen: 'job',
    all: true,
  });
});
