import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { OwnCodex } from '../own-codex';
import type { FoundCli } from '../runner-cli';
import { CodexLogin, type CodexPrompt } from './codex-login';
import { CodexSetup, type CodexSetupNeeds, type CodexSetupView } from './codex-setup';

// 처음 준비의 Codex: 설치 → 로그인 → 확인. 테스트용 CLI가 codex 0.180의 화면을 그대로 낸다

const URL_ = 'https://auth.openai.com/oauth/authorize?response_type=code&state=x';
const auth = (refresh: string) => JSON.stringify({ tokens: { refresh_token: refresh } });

/** codex 대신 도는 스크립트. login · device · ask는 그 명령에서 할 일 */
function fake(does: { login?: string; device?: string; ask?: string }): FoundCli {
  const dir = mkdtempSync(join(tmpdir(), 'codex-setup-'));
  const file = join(dir, 'codex.cjs');
  writeFileSync(
    file,
    `const fs = require('fs'), path = require('path');
    const home = process.env.CODEX_HOME, args = process.argv.slice(2);
    const save = (r) => fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens: { refresh_token: r } }));
    fs.appendFileSync(${JSON.stringify(join(dir, 'homes'))}, home + '\\n');
    if (process.env.OPENAI_API_KEY) process.exit(9);
    if (args[0] === 'exec') { ${does.ask ?? "save('r2')"} }
    else if (args[1] === '--device-auth') { ${does.device ?? 'process.exit(1)'} }
    else { ${does.login ?? 'process.exit(1)'} }`,
  );
  chmodSync(file, 0o700);
  return { file, bin: process.execPath, args: (a) => [file, ...a], pathFor: (p) => p ?? '' };
}
const SHOWN = `console.error('Starting local login server on http://localhost:1455.\\nIf your browser did not open, navigate to this URL to authenticate:\\n\\n${URL_}\\n');`;
const DEVICE = `console.log('1. Open this link\\n   \\x1b[94mhttps://auth.openai.com/codex/device\\x1b[0m\\n2. Enter this one-time code \\x1b[90m(expires in 15 minutes)\\x1b[0m\\n   \\x1b[94mABCD-12345\\x1b[0m\\n');`;

async function login(cli: FoundCli, limitMs = 20_000, stop = new AbortController().signal) {
  const prompts: CodexPrompt[] = [];
  let checks = 0;
  const end = await new CodexLogin(limitMs).run(
    cli,
    (p) => prompts.push(p),
    () => {
      checks += 1;
    },
    stop,
  );
  const homes = readFileSync(join(cli.file, '..', 'homes'), 'utf8')
    .trim()
    .split('\n');
  assert.ok(
    homes.every((h) => !existsSync(h)),
    '임시 폴더는 남지 않는다',
  );
  return { end, prompts, checks };
}

test('브라우저로 로그인하고, 답하는지 본 뒤의 로그인을 준다', async () => {
  process.env.OPENAI_API_KEY = 'sk-other';
  try {
    const { end, prompts, checks } = await login(fake({ login: `${SHOWN} save('r1')` }));
    assert.deepEqual(prompts, [{ url: URL_, code: null }]);
    assert.deepEqual(end, { auth: auth('r2'), answered: true, error: null }, '확인하며 바뀐 것');
    assert.equal(checks, 1);
  } finally {
    delete process.env.OPENAI_API_KEY;
  }
});

test('답하지 못해도 로그인은 남긴다', async () => {
  const cli = fake({ login: `${SHOWN} save('r1')`, ask: 'process.exit(1)' });
  assert.deepEqual((await login(cli)).end, { auth: auth('r1'), answered: false, error: null });
});

test('주소를 내지 못하고 끝나면 코드로 로그인한다', async () => {
  const { end, prompts } = await login(fake({ device: `${DEVICE} save('r1')` }));
  assert.deepEqual(prompts, [{ url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' }]);
  assert.equal(end.auth, auth('r2'));
});

test('마치지 못했거나 늦었거나 멈췄으면 로그인이 없다', async () => {
  const refused = await login(fake({ login: `${SHOWN} process.exitCode = 1` }));
  assert.match(refused.end.error ?? '', /마치지 못했어요/);
  assert.equal(refused.prompts.length, 1, '거절한 사람에게 코드로 다시 묻지 않는다');
  const wait = `${SHOWN} setInterval(() => {}, 1000)`;
  assert.match((await login(fake({ login: wait }), 1500)).end.error ?? '', /5분/);
  const stopped = await login(fake({ login: wait }), 20_000, AbortSignal.timeout(1500));
  assert.deepEqual(stopped.end, { auth: null, answered: false, error: null });
});

function make(over: Partial<CodexSetupNeeds> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'codex-own-'));
  const own = new OwnCodex(join(dir, 'moida', 'hub-codex.json'));
  const views: CodexSetupView[] = [];
  let installed = 0;
  const setup = new CodexSetup({
    own: {
      useCodex: (a) => own.set(a),
      get codexOn() {
        return own.on;
      },
    },
    show: (v) => views.push(v),
    installed: () => {
      installed += 1;
    },
    find: () => fake({}),
    ...over,
  });
  const last = () => views.at(-1) as CodexSetupView;
  return { setup, own, views, last, dir, installed: () => installed };
}

test('단추 하나로 설치 · 로그인 · 확인까지. 화면에는 로그인이 가지 않고 지우면 파일도 없다', async () => {
  let there = false;
  const t = make({
    find: () => (there ? fake({}) : null),
    install: async () => {
      there = true;
      return null;
    },
    login: {
      run: async (_cli, onPrompt, onCheck) => {
        onPrompt({ url: URL_, code: null });
        onCheck();
        return { auth: auth('secret-r'), answered: true, error: null };
      },
    },
  });
  await t.setup.open();
  assert.equal(t.last().cli, 'missing');
  await t.setup.step({ do: 'login', tool: 'codex' });
  assert.ok(t.views.some((v) => v.cli === 'installing'));
  assert.ok(t.views.some((v) => v.signin?.url === URL_));
  assert.ok(t.views.some((v) => v.check === 'running' && !v.on));
  assert.deepEqual([t.last().on, t.last().signin, t.last().check], [true, null, 'ok']);
  assert.equal(t.installed(), 1);
  assert.ok(!JSON.stringify(t.views).includes('secret-r'));
  assert.match(String(t.own.env().MOIDA_CODEX_AUTH_FILE), /hub-codex\.json$/);
  await t.setup.step({ do: 'forget', tool: 'codex' });
  assert.deepEqual([t.last().on, t.last().check, t.own.env()], [false, null, {}]);
  assert.deepEqual(readdirSync(join(t.dir, 'moida')), []);
});

test('로그인하는 중에 로그아웃하면 늦게 온 로그인을 저장하지 않는다', async () => {
  const t = make({
    login: {
      run: (_cli, _prompt, _check, stop) =>
        new Promise((r) => {
          stop.addEventListener('abort', () =>
            r({ auth: auth('late'), answered: true, error: null }),
          );
        }),
    },
  });
  const going = t.setup.step({ do: 'login', tool: 'codex' });
  await t.setup.step({ do: 'login', tool: 'codex' });
  t.setup.forget();
  await going;
  assert.deepEqual([t.own.on, t.last().signin, t.last().error], [false, null, null]);
});

test('설치하지 못했거나 API 키로 로그인했으면 까닭을 보인다', async () => {
  const failed = make({ find: () => null, install: async () => '인터넷' });
  await failed.setup.step({ do: 'login', tool: 'codex' });
  assert.deepEqual([failed.last().installError, failed.last().on], ['인터넷', false]);
  const key = make({
    login: {
      run: async () => ({ auth: '{"OPENAI_API_KEY":"k"}', answered: true, error: null }),
    },
  });
  await key.setup.step({ do: 'login', tool: 'codex' });
  assert.match(key.last().error ?? '', /ChatGPT/);
});
