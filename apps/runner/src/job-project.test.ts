import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { Job } from './job';
import { JobProject } from './job-project';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 프로젝트 지도 (docs/운영.md 13.2): 서버가 실은 project를 나에 대한 기록 다음, 할 일보다 앞에
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

test('지도 · 스택 · 명령을 그린다. 지도가 없거나 project가 없으면 단락이 없다', () => {
  const project = JobProject.from(
    Json.of({
      project: {
        id: 'p1',
        name: '쇼핑몰',
        kind: 'repo',
        map: '화면은 apps/web, API는 apps/server',
        stack: ['Next.js', 'Postgres'],
        commands: { test: 'pnpm test', build: ' ', lint: 3 },
      },
    }),
  );
  assert.ok(project);
  const part = project.part(PACK);
  assert.match(part, /# 프로젝트: 쇼핑몰/);
  assert.match(part, /스택: Next\.js · Postgres/);
  assert.match(part, /## 명령\n- test: `pnpm test`\n/);
  assert.equal(part.includes('build'), false, '빈 명령은 뺀다');
  assert.match(part, /## 지도\n화면은 apps\/web, API는 apps\/server$/);

  const bare = JobProject.from(Json.of({ project: { name: '지도만', map: '한 줄' } }));
  assert.ok(bare);
  assert.equal(bare.part(PACK).includes('스택:'), false);
  assert.equal(bare.part(PACK).includes('## 명령'), false);

  assert.equal(JobProject.from(Json.of({ project: null })), null);
  assert.equal(JobProject.from(Json.of({})), null);
  assert.equal(JobProject.from(Json.of({ project: { name: '빈 지도', map: ' ' } })), null);
});

test('지시문에서 나에 대한 기록 다음, 할 일보다 앞에 한 번 온다', () => {
  const job = Job.from(
    Json.of({
      task: { id: 't1', kind: 'general', title: '고치기', payload: {} },
      agent: { name: '개발 에이전트', role: '코드를 고친다.', tool: 'claude' },
      instruction: '로그인 오류를 고쳐 줘',
      team: [],
      subtask_results: [],
      rounds_left: 0,
      profile: [{ block: 'me', body: '결론부터 듣고 싶다', certainty: 'stated' }],
      project: { id: 'p1', name: '쇼핑몰', kind: 'repo', map: '로그인은 apps/web/app/login' },
    }),
  );
  const prompt = job.prompt(PACK, true);
  const profile = prompt.indexOf('# 나에 대한 기록');
  const project = prompt.indexOf('# 프로젝트: 쇼핑몰');
  const task = prompt.indexOf('# 할 일: 고치기');
  assert.ok(profile >= 0 && profile < project && project < task, prompt.slice(0, 600));
  assert.equal(prompt.split('# 프로젝트: 쇼핑몰').length, 2, '한 번만');
});
