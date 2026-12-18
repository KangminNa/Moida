import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { type PushCaller, PushedFiles, type PushReply, SessionFiles } from '@moida/transcript';
import { HubMcp } from './hub-mcp';
import { SessionImport, type SessionsView } from './session-import';

// 세션 가져오기 (T6): 가짜 홈의 세션 파일을 세고, 누르면 가짜 서버(session_push 흉내)로 보낸다.
// 자리 · 정리본 규칙은 서버 시험, 이어 보내기의 자세한 경우는 CLI 시험(session-push.test.ts)이 본다

let home: string;
const CODEX_ID = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

/** 파일 키마다 받은 바이트. fail이면 망이 끊긴 것처럼 */
class FakeServer implements PushCaller {
  readonly got = new Map<string, number>();
  fail = false;
  async call(_tool: string, args: Record<string, unknown>): Promise<PushReply> {
    if (this.fail) throw new Error('끊김');
    const key = String(args.file_key);
    const at = (this.got.get(key) ?? 0) + Buffer.from(String(args.data), 'base64').length;
    this.got.set(key, at);
    return { value: { toByte: at } };
  }
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'hub-sessions-'));
  write(join(home, '.claude/projects/-home-me-app/a.jsonl'), '{"type":"user"}\n');
  write(join(home, '.claude/projects/-home-me-app/a/subagents/s.jsonl'), '{"type":"user"}\n');
  write(
    join(home, `.codex/sessions/2026/12/18/rollout-2026-12-18T09-30-00-${CODEX_ID}.jsonl`),
    '{}\n',
  );
  write(
    join(home, '.codex/session_index.jsonl'),
    `${JSON.stringify({ id: CODEX_ID, thread_name: '허브 고치기' })}\n`,
  );
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function make(server: FakeServer, views: SessionsView[] = []) {
  const pushed = new PushedFiles(home, 'hub-sessions-test.json');
  return new SessionImport(
    new SessionFiles({}, home),
    () => pushed,
    server,
    (v) => views.push(v),
  );
}

test('세기: 도구마다 파일 수 · 보낼 것, 최근 목록은 하위 에이전트 빼고 제목 · 폴더 이름으로', () => {
  const view = make(new FakeServer()).scan();
  const claude = view.tools.find((t) => t.tool === 'claude_code');
  assert.equal(claude?.files, 2);
  assert.equal(claude?.due, 2);
  assert.equal(view.tools.find((t) => t.tool === 'codex')?.files, 1);
  assert.deepEqual(view.recent.map((r) => r.name).sort(), ['app', '허브 고치기']);
  assert.ok(view.recent.every((r) => !r.sent));
  assert.equal(view.busy, null);
});

test('가져오기: 모두 보내고 기억한다, 다시 누르면 보낼 것이 없다', async () => {
  const server = new FakeServer();
  const views: SessionsView[] = [];
  const sessions = make(server, views);
  const tally = await sessions.run();
  assert.deepEqual(
    { sent: tally?.sent, failed: tally?.failed, stopped: tally?.stopped },
    {
      sent: 3,
      failed: 0,
      stopped: null,
    },
  );
  assert.equal(server.got.size, 3);
  assert.ok(
    views.some((v) => v.busy?.total === 3),
    '도는 동안 몇 개 중 몇 개',
  );
  const after = sessions.view();
  assert.ok(after.tools.every((t) => t.due === 0));
  assert.ok(after.recent.every((r) => r.sent));
  const again = await sessions.run();
  assert.equal(again?.sent, 0);
  assert.equal(again?.same, 3);
});

test('망이 끊기면 멈추고 까닭을 남긴다, 로그인 전이면 하지 않는다', async () => {
  const server = new FakeServer();
  server.fail = true;
  const tally = await make(server).run();
  assert.equal(tally?.sent, 0);
  assert.equal(tally?.stopped, '끊김');
  const none = new SessionImport(
    new SessionFiles({}, home),
    () => null,
    server,
    () => {},
  );
  assert.equal(await none.run(), null);
});

test('MCP 답 읽기: 값 · 거절 · SSE', () => {
  assert.deepEqual(HubMcp.reply('{"result":{"structuredContent":{"toByte":3}}}'), {
    value: { toByte: 3 },
  });
  const refused = HubMcp.reply(
    JSON.stringify({
      result: { isError: true, content: [{ text: '{"code":"conflict","message":"틈"}' }] },
    }),
  );
  assert.deepEqual(refused, { refused: { code: 'conflict', message: '틈' } });
  assert.deepEqual(HubMcp.reply('event: message\ndata: {"result":{"structuredContent":{}}}\n'), {
    value: {},
  });
});
