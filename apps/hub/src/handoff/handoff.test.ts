import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import type { Tool } from '@moida/transcript';
import type { Grant } from '../permits';
import { LocalWindow } from '../share/local-window';
import { ShareWindow } from '../share/share-window';
import { ToolMcp } from '../share/tool-mcp';
import { Git } from '../workspace/git';
import { Handoff, type HandoffView } from './handoff';
import { HandoffPlace } from './handoff-place';

// 맡기기의 스위치 · 자리 · 도구에 넣는 스크립트 (A2)
const TOOLS: readonly Tool[] = ['claude_code', 'codex'];
const HOOKS = join(__dirname, '../../hooks');
let home: string;
let mcps: Set<Tool>;
let hooks: Set<Tool>;
let absent: Set<Tool>;
let broken: Tool | null;
let opened: number;
let views: HandoffView[];
let log: string[];

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'handoff-')));
  mcps = new Set();
  hooks = new Set();
  absent = new Set();
  broken = null;
  opened = 0;
  views = [];
  log = [];
});

const handoff = () =>
  new Handoff(join(home, 'hub-handoff.json'), {
    mcps: TOOLS.map((tool) => ({
      tool,
      has: () => mcps.has(tool),
      install: async () => {
        if (broken === tool) throw new Error('넣지 못했어요');
        if (!absent.has(tool)) mcps.add(tool);
      },
      remove: async () => void mcps.delete(tool),
    })),
    hooks: TOOLS.map((tool) => ({
      tool,
      install: () => void hooks.add(tool),
      remove: () => void hooks.delete(tool),
    })),
    files: [{ write: () => log.push('write'), remove: () => log.push('remove') }],
    window: {
      open: async () => {
        opened = 1;
      },
      close: () => {
        opened = 0;
      },
    },
    book: { use: (o) => log.push(o), clear: () => log.push('book') },
    consent: { clear: () => log.push('consent') },
    desk: { clear: () => log.push('desk') },
    changed: (v) => views.push(v),
  });

test('붙기 전에는 켜지지 않고, 켜면 MCP · 훅 · 창구가 함께, 끄면 모두 빠진다', async () => {
  const h = handoff();
  await h.set(TOOLS);
  assert.equal(h.view().on, false);
  h.attach('https://a.kr/x', '노트북');
  await h.set(TOOLS);
  assert.deepEqual([[...mcps], [...hooks], opened], [[...TOOLS], [...TOOLS], 1]);
  assert.ok(h.has('codex'));
  assert.ok(log.includes('https://a.kr 노트북'));
  assert.ok(views.some((v) => v.busy));
  assert.equal(h.view().busy, false);
  await h.set(['codex']);
  assert.deepEqual([[...mcps], h.has('claude_code'), opened], [['codex'], false, 1]);
  await h.set([]);
  assert.deepEqual([mcps.size, hooks.size, opened], [0, 0, 0]);
  assert.equal(existsSync(join(home, 'hub-handoff.json')), false);
});

test('다시 켠 앱은 켜 둔 것을 잇고, 사람이 손으로 뺀 도구는 다시 넣지 않는다', async () => {
  const h = handoff();
  h.attach('https://a.kr', 'n');
  await h.set(TOOLS);
  h.halt();
  assert.deepEqual([mcps.size, opened], [2, 0]);
  mcps.delete('codex');
  const again = handoff();
  again.attach('https://a.kr', 'n');
  await again.set(again.view().tools);
  assert.deepEqual(again.view().tools, ['claude_code']);
  assert.deepEqual([[...mcps], opened], [['claude_code'], 1]);
});

test('없는 도구는 없다고, 넣지 못한 도구는 까닭을. 된 것만 켠다', async () => {
  const h = handoff();
  h.attach('https://a.kr', 'n');
  absent.add('codex');
  await h.set(TOOLS);
  assert.deepEqual([h.view().tools, h.view().missing], [['claude_code'], ['codex']]);
  await h.set([]);
  broken = 'claude_code';
  await h.set(TOOLS);
  assert.deepEqual([h.view().on, h.view().error, opened], [false, '넣지 못했어요', 0]);
});

test('로그아웃하면 도구에서 빼고 장부 · 오늘 묻지 않기도 지운다', async () => {
  const h = handoff();
  h.attach('https://a.kr', 'n');
  await h.set(TOOLS);
  h.forget();
  assert.equal(h.has('claude_code'), false);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([mcps.size, hooks.size, opened], [0, 0, 0]);
  for (const what of ['book', 'consent', 'desk']) assert.ok(log.includes(what), what);
});

test('두 스위치의 명령은 겹치지 않고 차례로 돈다', async () => {
  let running = 0;
  const run = ToolMcp.inTurn(async (name) => {
    assert.equal(++running, 1);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    if (name === 'bad') throw new Error('실패');
    return 'done';
  });
  const got = await Promise.allSettled([run('a', []), run('bad', []), run('b', [])]);
  assert.deepEqual(
    got.map((g) => g.status),
    ['fulfilled', 'rejected', 'fulfilled'],
  );
});

test('자리: 사본은 저장소 맨 위에서, 커밋 전 파일을 세고, 권한 · 커밋 · 저장소를 먼저 본다', async () => {
  const repo = join(home, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  let grants: Grant[] = [{ id: 'g', hand: 'files', target: home, mode: 'write', localOff: false }];
  const place = new HandoffPlace(new Git(home), () => grants);
  await assert.rejects(place.of(repo, 'copy'), /git 저장소가 아니라/);
  git('init', '-q');
  await assert.rejects(place.of(repo, 'copy'), /커밋이 하나도/);
  writeFileSync(join(repo, 'a.txt'), '1');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', '첫');
  writeFileSync(join(repo, 'a.txt'), '2');
  writeFileSync(join(repo, 'b.txt'), '2');
  const src = join(repo, 'src');
  assert.deepEqual(await place.of(src, 'copy'), { where: 'copy', folder: repo, dirty: 2 });
  assert.deepEqual(await place.of(src, 'here'), { where: 'here', folder: src, dirty: 0 });
  assert.deepEqual(await place.of(null, 'none'), { where: 'none', folder: null, dirty: 0 });
  // 하위 폴더만 허락했으면 저장소 전체의 사본은 만들지 못한다
  grants = [{ id: 'g', hand: 'files', target: src, mode: 'write', localOff: false }];
  await assert.rejects(place.of(src, 'copy'), /쓸 수 없는 폴더/);
  assert.equal((await place.of(src, 'here')).folder, src);
  grants = [{ id: 'g', hand: 'files', target: home, mode: 'read', localOff: false }];
  await assert.rejects(place.of(src, 'here'), /쓸 수 없는 폴더/);
});

/** ~/.moida/bin처럼 놓고 돌린다 */
async function scripts(answer: (path: string, body: string) => object) {
  mkdirSync(join(home, 'bin'), { recursive: true });
  for (const name of ['moida-moda.mjs', 'moida-done.mjs'])
    writeFileSync(join(home, 'bin', name), readFileSync(join(HOOKS, name)));
  const window = new LocalWindow(
    join(home, 'moda-window.json'),
    new Map(['/moda', '/done'].map((p) => [p, async (body: string) => answer(p, body)])),
  );
  await window.open();
  return window;
}

const env = (more: object = {}) => {
  const { CLAUDE_CODE_ENTRYPOINT: _, MOIDA_BY_MODA: __, ...own } = process.env;
  return { ...own, ...more } as NodeJS.ProcessEnv;
};

function mcp(lines: object[], more: object = {}): Promise<Record<string, never>[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(home, 'bin/moida-moda.mjs'), 'codex'], {
      env: env(more),
      cwd: home,
    });
    let out = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.on('error', reject);
    child.on('close', () =>
      resolve(
        out
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l)),
      ),
    );
    child.stdin.end(lines.map((l) => `${JSON.stringify({ jsonrpc: '2.0', ...l })}\n`).join(''));
  });
}

test('MCP 스크립트: 도구 둘을 보이고 부르기를 앱에 넘긴다. Moda가 띄운 도구에서는 맡기지 않는다', async () => {
  const got: string[] = [];
  const window = await scripts((path, body) => {
    const call = ShareWindow.callOf(body);
    got.push(`${path} ${call?.tool} ${call?.name} ${call?.cwd === home}`);
    return { text: '맡겼어요', isError: false };
  });
  const call = { id: 2, method: 'tools/call', params: { name: 'moda_ask', arguments: {} } };
  const said = JSON.stringify(await mcp([{ id: 1, method: 'tools/list' }, call]));
  assert.ok(said.includes('moda_check') && said.includes('맡겼어요'));
  assert.deepEqual(got, ['/moda codex moda_ask true']);
  assert.match(JSON.stringify(await mcp([call], { MOIDA_BY_MODA: '1' })), /Moda가 띄운 도구/);
  assert.equal(got.length, 1);
  window.close();
  assert.match(JSON.stringify(await mcp([call])), /꺼져 있어요/);
});

const done = (input: object, more: object = {}) =>
  new Promise<string>((resolve) => {
    const child = execFile(
      process.execPath,
      [join(home, 'bin/moida-done.mjs'), 'claude_code'],
      { env: env(more) },
      (error, stdout) => resolve(error ? `실패 ${error.code}` : stdout),
    );
    child.stdin?.end(JSON.stringify(input));
  });

test('소식 훅: 사람의 말은 보내지 않고, 앱이 꺼졌거나 사람이 없는 자리면 조용하다', async () => {
  const got: string[] = [];
  const window = await scripts((path, body) => {
    got.push(`${path} ${body}`);
    return { text: 'Moda 소식' };
  });
  const input = { session_id: 's', cwd: '/code', prompt: '비밀 말' };
  const said = JSON.parse(await done(input));
  assert.deepEqual(said.hookSpecificOutput, {
    hookEventName: 'UserPromptSubmit',
    additionalContext: 'Moda 소식',
  });
  assert.deepEqual(got, ['/done {"tool":"claude_code","cwd":"/code"}']);
  assert.equal(await done(input, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }), '');
  assert.equal(await done(input, { MOIDA_BY_MODA: '1' }), '');
  assert.equal(await done({ ...input, agent_id: 'a' }), '');
  assert.equal(got.length, 1);
  window.close();
  assert.equal(await done(input), '');
});
