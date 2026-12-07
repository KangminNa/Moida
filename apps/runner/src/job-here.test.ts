import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { JobHere } from './job-here';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 지금 자리 (2026-12-07): Moda 회차의 프로젝트 · 저장소를 그려 repo_* · screen_read로 먼저 보게 한다
const PACK = PromptPack.read(resolve(__dirname, '../../../skills'));

test('프로젝트 · 저장소를 그리고, 저장소가 없으면 저장소 줄을 뺀다. here가 없으면 단락이 없다', () => {
  const here = JobHere.from(
    Json.of({ here: { project: { id: 'p1', name: '쇼핑몰', kind: 'repo' }, repo_id: 'r1' } }),
  );
  assert.ok(here);
  const part = here.part(PACK);
  assert.match(part, /# 지금 자리/);
  assert.match(part, /프로젝트 쇼핑몰 \(project_id: p1\)/);
  assert.match(part, /repo_id r1/);
  assert.match(part, /screen_read/);

  const plain = JobHere.from(
    Json.of({ here: { project: { id: 'p2', name: '조사', kind: 'plain' }, repo_id: null } }),
  );
  assert.ok(plain);
  assert.equal(plain.part(PACK).includes('repo_id'), false);
  // 저장소가 없으면 Moda가 먼저 잇는다 (2026-12-07 GitHub 연결을 대화로)
  assert.match(plain.part(PACK), /github_repos/);
  assert.equal(part.includes('github_repos'), false);

  assert.equal(JobHere.from(Json.of({ here: null })), null);
  assert.equal(JobHere.from(Json.of({})), null);
  assert.equal(JobHere.from(Json.of({ here: { project: null } })), null);
});
