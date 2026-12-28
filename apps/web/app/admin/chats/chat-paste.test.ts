import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cardOf,
  insertAt,
  isLong,
  isTextName,
  pasteName,
  readText,
  sortFiles,
} from './chat-paste.ts';

// 대화에 넣는 글의 규칙 (2026-12-28)
test('파일을 글 · 사진 · 넣지 못하는 것으로 나눈다 (형식이 비어 있는 .md도 글)', () => {
  const file = (name: string, type = '') => new File(['x'], name, { type });
  const got = sortFiles([
    file('글.md'),
    file('A.PNG', 'image/png'),
    file('표.csv', 'text/csv'),
    file('문서.pdf', 'application/pdf'),
    file('도형.svg', 'image/svg+xml'),
  ]);
  assert.deepEqual(
    got.texts.map((f) => f.name),
    ['글.md', '표.csv'],
  );
  assert.deepEqual(
    got.photos.map((f) => f.name),
    ['A.PNG', '도형.svg'],
  );
  assert.deepEqual(
    got.others.map((f) => f.name),
    ['문서.pdf'],
  );
  assert.equal(isTextName('md'), false);
});

test('UTF-8 · EUC-KR · UTF-16 글을 깨지 않고 읽는다', async () => {
  const read = (bytes: number[]) => readText(new File([new Uint8Array(bytes)], '글.md'));
  assert.deepEqual(await readText(new File(['\uFEFF# 제목\n\n본문'], '글.md')), {
    text: '# 제목\n\n본문',
  });
  assert.deepEqual(await read([0xc7, 0xd1, 0xb1, 0xdb]), { text: '한글' });
  assert.deepEqual(await read([0xff, 0xfe, 0x5c, 0xd5, 0x00, 0xae]), { text: '한글' });
});

test('글이 아니거나 비었거나 큰 파일은 까닭을 알린다', async () => {
  const why = async (body: BlobPart) => {
    const got = await readText(new File([body], 'a.md'));
    return 'problem' in got ? got.problem : null;
  };
  assert.match(String(await why(new Uint8Array([0x50, 0, 1, 2]))), /글로 읽을 수 없는/);
  assert.match(String(await why(' \n')), /빈 파일/);
  assert.match(String(await why('a'.repeat(2 * 1024 * 1024 + 1))), /2MB/);
});

test('긴 글의 파일 이름은 첫 제목으로, 넣지 못하는 글자는 뺀다', () => {
  assert.equal(pasteName('\n\n## 배포: 순서/정리\n본문'), '배포 순서 정리.md');
  assert.equal(pasteName('---\n'), '붙여 넣은 글.md');
  assert.equal(pasteName(`# ${'가'.repeat(80)}`), `${'가'.repeat(40)}.md`);
});

test('고른 자리에 글을 넣는다', () => {
  assert.equal(insertAt('앞 고른 뒤', 2, 4, '새 글'), '앞 새 글 뒤');
});

test('긴 글만 카드로, 제목은 첫 줄이나 파일 이름', () => {
  assert.equal(isLong('한 줄\n두 줄'), false);
  assert.equal(isLong('줄\n'.repeat(15)), true);
  assert.equal(isLong('가'.repeat(1500)), true);
  const text = `\n# 배포 순서\n${'본문\n'.repeat(3)}`;
  assert.deepEqual(cardOf(text, null), { title: '# 배포 순서', lines: 5, pasted: true, text });
  assert.equal(cardOf(text, '글.md').title, '글.md');
  assert.equal(cardOf(text, '글.md').pasted, false);
});
