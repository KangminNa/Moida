import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isCheckConfig } from './check-config';

test('검사가 무엇을 돌릴지 정하는 파일만 고른다', () => {
  for (const path of [
    '.github/workflows/ci.yml',
    '.gitlab-ci.yml',
    'Jenkinsfile',
    'package.json',
    'apps/web/package.json',
    'Makefile',
    'vitest.config.ts',
    'packages/a/jest.config.js',
    'jest.setup.ts',
    'playwright.config.ts',
    'tsconfig.json',
    'apps/web/tsconfig.build.json',
    'eslint.config.mjs',
    '.eslintrc.json',
    'biome.json',
    'pyproject.toml',
    'tests/conftest.py',
    'pytest.ini',
    '.husky/pre-commit',
    '.moida/hooks.json',
  ])
    assert.equal(isCheckConfig(path), true, path);
  for (const path of [
    'src/index.ts',
    'src/eslint/rule.ts',
    'src/package.ts',
    'docs/github.md',
    'config/app.json',
    'pnpm-lock.yaml',
    'src/makefile-parser.ts',
  ])
    assert.equal(isCheckConfig(path), false, path);
});

test('러너의 목록과 같다', () => {
  const body = (path: string) => {
    const text = readFileSync(path, 'utf8');
    return text.slice(text.indexOf('const CONFIG'));
  };
  assert.equal(
    body(join(__dirname, 'check-config.ts')),
    body(join(__dirname, '../../../runner/src/check-config.ts')),
  );
});
