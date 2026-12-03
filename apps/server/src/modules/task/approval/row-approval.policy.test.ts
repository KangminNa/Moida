import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RowApproval } from './row-approval.policy';

// 서버가 올리는 줄 공개 결재 (docs/운영.md 8.1): 대상 버전은 줄의 revision, 정한 버전은 다시 묻지 않고 고친 줄은 다시 묻는다
describe('RowApproval.due', () => {
  const drafts = new Map([
    ['a', '첫 글 (표 posts)'],
    ['b', '둘째 글 (표 posts)'],
  ]);

  test('결재가 없으면 지금 버전으로, 버전을 모르면 1로', () => {
    assert.deepEqual(RowApproval.due(drafts, new Map([['a', '3']]), []), [
      { rowId: 'a', revision: 3 },
      { rowId: 'b', revision: 1 },
    ]);
  });

  test('그 버전을 정했으면 묻지 않고, 고쳐 버전이 오르면 다시 묻는다. 취소는 없는 것과 같다', () => {
    const seen = [
      { target_id: 'a', status: 'rejected', target_version: 2 },
      { target_id: 'b', status: 'cancelled', target_version: 1 },
    ];
    assert.deepEqual(RowApproval.due(drafts, new Map([['a', '2']]), seen), [
      { rowId: 'b', revision: 1 },
    ]);
    assert.deepEqual(RowApproval.due(drafts, new Map([['a', '3']]), seen), [
      { rowId: 'a', revision: 3 },
      { rowId: 'b', revision: 1 },
    ]);
  });

  test('결과 카드의 결재는 줄의 버전을 대상 버전으로', () => {
    const made = RowApproval.forChat(
      { id: 'c', spaceId: 's', partnerId: 'p' },
      { rowId: 'a', label: '첫 글 (표 posts)', revision: 4 },
      new Date(),
    );
    assert.deepEqual([made.targetVersion, made.note], [4, '첫 글 공개']);
  });
});
