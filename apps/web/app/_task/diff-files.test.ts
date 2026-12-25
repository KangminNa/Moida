import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffFiles } from './diff-files.ts';

const show = (diff: string) => diffFiles(diff).map((f) => [f.path, ...f.lines]);

test('파일마다 나누고 머리 줄은 뺀다', () => {
  assert.deepEqual(
    show(
      [
        'diff --git a/a.ts b/a.ts',
        'index 1111111..2222222 100644',
        '--- a/a.ts',
        '+++ b/a.ts',
        '@@ -1,2 +1,2 @@',
        ' 같은 줄',
        '-지운 줄',
        '+더한 줄',
        'diff --git a/b.ts b/b.ts',
        'new file mode 100644',
        'index 0000000..3333333',
        '--- /dev/null',
        '+++ b/b.ts',
        '@@ -0,0 +1 @@',
        '+새 파일',
      ].join('\n'),
    ),
    [
      ['a.ts', '@@ -1,2 +1,2 @@', ' 같은 줄', '-지운 줄', '+더한 줄'],
      ['b.ts', '@@ -0,0 +1 @@', '+새 파일'],
    ],
  );
});

test('덩어리 안의 줄은 머리 줄처럼 생겨도 남긴다 (지운 SQL 주석 · 더한 "++")', () => {
  assert.deepEqual(
    show(
      [
        'diff --git a/x.sql b/x.sql',
        '--- a/x.sql',
        '+++ b/x.sql',
        '@@ -1,3 +1,3 @@',
        '--- 이 표를 지우지 않는다',
        '-DROP TABLE a;',
        '+++ i;',
        '+-- 새 주석',
        '@@ -9 +9 @@',
        '--- 둘째 덩어리의 주석',
        '\\ No newline at end of file',
      ].join('\n'),
    )[0]?.slice(1),
    [
      '@@ -1,3 +1,3 @@',
      '--- 이 표를 지우지 않는다',
      '-DROP TABLE a;',
      '+++ i;',
      '+-- 새 주석',
      '@@ -9 +9 @@',
      '--- 둘째 덩어리의 주석',
      '\\ No newline at end of file',
    ],
  );
});

test('git이 따옴표로 적은 한글 이름도 파일 하나다 (앞 파일에 섞이지 않는다)', () => {
  const files = show(
    [
      'diff --git "a/docs/\\352\\270\\260\\355\\232\\215\\354\\204\\234.md" "b/docs/\\352\\270\\260\\355\\232\\215\\354\\204\\234.md"',
      '@@ -1 +1 @@',
      '+하나',
      'diff --git a/old.md "b/\\"\\354\\203\\210\\" name.md"',
      'similarity index 100%',
      'rename from old.md',
      'rename to "\\"\\354\\203\\210\\" name.md"',
    ].join('\n'),
  );
  assert.deepEqual(files, [['docs/기획서.md', '@@ -1 +1 @@', '+하나'], ['"새" name.md']]);
});

test('이름에 " b/"가 있어도, 이름을 바꿔도 뒤 이름을 쓴다. 권한 · 이진 파일 줄은 남긴다', () => {
  assert.deepEqual(
    show(
      [
        'diff --git a/a b/c.txt b/a b/c.txt',
        'old mode 100644',
        'new mode 100755',
        'diff --git a/old.png b/new.png',
        'similarity index 90%',
        'rename from old.png',
        'rename to new.png',
        'index 1111111..2222222 100644',
        'Binary files a/old.png and b/new.png differ',
      ].join('\n'),
    ),
    [
      ['a b/c.txt', 'old mode 100644', 'new mode 100755'],
      ['new.png', 'Binary files a/old.png and b/new.png differ'],
    ],
  );
});
