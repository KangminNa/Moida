import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { AiLogins } from './ai-login';
import type { AiTool } from './ai-tool';
import { CredentialWriteBack } from './credential-write-back';
import { Job } from './job';
import type { JobWorkspace } from './job-workspace';
import { Json } from './json';
import type { MoidaServer } from './moida-server';
import { type Redactor, RunLog } from './redactor';
import { RunnerConfig } from './runner-config';

// 이 컴퓨터의 Codex 로그인 (2026-12-26): 일마다 파일에서 읽고, 쓰는 동안 바뀐 로그인은 그 파일에 되돌려 쓴다

const auth = (refresh: string, account = 'mine') =>
  JSON.stringify({ tokens: { refresh_token: refresh, account_id: account } });
const codexJob = Job.from(
  Json.of({
    task: { id: 'task-1', kind: 'general', title: '일', payload: {} },
    instruction: '해 주세요',
    agent: { name: 'Moda', role: '', tool: 'codex' },
    run_token: 'run-token',
  }),
);
const server = {
  aiLogin: () => assert.fail('이 컴퓨터의 로그인을 서버에 묻지 않는다'),
  aiLoginRefresh: () => assert.fail('이 컴퓨터의 로그인을 서버로 보내지 않는다'),
} as unknown as MoidaServer;
const log = new RunLog({ clean: (t: string) => t } as unknown as Redactor);

let dir: string;
let file: string;
let logins: AiLogins;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'own-login-'));
  file = join(dir, 'hub-codex.json');
  const env = { MOIDA_RUNNER_URL: 'http://localhost', MOIDA_RUNNER_TOKEN: 't' };
  logins = AiLogins.of(
    server,
    RunnerConfig.fromEnv({ ...env, MOIDA_CODEX_AUTH_FILE: file }).withToken('u'),
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 일 하나를 하는 동안 CLI가 auth.json을 changed로 바꿨다 */
async function run(changed: string[], between = () => {}): Promise<void> {
  const login = await logins.forJob(codexJob);
  const back = new CredentialWriteBack(server, 'task-1', log, login);
  between();
  for (const now of changed)
    await back.write(
      { id: 'codex', changedCredential: async () => now } as unknown as AiTool,
      {} as JobWorkspace,
      (send) => send(),
    );
}

describe('이 컴퓨터의 로그인 파일', () => {
  test('다음 일은 앞 일이 바꾼 로그인으로 한다. 나만 읽는 파일로 남는다', async () => {
    writeFileSync(file, auth('r1'), { mode: 0o600 });
    await run([auth('r2'), auth('r3')]);
    assert.equal(readFileSync(file, 'utf8'), auth('r3'));
    assert.equal((await logins.forJob(codexJob)).token, auth('r3'));
    assert.deepEqual(readdirSync(dir), ['hub-codex.json']);
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  });

  test('일하는 사이 사람이 다시 로그인하거나 로그아웃했으면 그것이 이긴다', async () => {
    writeFileSync(file, auth('r1'));
    await run([auth('r2')], () => writeFileSync(file, auth('new')));
    assert.equal(readFileSync(file, 'utf8'), auth('new'));
    await run([auth('r2')], () => rmSync(file));
    assert.deepEqual(readdirSync(dir), []);
    const none = await logins.forJob(codexJob);
    assert.equal(none.token, null);
    assert.match(none.problem, /다시 로그인/);
  });

  test('다른 계정이거나 읽을 수 없는 것은 저장하지 않는다', async () => {
    writeFileSync(file, auth('r1'));
    for (const bad of [auth('r2', 'other'), '{}', '깨짐']) await run([bad]);
    assert.equal(readFileSync(file, 'utf8'), auth('r1'));
  });
});
