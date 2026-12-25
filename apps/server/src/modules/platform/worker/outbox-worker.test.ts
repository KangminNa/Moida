import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, type TestContext, test } from 'node:test';
import { BaseDueJob } from '../base/base-due-job';
import { BaseEntity } from '../base/base-entity';
import { BaseHandler } from '../base/base-handler';
import { BaseJob } from '../base/base-job';
import { Database, Listener } from '../base/database';
import { DomainEvent } from '../base/event';
import { ChangeSignal, Outbox } from '../base/outbox';
import { SecretBox } from '../base/secret-box';
import { Trace } from '../base/trace';
import { FailedEvent } from '../failed-event/failed-event';
import { PluginRegistry } from '../plugin/plugin-registry';
import { CoreWorkers } from './core-workers';
import { OutboxWorker } from './outbox-worker';

// 서버 코드를 가진 플러그인을 불러오고, 에이전트가 outbox 이벤트를 넘기는지 실제 DB로 확인한다.

const db = new Database();
const box = SecretBox.fromEnv({});
after(async () => {
  await db.sql`DELETE FROM platform.plugins WHERE name = 'probe'`;
  await db.onApplicationShutdown();
});

/** 플러그인을 켠 상태로 DB에 적고 목록을 띄운다 (켤 때 허락한 확장 지점 = granted) */
async function bootWith(root: string, granted: readonly string[]): Promise<PluginRegistry> {
  await db.sql`
    INSERT INTO platform.plugins (name, enabled, version, granted_uses) VALUES ('probe', true, '0.1.0', ${granted as string[]})
    ON CONFLICT (name) DO UPDATE SET enabled = true, granted_uses = EXCLUDED.granted_uses`;
  return PluginRegistry.boot(root, db.sql, box);
}

const API = resolve(__dirname, '../../../plugin-api');
const SPACE = '00000000-0000-7000-8000-00000000f00d';
const emptyRegistry = () =>
  PluginRegistry.boot(mkdtempSync(join(tmpdir(), 'moida-core-')), db.sql, box);

/** 받은 이벤트를 전역 배열에 적고, ".failed" 이벤트는 실패하는 테스트 플러그인 */
function makePlugin(uses: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'moida-worker-'));
  const dir = join(root, 'probe');
  mkdirSync(join(dir, 'server'), { recursive: true });
  writeFileSync(
    join(dir, 'moida-plugin.json'),
    JSON.stringify({
      name: 'probe',
      version: '0.1.0',
      moida: '>=0.1',
      server: 'server/plugin.ts',
      uses,
    }),
  );
  writeFileSync(
    join(dir, 'server/plugin.ts'),
    `import { BasePlugin, BaseHandler, BaseJob, ActionResult, BaseAction } from '${API}';
     const seen = ((globalThis as any).__probeSeen ??= []);
     class Probe extends BaseHandler {
       async handle(e: any) { if (e.name.endsWith('.failed')) throw new Error('일부러 실패'); seen.push(e.name); }
     }
     class Tick extends BaseJob { readonly name = 'tick'; async run() { seen.push('job'); } }
     class Hello extends BaseAction { readonly label = '인사'; async run() { return ActionResult.done('안녕'); } }
     export default class ProbePlugin extends BasePlugin {
       register(moida: any) {
         moida.onEvent('vault.testprobe.*', new Probe());
         moida.every('10s', new Tick());
         moida.addAction('hello', new Hello());
       }
     }`,
  );
  return root;
}

const seen = (): string[] =>
  ((globalThis as Record<string, unknown>).__probeSeen as string[]) ?? [];

describe('플러그인 서버 코드', () => {
  test('켜져 있고 허락한 확장 지점으로 등록된다', async () => {
    const root = makePlugin(['event:vault.testprobe.*', 'job:tick', 'action:hello']);
    const registry = await bootWith(root, ['event:vault.testprobe.*', 'job:tick', 'action:hello']);
    assert.equal(registry.jobs().length, 1);
    const hello = registry.action('probe', 'hello');
    assert.equal((await hello?.action.run(null as never))?.message, '안녕');
  });

  test('목록 파일에 없는 확장 지점을 쓰면 그 플러그인만 동작하지 않고 이유가 남는다', async () => {
    const root = makePlugin(['job:tick', 'action:hello']);
    const registry = await bootWith(root, ['job:tick', 'action:hello']);
    assert.match(
      registry.problem('probe') ?? '',
      /목록 파일에 없는 확장 지점.*event:vault\.testprobe\.\*/,
    );
    assert.equal(registry.jobs().length, 0);
  });
});

describe('에이전트', () => {
  test('이벤트를 넘기고, 실패한 것은 늦춰서 다시 시도하도록 남긴다', async () => {
    const root = makePlugin(['event:vault.testprobe.*', 'job:tick', 'action:hello']);
    const worker = new OutboxWorker(
      db,
      await bootWith(root, ['event:vault.testprobe.*', 'job:tick', 'action:hello']),
      new CoreWorkers(),
    );
    await db.sql`DELETE FROM platform.outbox WHERE space_id = ${SPACE}`;
    // 앞 시험 파일들이 남긴 이벤트가 한 번에 꺼내는 수(BATCH)를 채우면 이 시험의 줄이 이번 바퀴에 오지 않는다
    await db.sql`UPDATE platform.outbox SET processed_at = now() WHERE processed_at IS NULL`;
    await db.sql`
      INSERT INTO platform.outbox (space_id, topic, payload) VALUES
        (${SPACE}, 'vault.testprobe.saved', '{"v":1,"id":"a"}'),
        (${SPACE}, 'vault.testprobe.failed', '{"v":1}'),
        (${SPACE}, 'blog.other.saved', '{"v":1}')`;
    await worker.tick();

    assert.ok(seen().includes('vault.testprobe.saved'));
    const rows = await db.sql`
      SELECT topic, processed_at IS NOT NULL AS done, attempts, last_error,
             next_attempt_at > now() + interval '10 seconds' AS later
        FROM platform.outbox WHERE space_id = ${SPACE} ORDER BY id`;
    const by = new Map(rows.map((r) => [String(r.topic), r]));
    assert.equal(by.get('vault.testprobe.saved')?.done, true);
    assert.equal(
      by.get('blog.other.saved')?.done,
      true,
      '받는 쪽이 없는 이벤트도 처리됨으로 넘어간다',
    );
    const failed = by.get('vault.testprobe.failed');
    assert.equal(failed?.done, false);
    assert.equal(failed?.attempts, 1);
    assert.equal(failed?.last_error, '일부러 실패');
    assert.equal(failed?.later, true);
    await db.sql`DELETE FROM platform.outbox WHERE space_id = ${SPACE}`;
  });

  test('받는 쪽 하나가 실패해도 나머지는 부르고, 다시 시도할 때는 실패한 것만 부른다', async () => {
    const calls: string[] = [];
    let broken = true;
    class First extends BaseHandler {
      async handle(): Promise<void> {
        calls.push('first');
        if (broken) throw new Error('첫째 실패');
      }
    }
    class Second extends BaseHandler {
      async handle(): Promise<void> {
        calls.push('second');
      }
    }
    const core = new CoreWorkers();
    core.on('vault.testpart.saved', new First());
    core.on('vault.testpart.saved', new Second());
    const worker = new OutboxWorker(db, await emptyRegistry(), core);
    await db.sql`UPDATE platform.outbox SET processed_at = now() WHERE processed_at IS NULL`;
    const [row] = await db.sql`
      INSERT INTO platform.outbox (space_id, topic, payload)
      VALUES (${SPACE}, 'vault.testpart.saved', '{"v":1}') RETURNING id`;
    const again = () =>
      db.sql`UPDATE platform.outbox SET next_attempt_at = now() WHERE id = ${row?.id}`;
    await worker.tick();
    assert.deepEqual(calls, ['first', 'second']);
    const [kept] =
      await db.sql`SELECT done_by, last_error FROM platform.outbox WHERE id = ${row?.id}`;
    assert.deepEqual([kept?.done_by, kept?.last_error], [['core/Second'], '첫째 실패']);
    broken = false;
    await again();
    await worker.tick();
    assert.deepEqual(calls, ['first', 'second', 'first']);
    const [end] = await db.sql`
      SELECT processed_at IS NOT NULL AS done FROM platform.outbox WHERE id = ${row?.id}`;
    assert.equal(end?.done, true);
    await db.sql`DELETE FROM platform.outbox WHERE space_id = ${SPACE}`;
  });

  test('반복 작업은 앞 실행이 안 끝났으면 건너뛴다', async () => {
    const root = makePlugin(['event:vault.testprobe.*', 'job:tick', 'action:hello']);
    const registry = await bootWith(root, ['event:vault.testprobe.*', 'job:tick', 'action:hello']);
    const worker = new OutboxWorker(db, registry, new CoreWorkers());
    const before = seen().filter((s) => s === 'job').length;
    const job = registry.jobs()[0];
    assert.ok(job);
    await Promise.all([worker.runJob(job), worker.runJob(job)]);
    assert.equal(seen().filter((s) => s === 'job').length, before + 1);
  });
});

describe('재시작 없이 켜고 끄기', () => {
  test('platform.plugin.changed 이벤트를 받으면 에이전트가 다시 등록한다', async () => {
    const root = makePlugin(['event:vault.testprobe.*', 'job:tick', 'action:hello']);
    await db.sql`DELETE FROM platform.plugins WHERE name = 'probe'`;
    const registry = await PluginRegistry.boot(root, db.sql, box);
    const worker = new OutboxWorker(db, registry, new CoreWorkers());
    assert.equal(registry.jobs().length, 0, '처음엔 꺼져 있음');

    await db.sql`
      INSERT INTO platform.plugins (name, enabled, version, granted_uses)
      VALUES ('probe', true, '0.1.0', ${['event:vault.testprobe.*', 'job:tick', 'action:hello']})`;
    await db.sql`
      INSERT INTO platform.outbox (space_id, topic, payload)
      VALUES ('00000000-0000-0000-0000-000000000000', 'platform.plugin.changed', '{"v":1,"plugin":"probe"}')`;
    await worker.tick();
    assert.equal(registry.jobs().length, 1, '이벤트를 받고 켜진 상태로 다시 등록됨');
  });
});

describe('코어 에이전트', () => {
  class Recorder extends BaseHandler {
    readonly names: string[] = [];
    async handle(event: DomainEvent): Promise<void> {
      this.names.push(event.name);
    }
  }
  class Failing extends BaseHandler {
    async handle(): Promise<void> {
      throw new Error('코어 실패');
    }
  }
  class Count extends BaseJob {
    readonly name = 'count';
    runs = 0;
    async run(): Promise<void> {
      this.runs++;
    }
  }

  test('코어 Handler가 이벤트를 받고, 실패하면 다시 시도하도록 남긴다', async () => {
    await db.sql`DELETE FROM platform.outbox WHERE space_id = ${SPACE}`;
    await db.sql`
      INSERT INTO platform.outbox (space_id, topic, payload) VALUES
        (${SPACE}, 'task.testcore.done', '{"v":1}'),
        (${SPACE}, 'task.testcore.broken', '{"v":1}')`;
    const core = new CoreWorkers();
    const recorder = new Recorder();
    core.on('task.testcore.done', recorder);
    core.on('task.testcore.broken', new Failing());
    await new OutboxWorker(db, await emptyRegistry(), core).tick();

    assert.deepEqual(recorder.names, ['task.testcore.done']);
    const rows = await db.sql`
      SELECT topic, processed_at IS NOT NULL AS done, last_error
        FROM platform.outbox WHERE space_id = ${SPACE} ORDER BY id`;
    assert.equal(rows[0]?.done, true);
    assert.equal(rows[1]?.done, false);
    assert.equal(rows[1]?.last_error, '코어 실패');
  });

  test('주제 형식이 틀린 이벤트는 그것만 실패로 남고 뒤의 이벤트는 처리된다', async () => {
    const core = new CoreWorkers();
    const seen: string[] = [];
    core.on(
      'probe.core.after_bad',
      new (class extends BaseHandler {
        async handle(event: DomainEvent): Promise<void> {
          seen.push(event.name);
        }
      })(),
    );
    const rows = await db.sql`
      INSERT INTO platform.outbox (space_id, topic, payload) VALUES
        (${SPACE}, 'bad topic', '{"v":1}'), (${SPACE}, 'probe.core.after_bad', '{"v":1}')
      RETURNING id`;
    await new OutboxWorker(db, await emptyRegistry(), core).tick();
    assert.deepEqual(seen, ['probe.core.after_bad']);
    const [bad] = await db.sql`SELECT last_error FROM platform.outbox WHERE id = ${rows[0]?.id}`;
    assert.match(String(bad?.last_error), /이벤트 이름 형식/);
    await db.sql`DELETE FROM platform.outbox WHERE id = ${rows[0]?.id}`;
  });

  test('8번째 실패면 멈추고, 같은 트랜잭션에서 관리자에게 "처리 실패" 알림 하나 (리팩토링 R1)', async () => {
    await db.sql`DELETE FROM platform.notifications WHERE space_id = ${SPACE}`;
    const core = new CoreWorkers();
    core.on('task.testcore.stuck', new Failing());
    const [row] = await db.sql<{ id: number }[]>`
      INSERT INTO platform.outbox (space_id, topic, payload, attempts) VALUES
        (${SPACE}, 'task.testcore.stuck', '{"v":1}', 7)
      RETURNING id`;
    const id = Number(row?.id);
    await new OutboxWorker(db, await emptyRegistry(), core).tick();
    const [stuck] = await db.sql`
      SELECT attempts, failed_at IS NOT NULL AS stopped, last_error FROM platform.outbox WHERE id = ${id}`;
    assert.deepEqual(
      { attempts: stuck?.attempts, stopped: stuck?.stopped, error: stuck?.last_error },
      { attempts: 8, stopped: true, error: '코어 실패' },
    );
    const notices = await db.sql`
      SELECT kind, severity, title, body, link, group_key FROM platform.notifications WHERE space_id = ${SPACE}`;
    assert.deepEqual(
      notices.map((n) => ({ ...n })),
      [
        {
          kind: FailedEvent.NOTICE,
          severity: 'immediate',
          title: '처리 실패: task.testcore.stuck',
          body: '코어 실패',
          link: '/admin/events',
          group_key: FailedEvent.NOTICE_GROUP,
        },
      ],
    );
    await db.sql`DELETE FROM platform.notifications WHERE space_id = ${SPACE}`;
    await db.sql`DELETE FROM platform.outbox WHERE id = ${id}`;
  });

  test('받는 쪽은 이벤트를 남긴 요청의 번호 안에서 돌고, 거기서 남긴 이벤트도 같은 번호를 잇는다', async () => {
    const trace = BaseEntity.newId();
    const seen: (string | null)[] = [];
    const core = new CoreWorkers();
    core.on(
      'task.testcore.traced',
      new (class extends BaseHandler {
        async handle(): Promise<void> {
          seen.push(Trace.current());
          await db.transaction((tx) =>
            new Outbox(tx).publish([new DomainEvent('task.testcore.follow', 1, SPACE, {})]),
          );
        }
      })(),
    );
    core.on('task.testcore.follow', new Recorder());
    await db.sql`
      INSERT INTO platform.outbox (space_id, topic, payload, trace_id) VALUES
        (${SPACE}, 'task.testcore.traced', '{"v":1}', ${trace})`;
    await new OutboxWorker(db, await emptyRegistry(), core).tick();
    assert.deepEqual(seen, [trace]);
    const [follow] = await db.sql`
      SELECT trace_id FROM platform.outbox WHERE space_id = ${SPACE} AND topic = 'task.testcore.follow'`;
    assert.equal(follow?.trace_id, trace);
    await db.sql`DELETE FROM platform.outbox WHERE space_id = ${SPACE} AND topic LIKE 'task.testcore.%'`;
  });

  test('필수 주제에 받는 쪽이 없으면 에이전트가 시작하지 않는다', async () => {
    const core = new CoreWorkers();
    core.expect('task.approval.granted');
    core.expect('blog.post.published');
    core.on('blog.post.*', new Recorder());
    assert.deepEqual(core.missing(), ['task.approval.granted']);
    const worker = new OutboxWorker(db, await emptyRegistry(), core);
    assert.throws(() => worker.start(), /task\.approval\.granted/);
  });

  test('코어 반복 작업도 같은 방식으로 돈다', async () => {
    const core = new CoreWorkers();
    const job = new Count();
    core.every(job, 60_000);
    const worker = new OutboxWorker(db, await emptyRegistry(), core);
    const [scheduled] = core.jobs();
    assert.ok(scheduled);
    await worker.runJob(scheduled);
    assert.equal(job.runs, 1);
  });
});

describe('신호와 마감으로 깨우기 (쉬는 동안에는 DB를 보지 않는다)', () => {
  const LIMIT = { timeout: 15_000 };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  after(() => db.sql`DELETE FROM platform.outbox WHERE space_id = ${SPACE}`);

  /** 조건이 맞을 때까지 기다린다. 시간이 다 되면 실패 */
  async function until(done: () => boolean, ms = 5000): Promise<void> {
    const deadline = Date.now() + ms;
    while (!done()) {
      assert.ok(Date.now() < deadline, '기다린 일이 일어나지 않았어요');
      await sleep(5);
    }
  }

  /** 끝낸 바퀴를 세고, 한 바퀴를 일부러 실패시킬 수 있는 에이전트. 다시 시도 간격은 짧게 */
  class WatchedWorker extends OutboxWorker {
    ticks = 0;
    failNext = false;

    override async tick(): Promise<number> {
      try {
        if (this.failNext) {
          this.failNext = false;
          throw new Error('일부러 실패');
        }
        return await super.tick();
      } finally {
        this.ticks++;
      }
    }

    protected override retryAfterSeconds(): number {
      return 0.2;
    }

    protected override retryDelayMs(): number {
      return 50;
    }
  }

  /** 듣기를 세고, 닿지 않는 곳을 듣게 해 일부러 실패시킬 수 있는 DB */
  class ProbeDatabase extends Database {
    listens = 0;
    broken = false;
    private readonly opened: Listener[] = [];

    override listen(
      channel: string,
      onMessage: (payload: string) => void,
      onReady?: () => void,
    ): Listener {
      this.listens++;
      if (!this.broken) return super.listen(channel, onMessage, onReady);
      const nowhere = new Listener(
        'postgres://nobody:x@127.0.0.1:1/none',
        channel,
        onMessage,
        onReady,
      );
      this.opened.push(nowhere);
      return nowhere;
    }

    override async onApplicationShutdown(): Promise<void> {
      await Promise.all(this.opened.map((l) => l.stop()));
      await super.onApplicationShutdown();
    }
  }

  /** 받은 이벤트를 적고, hold가 풀릴 때까지 붙들고 있는 받는 쪽. failOnce면 처음 한 번 실패한다 */
  class Inbox extends BaseHandler {
    readonly names: string[] = [];
    hold: Promise<void> = Promise.resolve();
    failOnce = false;

    async handle(event: DomainEvent): Promise<void> {
      if (this.failOnce) {
        this.failOnce = false;
        throw new Error('일부러 실패');
      }
      this.names.push(event.name);
      await this.hold;
    }
  }

  /** 돈 횟수를 세고, 돌려줄 다음 시각을 정할 수 있는 마감 작업 */
  class Due extends BaseDueJob {
    readonly name = 'probe.due';
    runs = 0;
    failNext = false;
    next: Date | null = null;

    async run(): Promise<Date | null> {
      this.runs++;
      if (this.failNext) {
        this.failNext = false;
        throw new Error('일부러 실패');
      }
      const next = this.next;
      this.next = null;
      return next;
    }
  }

  async function boot(t: TestContext, database: Database = db) {
    await db.sql`DELETE FROM platform.outbox WHERE processed_at IS NULL`;
    const core = new CoreWorkers();
    const inbox = new Inbox();
    const due = new Due();
    core.on('probe.wake.*', inbox);
    core.due(due, 'probe.due.*');
    const worker = new WatchedWorker(database, await emptyRegistry(), core);
    t.after(() => worker.onApplicationShutdown());
    return { worker, inbox, due };
  }

  const publish = (...names: readonly string[]) =>
    db.transaction((tx) =>
      new Outbox(tx).publish(names.map((name) => new DomainEvent(name, 1, SPACE, {}))),
    );

  /** 이 채널에 온 신호를 적는다. 에이전트에게도 같이 도착한 것을 확인할 때 쓴다 */
  async function heard(t: TestContext, channel: string): Promise<string[]> {
    const payloads: string[] = [];
    const listener = db.listen(channel, (payload) => {
      payloads.push(payload);
    });
    t.after(() => listener.stop());
    await listener.ready;
    return payloads;
  }

  test(
    '들으면 outbox와 마감 작업을 한 번씩 돌고, 쉬는 동안에는 더 돌지 않는다',
    LIMIT,
    async (t) => {
      const { worker, due } = await boot(t);
      worker.start();
      await until(() => worker.ticks > 0 && due.runs > 0);
      await sleep(300);
      assert.deepEqual([worker.ticks, due.runs], [1, 1], '조회하는 주기가 없다');
    },
  );

  test('커밋하면 신호로 바로 처리한다', LIMIT, async (t) => {
    const { worker, inbox } = await boot(t);
    worker.start();
    await until(() => worker.ticks > 0);

    await publish('probe.wake.saved');
    await until(() => inbox.names.length === 1);
    assert.deepEqual(inbox.names, ['probe.wake.saved']);
  });

  test('실패한 이벤트는 신호 없이 다음 시도 시각에 다시 돈다', LIMIT, async (t) => {
    const { worker, inbox } = await boot(t);
    inbox.failOnce = true;
    worker.start();
    await until(() => worker.ticks > 0);

    await publish('probe.wake.retry');
    await until(() => inbox.names.length === 1);
    assert.deepEqual(inbox.names, ['probe.wake.retry']);
    // 받는 쪽이 이름을 적은 뒤에 에이전트가 처리 표시를 커밋한다: 그 커밋까지 기다린다
    let row: { attempts?: number; processed_at?: Date | null } | undefined;
    const deadline = Date.now() + 5000;
    do {
      [row] = await db.sql<{ attempts: number; processed_at: Date | null }[]>`
        SELECT attempts, processed_at FROM platform.outbox WHERE topic = 'probe.wake.retry'`;
      if (row?.processed_at) break;
      await sleep(5);
    } while (Date.now() < deadline);
    assert.equal(row?.attempts, 2);
    assert.ok(row?.processed_at);
  });

  test('마감 작업은 돌려준 시각 · 주제 이벤트 · due 신호로 돈다', LIMIT, async (t) => {
    const { worker, due } = await boot(t);
    due.next = new Date(Date.now() + 100);
    worker.start();
    await until(() => due.runs === 2, 3000); // 시작 + 돌려준 시각

    await publish('probe.due.changed');
    await until(() => due.runs === 3);

    await db.transaction((tx) => new Outbox(tx).wake(due.name));
    await until(() => due.runs === 4);

    await db.transaction((tx) => new Outbox(tx).wake('probe.unknown'));
    await assert.rejects(
      db.transaction(async (tx) => {
        await new Outbox(tx).wake(due.name);
        throw new Error('되돌리기');
      }),
      /되돌리기/,
    );
    await sleep(200);
    assert.equal(due.runs, 4, '모르는 이름과 되돌린 깨우기로는 돌지 않는다');
  });

  test('마감 작업이 실패하면 늦춰서 다시 돈다', LIMIT, async (t) => {
    const { worker, due } = await boot(t);
    due.failNext = true;
    worker.start();
    await until(() => due.runs === 2, 3000);
  });

  test('처리하는 중에 온 신호를 놓치지 않는다', LIMIT, async (t) => {
    const { worker, inbox } = await boot(t);
    const signals = await heard(t, Outbox.CHANNEL);
    let release = () => {};
    inbox.hold = new Promise((resolve) => {
      release = resolve;
    });
    worker.start();
    await until(() => worker.ticks > 0);

    await publish('probe.wake.first');
    await until(() => inbox.names.length === 1);
    await publish('probe.wake.second');
    await until(() => signals.length === 2);
    assert.deepEqual(inbox.names, ['probe.wake.first'], '첫 바퀴가 아직 돌고 있다');

    release();
    await until(() => inbox.names.length === 2);
    assert.deepEqual(inbox.names, ['probe.wake.first', 'probe.wake.second']);
  });

  test('신호 한 번으로 51개를 모두 처리한다', LIMIT, async (t) => {
    const { worker, inbox } = await boot(t);
    worker.start();
    await until(() => worker.ticks > 0);
    const before = worker.ticks;

    await publish(...Array.from({ length: 51 }, () => 'probe.wake.many'));
    await until(() => worker.ticks === before + 2);
    assert.equal(inbox.names.length, 51);
  });

  test('처음 듣기에 실패해도 한 번은 처리하고 뒤에서 다시 듣는다', LIMIT, async (t) => {
    const probe = new ProbeDatabase();
    probe.broken = true;
    t.after(() => probe.onApplicationShutdown());
    const { worker, inbox, due } = await boot(t, probe);
    await publish('probe.wake.saved');

    worker.start();
    await until(() => inbox.names.length === 1 && due.runs === 1);
    assert.equal(probe.listens, 1);
  });

  test('되돌린 트랜잭션은 에이전트를 깨우지 않는다', LIMIT, async (t) => {
    const { worker, inbox } = await boot(t);
    worker.start();
    await until(() => worker.ticks > 0);
    const before = worker.ticks;

    await assert.rejects(
      db.transaction(async (tx) => {
        await new Outbox(tx).publish([new DomainEvent('probe.wake.undone', 1, SPACE, {})]);
        throw new Error('되돌리기');
      }),
      /되돌리기/,
    );
    await sleep(200);
    assert.equal(worker.ticks, before);

    await publish('probe.wake.saved');
    await until(() => inbox.names.length === 1);
    assert.deepEqual(inbox.names, ['probe.wake.saved'], '듣고 있었다');
  });

  test('필수 주제에 받는 쪽이 없으면 듣기 전에 바로 실패한다', LIMIT, async (t) => {
    const probe = new ProbeDatabase();
    t.after(() => probe.onApplicationShutdown());
    const core = new CoreWorkers();
    core.expect('task.approval.granted');
    const worker = new OutboxWorker(probe, await emptyRegistry(), core);

    assert.throws(() => worker.start(), /task\.approval\.granted/);
    assert.equal(probe.listens, 0);
  });

  test('내려갈 때 듣기와 타이머를 멈추고 걸리지 않는다', LIMIT, async (t) => {
    const probe = new ProbeDatabase();
    t.after(() => probe.onApplicationShutdown());
    const { worker, due } = await boot(t, probe);
    const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const timersBefore = timers();
    due.next = new Date(Date.now() + 3_600_000); // 한 시간 뒤의 마감 타이머가 걸려 있다
    worker.start();
    await until(() => worker.ticks > 0 && due.runs > 0);

    // Nest는 같은 모듈의 훅을 함께 부른다: 듣기를 멈추는 동안 DB도 닫힌다
    await Promise.all([probe.onApplicationShutdown(), worker.onApplicationShutdown()]);
    await until(() => timers() <= timersBefore); // 에이전트의 타이머가 남으면 프로세스가 끝나지 않는다

    await sleep(50); // 내려가기 전에 돌던 바퀴가 끝나기를 기다린다
    const ticks = worker.ticks;
    await publish('probe.wake.late');
    await sleep(200);
    assert.equal(worker.ticks, ticks);
  });

  test(
    '내려가면 남은 이벤트를 빌린 채 두고, 다음 에이전트가 2분을 기다리지 않고 차례대로 잇는다',
    LIMIT,
    async (t) => {
      const { worker, inbox } = await boot(t);
      let release = () => {};
      inbox.hold = new Promise((resolve) => {
        release = resolve;
      });
      worker.start();
      await until(() => worker.ticks > 0);
      await publish('probe.wake.one', 'probe.wake.two', 'probe.wake.three');
      await until(() => inbox.names.length === 1);
      await worker.onApplicationShutdown();
      release();
      await sleep(100);
      assert.deepEqual(inbox.names, ['probe.wake.one'], '내려간 뒤에는 더 넘기지 않는다');

      await publish('probe.wake.four');
      const core = new CoreWorkers();
      const next = new Inbox();
      core.on('probe.wake.*', next);
      const after = new WatchedWorker(db, await emptyRegistry(), core);
      t.after(() => after.onApplicationShutdown());
      after.start();
      await until(() => next.names.length === 3);
      assert.deepEqual(next.names, ['probe.wake.two', 'probe.wake.three', 'probe.wake.four']);
    },
  );

  test('듣기를 마치기 전에 내려가도 걸리지 않고 깨지 않는다', LIMIT, async (t) => {
    const probe = new ProbeDatabase();
    t.after(() => probe.onApplicationShutdown());
    const { worker, due } = await boot(t, probe);
    worker.start();

    await worker.onApplicationShutdown();
    await sleep(100);
    assert.deepEqual([worker.ticks, due.runs], [0, 0]);
  });

  test('한 바퀴가 실패해도 다음 신호로 다시 돈다', LIMIT, async (t) => {
    const { worker, inbox } = await boot(t);
    worker.failNext = true;
    worker.start();
    await until(() => worker.ticks > 0);

    await publish('probe.wake.saved');
    await until(() => inbox.names.length === 1);
  });

  test(
    '듣는 연결이 끊기면 다시 듣고 한 번만 깨우며, 내려간 뒤에는 깨지 않는다',
    LIMIT,
    async (t) => {
      const probe = new ProbeDatabase();
      t.after(() => probe.onApplicationShutdown());
      const { worker, inbox, due } = await boot(t, probe);
      worker.start();
      await until(() => worker.ticks > 0 && due.runs > 0);
      const before = worker.ticks;

      const killed = await db.sql`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND query ILIKE 'listen%'`;
      assert.equal(killed.length, 1);
      await until(() => worker.ticks > before && due.runs === 2, 5000); // 놓친 신호를 메우려고 한 번씩
      await sleep(100);
      assert.equal(worker.ticks, before + 1);

      await publish('probe.wake.saved');
      await until(() => worker.ticks === before + 2);
      assert.deepEqual(inbox.names, ['probe.wake.saved'], '다시 들은 연결로 신호가 온다');

      // 두 번째로 끊겨도 다시 듣는다 (라이브러리의 듣기는 한 번만 다시 시도하고 실패를 삼켰다)
      await db.sql`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND query ILIKE 'listen%'`;
      await until(() => due.runs === 3, 5000);
      await publish('probe.wake.again');
      await until(() => inbox.names.length === 2);
      await sleep(100); // 받는 쪽이 끝나도 그 바퀴는 조금 더 돈다

      await worker.onApplicationShutdown();
      const ticks = worker.ticks;
      await publish('probe.wake.late');
      await sleep(200);
      assert.equal(worker.ticks, ticks);
    },
  );

  test('publish 한 번에 빈 신호 하나만 보내고, 변경 신호로는 깨지 않는다', LIMIT, async (t) => {
    const { worker } = await boot(t);
    const signals = await heard(t, Outbox.CHANNEL);
    const changes = await heard(t, ChangeSignal.CHANNEL);
    worker.start();
    await until(() => worker.ticks > 0);

    await publish('probe.wake.one', 'probe.wake.two', 'probe.wake.three');
    await until(() => changes.length === 3 && signals.length === 1);
    assert.deepEqual(signals, ['']);

    await until(() => worker.ticks > 1);
    const before = worker.ticks;
    await db.transaction((tx) => ChangeSignal.send(tx, [new ChangeSignal(SPACE, 'log', 'x')]));
    await until(() => changes.length === 4);
    await sleep(100);
    assert.equal(worker.ticks, before);
  });
});
