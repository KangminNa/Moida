import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { SecretBox } from './secret-box';
import { SensitivePolicy } from './sensitive-policy';

test('비밀값은 이름표로, 개인정보는 에이전트 기록에서만 지운다', () => {
  const key = randomBytes(32).toString('base64');
  const policy = new SensitivePolicy(SecretBox.fromEnv({ MOIDA_SECRET_KEY: key }));
  const text = 'DB_PASSWORD=hunter22hunter\n전화 010-1234-5678';
  const [kept, found] = policy.scrub('칸', text);
  assert.match(kept, /^DB_PASSWORD=\[비밀 \w{4}\]\n전화 010-1234-5678$/);
  assert.equal(found.length, 1);
  const [cleaned] = policy.scrub('칸', text, true);
  assert.match(cleaned, /\[지움: /);
  assert.ok(!cleaned.includes('1234-5678'));
  // 같은 서버 키면 다시 만들어도 같은 이름표
  const again = new SensitivePolicy(SecretBox.fromEnv({ MOIDA_SECRET_KEY: key }));
  assert.equal(again.hide(text), policy.hide(text));
  assert.equal(policy.hide(kept), kept);
});
