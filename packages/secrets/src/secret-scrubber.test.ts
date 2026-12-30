import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { SecretScrubber } from './index';

const scrubber = new SecretScrubber('test-key');
const MARK = /\[비밀 [0-9a-f]{4}\]/g;

/** 가짜 값. 저장소에 진짜처럼 생긴 토큰을 적어 두지 않으려고 돌 때마다 만든다 */
function fake(length: number, letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789') {
  const body = Array.from(randomBytes(length), (b) => letters[b % letters.length]).join('');
  return `${body.slice(0, -3)}k7Q`;
}
const digits = (n: number) => fake(n + 3, '123456789').slice(0, n);
const hex = (n: number) => randomBytes(n).toString('hex').slice(0, n);

test('토큰 · 키 · 비밀번호의 값만 가리고 이름은 남긴다', () => {
  const cases: readonly (readonly [string, string, string])[] = [
    ['DB_PASSWORD=', fake(20), ''],
    ['DB_PASSWORD=', 'correcthorse', ''],
    ['DB_PASSWORD=', 'hunter22', ''],
    ['export JWT_SECRET="', fake(40), '"'],
    ['AWS_SECRET_ACCESS_KEY=', fake(40), ''],
    ['  "dbPassword": "', 'hunter22', '"'],
    ['jwt_secret: ', fake(24), ''],
    ['Authorization: Bearer ', fake(40), ''],
    ['postgres://app:', fake(16), '@db.local:5432/app'],
    ['redis://:', 'hunter22', '@cache:6379'],
    ['curl -u admin:', 'hunter22', ' https://example.com'],
    ['비밀번호는 ', 'hunter22', '야'],
    ['password is ', 'hunter22', '.'],
    // 자리 표시나 코드처럼 시작해도 값이다
    ['DB_PASSWORD=', '$ecretPass99', ''],
    ['DB_PASSWORD=', '-hunter22x', ''],
    ['DB_PASSWORD=', 'pa(ss)w0rd1', ''],
    ['password: ', '{hunter}22x!', ''],
    ['machine git.local login me password ', 'hunter22', ''],
    ['Cookie: ', `sid=${fake(24)}; theme=dark`, ''],
    ['Set-Cookie: ', `sid=${fake(24)}; Path=/`, ''],
    ['', `sk_live_${fake(24)}`, ''],
    ['', `ghp_${fake(36)}`, ''],
    ['', `xoxb-${digits(12)}-${digits(12)}-${fake(24)}`, ''],
    ['', `glpat-${fake(20)}`, ''],
    ['', `SG.${fake(22)}.${fake(43)}`, ''],
    ['', `AIza${fake(35)}`, ''],
    ['', `SK${hex(32)}`, ''],
    ['', `sk-ant-api03-${fake(40)}`, ''],
    ['', `moida_run_${fake(32)}`, ''],
  ];
  for (const [before, value, after] of cases) {
    const text = `앞 줄\n${before}${value}${after}\n뒤 줄`;
    const out = scrubber.scrub(text);
    assert.ok(!out.includes(value.replace(/\.$/, '')), `${before} 값이 남았다`);
    assert.ok(out.startsWith(`앞 줄\n${before}[비밀 `), `${before} 앞이 바뀌었다`);
    assert.ok(out.endsWith('\n뒤 줄'), `${before} 뒤가 바뀌었다`);
  }
});

test('개인 키는 덩어리째 가리고, 끝이 잘렸어도 가린다', () => {
  const body = `-----BEGIN RSA PRIVATE KEY-----\n${fake(64)}\n${fake(64)}\n`;
  assert.match(scrubber.scrub(`${body}-----END RSA PRIVATE KEY-----\n끝`), /^\[비밀 \w{4}\]\n끝$/);
  assert.match(scrubber.scrub(body), /^\[비밀 \w{4}\]$/);
});

test('같은 값은 같은 이름표, 다른 열쇠면 다른 이름표', () => {
  const value = fake(24);
  const text = `A_TOKEN=${value}\n이 값 ${value} 을 다시 씀\nB_TOKEN=${fake(24)}`;
  const marks = scrubber.scrub(text).match(MARK) ?? [];
  assert.equal(marks.length, 3);
  assert.equal(marks[0], marks[1]);
  assert.notEqual(new SecretScrubber('other').scrub(text), scrubber.scrub(text));
});

test('두 번 가려도 같고, 이름표가 든 글을 알아본다', () => {
  const once = scrubber.scrub(`DB_PASSWORD=${fake(20)}\npostgres://a:${fake(12)}@h/db`);
  assert.equal(scrubber.scrub(once), once);
  assert.equal(SecretScrubber.marked(once), true);
  assert.equal(SecretScrubber.marked('비밀번호를 바꿔 주세요'), false);
});

test('코드 · 자리 표시 · 보통 글은 그대로 둔다', () => {
  for (const text of [
    'const password: string = input.value;',
    'const token = await this.tokens.issue(user2);',
    'token: process.env.API_TOKEN,',
    'DB_PASSWORD=$DB_PASSWORD_2',
    'DB_PASSWORD=<비밀번호2>',
    'DB_PASSWORD={{ db_password2 }}',
    'password: config.db2.password,',
    'Cookie: 로그인 쿠키를 넣는다',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: 셸의 변수 자리다
    'url: postgres://${DB_USER:-cairn}:${DB_PASSWORD:-cairn2}@db/x',
    'MAX_TOKEN=4000000',
    'private readonly credentials: CredentialWriteBack;',
    '비밀번호를 잊었을 때는 설정에서 다시 정해요',
    'commit 3f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39',
    '019b2f6e-1c2d-7abc-8def-0123456789ab',
  ])
    assert.equal(scrubber.scrub(text), text);
});

test('아는 값은 모양을 보지 않고 가린다. 짧은 값은 건너뛴다', () => {
  const known = new SecretScrubber('k', ['plain-words-here', 'abc']);
  assert.match(known.scrub('값 plain-words-here abc'), /^값 \[비밀 \w{4}\] abc$/);
});

test('되풀이되는 긴 글에도 오래 걸리지 않는다', () => {
  for (const piece of ['curl -u a ', 'secret_', 'password=', 'eyJaaaaaaaa.', 'http://a:', 'a-']) {
    const started = Date.now();
    scrubber.scrub(piece.repeat(100_000 / piece.length));
    assert.ok(Date.now() - started < 3_000, `${piece} ${Date.now() - started}ms`);
  }
});
