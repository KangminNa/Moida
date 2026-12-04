import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DomRoles } from './dom-roles';

test('역할의 선택자: 명시한 role과, 다른 role을 적지 않은 기본 요소', () => {
  const button = DomRoles.selector('button');
  assert.match(button, /\[role=button\]/);
  assert.match(button, /button:not\(\[role\]\)/);
  assert.match(button, /input\[type=submit\]:not\(\[role\]\)/);
  assert.equal(
    DomRoles.selector('menuitem'),
    '[role=menuitem], [role=menuitem]:not([role]), [role=menuitem][role=menuitem]',
  );
});

test('역할 이름의 영문 소문자 밖 글자는 선택자에 들어가지 않는다', () => {
  assert.equal(DomRoles.selector('x]{} *'), '[role=x]');
});
