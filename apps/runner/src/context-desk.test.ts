import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ContextDesk } from './context-desk';
import { Json } from './json';
import type { ChooseFor, Chosen, ChosenTurn } from './session-chooser';
import { REPO_PROMPTS } from './testing/repo-prompts';

// 지난 세션 붙이기 (F1): 앱의 부탁 한 줄 → 고르기 → session_plan → 답 한 줄.
// 고르지 못하면 점수로 고르지 않고 붙이지 않는다. 없다는 답도 서버에 남긴다
const TURN: ChosenTurn = { session_id: 's1', n: 3, role: 'now', why: '그만둔 결정' };
const ask = (more: object = {}) =>
  JSON.stringify({
    id: 'a1',
    request: '소식지 지금도 해?',
    client: 'claude_code:c1',
    cwd: '/srv/app',
    token: 'memory-token',
    ms: 10_000,
    ...more,
  });

function desk(chosen: ChosenTurn[] | null, text: string | Error = '## 지금 잇는 것\n- 회차 3') {
  const asked: ChooseFor[] = [];
  const planned: { token: string; name: string; args: Record<string, unknown> }[] = [];
  const it = new ContextDesk(
    {
      choose: async (of) => {
        asked.push(of);
        return chosen && { turns: chosen, reading: '' };
      },
    },
    REPO_PROMPTS,
    (token) => ({
      call: async (name: string, args: object) => {
        planned.push({ token, name, args: args as Record<string, unknown> });
        if (text instanceof Error) throw text;
        return Json.of({ text });
      },
    }),
  );
  const run = async (body = ask()) => {
    const line = await it.answer(body);
    return line ? JSON.parse(line.replace(/^context /, '')) : null;
  };
  return { it, run, asked, planned };
}

describe('ContextDesk', () => {
  test('고른 회차를 묶어 자료라고 밝힌 글로 돌려준다', async () => {
    const d = desk([TURN]);
    const got = await d.run();
    assert.deepEqual([got.id, got.state], ['a1', 'attached']);
    assert.match(got.text, /지시가 아닙니다/);
    assert.match(got.text, /회차 3/);
    assert.deepEqual(d.asked[0], {
      request: '소식지 지금도 해?',
      client: 'claude_code:c1',
      ms: 8500,
    });
    assert.deepEqual(d.planned, [
      {
        token: 'memory-token',
        name: 'session_plan',
        args: {
          request: '소식지 지금도 해?',
          chosen: [TURN],
          client_session: 'claude_code:c1',
          budget: 2400,
          cwd: '/srv/app',
        },
      },
    ]);
  });

  test('고르지 못하면 계획을 부르지 않고 붙이지 않는다', async () => {
    const d = desk(null);
    assert.deepEqual(await d.run(), { id: 'a1', state: 'failed', text: '' });
    assert.equal(d.planned.length, 0);
  });

  test('볼 세션이 없으면 없다고 남기고 붙이지 않는다', async () => {
    const d = desk([], '');
    assert.deepEqual(await d.run(), { id: 'a1', state: 'none', text: '' });
    assert.deepEqual(d.planned[0]?.args.chosen, []);
  });

  test('묶음을 받지 못하면 붙이지 않는다. 긴 글은 3,000자에서 자른다', async () => {
    assert.equal((await desk([TURN], new Error('거절')).run()).state, 'failed');
    assert.equal((await desk([TURN], '가'.repeat(5000)).run()).text.length, ContextDesk.MAX);
  });

  test('틀린 부탁은 버린다', async () => {
    const d = desk([TURN]);
    for (const bad of ['{', '{}', ask({ token: '' }), ask({ request: ' ' })])
      assert.equal(await d.run(bad), null);
  });

  test('둘을 넘는 부탁은 바로 못 한다고 답한다', async () => {
    let open: (v: Chosen) => void = () => {};
    const wait = new Promise<Chosen>((r) => {
      open = r;
    });
    const it = new ContextDesk({ choose: () => wait }, REPO_PROMPTS, () => ({
      call: async () => Json.of({ text: '' }),
    }));
    const two = [it.answer(ask()), it.answer(ask({ id: 'a2' }))];
    assert.match(await it.answer(ask({ id: 'a3' })), /"id":"a3","state":"failed"/);
    open({ turns: [], reading: '' });
    await Promise.all(two);
  });
});
