import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { type PushCaller, PushedFiles, type PushReply, SessionFiles } from '@moida/transcript';
import { type AutoClock, SessionAuto } from './session-auto';
import { SessionImport } from './session-import';

// 세션 저절로 모으기 (B1): 가짜 시계 · 가짜 서버로 켜기 · 차례 · 범위 · 설정 파일을 본다.
// 보내기 자체(이어 보내기 · 제목)는 session-import 시험이 본다

let home: string;
const NOW = Date.parse('2026-12-20T12:00:00Z');

class FakeServer implements PushCaller {
  readonly got = new Set<string>();
  async call(_tool: string, args: Record<string, unknown>): Promise<PushReply> {
    this.got.add(String(args.file_key));
    return { value: { toByte: Buffer.from(String(args.data), 'base64').length } };
  }
}

/** 차례를 손으로 돌리는 시계 */
class FakeClock implements AutoClock {
  at = NOW;
  runs: (() => void)[] = [];
  now(): number {
    return this.at;
  }
  every(_ms: number, run: () => void) {
    this.runs.push(run);
    return { stop: () => (this.runs = this.runs.filter((r) => r !== run)) };
  }
}

function write(path: string, text: string, at: number): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  utimesSync(path, at / 1000, at / 1000);
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'hub-auto-'));
  write(join(home, '.claude/projects/-home-me-old/o.jsonl'), '{"type":"user"}\n', NOW - 86_400_000);
  write(
    join(home, '.codex/sessions/2026/12/20/rollout-2026-12-20T12-30-00-x.jsonl'),
    '{}\n',
    NOW + 60_000,
  );
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function make(opts: { ready?: () => boolean } = {}) {
  const server = new FakeServer();
  const clock = new FakeClock();
  const pushed = new PushedFiles(home, 'hub-sessions-test.json');
  const sessions = new SessionImport(
    new SessionFiles({}, home),
    () => pushed,
    server,
    () => {},
  );
  let drawn = 0;
  const auto = new SessionAuto(
    join(home, 'auto.json'),
    sessions,
    opts.ready ?? (() => true),
    () => drawn++,
    join(home, 'sessions-pushed.json'),
    clock,
  );
  return { auto, server, clock, drawn: () => drawn };
}

/** 아무 일도 없는지 볼 때 */
const settle = () => new Promise((r) => setTimeout(r, 20));

/** 한 차례가 끝날 때까지 (바쁜 컴퓨터에서는 20ms를 넘는다) */
async function sent(auto: SessionAuto): Promise<void> {
  const until = Date.now() + 5_000;
  while (auto.view().last === null && Date.now() < until) await settle();
}

test('처음은 꺼짐 · 묻지 않음, 붙어도 보내지 않는다', async () => {
  const { auto, server, clock } = make();
  assert.deepEqual(
    { on: auto.view().on, asked: auto.view().asked, tools: auto.view().tools },
    { on: false, asked: false, tools: ['claude_code', 'codex'] },
  );
  auto.kick();
  await settle();
  assert.equal(server.got.size, 0);
  assert.equal(clock.runs.length, 0);
});

test('지금부터 켜면 켠 뒤에 바뀐 세션만 바로 보내고 5분 차례를 건다', async () => {
  const { auto, server, clock } = make();
  auto.set(true, 'now', null);
  await sent(auto);
  assert.deepEqual(
    [...server.got].map((k) => k.includes('rollout')),
    [true],
  );
  assert.equal(clock.runs.length, 1);
  const view = auto.view();
  assert.equal(view.since, new Date(NOW).toISOString());
  assert.equal(view.nextAt, new Date(NOW + SessionAuto.EVERY_MS).toISOString());
  assert.equal(view.last?.sent, 1);
  assert.equal(view.asked, true);
  // 설정은 파일에 남아 다음에 켜도 그대로
  const saved = JSON.parse(readFileSync(join(home, 'auto.json'), 'utf8'));
  assert.equal(saved.on, true);
});

test('전부로 켜면 옛 세션도, 도구를 고르면 그 도구만', async () => {
  const all = make();
  all.auto.set(true, 'all', null);
  await sent(all.auto);
  assert.equal(all.server.got.size, 2);
  rmSync(join(home, 'auto.json'));
  rmSync(join(home, 'hub-sessions-test.json'));
  const one = make();
  one.auto.set(true, 'all', ['claude_code']);
  await sent(one.auto);
  assert.deepEqual(
    [...one.server.got].map((k) => k.split('/')[0]),
    ['projects'],
  );
});

test('붙어 있지 않으면 차례를 건너뛰고, 끄면 차례를 거둔다', async () => {
  let ready = false;
  const { auto, server, clock } = make({ ready: () => ready });
  auto.set(true, 'all', null);
  await settle();
  assert.equal(server.got.size, 0);
  assert.equal(auto.view().nextAt, null);
  ready = true;
  clock.runs[0]?.();
  await sent(auto);
  assert.equal(server.got.size, 2);
  auto.set(false, null, null);
  assert.equal(clock.runs.length, 0);
  assert.equal(auto.view().on, false);
});

test('나중에(끄기)도 물은 것으로 남고, CLI로 보낸 적이 있으면 알린다', () => {
  const { auto, drawn } = make();
  auto.set(false, null, null);
  assert.equal(auto.view().asked, true);
  assert.equal(auto.view().cliToo, false);
  writeFileSync(join(home, 'sessions-pushed.json'), '{}');
  assert.equal(auto.view().cliToo, true);
  assert.ok(drawn() > 0);
});

test('깨진 설정 파일이면 꺼짐으로 시작한다', () => {
  writeFileSync(join(home, 'auto.json'), '{on: true');
  assert.equal(make().auto.view().on, false);
});
