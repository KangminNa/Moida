import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnClaude } from './own-claude';

// 내 Claude 로그인 (O5a): 이 컴퓨터에만 두고, 화면에는 있는지만 알린다
const TOKEN = `sk-ant-oat01-${'a'.repeat(40)}`;
const place = () => join(mkdtempSync(join(tmpdir(), 'own-claude-')), 'moida', 'hub-claude.json');

test('넣으면 이 사용자만 읽는 파일에 두고 러너의 환경 변수로만 건넨다', () => {
  const file = place();
  const own = new OwnClaude(file);
  assert.deepEqual(own.env(), {});
  assert.equal(own.set(` ${TOKEN.slice(0, 30)}\n${TOKEN.slice(30)} `), true, '줄이 나뉘어 붙어도');
  assert.deepEqual(own.env(), { CLAUDE_CODE_OAUTH_TOKEN: TOKEN });
  assert.deepEqual(own.view(), { on: true, error: null }, '화면에는 토큰을 싣지 않는다');
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(own.set(TOKEN), false, '같은 것이면 러너를 다시 띄우지 않는다');
  assert.deepEqual(new OwnClaude(file).env(), own.env(), '앱을 다시 켜도');
  assert.equal(own.set(null), true);
  assert.deepEqual([own.env(), new OwnClaude(file).view().on], [{}, false]);
});

test('다른 모양(API 키 · 줄 바꿈으로 숨긴 값)은 받지 않고 앞의 것을 둔다', () => {
  const file = place();
  const own = new OwnClaude(file);
  own.set(TOKEN);
  for (const bad of ['sk-ant-api03-abcdefghijklmnopqrstuvwxyz', 'hello', '']) {
    assert.equal(own.set(bad), false);
    assert.match(own.view().error ?? '', /setup-token/);
  }
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).token, TOKEN);
  writeFileSync(file, '{"token":"x"}');
  assert.deepEqual(new OwnClaude(file).env(), {}, '고친 파일의 이상한 값도');
});
