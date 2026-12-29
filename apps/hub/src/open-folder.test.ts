import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folderCommand } from './open-folder';

test('macOS는 폴더를 열지 않고 찾아만 준다 (.app은 열면 실행된다)', () => {
  assert.deepEqual(folderCommand('darwin', '/a/b.app'), ['/usr/bin/open', ['-R', '/a/b.app']]);
  assert.deepEqual(folderCommand('win32', 'C:/src/app'), ['explorer.exe', ['C:\\src\\app']]);
});
