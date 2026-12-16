import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type TurnDraftRow, TurnDrafts, type TurnDraftsRow } from './turn-drafts.policy';

// 시안 고르기 (P4, docs/운영.md 13.4): 대표의 대화 회차에서 한 번, 2~3벌, 같은 결과물 두 번은 안 됨

const draft = (outputId: string): TurnDraftRow => ({
  outputId,
  name: `${outputId}.html`,
  title: outputId,
  note: '',
  desktop: null,
  phone: null,
});
const DRAFTS: TurnDraftsRow = {
  summary: '첫 화면',
  workItemId: null,
  drafts: [draft('a'), draft('b')],
};
const turn = (chat: Record<string, unknown>) => ({ chat: { chatId: 'c1', turn: 1, ...chat } });

describe('TurnDrafts', () => {
  test('대표의 회차에서 한 번 내고, 낸 회차는 offered', () => {
    const offered = TurnDrafts.declare(turn({}), DRAFTS);
    assert.equal(TurnDrafts.offered(offered), true);
    assert.equal(TurnDrafts.offered(turn({})), false);
    assert.equal(TurnDrafts.offered(null), false);
    assert.throws(() => TurnDrafts.declare(offered, DRAFTS), /이미 시안을 냈어요/);
    assert.equal(TurnDrafts.news(DRAFTS), '시안 2벌을 냈어요: 첫 화면');
  });

  test('내지 못하는 회차와 시안 수 · 겹침', () => {
    for (const extra of [{ reply: true }, { review: true }])
      assert.throws(() => TurnDrafts.declare(turn(extra), DRAFTS), /대표만/);
    assert.throws(() => TurnDrafts.declare({}, DRAFTS), /대표만/);
    assert.throws(() => TurnDrafts.declare(turn({}), { ...DRAFTS, drafts: [draft('a')] }), /2~3벌/);
    assert.throws(
      () =>
        TurnDrafts.declare(turn({}), {
          ...DRAFTS,
          drafts: ['a', 'b', 'c', 'd'].map(draft),
        }),
      /2~3벌/,
    );
    assert.throws(
      () => TurnDrafts.declare(turn({}), { ...DRAFTS, drafts: [draft('a'), draft('a')] }),
      /두 번/,
    );
  });
});
