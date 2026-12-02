import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SkillPilot } from './skill-pilot.policy';

// 스킬 바뀜의 시범 (Moda 2 S4c): 시범 몫 고르기 · 내 승인이 필요한 것 · 판정
const counts = (done: number, firstPass: number, failed = 0) => ({
  done,
  failed,
  first_pass: firstPass,
});
const day = 86_400_000;
const start = new Date('2026-12-01T00:00:00Z');

describe('SkillPilot', () => {
  test('시범 몫은 작업 id로 정해져 같은 일은 늘 같고, 대략 SHARE%', () => {
    const id = '019ad000-0000-7000-8000-000000000013';
    assert.equal(SkillPilot.inPilot(id), SkillPilot.inPilot(id));
    assert.equal(
      SkillPilot.inPilot('019ad000-0000-7000-8000-000000000013'),
      true,
      '0x13 = 19 → 19 % 100 < 20',
    );
    assert.equal(SkillPilot.inPilot('019ad000-0000-7000-8000-000000000014'), false, '20');
    let n = 0;
    for (let i = 0; i < 10_000; i++)
      if (SkillPilot.inPilot(`019ad000-0000-7000-8000-00000000${i.toString(16).padStart(4, '0')}`))
        n++;
    assert.ok(Math.abs(n - 10_000 * (SkillPilot.SHARE / 100)) < 300, `${n}`);
  });

  test('내 승인이 필요한 것: 내리기 · 위험 문구 · 바깥 출처 · 내가 쓴 판. 아니면 시범', () => {
    const base = { writes: true, warnings: [], sourceUrl: null, ownerWrote: false };
    assert.equal(SkillPilot.ownerNeeded(base), null);
    assert.equal(SkillPilot.ownerNeeded({ ...base, writes: false }), '스킬 내리기');
    assert.match(String(SkillPilot.ownerNeeded({ ...base, warnings: ['비밀값'] })), /위험 문구/);
    assert.match(
      String(SkillPilot.ownerNeeded({ ...base, sourceUrl: 'https://a.b' })),
      /바깥 출처/,
    );
    assert.match(String(SkillPilot.ownerNeeded({ ...base, ownerWrote: true })), /관리자가 쓴/);
  });

  test('판정: 둘 다 끝난 일이 모이면 한 번에 통과한 몫으로 견준다 (같으면 반영)', () => {
    const m = SkillPilot.MIN_FINISHED;
    const now = new Date(start.getTime() + day);
    assert.equal(SkillPilot.decide(counts(m, m), counts(m, m - 1), start, now), 'promote');
    assert.equal(SkillPilot.decide(counts(m, m - 1), counts(m, m - 1), start, now), 'promote');
    assert.equal(SkillPilot.decide(counts(m, 0), counts(m, m), start, now), 'drop');
    assert.equal(SkillPilot.decide(counts(m - 1, m - 1), counts(m, m), start, now), 'wait');
    const late = new Date(start.getTime() + (SkillPilot.DAYS_MAX + 1) * day);
    assert.equal(SkillPilot.decide(counts(1, 1), counts(m, m), start, late), 'expire');
  });

  test('역할마다의 줄을 합친다', () => {
    assert.deepEqual(SkillPilot.sum([counts(2, 1, 1), counts(3, 3)]), counts(5, 4, 1));
    assert.deepEqual(SkillPilot.sum([]), counts(0, 0));
  });
});
