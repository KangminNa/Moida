import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { JsonShape } from './json-shape.policy';

// 바깥 요청의 답 모양 (docs/바깥연결.md 3장): 받는 열쇠만, 모양에 맞지 않는 곳을 모두 적는다

const schema = {
  type: 'object',
  required: ['title', 'tags'],
  additionalProperties: false,
  properties: {
    title: { type: 'string', maxLength: 5 },
    tags: { type: 'array', maxItems: 2, items: { type: 'string', enum: ['a', 'b'] } },
    score: { type: 'integer', minimum: 1, maximum: 5 },
  },
};

describe('JsonShape', () => {
  test('모르는 열쇠 · pattern · additionalProperties 모양 · 깊이는 요청 때 422', () => {
    JsonShape.assertSchema(schema);
    for (const bad of [
      { type: 'string', pattern: 'a+' },
      { type: 'object', additionalProperties: { type: 'string' } },
      { type: 'nope' },
      { type: 'object', required: 'title' },
      'object',
    ])
      assert.throws(() => JsonShape.assertSchema(bad), /output\.schema /);
    let deep: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 12; i++) deep = { type: 'array', items: deep };
    assert.throws(() => JsonShape.assertSchema(deep), /output\.schema /);
  });

  test('맞으면 빈 목록, 틀린 곳은 경로와 함께 모두', () => {
    assert.deepEqual(JsonShape.problems({ title: '요약', tags: ['a'], score: 3 }, schema), []);
    assert.deepEqual(
      JsonShape.problems(
        { title: '아주 긴 제목이에요', tags: ['c', 'a', 'b'], more: 1, score: 1.5 },
        schema,
      ),
      [
        '$.title: 5자 이하여야 해요 (10자)',
        '$.tags: 2개 이하여야 해요',
        '$.tags[0]: "a" · "b" 중 하나여야 해요',
        '$.score: integer이어야 해요',
        '$.more: 모양에 없는 칸이에요',
      ],
    );
    assert.deepEqual(JsonShape.problems([], schema), ['$: object이어야 해요']);
    assert.deepEqual(JsonShape.problems({}, schema), ['$.title: 빠졌어요', '$.tags: 빠졌어요']);
  });

  test('답 글의 JSON: 그대로, 아니면 ``` 울타리 안', () => {
    assert.deepEqual(JsonShape.parse(' {"a":1} '), { a: 1 });
    assert.deepEqual(JsonShape.parse('결과예요\n```json\n{"a":2}\n```\n끝'), { a: 2 });
    assert.equal(JsonShape.parse('JSON 아님'), undefined);
  });
});
