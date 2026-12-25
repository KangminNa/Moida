import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Opinion, OpinionWord } from './forge-opinion.gateway';
import { ReviewPolicy, type ReviewWord } from './review.policy';

const word = (id: string, trusted = true, minute = 0): OpinionWord => ({
  id,
  author: trusted ? 'kim' : 'bot',
  body: `말 ${id}`,
  at: new Date(Date.UTC(2026, 11, 24, 1, minute)).toISOString(),
  trusted,
});
const line = (words: OpinionWord[], over: Partial<Opinion> = {}): Opinion => ({
  threadId: 't',
  kind: 'line',
  path: 'a.ts',
  line: 3,
  url: '',
  resolved: false,
  wanted: false,
  words,
  ...over,
});
const known = (over: object = {}) => ({
  status: 'answered' as const,
  last_id: 'a',
  said_at: new Date(word('a').at),
  reply_status: null,
  posted_id: null,
  comments: [],
  result: 'fixed' as const,
  ...over,
});

describe('리뷰 의견을 맡길지 (O6b)', () => {
  test('저장소 안의 사람이 줄에 달았거나 변경을 요청한 것만 저절로 맡긴다', () => {
    const status = (o: Opinion) => ReviewPolicy.first(o)?.status;
    assert.equal(status(line([word('a')])), 'waiting');
    assert.equal(status(line([word('a', false)])), 'listed');
    assert.equal(status(line([word('a')], { kind: 'review', wanted: true })), 'waiting');
    assert.equal(status(line([word('a')], { kind: 'review' })), 'listed');
    assert.equal(status(line([word('a')], { kind: 'talk' })), 'listed');
    assert.equal(ReviewPolicy.first(line([word('a')], { resolved: true })), null);
  });

  test('바깥 사람이 시작한 의견은 구성원이 답해도 사람이 고른다. 구성원의 의견에 섞인 바깥의 말은 뺀다', () => {
    const mixed = line([word('a', false), word('b')]);
    const first = ReviewPolicy.first(mixed);
    assert.equal(first?.status, 'listed');
    const comments = first?.comments as ReviewWord[];
    assert.equal(ReviewPolicy.again(known({ comments }), mixed)?.status, undefined);
    // 사람이 맡기면 그때 보인 말은 주고, 그 뒤에 고치거나 단 바깥의 말은 주지 않는다
    const picked = ReviewPolicy.pick(comments);
    assert.equal(ReviewPolicy.talk(picked), 'bot: 말 a\n\nkim: 말 b');
    const next = line([word('a', false), word('b'), word('c', false), word('d')]);
    const more = ReviewPolicy.again(known({ comments: picked, last_id: 'b' }), next);
    assert.equal(more?.status, 'waiting');
    const talk = ReviewPolicy.talk(more?.comments as ReviewWord[]);
    assert.match(talk, /말 a/);
    assert.match(talk, /말 d/);
    assert.doesNotMatch(talk, /말 c/);
    assert.match(talk, /1개는 뺐다/);
    const edited = line([{ ...word('a', false), body: '고친 말' }, word('b'), word('d')]);
    const after = ReviewPolicy.again(known({ comments: picked, last_id: 'b' }), edited);
    assert.equal(after?.status, undefined);
  });

  test('마지막 말 뒤 2분이 지나야 맡긴다', () => {
    const at = ReviewPolicy.first(line([word('a'), word('b', true, 5)]))?.quiet_until;
    assert.equal(at?.toISOString(), '2026-12-24T01:07:00.000Z');
  });

  test('처리한 의견에 새 말이 달리면 앞 대화까지 다시 맡긴다. 우리 답글 · 봇의 말은 아니다', () => {
    const more = ReviewPolicy.again(known(), line([word('a'), word('b')]));
    assert.deepEqual([more?.status, more?.result, more?.last_id], ['waiting', null, 'b']);
    assert.equal(((more?.comments ?? []) as unknown[]).length, 2);
    const mine = known({ posted_id: 'b' });
    assert.equal(ReviewPolicy.again(mine, line([word('a'), word('b')])), null);
    const bot = ReviewPolicy.again(known(), line([word('a'), word('b', false)]));
    assert.deepEqual([bot?.status, bot?.last_id], [undefined, 'b']);
    // 마지막으로 본 말이 지워졌으면 때로 본다
    assert.equal(ReviewPolicy.again(known(), line([word('c', true, 9)]))?.status, 'waiting');
  });

  test('고치는 중 · 답글을 올리는 중이면 두고, 해결 · 다시 엶을 따라간다', () => {
    const next = line([word('a'), word('b')]);
    assert.equal(ReviewPolicy.again(known({ status: 'asked' }), next), null);
    assert.equal(ReviewPolicy.again(known({ reply_status: 'asked' }), next), null);
    const closed = line([word('a')], { resolved: true });
    assert.deepEqual(ReviewPolicy.again(known(), closed), { status: 'resolved' });
    const open = line([word('a')]);
    assert.deepEqual(ReviewPolicy.again(known({ status: 'resolved' }), open), { status: 'listed' });
  });

  test('한 회차의 양을 넘으면 다음으로 미루고, 긴 대화는 처음과 끝을 남긴다', () => {
    const big = { talk: 'x'.repeat(9000) };
    assert.equal(ReviewPolicy.batch([big, big, big]).length, 2);
    assert.equal(ReviewPolicy.batch([{ talk: 'x'.repeat(30_000) }, big]).length, 1);
    const words = ['처음', 'x'.repeat(5000), 'y'.repeat(5000), '끝'].map((body, i) => ({
      id: String(i),
      author: 'kim',
      body,
    }));
    const talk = ReviewPolicy.talk(words);
    assert.match(talk, /^kim: 처음\n\n\(가운데 말은 줄였다\)\n\nkim: y+\n\nkim: 끝$/);
  });
});
