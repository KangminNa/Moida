import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RunView } from '../run-board';
import type { ScriptSpec, StepSpec } from '../script';
import type { LiveLine } from './live-line';
import { type TrailView, WorkTrail } from './work-trail';

const CHAT = '0193e000-0000-7000-8000-0000000000f1';
const script = (goal: string, step: Partial<StepSpec>, apps: string[] = []): ScriptSpec => ({
  goal,
  scope: { hands: ['desktop', 'shell'], apps },
  steps: [{ kind: 'exact', hand: 'desktop', verb: 'do', args: {}, ...step } as StepSpec],
  limits: { seconds: 60, retries: 0, l2_turns: 0 },
});
const line = (doing: string, files: string[] = [], more: Partial<LiveLine> = {}): LiveLine => ({
  ...{ taskId: 't1', chatId: CHAT, title: '', doing, thought: '', text: '', state: 'work' },
  ...{ spent: null, dir: '/w/shop', files, ...more },
});
const brief = (v: TrailView | null) => v?.steps.map((s) => [s.where, s.what, s.note, s.state]);

function open(home = mkdtempSync(join(tmpdir(), 'moida-trail-'))) {
  const seen: { last: TrailView | null; count: number } = { last: null, count: 0 };
  const trail = new WorkTrail(home, (v) => {
    seen.last = v;
    seen.count += 1;
  });
  trail.show(CHAT);
  return { home, trail, seen };
}
const end = (trail: WorkTrail, id: string, data: object = { status: 'done' }) =>
  trail.event(id, 'script.end', data as Record<string, unknown>);

test('화면 → 코드 → 화면: 코드 일은 다음 화면 일까지 한 걸음으로 모으고, 다시 켜도 남는다', () => {
  const { home, trail, seen } = open();
  const chat = () => CHAT;
  trail.started(
    's1',
    script('관리자 화면에서 눌러 보기', {}, ['Google Chrome']),
    false,
    null,
    chat,
  );
  end(trail, 's1');
  trail.heard(line('파일 읽는 중 · src/export.ts'));
  trail.heard(line('파일 고치는 중', ['/w/shop/src/export.ts']));
  trail.heard(line('명령 실행하는 중'));
  trail.started('s2', script('테스트', { hand: 'shell', verb: 'run' }), false, null, chat);
  end(trail, 's2');
  trail.heard(line('파일 고치는 중', ['C:\\w\\shop\\test\\export.test.ts']));
  assert.deepEqual(brief(seen.last), [
    ['screen', '관리자 화면에서 눌러 보기', 'Chrome', 'done'],
    ['files', '코드 고치기', 'export.ts 외 1개', 'now'],
  ]);

  const told = seen.count;
  trail.heard(line('파일 읽는 중'));
  assert.equal(seen.count, told, '바뀐 것이 없으면 알리지 않는다');

  trail.started('s3', script('다시 받아 보기', {}, ['chrome.exe']), false, null, chat);
  // 보기만 하는 것은 하던 화면 일에 넣는다
  trail.started('s4', script('화면 보기', { verb: 'screen' }), false, null, chat);
  end(trail, 's4');
  end(trail, 's3', { status: 'done', did: { done: false } });
  trail.heard(line('파일 읽는 중'));
  trail.heard(line('', [], { state: 'done' }));
  const want = [
    ['screen', '관리자 화면에서 눌러 보기', 'Chrome', 'done'],
    ['files', '코드 고치기', 'export.ts 외 1개', 'done'],
    ['screen', '다시 받아 보기', 'Chrome', 'fail'],
    ['files', '코드 읽기', '', 'done'],
  ];
  assert.deepEqual(brief(seen.last), want);
  assert.deepEqual(seen.last?.apps, ['Chrome']);
  assert.deepEqual(brief(open(home).seen.last), want);

  trail.clear();
  assert.equal(existsSync(join(home, 'hub-trails.json')), false);
});

test('보는 작업의 것만 알리고, 미리 보기 · 서버가 시킨 일은 넣지 않는다', () => {
  const { trail, seen } = open();
  const before = seen.count;
  trail.started('a', script('연습', {}), true, null, () => CHAT);
  trail.started('b', script('서버의 일', {}), false, null, null);
  trail.started('c', script('다른 작업', {}), false, null, () => 'other');
  trail.heard(line('파일 고치는 중', ['/x/a.ts'], { dir: null }));
  assert.equal(seen.count, before);
  assert.deepEqual(seen.last?.steps, []);

  // 화면 한 장은 화면 일의 것만, 파일에는 남기지 않는다
  const run = { chatId: CHAT, where: 'screen', shot: 'data:image/jpeg;base64,AA' } as RunView;
  trail.ran({ ...run, where: 'files' });
  assert.equal(seen.last?.shot, null);
  trail.ran(run);
  assert.equal(seen.last?.shot, run.shot);

  trail.started(
    'd',
    script(`키 ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)} 넣기`, {}),
    false,
    null,
    () => CHAT,
  );
  assert.doesNotMatch(JSON.stringify(seen.last), /ghp_/);
  assert.match(JSON.stringify(seen.last), /넣기/);
});

test('개발 화면을 여는 명령은 화면으로 보고, 망가진 파일은 빈 것으로 본다', () => {
  assert.equal(WorkTrail.where(script('열기', { hand: 'shell', verb: 'page' })), 'screen');
  assert.equal(WorkTrail.where(script('테스트', { hand: 'shell', verb: 'run' })), 'files');
  const home = mkdtempSync(join(tmpdir(), 'moida-trail-'));
  writeFileSync(join(home, 'hub-trails.json'), '[["x"]]');
  assert.deepEqual(open(home).seen.last?.steps, []);
});
