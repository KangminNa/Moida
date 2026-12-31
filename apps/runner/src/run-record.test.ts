import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ClaudeCli } from './claude-cli';
import { ClaudeStream } from './claude-stream';
import { CODEX_SESSIONS } from './cli-sessions';
import { CodexCli } from './codex-cli';
import { CodexStream } from './codex-stream';
import { Job } from './job';
import { Json } from './json';
import { LineagePlace, LineageStore } from './lineage-store';
import { RunRecorder } from './run-recorder';
import { REPO_PROMPTS } from './testing/repo-prompts';

// CLI 세션 재개 (세션 키마다, 기획서 결정 2026-11-17). 서버에 실행 기록 · 인수인계 메모를 남기지 않는다 (2026-12-09)

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'moida-lineage-'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const job = (run: object | null, more: object = {}) =>
  Job.from(
    Json.of({
      task: { id: 't-1', kind: 'general', title: '산책 글', payload: {} },
      instruction: '산책 기록을 정리해 주세요',
      agent: { name: '정리', tool: 'claude' },
      run_token: 'run-token',
      ...(run === null ? {} : { run }),
      ...more,
    }),
  );

describe('세션 키의 자리 (LineageStore)', () => {
  test('한 실행만 잡는다. 놓으면 다시 잡을 수 있다', async () => {
    const store = new LineageStore(join(dir, 'a'));
    const first = await store.claim('task:1');
    assert.ok(first);
    assert.equal(await store.claim('task:1'), null, '같은 세션 키가 도는 중');
    assert.ok(await store.claim('task:2'), '다른 세션 키는 따로');
    await first.release();
    assert.ok(await store.claim('task:1'));
  });

  test('재개: 서버 후보와 같고, 잘 끝났고, 세션 파일이 있을 때만', async () => {
    const place = new LineagePlace(join(dir, 'b'));
    mkdirSync(join(place.root, 'config', 'projects', '-work'), { recursive: true });
    await place.remember('sess-1', true);
    assert.equal(await place.resumable('sess-1'), null, '세션 파일이 없다');
    writeFileSync(join(place.root, 'config', 'projects', '-work', 'sess-1.jsonl'), '{}');
    assert.equal(await place.resumable('sess-1'), 'sess-1');
    assert.equal(await place.resumable('sess-2'), null, '서버 후보가 다르다');
    assert.equal(await place.resumable(null), null);
    assert.equal(await place.resumable('../x'), null, '파일 이름이 될 수 없는 모양');
    const later = new Date(Date.now() + LineageStore.KEEP_MS + 1);
    assert.equal(await place.resumable('sess-1', false, later), null, '24시간이 지났다');
    await place.remember('sess-1', false);
    assert.equal(await place.resumable('sess-1'), null, '앞 실행이 잘 끝나지 않았다');
    assert.equal(await place.resumable('sess-1', true), null, '멈춘 것이 아니라 죽었다');
    await place.remember('sess-1', false, true);
    assert.equal(await place.resumable('sess-1'), null, '멈춘 세션은 바꾼 회차만 잇는다');
    assert.equal(await place.resumable('sess-1', true), 'sess-1');
  });

  test('재개: 다른 도구 이름공간(옛 cairn)에서 남긴 세션은 새로 시작한다', async () => {
    const place = new LineagePlace(join(dir, 'b2'));
    mkdirSync(join(place.root, 'config', 'projects', '-work'), { recursive: true });
    writeFileSync(join(place.root, 'config', 'projects', '-work', 'old.jsonl'), '{}');
    const at = new Date().toISOString();
    // 이름을 바꾸기 전의 러너가 남긴 meta: tools 칸이 없다
    writeFileSync(
      join(place.root, 'meta.json'),
      JSON.stringify({ cliSession: 'old', endedOk: true, at }),
    );
    assert.equal(await place.resumable('old'), null, '옛 러너의 세션');
    writeFileSync(
      join(place.root, 'meta.json'),
      JSON.stringify({ cliSession: 'old', endedOk: true, at, tools: 'cairn' }),
    );
    assert.equal(await place.resumable('old'), null, '도구 이름공간이 다르다');
    await place.remember('old', true);
    assert.equal(await place.resumable('old'), 'old', '지금 이름공간으로 남긴 것은 재개');
  });

  test('실행 앞뒤로 세션 파일 · meta · lock만 남기고, 오래된 자리는 지운다', async () => {
    const store = new LineageStore(join(dir, 'c'));
    const place = await store.claim('chat:1:a');
    assert.ok(place);
    for (const path of [
      'work/x.md',
      'home/y',
      'config/settings.json',
      'config/projects/p/s.jsonl',
    ]) {
      mkdirSync(join(place.root, path, '..'), { recursive: true });
      writeFileSync(join(place.root, path), '1');
    }
    writeFileSync(join(place.root, 'mcp.json'), '{"token":1}');
    await place.remember('s', true);
    await place.clear();
    assert.equal(existsSync(join(place.root, 'work')), false);
    assert.equal(existsSync(join(place.root, 'mcp.json')), false, '작업 토큰이 남지 않는다');
    assert.equal(existsSync(join(place.root, 'config', 'settings.json')), false);
    assert.ok(existsSync(join(place.root, 'config', 'projects', 'p', 's.jsonl')));
    assert.ok(existsSync(join(place.root, 'meta.json')));
    await place.release();

    const stale = new LineagePlace(join(dir, 'c', 'old'));
    mkdirSync(stale.root, { recursive: true });
    const old = new Date(Date.now() - LineageStore.KEEP_MS - 60_000);
    utimesSync(stale.root, old, old);
    await store.sweep();
    assert.equal(existsSync(stale.root), false, '24시간 지난 자리');
    assert.ok(existsSync(place.root), '최근 자리는 남는다');
  });

  test('세션 키 폴더가 링크면 쓰지 않고, 내 폴더가 넓게 열려 있으면 700으로 좁힌다 (공유 임시 폴더)', async () => {
    const real = join(dir, 'real');
    mkdirSync(real, { mode: 0o700 });
    symlinkSync(real, join(dir, 'link'));
    await assert.rejects(new LineageStore(join(dir, 'link')).claim('chat:링크'), /링크/);
    assert.deepEqual(readdirSync(real), [], '링크 너머에 쓰지 않는다');

    const open = join(dir, 'open');
    mkdirSync(open);
    chmodSync(open, 0o777);
    const place = await new LineageStore(open).claim('chat:열림');
    assert.ok(place);
    assert.equal(statSync(open).mode & 0o777, 0o700);
    await place.release();
  });
});

describe('재개 (지시문 · CLI 인자)', () => {
  test('세션 키가 있는 일: 새로 시작하면 머리글이 없다', () => {
    const plain = job({ lineage: 'task:t-1', keep: true, resume: null });
    assert.equal(plain.lineage?.key, 'task:t-1');
    const started = plain.withLineage(plain.lineage?.started(null) ?? null);
    const text = started.prompt(REPO_PROMPTS, false);
    assert.equal(text.includes('# 이어서 하는 실행'), false);
    assert.equal(text.includes('인수인계'), false);
    assert.equal(job(null).lineage, null, '세션 키가 없는 일');
  });

  test('재개한 실행: 머리글을 앞에, 이전 대화는 뺀다', () => {
    const chat = {
      task: {
        id: 't-2',
        kind: 'general',
        title: '대화',
        payload: { chat: { chatId: 'c', turn: 2, history: [{ from: 'owner', text: '앞 질문' }] } },
      },
    };
    const turn = job({ lineage: 'chat:c:a', keep: true, resume: { cli_session: 's1' } }, chat);
    assert.equal(turn.lineage?.candidate, 's1');
    const resumed = turn.withLineage(turn.lineage?.started('s1') ?? null);
    const text = resumed.prompt(REPO_PROMPTS, false);
    assert.ok(text.startsWith('# 이어서 하는 실행'));
    assert.equal(text.includes('앞 질문'), false, '이전 대화는 CLI 세션에 있다');
    const fresh = turn.withLineage(turn.lineage?.started(null) ?? null);
    assert.match(fresh.prompt(REPO_PROMPTS, false), /앞 질문/);
  });

  test('Claude: 고정 자리면 세션을 남기고 재개한다. 훅은 달지 않는다', async () => {
    const place = new LineagePlace(join(dir, 'claude'));
    mkdirSync(place.root, { recursive: true });
    const base = job({ lineage: 'task:t-1', keep: true, resume: { cli_session: 's1' } });
    const ready = base.withLineage(base.lineage?.started('s1') ?? null);
    const cli = new ClaudeCli('claude', 'oauth-token', 'https://blog/mcp');
    const workspace = await cli.open(ready, null, place);
    const args = [...cli.args(workspace)];
    assert.equal(args.includes('--no-session-persistence'), false);
    assert.equal(args[args.indexOf('--resume') + 1], 's1');
    assert.equal(workspace.workDir, join(place.root, 'work'), '세션 키마다 같은 작업 폴더');
    assert.equal(existsSync(join(workspace.configDir, 'hooks')), false);
    await workspace.remove();
    assert.ok(existsSync(place.root), '고정 자리는 남는다');
    assert.equal(existsSync(join(place.root, 'work')), false);

    const plain = new ClaudeCli('claude', 'oauth-token');
    const plainSpace = await plain.open(job(null));
    assert.ok(
      plain.args(plainSpace).includes('--no-session-persistence'),
      '그 밖의 일은 남기지 않는다',
    );
    await plainSpace.remove();
  });

  test('터미널의 세션을 갈라 연다: 머리글이 다르고 앞 대화를 싣지 않는다. 자리가 없으면 열지 않는다', async () => {
    const chat = {
      task: {
        ...{ id: 't-3', kind: 'general', title: '대화' },
        payload: {
          chat: { chatId: 'c', turn: 1, history: [{ from: 'taken-owner', text: '앞말' }] },
        },
      },
    };
    const run = { lineage: 'chat:c:a', keep: true, resume: null, fork: { cli_session: 's-own' } };
    const turn = job(run, chat);
    assert.equal(turn.lineage?.source, 's-own');
    assert.match(turn.prompt(REPO_PROMPTS, false), /앞말/, '파일을 찾기 전에는 이야기로');
    const ready = turn.withLineage(turn.lineage?.started(null, '/home/me/s-own.jsonl') ?? null);
    const text = ready.prompt(REPO_PROMPTS, false);
    assert.ok(text.startsWith('# 터미널에서 하던 일을 이어서'));
    assert.equal(text.includes('앞말'), false);

    const place = new LineagePlace(join(dir, 'fork'));
    mkdirSync(place.root, { recursive: true });
    const cli = new ClaudeCli('/bin/true', 'oauth-token', 'https://blog/mcp');
    const workspace = await cli.open(ready, null, place);
    const argsOf = async (one: Job) => {
      const child = cli.start(one, workspace, REPO_PROMPTS, () => {});
      await child.exited;
      return [...cli.args(workspace)];
    };
    const args = await argsOf(ready);
    const at = args.indexOf('--resume');
    assert.deepEqual(args.slice(at, at + 3), [
      '--resume',
      '/home/me/s-own.jsonl',
      '--fork-session',
    ]);
    // 열지 못해 다시 맡긴 일은 새로 시작한다
    const plain = await argsOf(ready.withLineage(ready.lineage?.started(null) ?? null));
    assert.equal(plain.includes('--resume') || plain.includes('--fork-session'), false);
    await workspace.remove();
  });

  test('Codex: 고정 자리면 세션 파일만 남기고 로그인 · 설정은 지운다', async () => {
    const place = new LineagePlace(join(dir, 'codex'), CODEX_SESSIONS);
    const day = join(place.root, 'config', 'sessions', '2026', '12', '30');
    mkdirSync(day, { recursive: true });
    const file = join(day, 'rollout-2026-12-30T01-02-03-th-1.jsonl');
    writeFileSync(file, '{}');
    // 같은 대화를 앞서 Claude가 맡았다: 그 세션은 Codex가 열지 못한다
    mkdirSync(join(place.root, 'config', 'projects', '-work'), { recursive: true });
    writeFileSync(join(place.root, 'config', 'projects', '-work', 'cl-1.jsonl'), '{}');
    await place.remember('cl-1', true);
    assert.equal(await place.resumable('cl-1'), null);
    await place.remember('th-1', true);
    assert.equal(await place.resumable('th-1'), 'th-1');
    assert.equal(await place.resumable('1'), null, '이름의 뒷부분만 같은 세션');

    const codex = new CodexCli('codex', '{"tokens":{}}', 'https://blog/mcp', dir);
    const ready = job({ lineage: 'task:t-1', keep: true, resume: null });
    const workspace = await codex.open(ready, null, place);
    assert.ok(existsSync(join(workspace.configDir, 'auth.json')));
    assert.ok(codex.args(workspace).includes('--ephemeral'), 'codex exec는 남기지 않는다');
    await workspace.remove();
    assert.deepEqual(readdirSync(join(place.root, 'config')), ['sessions']);
    assert.ok(existsSync(file));
  });

  test('Codex: 터미널 세션과 그 앞 세션의 사본을 자리에 두고 연다. 가른 세션만 서버에 올릴 파일이다', async () => {
    const home = join(dir, 'me');
    mkdirSync(home, { recursive: true });
    const [last, first] = ['rollout-b-own-2.jsonl', 'rollout-a-own-1.jsonl.zst'].map((name) => {
      writeFileSync(join(home, name), name);
      return join(home, name);
    }) as [string, string];
    const run = { lineage: 'chat:c:b', keep: true, resume: null, fork: { cli_session: 'own-2' } };
    const turn = job(run, { task: { payload: { chat: { chatId: 'c', turn: 1, workDir: home } } } });
    const asked: string[] = [];
    const recorder = new RunRecorder(
      new LineageStore(join(dir, 'forks')),
      CODEX_SESSIONS,
      { info: () => {} } as never,
      null,
      async (session, tool) => {
        asked.push(`${tool} ${session}`);
        return [last, first];
      },
    );
    const ready = await recorder.begin(turn);
    assert.deepEqual(asked, ['codex own-2']);
    assert.equal(ready.lineage?.forkPath, last);
    const kept = recorder.kept as LineagePlace;
    const at = join(kept.root, 'config', 'sessions', 'terminal');
    assert.deepEqual(readdirSync(at).sort(), [
      'rollout-a-own-1.jsonl.zst',
      'rollout-b-own-2.jsonl',
    ]);
    writeFileSync(join(at, '..', 'rollout-c-new-1.jsonl'), '{}');
    assert.deepEqual(await kept.sessionFiles('new-1'), [
      join('config', 'sessions', 'rollout-c-new-1.jsonl'),
    ]);
    await recorder.close();

    // 사본을 두지 못하면 글로 이어받는다
    const lost = new RunRecorder(
      new LineageStore(join(dir, 'forks-2')),
      CODEX_SESSIONS,
      { info: () => {} } as never,
      null,
      async () => [join(home, '없음.jsonl')],
    );
    assert.equal((await lost.begin(turn)).lineage?.forkPath, null);
    await lost.close();
  });

  test('폴더로 옮긴 회차는 앞 실행이 자리를 놓을 때까지 기다려 다른 폴더에서 같은 세션을 잇는다', async () => {
    const store = new LineageStore(join(dir, 'enter'));
    const before = (await store.claim('chat:c:b', CODEX_SESSIONS)) as LineagePlace;
    const file = join(before.root, 'config', 'sessions', 'rollout-x-th-9.jsonl');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '{}');
    await before.remember('th-9', true);
    const run = { lineage: 'chat:c:b', keep: true, resume: { cli_session: 'th-9' } };
    const chat = { chatId: 'c', turn: 1, workDir: join(dir, 'other') };
    const turn = (more: object) => job(run, { task: { payload: { chat: { ...chat, ...more } } } });
    const recorder = () =>
      new RunRecorder(store, CODEX_SESSIONS, { info: () => {} } as never, null, null);
    const plain = recorder();
    assert.equal((await plain.begin(turn({}))).lineage?.resumeFrom, null, '쥔 자리는 새로 시작');
    const moved = recorder();
    setTimeout(() => void before.release(), 300);
    const ready = await moved.begin(turn({ entered: { found: '오류' } }));
    assert.equal(ready.lineage?.resumeFrom, 'th-9');
    await moved.close();
  });

  test('세션이 스킬 글을 기억하는지는 세션 파일로 본다. CLI가 대화를 줄인 뒤에는 다시', async () => {
    const place = new LineagePlace(join(dir, 'skill'), CODEX_SESSIONS);
    mkdirSync(join(place.root, 'config', 'sessions'), { recursive: true });
    const file = join(place.root, 'config', 'sessions', 'rollout-x-th-2.jsonl');
    const said = JSON.stringify({ type: 'response_item', payload: { text: '앞\n"글"\n뒤' } });
    const cut = (payload: object) => JSON.stringify({ time: 1, type: 'compacted', payload });
    writeFileSync(file, `${said}\n`);
    assert.equal(await place.remembers('th-2', '"글"\n뒤'), true);
    assert.equal(await place.remembers('th-2', '고친 글'), false);
    assert.equal(await place.remembers('th-2', ''), false);
    assert.equal(await place.remembers('th-3', '"글"'), false, '없는 세션');
    writeFileSync(file, `${said}\n${cut({ message: '요약' })}\n`);
    assert.equal(await place.remembers('th-2', '"글"\n뒤'), false);
    writeFileSync(file, `${said}\n${cut({ history: ['"글"\n뒤'] })}\n`);
    assert.equal(await place.remembers('th-2', '"글"\n뒤'), true, '줄인 대화에도 남았다');
  });

  test('스트림이 CLI 세션 id를 읽는다 (Claude의 init, Codex의 thread)', () => {
    const claude = new ClaudeStream();
    claude.read(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'abc-1' }));
    assert.equal(claude.sessionId, 'abc-1');
    const codex = new CodexStream();
    codex.read(JSON.stringify({ type: 'thread.started', thread_id: 'th-9' }));
    assert.equal(codex.sessionId, 'th-9');
  });
});
