import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Line } from './line';
import { TargetExtractor } from './targets';

// 행동 대상 뽑기 (C0): 도구 줄의 대상 · 사람 말의 주소 · 경로에서 규칙으로

const tool = (name: string, target: string, result = 'ok'): Line => ({
  role: 'tool',
  kind: null,
  tool: name,
  text: `${name} ${target} → ${result}`,
  cut: false,
  at: null,
  ref: Math.random().toString(),
});
const say = (text: string): Line => ({
  role: 'user',
  kind: null,
  tool: null,
  text,
  cut: false,
  at: null,
  ref: text,
});
const keys = (lines: Line[], cwd: string | null = '/w/app') =>
  TargetExtractor.from(lines, { cwd }).map((t) => `${t.kind} ${t.key} ${t.weight}`);

test('쓰기 도구는 파일 3, 읽기는 1, cwd 기준 상대 경로로', () => {
  assert.deepEqual(keys([tool('Edit', '/w/app/src/a.ts'), tool('Read', '/w/app/README.md')]), [
    'file src/a.ts 3',
    'file README.md 1',
  ]);
});

test('임시 · 빌드 경로는 뺀다', () => {
  assert.deepEqual(
    keys([tool('Write', '/tmp/x/out.html'), tool('Edit', '/w/app/node_modules/p/i.js')]),
    [],
  );
});

test('셸 명령: 프로그램 + 하위 명령, 흔한 명령 · 변수 · timeout은 건너뛰고 경로 · 주소도', () => {
  const got = keys([
    tool(
      'Bash',
      'S=/x; cd /w/app && timeout 900 pnpm check > log 2>&1; git push -u origin main | tail; sed -i s/a/b/ apps/runner/src/job-run.ts',
    ),
  ]);
  assert.deepEqual(got, [
    'command pnpm check 1',
    'command git push 1',
    'file apps/runner/src/job-run.ts 1',
  ]);
});

test('gh api의 저장소 · PR', () => {
  assert.deepEqual(keys([tool('Bash', 'gh api repos/KangminNa/Moida/pulls/12/files')]), [
    'command gh api 1',
    'repo kangminna/moida 1',
    'pr kangminna/moida#12 1',
  ]);
});

test('주소: 사이트는 호스트 + 첫 경로, github는 저장소 · PR, localhost는 local:<포트>', () => {
  assert.deepEqual(keys([tool('WebFetch', 'https://www.bucketplace.com/post/20')]), [
    'site bucketplace.com/post 3',
  ]);
  assert.deepEqual(
    keys([
      say('이거 봐 https://github.com/KangminNa/Moida/pull/7 그리고 http://localhost:3000/admin'),
    ]),
    ['pr kangminna/moida#7 3', 'repo kangminna/moida 1', 'site github.com 1', 'site local:3000 1'],
  );
});

test('사람 말의 경로는 1, 도구 결과의 주소는 보지 않는다', () => {
  assert.deepEqual(
    keys([say('apps/runner/src/job-run.ts 고쳐 줘'), tool('Bash', 'ls', 'https://a.example.com')]),
    ['file apps/runner/src/job-run.ts 1'],
  );
});

test('데스크톱 손 도구의 앱 이름', () => {
  assert.deepEqual(keys([tool('mcp__moida__hub_act', 'Slack'), tool('mcp__x__other', 'Slack')]), [
    'app slack 2',
  ]);
});

test('같은 줄의 같은 대상은 한 번, 차례(seq)는 1부터', () => {
  const got = TargetExtractor.from([say('x'), tool('Bash', 'pnpm check; pnpm check')], {
    cwd: null,
  });
  assert.deepEqual(got, [
    { kind: 'command', key: 'pnpm check', weight: 1, verb: 'run', failed: false, seq: 2 },
  ]);
});

test('동사와 실패: 도구마다 동사, 실패 신호(<id>:error · :denied)는 그 도구 줄의 대상에', () => {
  const edit: Line = { ...tool('Edit', '/w/app/src/a.ts'), ref: 'tool:e1' };
  const run: Line = { ...tool('Bash', 'pnpm check'), ref: 'tool:b1' };
  const fail: Line = {
    role: 'signal',
    kind: 'tool_error',
    tool: 'Bash',
    text: 'Bash 실패',
    cut: false,
    at: null,
    ref: 'b1:error',
  };
  const got = TargetExtractor.from(
    [say('고쳐 줘 src/b.ts'), edit, run, fail],
    { cwd: '/w/app' },
    10,
  );
  assert.deepEqual(
    got.map((t) => `${t.verb} ${t.key} ${t.failed} ${t.seq}`),
    ['say src/b.ts false 10', 'write src/a.ts false 11', 'run pnpm check true 12'],
  );
});

test('apply_patch는 대상의 파일마다 쓰기 3', () => {
  assert.deepEqual(keys([tool('apply_patch', 'src/a.ts docs/b.md')]), [
    'file src/a.ts 3',
    'file docs/b.md 3',
  ]);
  assert.deepEqual(keys([tool('apply_patch', '*** Begin Patch')]), []);
});

test('화면을 보며 한 일: 결과의 표시에서 앱 · 사이트 · 상대, 목표 글은 대상이 아니다 (V4)', () => {
  const said = (mark: string) => tool('mcp__pc__pc_do', 'open slack', mark);
  assert.deepEqual(keys([said('[앱 KakaoTalk · 상대 김민준] 끝남')]), ['app kakaotalk/김민준 3']);
  assert.deepEqual(keys([said('[앱 chrome · 사이트 app.slack.com · 상대 김민준] 끝남')]), [
    'app app.slack.com/김민준 3',
    'site app.slack.com 3',
  ]);
  assert.deepEqual(keys([said('{"status":"running"}')]), []);
  assert.deepEqual(keys([tool('Bash', 'echo', '[앱 slack] 끝남')]), []);
});
