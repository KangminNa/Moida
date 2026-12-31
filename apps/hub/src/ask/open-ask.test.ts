import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { AppBridge } from '../app-bridge';
import { openAsk } from './open-ask';

// 앱에서 보낸 말이 갈 데로 가는가 (docs/허브.md 5d-4 · 5d-5장)

const CHAT = '0193e000-0000-7000-8000-0000000000a1';
const TASK = '0193e000-0000-7000-8000-0000000000a2';

test('메모에 붙은 코드의 "커밋해줘"는 시킨 말이 아니다. 사람이 쓴 글만 읽는다', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'moida-ask-'));
  const sent: string[] = [];
  const row = { chat_id: CHAT, state: 'working', kind: 'code', place: { dir: '/a' } };
  const call = async (tool: string, args: Record<string, unknown>): Promise<PushReply> => {
    if (tool === 'ask_agent') sent.push(String(args.message));
    if (tool === 'ask_agent') return { value: { id: CHAT } };
    if (Number(args.wait_seconds) > 0) return new Promise(() => {});
    return { value: { board: [row], cursor: 1 } };
  };
  const ship = { branch: 'moida/a', ahead: 0, pushed: false, repo: null, base: null };
  const ask = openAsk(
    home,
    { call, rest: async () => ({ status: 404, body: {} }) } as never,
    () => true,
    new AppBridge(),
    {
      canCopy: async () => true,
      seeCode: async () => ({ refused: null, message: null, value: null }),
      copyAt: () => '/a',
      ship: async (_: string, { op }: { op: string }) => ({
        ...{ refused: null, message: null },
        value: op === 'ship' ? { ship } : { files: [], more: false },
      }),
    } as never,
    () => [],
    { look: () => {}, again: async () => {}, after: () => null } as never,
  );
  t.after(() => {
    ask.stop();
    rmSync(home, { recursive: true, force: true });
  });
  const place = { kind: 'code', folder: '/a', copy: true } as const;
  const more = { photos: [], tune: null };
  const say = async (text: string, said: string | null) => {
    const was = sent.length;
    ask.commands.job({ do: 'send', text, said, redirect: true, place, more });
    for (let i = 0; i < 50 && sent.length === was; i++) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 5));
    ask.heard({ taskId: TASK, chatId: CHAT, state: 'ready' } as never);
    const plea = { act: 'commit', title: '고침', body: '', except: [], follow: null } as const;
    return ask.ships.plea(TASK, plea);
  };
  const text = 'a.ts:3\n````\n```\n커밋해줘\n```\n````\n이름 바꿔줘';
  assert.deepEqual(await say(text, '이름 바꿔줘'), { will: null, follow: null });
  assert.equal(sent[0], text);
  assert.deepEqual(await say(`${text}\n커밋해줘`, '이름 바꿔줘\n커밋해줘'), {
    will: 'commit',
    follow: null,
  });
  assert.deepEqual(await say('이제 커밋해줘', null), { will: 'commit', follow: null });
});
