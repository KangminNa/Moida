import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ApiPlan, fill, HOLE, InputWrong } from './api-plan';

const plan: ApiPlan = {
  method: 'GET',
  origin: 'https://notes.example',
  path: '/api/notes',
  body: null,
  slots: [{ in: 'query', at: ['q'], fill: { is: 'input', name: 'q', type: 'text' } }],
  fields: [],
};

test('넣은 글이 페이지의 토큰을 채울 자리 표시면 부르지 않는다', () => {
  assert.equal(
    fill(plan, { q: '회의' }, 0).ready.url,
    'https://notes.example/api/notes?q=%ED%9A%8C%EC%9D%98',
  );
  assert.throws(() => fill(plan, { q: `a${HOLE(0)}` }, 0), InputWrong);
});
