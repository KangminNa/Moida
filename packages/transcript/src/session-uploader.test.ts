import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PushedFiles } from './pushed-files';
import type { SessionFile } from './session-files';
import { type PushReply, SessionUploader } from './session-uploader';

const dir = mkdtempSync(join(tmpdir(), 'uploader-'));
const file = (key: string): SessionFile => {
  const path = join(dir, `${key}.jsonl`);
  writeFileSync(path, '{"type":"user"}\n');
  return { tool: 'claude_code', key, path, bytes: 16, mtime: new Date(1000) } as SessionFile;
};

function uploader(old: boolean, repo: string | null) {
  const calls: Record<string, unknown>[] = [];
  const mcp = {
    call: async (_: string, args: object): Promise<PushReply> => {
      calls.push(args as Record<string, unknown>);
      return old && 'repo' in args
        ? { refused: { code: 'invalid_request', message: '모르는 칸', fields: { repo: 'x' } } }
        : { value: { toByte: 16 } };
    },
  };
  const pushed = new PushedFiles(mkdtempSync(join(tmpdir(), 'pushed-')));
  return {
    calls,
    it: new SessionUploader(
      mcp,
      pushed,
      () => {},
      () => repo,
    ),
  };
}

test('아는 저장소를 함께 보내고, 모르면 싣지 않는다', async () => {
  const known = uploader(false, 'github.com/acme/app');
  assert.equal(await known.it.push(file('a'), null), 'new');
  assert.equal(known.calls[0]?.repo, 'github.com/acme/app');
  const unknown = uploader(false, null);
  await unknown.it.push(file('b'), null);
  assert.equal('repo' in (unknown.calls[0] ?? {}), false);
});

test('저장소를 모르는 옛 서버면 빼고 다시 보내고, 다음 파일부터는 싣지 않는다', async () => {
  const { it, calls } = uploader(true, 'github.com/acme/app');
  assert.equal(await it.push(file('c'), null), 'new');
  assert.equal(await it.push(file('d'), null), 'new');
  assert.deepEqual(
    calls.map((c) => 'repo' in c),
    [true, false, false],
  );
  assert.notEqual(calls[0]?.request_id, calls[1]?.request_id);
});
