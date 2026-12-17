import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HandError } from '../hands';
import { DeskProcess } from './desk-client';

// 손가락과 이야기하는 길 (H4c): 답 없는 손가락은 끝내고 다음 부름이 새로 띄운다

test('시간 안에 답이 없으면 timeout이고 그 손가락을 끝낸다 (다음 부름은 새 손가락)', {
  skip: process.platform === 'win32',
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'moida-desk-test-'));
  const log = join(dir, 'starts');
  const exe = join(dir, 'silent.sh');
  // 뜰 때마다 한 줄을 남기고 아무 답도 하지 않는 손가락
  writeFileSync(exe, `#!/bin/sh\necho started >> "${log}"\nexec sleep 30\n`);
  chmodSync(exe, 0o755);
  const desk = new DeskProcess(exe, 300);
  try {
    const first = await desk.call('tree').catch((e) => e);
    assert.ok(first instanceof HandError && first.code === 'timeout');
    const second = await desk.call('tree').catch((e) => e);
    assert.ok(second instanceof HandError && second.code === 'timeout');
    assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 2);
  } finally {
    desk.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
