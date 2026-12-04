import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { HookSteps } from './hook-steps';
import { JobHooks } from './job-hooks';
import { Json } from './json';
import { PromptPack } from './prompt-pack';
import { RepoHooks } from './repo-hooks';

// 검증 묶음 · 에이전트 훅 (docs/운영.md D28 · 13.5 P5): 서버가 실은 hooks와 저장소의 .moida/hooks.json
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

const SERVER = Json.of({
  hooks: {
    notes: [{ source: 'project', text: '공개 API 모양은 바꾸지 않는다' }],
    on_start: [{ source: 'moida', line: 'make env' }],
    after_change: [{ source: 'project', line: 'pnpm format' }],
    before_finish: [
      { source: 'moida', line: 'pnpm check' },
      { source: 'project', line: ' ' },
    ],
  },
});

test('서버의 훅: 지킬 것과 끝낼 때의 명령을 지시문에 그린다. 없거나 비었으면 단락이 없다', () => {
  const hooks = JobHooks.from(SERVER);
  assert.ok(hooks);
  assert.equal(hooks.beforeFinish.length, 1, '빈 명령은 뺀다');
  const part = hooks.part(PACK);
  assert.match(part, /# 훅/);
  assert.match(part, /- \(project\) 공개 API 모양은 바꾸지 않는다/);
  assert.match(part, /- `pnpm format` \(project\)\n- `pnpm check` \(moida\)/);
  assert.equal(JobHooks.from(Json.of({})), null);
  assert.equal(JobHooks.from(Json.of({ hooks: { notes: [], on_start: [] } })), null);
});

test('저장소 훅 파일: 서버와 같은 한도로 명령을 보고, 어긋나면 하나도 쓰지 않는다', () => {
  assert.equal(RepoHooks.of(undefined), RepoHooks.NONE);
  const ok = RepoHooks.of(
    JSON.stringify({
      on_start: { note: '테스트 DB를 먼저 띄운다', run: ['make db'] },
      before_tool: [{ tool: 'merge_*', action: 'ask', reason: '머지는 사람이' }],
      before_finish: ['pnpm test'],
    }),
  );
  assert.equal(ok.problem, null);
  assert.equal(ok.note, '테스트 DB를 먼저 띄운다');
  assert.deepEqual(ok.onStart, [{ source: 'repo', line: 'make db' }]);
  assert.ok(ok.raw && Array.isArray(ok.raw.before_tool), '서버에 알릴 선언 그대로');

  for (const bad of [
    '{',
    '[]',
    JSON.stringify({ on_finish: ['x'] }),
    JSON.stringify({ after_change: ['a\nb'] }),
    JSON.stringify({ before_finish: Array.from({ length: 9 }, () => 'x') }),
    JSON.stringify({ on_start: { run: ['x'.repeat(301)] } }),
    'x'.repeat(RepoHooks.SIZE_MAX + 1),
  ]) {
    const read = RepoHooks.of(bad);
    assert.ok(read.problem, bad.slice(0, 40));
    assert.equal(read.raw, null);
    assert.equal(read.onStart.length + read.afterChange.length + read.beforeFinish.length, 0);
  }
});

test('명령 차례: setup → on_start, after_change → 검증 묶음 → before_finish (Moida · 프로젝트 → 저장소)', () => {
  const hooks = JobHooks.from(SERVER) ?? JobHooks.EMPTY;
  const repo = RepoHooks.of(
    JSON.stringify({ on_start: { run: ['make db'] }, before_finish: ['pnpm e2e'] }),
  );
  const steps = new HookSteps(hooks, repo);
  assert.deepEqual(
    steps.start('pnpm install').map((s) => s.name),
    ['setup', '훅 on_start(moida): make env', '훅 on_start(repo): make db'],
  );
  assert.deepEqual(
    steps.finish(['pnpm run lint', 'pnpm run test']).map((s) => s.line),
    ['pnpm format', 'pnpm run lint', 'pnpm run test', 'pnpm check', 'pnpm e2e'],
  );
  assert.deepEqual(new HookSteps(JobHooks.EMPTY).start(null), []);
  assert.match(steps.repoPart(PACK), /- `pnpm e2e` \(repo\)/);
  assert.equal(new HookSteps(JobHooks.EMPTY).repoPart(PACK), '');
});
