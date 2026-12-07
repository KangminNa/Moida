import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import type { WorkItemRow } from '../task.tables';
import { WorkItem } from './work-item';
import { WorkItemSpec } from './work-item-spec';
import { WorkItemSpecs } from './work-item-specs.policy';
import { WorkItemStages } from './work-item-stages.policy';

// 일감의 단계 규칙 (docs/운영.md 13.3 P3): 건너뛰기 없음 · 되돌아가기 됨 · 배포(ship)는 승인 뒤 · 단계 목록은 에이전트가 한 번만

const NOW = new Date('2026-12-04T00:00:00Z');

function item(over: Partial<WorkItemRow> = {}): WorkItem {
  return WorkItem.restore({
    id: '0193a000-0000-7000-8000-000000000001',
    space_id: '0193a000-0000-7000-8000-000000000002',
    project_id: '0193a000-0000-7000-8000-000000000003',
    title: '로그인 오류',
    kind: 'bug',
    status: 'waiting',
    stage: null,
    stages: [],
    stages_by: null,
    description: '',
    done_when: [],
    chat_id: null,
    issue_url: null,
    version: 1,
    created_at: NOW,
    updated_at: NOW,
    closed_at: null,
    ...over,
  } as WorkItemRow);
}

describe('WorkItemStages', () => {
  test('목록은 정한 차례로 정리하고 모르는 단계 · 빈 목록은 거절', () => {
    assert.deepEqual(WorkItemStages.listOf(['test', 'build', 'build']), ['build', 'test']);
    assert.throws(() => WorkItemStages.listOf(['deploy']), RuleViolation);
    assert.throws(() => WorkItemStages.listOf([]), RuleViolation);
    assert.deepEqual(WorkItemStages.planOf([]), WorkItemStages.ALL);
  });

  test('다음 단계 · 건너뛰기 · 되돌아가기', () => {
    const plan = WorkItemStages.listOf(['build', 'test', 'review']);
    assert.equal(WorkItemStages.nextOf(plan, null), 'build');
    assert.equal(WorkItemStages.nextOf(plan, 'review'), null);
    WorkItemStages.assertMove(plan, 'build', 'test');
    WorkItemStages.assertMove(plan, 'review', 'build');
    assert.throws(() => WorkItemStages.assertMove(plan, 'build', 'review'), /건너뛸 수 없어요/);
    assert.throws(() => WorkItemStages.assertMove(plan, 'build', 'ship'), RuleViolation);
  });
});

describe('WorkItem', () => {
  test('만들 때 제목 · 종류 · 이슈 주소를 검사하고 단계를 주면 관리자가 정한 것', () => {
    const made = WorkItem.open(
      's',
      'p',
      null,
      { title: '새 기능', kind: 'feature', stages: ['build', 'test'] },
      NOW,
    );
    const view = made.view().toJSON();
    assert.deepEqual(
      [view.status, view.stage, view.stages, view.stagesBy],
      ['waiting', null, ['build', 'test'], 'owner'],
    );
    assert.throws(() => WorkItem.open('s', 'p', null, { title: '', kind: 'bug' }, NOW), /제목/);
    assert.throws(() => WorkItem.open('s', 'p', null, { title: 'x', kind: 'idea' }, NOW), /종류/);
    assert.throws(
      () => WorkItem.open('s', 'p', null, { title: 'x', kind: 'bug', issue_url: 'http://a' }, NOW),
      /https/,
    );
  });

  test('에이전트는 단계를 하나씩 넘기고, 목록은 비었을 때 한 번만 정한다', () => {
    const w = item();
    assert.equal(w.advance({ stages: ['build', 'test', 'review'] }, NOW, 0), 'moved');
    assert.deepEqual(
      [w.stage, w.view().toJSON().status, w.view().toJSON().stagesBy],
      ['build', 'active', 'agent'],
    );
    assert.throws(() => w.advance({ to: 'review' }, NOW, 0), /건너뛸 수 없어요/);
    assert.equal(w.advance({}, NOW, 0), 'moved');
    assert.equal(w.stage, 'test');
    assert.equal(w.advance({ to: 'build' }, NOW, 0), 'moved', '되돌아가기는 된다');
    assert.throws(() => w.advance({ stages: ['plan', 'build'] }, NOW, 0), /관리자만/);
    w.advance({}, NOW, 0);
    w.advance({}, NOW, 0);
    assert.equal(w.stage, 'review');
    assert.throws(() => w.advance({}, NOW, 0), /done/);
    assert.equal(w.advance({ done: true }, NOW, 0), 'moved');
    assert.equal(w.view().toJSON().status, 'review', '배포 없는 일감은 관리자 확인 대기');
  });

  test('배포 단계로는 넘기지 않고 승인을 돌려준다. 승인 뒤 ship으로 넘기고 done이면 끝', () => {
    const w = item({ stages: ['build', 'ship'], stage: 'build', status: 'active' });
    assert.equal(w.advance({}, NOW, 0), 'needs_approval');
    assert.equal(w.stage, 'build', '아직 넘기지 않음');
    w.ship(NOW);
    assert.equal(w.stage, 'ship');
    assert.equal(w.advance({ done: true }, NOW, 0), 'moved');
    const view = w.view().toJSON();
    assert.equal(view.status, 'done');
    assert.ok(view.closedAt);
    assert.throws(() => w.advance({}, NOW, 0), /끝났거나/);
  });

  test('설계 단계가 있는 일감은 설계서 없이 개발로 넘기지 못한다 (P8)', () => {
    const w = item({ stages: ['architect', 'build'], stage: 'architect', status: 'active' });
    assert.throws(() => w.advance({}, NOW, 0), /설계서가 먼저/);
    assert.equal(w.advance({}, NOW, 1), 'moved');
    assert.equal(w.stage, 'build');
    const small = item({ stages: ['build', 'test'], stage: 'build', status: 'active' });
    assert.equal(small.advance({}, NOW, 0), 'moved', '설계 단계가 없으면 보지 않는다');
  });

  test('코드 일 맡기기: 설계 단계가 있는 일감의 개발 이후면 설계서가 있어야 한다', () => {
    assert.throws(() => WorkItemSpecs.assertReady(['architect', 'build'], 'build', 0), /설계서/);
    WorkItemSpecs.assertReady(['architect', 'build'], 'architect', 0);
    WorkItemSpecs.assertReady(['architect', 'build'], 'build', 2);
    WorkItemSpecs.assertReady(['build', 'test'], 'test', 0);
    WorkItemSpecs.assertReady([], null, 0);
    assert.throws(
      () => WorkItemSpecs.assertReady([], 'review', 0),
      /설계서/,
      '빈 목록은 일곱 단계',
    );
  });

  test('설계서 판: 앞 판 다음 번호, 빈 글 · 긴 글은 거절', () => {
    const spec = WorkItemSpec.write(
      's',
      'w',
      2,
      '  ## 범위\n- a  ',
      { kind: 'agent', taskId: 't' },
      NOW,
    );
    assert.equal(spec.revision, 3);
    assert.equal(spec.view().toJSON().body, '## 범위\n- a');
    assert.throws(() =>
      WorkItemSpec.write('s', 'w', 0, '   ', { kind: 'owner', taskId: null }, NOW),
    );
    assert.throws(() =>
      WorkItemSpec.write('s', 'w', 0, 'x'.repeat(8001), { kind: 'owner', taskId: null }, NOW),
    );
  });

  test('ship은 바로 앞 단계에서만, 배포 단계가 없으면 거절', () => {
    assert.throws(() => item({ stages: ['build', 'test', 'ship'], stage: 'build' }).ship(NOW));
    assert.throws(() => item({ stages: ['build'], stage: 'build' }).ship(NOW), /배포 단계가 없는/);
  });

  test('관리자는 상태 · 단계를 바로 정한다. active는 단계가 없으면 첫 단계, 목록에 없는 단계는 거절', () => {
    const w = item({ stages: ['design', 'build'] });
    w.edit({}, { status: 'active' }, NOW);
    assert.equal(w.stage, 'design');
    w.edit({}, { stage: 'build' }, NOW);
    assert.equal(w.stage, 'build', '관리자는 건너뛸 수 있다');
    assert.throws(() => w.edit({}, { stage: 'ship' }, NOW), /목록에 없는/);
    assert.throws(() => w.edit({}, { status: 'paused' }, NOW), /상태/);
    w.edit({}, { status: 'dropped' }, NOW);
    assert.ok(w.view().toJSON().closedAt);
    w.edit({}, { status: 'waiting' }, NOW);
    assert.equal(w.view().toJSON().closedAt, null, '다시 열면 닫힌 때를 지운다');
  });
});
