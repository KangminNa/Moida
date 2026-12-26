import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fenceBlocked } from './fence-blocked';
import { macRules } from './fence-mac';

test('막힌 호스트 · 경로를 출력에서 찾는다', () => {
  const all = (text: string) => fenceBlocked(text).map((b) => `${b.kind} ${b.what}`);
  assert.deepEqual(all('npm error getaddrinfo EAI_AGAIN registry.npmjs.org'), [
    'host registry.npmjs.org',
  ]);
  assert.deepEqual(all('curl: (6) Could not resolve host: api.test'), ['host api.test']);
  assert.deepEqual(all("Error: EROFS: read-only file system, open '/home/a/.cache/x'"), [
    'path /home/a/.cache/x',
  ]);
  assert.deepEqual(all('touch: /home/a/x: Read-only file system'), ['path /home/a/x']);
  assert.deepEqual(all("PermissionError: [Errno 13] Permission denied: '/etc/x'"), ['path /etc/x']);
  // 막은 것이 아닌 실패
  assert.deepEqual(all('AssertionError: expected 1 to equal 2 at /home/a/x.test.ts:3'), []);
});

test('macOS: 규칙을 sandbox-exec의 따옴표 안에 덧붙이고, 모양이 다르면 던진다', () => {
  const line =
    "env X=1 /usr/bin/sandbox-exec -p '(version 1)\n(deny default)' /bin/bash -c 'echo hi'";
  const got = macRules(['/bin/bash', '-c', line]).at(-1) ?? '';
  assert.match(got, /\(deny default\)\n\(deny mach-lookup[^']+\n' \/bin\/bash -c 'echo hi'$/);
  assert.throws(() => macRules(['/bin/bash', '-c', 'echo hi']));
});
