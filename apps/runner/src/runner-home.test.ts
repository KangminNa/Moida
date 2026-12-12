import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RunnerHome } from './runner-home';

test('runner.env의 빈 칸만 채우고, 이미 정한 값은 그대로 둔다. 파일이 없으면 그대로', () => {
  const dir = mkdtempSync(join(tmpdir(), 'moida-home-'));
  try {
    assert.deepEqual(RunnerHome.adopt({ MOIDA_HOME: dir }), []);
    writeFileSync(
      join(dir, RunnerHome.FILE),
      'MOIDA_RUNNER_URL=https://blog.example\nMOIDA_RUNNER_TOKEN=moida_dt_abc\n',
    );
    const env: Record<string, string | undefined> = {
      MOIDA_HOME: dir,
      MOIDA_RUNNER_URL: 'http://localhost:4000',
    };
    assert.deepEqual(RunnerHome.adopt(env), ['MOIDA_RUNNER_TOKEN']);
    assert.equal(env.MOIDA_RUNNER_URL, 'http://localhost:4000');
    assert.equal(env.MOIDA_RUNNER_TOKEN, 'moida_dt_abc');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
