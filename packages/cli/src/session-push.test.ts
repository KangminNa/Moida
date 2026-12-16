import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { DeviceLogin } from './device-login';
import { SessionFiles } from './session-files';
import { SessionPushCommand } from './session-push.command';
import { Shell } from './shell';
import { CliError, Terminal } from './terminal';
import { FakeMoida } from './testing/fake-moida';

// moida session push: 가짜 홈의 세션 파일을 가짜 블로그(session_push를 흉내)로 보낸다.
// 자리 규칙 · 정리본은 서버의 API 시험(session-push.api.test.ts)이 보고, 여기서는 이어 보내기 · 기억 · 제목 · 틈 맞추기를 본다.

class FakeTerminal extends Terminal {
  readonly out: string[] = [];
  constructor() {
    super(true);
  }
  override say(line = ''): void {
    this.out.push(line);
  }
}

/** 가짜 블로그가 받은 원본: 파일 키마다 바이트 · 제목 */
class Received {
  readonly files = new Map<string, { bytes: Buffer; title: string | null }>();
  /** 옛 서버처럼 title을 모른다 */
  noTitles = false;

  constructor(moida: FakeMoida) {
    moida.refuse = (a) => {
      if (this.noTitles && 'title' in a)
        return { code: 'invalid_request', message: '모르는 칸', fields: { title: '모르는 칸' } };
      const got = this.files.get(String(a.file_key));
      const at = got?.bytes.length ?? 0;
      if (Number(a.from_byte) !== at && String(a.data) !== '')
        return { code: 'conflict', message: '틈', reason: 'session_gap', expected: at };
      return null;
    };
    moida.updates = (a) => {
      const key = String(a.file_key);
      const got = this.files.get(key) ?? { bytes: Buffer.alloc(0), title: null };
      got.bytes = Buffer.concat([got.bytes, Buffer.from(String(a.data), 'base64')]);
      if (typeof a.title === 'string') got.title = a.title;
      this.files.set(key, got);
      return { sessionId: 's', toByte: got.bytes.length, added: 0, duplicate: false };
    };
  }
}

const CODEX_ID = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const CLAUDE_KEY = 'projects/-w-app/s1.jsonl';
const CODEX_KEY = `2026/12/16/rollout-2026-12-16T10-00-00-${CODEX_ID}.jsonl`;

let home: string;
let moida: FakeMoida;
let received: Received;
const homeBefore = process.env.HOME;

const put = (path: string, text: string) => {
  const full = join(home, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  return full;
};
const credentials = () => {
  put(
    '.moida/credentials.json',
    JSON.stringify({
      news: { site: moida.origin, mcp: `${moida.origin}/mcp` },
      sessions: {
        site: moida.origin,
        mcp: `${moida.origin}/mcp`,
        token_endpoint: `${moida.origin}/oauth/token`,
        client_id: 'c',
        device: 'mac · 세션',
        access_token: 'moida_at_sessions',
        refresh_token: 'moida_rt_sessions',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
    }),
  );
  moida.allow('moida_at_sessions');
};
const run = async (opts: { tool?: string } = {}) => {
  const terminal = new FakeTerminal();
  const command = new SessionPushCommand(
    terminal,
    new DeviceLogin(terminal, new Shell()),
    new SessionFiles({}, home),
    join(home, '.moida'),
  );
  await command.run({ tool: opts.tool ?? null, since: null });
  return terminal.out;
};
const pushes = () => moida.calls.filter((c) => c.tool === 'session_push').map((c) => c.args);

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'moida-push-'));
  process.env.HOME = home; // hooks/device-access.mjs가 ~/.moida을 HOME에서 찾는다
  moida = new FakeMoida();
  await moida.start();
  received = new Received(moida);
  process.exitCode = 0;
});
afterEach(() => {
  moida.close();
  rmSync(home, { recursive: true, force: true });
  process.env.HOME = homeBefore;
  process.exitCode = 0;
});

test('처음 보내기 · 이어 보내기 · 그대로 둔 파일은 열지 않는다', async () => {
  credentials();
  const big = `${'{"type":"user","message":"가"}\n'.repeat(12_000)}`; // 256KB를 넘는다
  const claude = put(`.claude/${CLAUDE_KEY}`, big);
  put(`.codex/sessions/${CODEX_KEY}`, '{"type":"session_meta"}\n');
  put(
    '.codex/session_index.jsonl',
    `{"id":"${CODEX_ID}","thread_name":"옛 이름"}\n{"id":"${CODEX_ID}","thread_name":"배포 정리"}\n`,
  );

  const first = await run();
  assert.ok(first[0]?.startsWith('보낼 세션: Claude Code 1개'), first.join('\n'));
  assert.ok(first.includes('새로 2 · 이어 0 · 그대로 0 · 실패 0'), first.join('\n'));
  assert.deepEqual(received.files.get(CLAUDE_KEY)?.bytes.toString(), big);
  assert.equal(received.files.get(CODEX_KEY)?.title, '배포 정리');
  const claudeCalls = pushes().filter((a) => a.file_key === CLAUDE_KEY);
  assert.deepEqual(
    claudeCalls.map((a) => a.from_byte),
    [0, 256 * 1024],
  );

  appendFileSync(claude, '{"type":"user","message":"더"}\n');
  const before = pushes().length;
  const second = await run();
  assert.ok(second.includes('  이미 보낸 것 1개 (이어 보낼 것 1개)'), second.join('\n'));
  assert.ok(second.includes('새로 0 · 이어 1 · 그대로 1 · 실패 0'), second.join('\n'));
  assert.deepEqual(
    pushes()
      .slice(before)
      .map((a) => [a.file_key, a.from_byte]),
    [[CLAUDE_KEY, Buffer.byteLength(big)]],
  );
  assert.equal(
    received.files.get(CLAUDE_KEY)?.bytes.length,
    Buffer.byteLength(readFileSync(claude)),
  );

  const count = pushes().length;
  assert.deepEqual(await run(), ['보낼 세션이 없어요 (이미 보낸 것 2개)']);
  assert.equal(pushes().length, count);
});

test('Codex 제목만 바뀌면 빈 조각에 제목만, 옛 서버면 제목 없이 한 번 알린다', async () => {
  credentials();
  const body = '{"type":"session_meta"}\n';
  put(`.codex/sessions/${CODEX_KEY}`, body);
  put('.codex/session_index.jsonl', `{"id":"${CODEX_ID}","thread_name":"처음"}\n`);
  await run({ tool: 'codex' });
  appendFileSync(
    join(home, '.codex/session_index.jsonl'),
    `{"id":"${CODEX_ID}","thread_name":"바꾼 이름"}\n`,
  );
  const before = pushes().length;
  const out = await run({ tool: 'codex' });
  assert.ok(out.includes('새로 0 · 이어 1 · 그대로 0 · 실패 0'), out.join('\n'));
  const last = pushes().slice(before);
  assert.deepEqual(
    last.map((a) => [a.from_byte, a.data, a.title]),
    [[Buffer.byteLength(body), '', '바꾼 이름']],
  );
  assert.equal(received.files.get(CODEX_KEY)?.title, '바꾼 이름');

  // 옛 서버: 새 파일을 제목 없이 다시 보낸다
  received.noTitles = true;
  received.files.clear();
  rmSync(join(home, '.moida/sessions-pushed.json'));
  const old = await run({ tool: 'codex' });
  assert.equal(old.filter((l) => l.startsWith('블로그가 바깥 제목을 몰라')).length, 1);
  assert.equal(received.files.get(CODEX_KEY)?.bytes.toString(), body);
  assert.equal(received.files.get(CODEX_KEY)?.title, null);
});

test('서버가 다른 자리를 말하면 그 자리부터 다시 보낸다 (409 session_gap)', async () => {
  credentials();
  const text = '{"type":"user","message":"첫 말"}\n';
  const claude = put(`.claude/${CLAUDE_KEY}`, text);
  await run();
  // 서버가 원본을 잃었다 (다시 세운 서버): 기억은 끝까지 보냈다고 하지만 서버는 0
  received.files.clear();
  appendFileSync(claude, '{"type":"user","message":"둘째 말"}\n');
  const out = await run();
  assert.ok(out.includes('새로 0 · 이어 1 · 그대로 0 · 실패 0'), out.join('\n'));
  assert.equal(received.files.get(CLAUDE_KEY)?.bytes.toString(), readFileSync(claude, 'utf8'));
});

test('파일 하나의 거절은 세고 이어 가고, 연결한 블로그가 없으면 멈춘다', async () => {
  credentials();
  put(`.claude/${CLAUDE_KEY}`, '{"type":"user"}\n');
  put('.claude/projects/-w-app/s2.jsonl', '{"type":"user"}\n');
  const refuse = moida.refuse;
  moida.refuse = (a) =>
    a.file_key === CLAUDE_KEY
      ? { code: 'rule_violation', message: '다른 세션의 파일이에요' }
      : refuse(a);
  const out = await run();
  assert.ok(out.includes(`✗ Claude Code ${CLAUDE_KEY}: 다른 세션의 파일이에요`), out.join('\n'));
  assert.ok(out.includes('새로 1 · 이어 0 · 그대로 0 · 실패 1'), out.join('\n'));
  assert.equal(process.exitCode, 1);

  rmSync(join(home, '.moida/credentials.json'));
  await assert.rejects(
    run(),
    (e: unknown) => e instanceof CliError && /moida connect/.test(e.message),
  );
});
