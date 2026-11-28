import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { JobNotes } from './job-notes';
import { JobSkills } from './job-skills';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 역할마다 스킬을 키운다 (2026-11-28): 서버가 실은 skill_choices를 "# 쓸 수 있는 스킬"로, 고르고 찾고 만드는 법과 함께
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

test('내 역할 스킬은 점수 · 설명까지, 다른 역할 스킬은 이름만. 이름이 틀린 줄은 뺀다', () => {
  const skills = JobSkills.from([
    Json.of({
      name: 'ref-compare',
      description: '참고 화면과 비교할 때 쓴다',
      mine: true,
      score: 80,
      tasks: 6,
    }),
    Json.of({ name: 'new-one', description: '새로 받은 스킬', mine: true, score: null, tasks: 1 }),
    Json.of({ name: 'moida-code', description: '코드', mine: false, score: null, tasks: 0 }),
    Json.of({ name: '../escape', description: '틀린 이름', mine: true, score: null, tasks: 0 }),
  ]);
  const part = skills.part(PACK);
  assert.match(part, /^# 쓸 수 있는 스킬/);
  assert.match(part, /- ref-compare \(한 번에 통과 80% · 6건\): 참고 화면과 비교할 때 쓴다/);
  assert.match(part, /- new-one \(판단 보류 · 1건\)/);
  assert.match(part, /## 다른 역할의 스킬\nmoida-code/);
  assert.match(part, /use_skill/);
  assert.match(part, /propose_skill/);
  assert.match(part, /source_url/);
  assert.equal(part.includes('escape'), false);
});

test('고를 스킬이 없어도 찾고 만드는 법은 싣고, 서버가 칸을 보내지 않으면 싣지 않는다', () => {
  const empty = JobSkills.from([]).part(PACK);
  assert.match(empty, /- \(아직 없음\)/);
  assert.equal(empty.includes('## 다른 역할의 스킬'), false);
  const payload = Json.of({});
  const without = JobNotes.from(payload, Json.of({}));
  assert.equal(
    without.some((n) => n instanceof JobSkills),
    false,
  );
  const withChoices = JobNotes.from(payload, Json.of({ skill_choices: [] }));
  assert.equal(
    withChoices.some((n) => n instanceof JobSkills),
    true,
  );
});
