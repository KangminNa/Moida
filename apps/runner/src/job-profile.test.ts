import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { Job } from './job';
import { JobProfile } from './job-profile';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 나에 대한 기록 (Moida 2 S4b): 서버가 실은 profile을 블록마다 소제목으로, 추정은 표시해서 역할 소개 바로 다음에
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

test('블록 · 확정/추정마다 소제목. 모르는 블록 · 빈 줄은 뺀다', () => {
  const profile = JobProfile.from([
    Json.of({ block: 'work', body: '결론부터 짧게 쓴다', certainty: 'stated' }),
    Json.of({ block: 'me', body: '혼자 쓰는 개인 서버를 운영한다', certainty: 'stated' }),
    Json.of({ block: 'me', body: '비유를 싫어한다', certainty: 'inferred' }),
    Json.of({ block: 'other', body: '모르는 블록', certainty: 'stated' }),
    Json.of({ block: 'company', body: ' ', certainty: 'stated' }),
  ]);
  assert.ok(profile);
  const part = profile.part(PACK);
  assert.match(part, /# 나에 대한 기록/);
  assert.match(part, /## 나\n- 혼자 쓰는 개인 서버를 운영한다\n## 나 \(추정\)\n- 비유를 싫어한다/);
  assert.match(part, /## 일하는 방식\n- 결론부터 짧게 쓴다/);
  assert.equal(part.includes('## 회사'), false);
  assert.equal(part.includes('모르는 블록'), false);
  assert.equal(JobProfile.from([]), null);
});

test('지시문에서 역할 소개 바로 다음, 할 일보다 앞에 온다', () => {
  const job = Job.from(
    Json.of({
      task: { id: 't1', kind: 'general', title: '조사', payload: {} },
      agent: { name: '리서치 에이전트', role: '조사를 맡긴다.', tool: 'claude' },
      instruction: '찾아 줘',
      team: [],
      subtask_results: [],
      rounds_left: 0,
      profile: [{ block: 'me', body: '결론부터 듣고 싶다', certainty: 'stated' }],
    }),
  );
  const prompt = job.prompt(PACK, true);
  const intro = prompt.indexOf('리서치 에이전트');
  const profile = prompt.indexOf('# 나에 대한 기록');
  const task = prompt.indexOf('# 할 일: 조사');
  assert.ok(intro >= 0 && intro < profile && profile < task, prompt.slice(0, 400));
  assert.equal(prompt.split('# 나에 대한 기록').length, 2, '한 번만');
});
