import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import { AppLive } from './app-live';
import type { Job } from './job';
import { LiveDraft } from './live-draft';
import { RunEvent } from './progress';
import { Redactor } from './redactor';

// 앱의 O.D에 알리는 줄 (V2, docs/허브.md 5p장)
const JOB = { taskId: 't1', title: '보고서 정리', chat: { chatId: 'c1' } } as unknown as Job;
const partial = (event: object) => JSON.stringify({ type: 'stream_event', event });
const think = (thinking: string) =>
  partial({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking } });

function live(redactor = new Redactor([])) {
  const lines: string[] = [];
  const app = new AppLive(JOB, redactor, (line) => lines.push(line));
  const said = () => lines.map((l) => JSON.parse(l.slice('live '.length)));
  return { app, lines, said };
}

describe('앱에 알리는 지금 하는 일', () => {
  test('서버가 받지 않는 일도 알리고, 0.3초에 한 줄을 넘지 않는다', async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    try {
      const { app, lines, said } = live(new Redactor(['비밀값']));
      const draft = new LiveDraft(async () => false, new Redactor(['비밀값']), app);
      draft.read(partial({ type: 'message_start' }), []);
      draft.read(partial({ type: 'content_block_start', content_block: { type: 'thinking' } }), []);
      draft.read(think('파일을 본다. 비밀값은 뺀다. 이제 표를'), []);
      mock.timers.tick(0);
      await Promise.resolve();
      await Promise.resolve();
      for (let i = 0; i < 50; i++) draft.read(think(` 고친다${i}.`), []);
      mock.timers.tick(AppLive.EVERY_MS - 1);
      assert.equal(lines.length, 1);
      assert.deepEqual(said()[0], {
        taskId: 't1',
        chatId: 'c1',
        title: '보고서 정리',
        doing: '생각하는 중',
        thought: '[지움: 토큰]은 뺀다.',
        text: '',
        state: 'work',
      });
      mock.timers.tick(1);
      assert.equal(lines.length, 2);
      assert.equal(said()[1].thought, '고친다49.');
      draft.read(null, [new RunEvent(RunEvent.WRITE, '표.md\n고침', 0)]);
      mock.timers.tick(1_000);
      assert.equal(said()[2].doing, '하는 중 · 표.md 고침');
      assert.ok(lines.every((l) => l.endsWith('\n') && l.indexOf('\n') === l.length - 1));
    } finally {
      mock.timers.reset();
    }
  });

  test('일하는 폴더가 있으면 폴더와 그 사이 고친 파일을 싣는다 (5p-6)', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    try {
      const lines: string[] = [];
      const job = { ...JOB, workDir: '/w/shop' } as Job;
      const app = new AppLive(job, new Redactor([]), (l) => lines.push(l));
      const draft = new LiveDraft(async () => false, new Redactor([]), app);
      const said = () => lines.map((l) => JSON.parse(l.slice('live '.length)));
      const wrote = (...files: string[]) =>
        draft.read(null, [new RunEvent(RunEvent.WRITE, 'Edit a', 0, files)]);
      wrote('/w/shop/a.ts');
      wrote('b.ts', 'b.ts');
      mock.timers.tick(AppLive.EVERY_MS);
      assert.deepEqual(
        [said()[0].dir, said()[0].files],
        ['/w/shop', ['/w/shop/a.ts', '/w/shop/b.ts']],
      );
      wrote('b.ts');
      mock.timers.tick(AppLive.EVERY_MS);
      assert.deepEqual(
        said()[1].files,
        ['/w/shop/b.ts'],
        '하는 일이 그대로여도 또 고친 것을 알린다',
      );
      app.end('done', '끝');
      assert.deepEqual([said()[2].dir, said()[2].files], ['/w/shop', undefined]);
    } finally {
      mock.timers.reset();
    }
  });

  test('쓰는 중인 답은 끝 1500자만, 나눈 일의 글은 싣지 않는다', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
    try {
      const { app, said } = live();
      const look = () => ({ text: `${'가'.repeat(2_000)}끝`, thinking: '', doing: '쓰는 중' });
      app.changed(look);
      mock.timers.tick(0);
      assert.equal(said()[0].text.length, AppLive.TEXT_MAX);
      assert.ok(said()[0].text.endsWith('끝'));
      const part: string[] = [];
      const none = new AppLive({ ...JOB, chat: null } as Job, new Redactor([]), (l) =>
        part.push(l),
      );
      none.changed(look);
      mock.timers.tick(0);
      assert.equal(JSON.parse(part[0]?.slice('live '.length) ?? '{}').text, '');
    } finally {
      mock.timers.reset();
    }
  });

  test('끝은 한 번만, 답의 첫 줄로. 그 뒤로는 말하지 않는다', () => {
    const { app, said } = live();
    app.changed(() => ({ text: '', thinking: '', doing: '읽는 중' }));
    app.end('done', '\n## **표를 고쳤어요**\n\n자세히');
    app.end('failed', '늦은 끝');
    app.changed(() => ({ text: '', thinking: '', doing: '늦은 말' }));
    assert.deepEqual(
      said().map((l) => [l.state, l.doing]),
      [['done', '표를 고쳤어요']],
    );
  });

  test('생각은 마지막 문장만 80자까지', () => {
    assert.equal(AppLive.lastThought(''), '');
    assert.equal(AppLive.lastThought('쓰는 중인 글'), '쓰는 중인 글');
    assert.equal(AppLive.lastThought('하나. 둘! 셋을 쓰는 중'), '둘!');
    assert.equal(AppLive.lastThought('a.ts 파일을 본다. main.ts도'), 'a.ts 파일을 본다.');
    assert.equal([...AppLive.lastThought('가'.repeat(300))].length, 80);
  });
});
