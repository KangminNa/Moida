import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { Job } from './job';
import { JobWorkItem } from './job-work-item';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 일감 (docs/운영.md 13.3 P3): 서버가 실은 work_item을 프로젝트 지도 다음, 할 일보다 앞에
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

const ITEM = {
  id: 'w1',
  title: '로그인 오류',
  kind: 'bug',
  status: 'active',
  stage: 'build',
  stages: ['build', 'test', 'review'],
  description: '비밀번호를 틀리면 500',
  done_when: ['틀린 비밀번호는 401', '테스트 하나 더함'],
};

test('단계 흐름 · 지금 단계 · 완료 조건을 그린다. work_item이 없으면 단락이 없다', () => {
  const item = JobWorkItem.from(Json.of({ work_item: ITEM }));
  assert.ok(item);
  const part = item.part(PACK);
  assert.match(part, /# 일감: 로그인 오류 \(bug\)/);
  assert.match(part, /work_item_id: w1/);
  assert.match(part, /단계: \[구현\] → 테스트 → 검토 · 지금 구현/);
  assert.match(part, /비밀번호를 틀리면 500/);
  assert.match(
    part,
    /## 일감의 완료 조건 \(관리자가 정함\)\n- 틀린 비밀번호는 401\n- 테스트 하나 더함/,
  );
  assert.match(part, /work_item_advance/);

  const bare = JobWorkItem.from(
    Json.of({ work_item: { ...ITEM, stage: null, stages: [], description: '', done_when: [] } }),
  );
  assert.ok(bare);
  const plain = bare.part(PACK);
  assert.match(plain, /단계: 기획 → 디자인 → 설계 → 구현 → 테스트 → 검토 → 배포\n/);
  assert.equal(plain.includes('## 일감의 완료 조건'), false);

  assert.equal(plain.includes('## 설계서'), false);

  assert.equal(JobWorkItem.from(Json.of({ work_item: null })), null);
  assert.equal(JobWorkItem.from(Json.of({})), null);
});

test('설계서가 있으면 판 · 쓴 쪽과 함께 그리고, 다르게 하려면 ask_lead로 묻게 한다', () => {
  const spec = { revision: 2, body: '## 범위\n로그인 API만', by: 'agent' };
  const item = JobWorkItem.from(Json.of({ work_item: { ...ITEM, spec } }));
  assert.ok(item);
  const part = item.part(PACK);
  assert.match(part, /## 설계서 \(2판 · Moda 에이전트\)/);
  assert.match(part, /## 범위\n로그인 API만/);
  assert.match(part, /ask_lead/);

  const owner = JobWorkItem.from(
    Json.of({ work_item: { ...ITEM, spec: { ...spec, by: 'owner' } } }),
  );
  assert.match(owner?.part(PACK) ?? '', /## 설계서 \(2판 · 관리자\)/);
  const blank = JobWorkItem.from(Json.of({ work_item: { ...ITEM, spec: { ...spec, body: ' ' } } }));
  assert.equal(blank?.part(PACK).includes('## 설계서'), false);
});

test('지시문에서 프로젝트 지도 다음, 할 일보다 앞에 온다', () => {
  const job = Job.from(
    Json.of({
      task: { id: 't1', kind: 'general', title: '고치기', payload: { work_item_id: 'w1' } },
      agent: { name: '개발 에이전트', role: '코드를 고친다.', tool: 'claude' },
      instruction: '로그인 오류를 고쳐 줘',
      team: [],
      subtask_results: [],
      rounds_left: 0,
      project: { id: 'p1', name: '쇼핑몰', kind: 'repo', map: '로그인은 apps/web/app/login' },
      work_item: ITEM,
    }),
  );
  const prompt = job.prompt(PACK, true);
  const project = prompt.indexOf('# 프로젝트: 쇼핑몰');
  const item = prompt.indexOf('# 일감: 로그인 오류');
  const task = prompt.indexOf('# 할 일: 고치기');
  assert.ok(project >= 0 && project < item && item < task, prompt.slice(0, 800));
  assert.equal(prompt.split('# 일감:').length, 2, '한 번만');
});
