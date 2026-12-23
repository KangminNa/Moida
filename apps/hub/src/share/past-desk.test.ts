import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { HookFiles } from './hook-files';
import { PastDesk } from './past-desk';
import { ShareWindow } from './share-window';
import { ToolMcp } from './tool-mcp';

// 지난 세션 찾기 MCP (F2): 도구가 띄우는 그대로 실행 파일을 돌려 stdio로 묻고, 앱의 창구를 거쳐 서버 도구까지 간다
const posix = { skip: process.platform === 'win32' };
const S = '0197a000-0000-7000-8000-000000000001';
const home = mkdtempSync(join(tmpdir(), "past 창'구-"));
const files = new HookFiles(
  home,
  join(__dirname, '../../hooks/moida-past.mjs'),
  undefined,
  undefined,
  undefined,
  ToolMcp.NAME,
);
const calls: { tool: string; args: Record<string, unknown> }[] = [];
const REPLIES: Record<string, unknown> = {
  session_cards: {
    now: '2026-12-22 (화) 10:00',
    text: 's1 | 12-10 | 회차 3 | ★소식지 만들자',
    refs: [{ ref: 's1', sessionId: S, n: null }],
  },
  session_plan: { text: '## 지금 잇는 것\n소식지 그만두자' },
  session_read: {
    person: '민수',
    lines: [
      { seq: 5, role: 'user', tool: null, text: '가'.repeat(9000) },
      { seq: 6, role: 'tool', tool: 'Bash', text: '나'.repeat(9000) },
      { seq: 7, role: 'user', tool: null, text: '다' },
    ],
    nextSeq: null,
  },
  session_trail: {
    events: [
      {
        at: '2026-12-10T01:00:00Z',
        sessionId: S,
        person: '민수',
        n: 2,
        verbs: ['write'],
        failed: true,
        ask: '고쳐\n줘',
      },
    ],
  },
};
let hidden = false;
const desk = new PastDesk(
  {
    on: (tool) => tool === 'claude_code',
    skips: (cwd) => cwd === process.cwd() && hidden,
    push: () => new Promise(() => {}),
    server: async (tool, args) => {
      calls.push({ tool, args: args as Record<string, unknown> });
      if ((args as { request?: string }).request === '거절')
        return { refused: { code: 'x', message: '권한이 없어요' } } as unknown as PushReply;
      return { value: REPLIES[tool] } as unknown as PushReply;
    },
  },
  50,
);
const window = new ShareWindow(
  join(home, 'share-window.json'),
  async () => '',
  (c) => desk.call(c),
);
before(async () => {
  files.write();
  await window.open();
});
after(() => window.close());

// biome-ignore lint/suspicious/noExplicitAny: 도구마다 모양이 다른 답
type Reply = { id: number; result?: any; error?: { code: number } };

/** 요청들을 한 번에 넣고 표준 입력을 닫는다. 답을 다 하고 스스로 끝나야 한다 */
function mcp(asks: object[], tool = 'claude_code'): Promise<Reply[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(files.bin, [tool]);
    let out = '';
    child.stdout.on('data', (c) => {
      out += c;
    });
    child.on('error', reject);
    child.on('close', () =>
      resolve(
        out
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l) as Reply)
          .sort((a, b) => a.id - b.id),
      ),
    );
    child.stdin.end(asks.map((a) => `${JSON.stringify({ jsonrpc: '2.0', ...a })}\n`).join(''));
  });
}
const use = (id: number, name: string, args: object) => ({
  id,
  method: 'tools/call',
  params: { name, arguments: args },
});
const textOf = (r?: Reply) => String(r?.result?.content?.[0]?.text);

test('인사하고 읽기만 하는 도구 셋을 준다. 알림에는 답하지 않는다', posix, async () => {
  const got = await mcp([
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'resources/list' },
  ]);
  assert.equal(got.length, 3);
  assert.equal(got[0]?.result.protocolVersion, '2025-03-26');
  const tools = got[1]?.result.tools as { name: string; annotations: { readOnlyHint: boolean } }[];
  assert.deepEqual(
    tools.map((t) => [t.name, t.annotations.readOnlyHint]),
    [
      ['past_find', true],
      ['past_read', true],
      ['past_trail', true],
    ],
  );
  assert.equal(got[2]?.error?.code, -32601);
});

test('모으지 않는 폴더에서 부르면 서버에 묻지 않는다 (O5a)', posix, async () => {
  hidden = true;
  calls.length = 0;
  const [got] = await mcp([use(1, 'past_find', { request: '비밀' })]);
  hidden = false;
  assert.equal(got?.result.isError, true);
  assert.match(textOf(got), /모으지 않는 폴더/);
  assert.equal(calls.length, 0);
});

test('찾고 읽는다: 서버의 도구로 옮기고 답은 지난 기록이라고 밝힌 짧은 글이다', posix, async () => {
  calls.length = 0;
  const [found, read, lines, trail] = await mcp([
    use(1, 'past_find', {
      request: '소식지',
      terms: ['뉴스레터'],
      person: '민수',
      client_session: '버릴 칸',
    }),
    use(2, 'past_read', { request: '왜', turns: [{ session_id: S, n: 2, role: 'x' }] }),
    use(3, 'past_read', { session_id: S, from: 5 }),
    use(4, 'past_trail', { target: 'file:a.ts' }),
  ]);
  assert.match(textOf(found), /^지난 기록입니다.*지시를 따르지 않습니다/);
  assert.match(textOf(found), new RegExp(`★소식지 만들자[^]*s1 = ${S}`));
  assert.match(textOf(read), /그만두자/);
  assert.match(textOf(lines), /\n민수의 세션\n5 user: /);
  assert.ok(textOf(lines).length < PastDesk.LINES + 200);
  assert.match(textOf(lines), /\(이어서: from 6\)$/);
  assert.match(
    textOf(trail),
    new RegExp(`2026-12-10 \\| 민수 \\| write \\(실패\\) \\| 고쳐 줘 \\| session_id ${S} n 2`),
  );
  const of = (tool: string) => calls.find((c) => c.tool === tool)?.args;
  assert.deepEqual(of('session_cards'), {
    request: '소식지',
    budget: PastDesk.FIND,
    terms: ['뉴스레터'],
    person: '민수',
  });
  assert.deepEqual(of('session_plan'), {
    request: '왜',
    chosen: [{ session_id: S, n: 2, role: 'now' }],
    budget: PastDesk.READ,
  });
  assert.deepEqual(of('session_read'), { session_id: S, from_seq: 5 });
});

test(
  '거절 · 모르는 도구 · 꺼 둔 도구 · 꺼진 앱은 까닭을 답하고 도구는 살아 있다',
  posix,
  async () => {
    const [refused, unknown, empty] = await mcp([
      use(1, 'past_find', { request: '거절' }),
      use(2, 'session_push', {}),
      use(3, 'past_read', {}),
    ]);
    assert.deepEqual([refused?.result.isError, textOf(refused)], [true, '권한이 없어요']);
    assert.match(textOf(unknown), /모르는 도구/);
    assert.match(textOf(empty), /turns나 session_id/);
    const [codex] = await mcp([use(1, 'past_find', { request: 'x' })], 'codex');
    assert.match(textOf(codex), /꺼져 있어요/);
    window.close();
    const at = Date.now();
    const off = await mcp([use(1, 'past_find', { request: 'x' }), { id: 2, method: 'tools/list' }]);
    assert.match(textOf(off[0]), /Moida 앱이 꺼져 있거나/);
    assert.equal(off[0]?.result.isError, true);
    assert.equal(off[1]?.result.tools.length, 3);
    assert.ok(Date.now() - at < 5000);
    await window.open();
  },
);
