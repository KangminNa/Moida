import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { HubJobs } from './hub-jobs';
import { HubTalk } from './hub-talk';
import type { WorkItem } from './hub-works';

type Args = Record<string, unknown>;
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

function make(canCopy: boolean | null = true) {
  const calls: { tool: string; args: Args }[] = [];
  const shown: (string | null)[] = [];
  let made = 0;
  const caller = {
    call: async (tool: string, args: Args): Promise<PushReply> => {
      calls.push({ tool, args });
      if (tool === 'ask_agent') return { value: { id: args.chat_id ?? `new-${++made}` } };
      const board = [{ chat_id: args.chat_id, state: 'done' }];
      return { value: { news: [], cursor: 0, board } };
    },
  };
  const talk = () =>
    new HubTalk(
      caller,
      () => true,
      () => {},
      async () => {},
    );
  const quick = talk();
  const jobs = new HubJobs({
    quick,
    talk,
    canCopy: async () => canCopy,
    show: (t) => shown.push(t.view().chatId),
  });
  return { calls, shown, quick, jobs };
}

const CODE = { kind: 'code', folder: '/src/app', copy: true } as const;

test('새 작업은 고른 자리에서 시작하고, 다른 작업을 열어도 O.D의 대화는 그대로다', async () => {
  const { calls, quick, jobs } = make();
  await quick.send('민준이한테 안녕');
  assert.equal(await jobs.send('로그인 고쳐줘', false, CODE), true);
  const ask = calls.filter((c) => c.tool === 'ask_agent').at(-1)?.args;
  assert.deepEqual([ask?.kind, ask?.work_dir, ask?.copy], ['code', '/src/app', true]);
  assert.deepEqual([quick.view().chatId, jobs.talk.view().chatId], ['new-1', 'new-2']);
  jobs.open(null);
  assert.equal(jobs.talk.view().chatId, null);
  assert.equal(quick.view().chatId, 'new-1');
});

test('이어 말하면 자리를 다시 보내지 않고, 저장소가 아니면 사본 없이 시작한다', async () => {
  const { calls, jobs } = make(false);
  await jobs.send('정리해줘', false, CODE);
  await settle();
  await jobs.send('하나 더', false, CODE);
  const asks = calls.filter((c) => c.tool === 'ask_agent').map((c) => c.args);
  assert.equal(asks[0]?.copy, false);
  assert.deepEqual([asks[1]?.chat_id, asks[1]?.work_dir], ['new-1', undefined]);
});

test('볼 수 없는 폴더면 시작하지 않고 까닭을 보인다', async () => {
  const { calls, jobs } = make(null);
  assert.equal(await jobs.send('고쳐줘', false, CODE), false);
  assert.equal(calls.length, 0);
  assert.match(jobs.talk.view().message ?? '', /볼 수 없는 폴더/);
});

test('O.D에서 시킨 일을 화면에서 열면 한 대화를 함께 쓰고, 화면이 떠나도 닫지 않는다', async () => {
  const { quick, jobs } = make();
  await quick.send('메모장에 적어줘');
  jobs.open('new-1');
  assert.equal(jobs.talk, quick);
  jobs.open(null);
  await quick.send('하나 더');
  assert.equal(quick.view().lines.at(-1)?.text, '하나 더');
});

test('끝난 작업이 다시 돌면 소식을 다시 받는다', async () => {
  const { calls, jobs } = make();
  jobs.open('old');
  await settle();
  const before = calls.length;
  const item = { chatId: 'old', state: 'working', at: '2000-01-01T00:00:00.000Z' } as WorkItem;
  jobs.seen([item]);
  assert.equal(calls.length, before, '끝나기 전의 상태판은 보지 않는다');
  jobs.seen([{ ...item, at: '2999-01-01T00:00:00.000Z' }]);
  await settle();
  assert.ok(calls.length > before);
});

test('후보 여럿: 저장소면 사본에서 후보와 함께, 저장소가 아니면 하나에게 맡기지 않고 알린다', async () => {
  const rivals = [
    { engine: 'claude', model: '' },
    { engine: 'codex', model: '' },
  ];
  const wish = { ...CODE, copy: false, rivals };
  const ok = make();
  await ok.jobs.send('고쳐줘', false, wish);
  const ask = ok.calls.find((c) => c.tool === 'ask_agent')?.args;
  assert.deepEqual([ask?.copy, ask?.rivals], [true, rivals]);
  const no = make(false);
  await no.jobs.send('고쳐줘', false, wish);
  assert.equal(no.calls.filter((c) => c.tool === 'ask_agent').length, 0);
  assert.match(no.jobs.talk.view().message ?? '', /저장소인 폴더/);
});
