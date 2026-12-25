import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CodeReport } from './code-report';
import type { CodeSpec } from './code-spec';

const note = (files: string[]) =>
  new CodeReport({} as CodeSpec, 'base', 'head', files, [], '').approvalNote('https://pr');

test('검사 설정이 바뀌었으면 머지 승인의 메모에 그 파일을 적는다 (2026-12-25)', () => {
  assert.match(note(['src/a.ts', 'package.json']), /검사 설정이 바뀌었어요.*package\.json/);
  assert.doesNotMatch(note(['src/a.ts', 'package.json']), /src\/a\.ts/);
  assert.doesNotMatch(note(['src/a.ts', 'README.md']), /검사 설정/);
});
