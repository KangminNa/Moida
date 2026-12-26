import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webLink } from './web-link';

test('이 컴퓨터의 작업 화면, 세션이 있으면 그 세션까지. 주소에 로그인 표는 없다', () => {
  assert.equal(webLink('https://moida.test/', 'h1'), 'https://moida.test/admin?pc=h1');
  assert.equal(
    webLink('https://moida.test', 'h1', 'c1'),
    'https://moida.test/admin?pc=h1&open=c1&at=c1',
  );
  assert.equal(webLink('https://moida.test', null), 'https://moida.test/admin');
  assert.equal(webLink(null, 'h1', 'c1'), null);
});
