import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FeedItems } from './feed-items.policy';

// API 답 → 카드 칸 (docs/검색.md 13f)
describe('FeedItems', () => {
  const fields = {
    title: '{title}',
    line: '{addr1} · {tel}',
    url: 'https://example.org/e/{contentid}',
    startsOn: '{eventstartdate}',
    'fact.place': '{addr1}',
  };

  test('항목 자리의 배열을 MAX개까지, 하나면 그 하나', () => {
    const many = {
      response: {
        body: { items: { item: Array.from({ length: 80 }, (_, i) => ({ title: `t${i}` })) } },
      },
    };
    assert.equal(FeedItems.list(many, 'response.body.items.item').length, FeedItems.MAX);
    assert.equal(FeedItems.list({ a: { item: { title: 'x' } } }, 'a.item').length, 1);
    assert.equal(FeedItems.list({ a: 'x' }, 'a').length, 0);
  });

  test('틀을 채우고 날짜를 YYYY-MM-DD로, 태그 · 빈 값은 걷는다', () => {
    const card = FeedItems.card(
      {
        title: '<b>불꽃</b> 축제',
        addr1: '서울 영등포구',
        contentid: 42,
        eventstartdate: '20271002',
      },
      fields,
    );
    assert.equal(card.title, '불꽃 축제');
    assert.equal(card.line, '서울 영등포구 ·');
    assert.equal(card.url, 'https://example.org/e/42');
    assert.equal(card.startsOn, '2027-10-02');
    assert.equal(card.endsOn, null);
    assert.deepEqual(card.facts, { place: '서울 영등포구' });
  });

  test('칸 맞추기: title · line · url은 꼭, 모르는 칸 · 이상한 자리는 막는다', () => {
    FeedItems.assertFields(fields);
    assert.throws(() => FeedItems.assertFields({ title: '{t}', line: '{l}' }));
    assert.throws(() => FeedItems.assertFields({ ...fields, price: '{p}' }));
    assert.throws(() => FeedItems.assertFields({ ...fields, title: '{a b}' }));
  });
});
