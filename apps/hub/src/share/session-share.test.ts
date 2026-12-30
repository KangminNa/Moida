import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import type { Tool } from '@moida/transcript';
import { type HubCredential, LoginError } from '../hub-login';
import { SessionShare, type ShareView } from './session-share';
import { HookError } from './tool-hook';

// 지난 세션 붙이기의 스위치 (F1): 승인 한 번 · 도구마다 켜기 · 끄기 · 다시 켠 앱 · 로그아웃
const SITE = 'https://moida.example';
let file: string;
let key: HubCredential | null;
let logins: string[];
let refuse: Error | null;
let expired: boolean;
let installed: Set<Tool>;
let broken: Tool | null;
let mcps: Set<Tool>;
let mcpBroken: boolean;
let unused: Tool | null;
let opened: number;
let views: ShareView[];
let booked: string[];

beforeEach(() => {
  file = join(mkdtempSync(join(tmpdir(), 'share-')), 'hub-share.json');
  key = null;
  logins = [];
  refuse = null;
  expired = false;
  installed = new Set();
  broken = null;
  mcps = new Set();
  mcpBroken = false;
  unused = null;
  opened = 0;
  views = [];
  booked = [];
});

function share(): SessionShare {
  return new SessionShare(file, {
    login: {
      login: async (site, device) => {
        logins.push(device);
        if (refuse) throw refuse;
        key = { site, device } as HubCredential;
        return key;
      },
      read: () => key,
      token: async () => {
        if (expired) throw new LoginError('거절');
        return 'mem';
      },
      forget: () => {
        key = null;
      },
    },
    hooks: SessionShare.TOOLS.map((tool) => ({
      tool,
      has: () => installed.has(tool),
      install: () => {
        if (broken === tool) throw new HookError('읽을 수 없는 설정');
        installed.add(tool);
      },
      remove: () => void installed.delete(tool),
    })),
    mcps: SessionShare.TOOLS.map((tool) => ({
      tool,
      has: () => mcps.has(tool),
      install: async () => {
        if (mcpBroken) throw new HookError('넣지 못했어요');
        mcps.add(tool);
      },
      remove: async () => void mcps.delete(tool),
    })),
    used: (tool) => tool !== unused,
    files: [{ write: () => {}, remove: () => {} }],
    window: {
      open: async () => {
        opened = 1;
      },
      close: () => {
        opened = 0;
      },
    },
    book: {
      add: (last) => void booked.push(`add:${last.result}`),
      refresh: async () => void booked.push('refresh'),
      mark: async (at) => void booked.push(`mark:${at.mark}`),
      clear: () => void booked.push('clear'),
      view: () => ({
        counts: { attached: 0, none: 0, late: 0, ms: null },
        items: null,
        error: null,
      }),
    },
    changed: (view) => views.push(view),
  });
}

test('처음 켜면 한 번 승인받고 고른 도구에 훅을 넣는다. 다시 켤 때는 묻지 않는다', async () => {
  const s = share();
  s.attach(SITE, '내 맥');
  assert.deepEqual([s.view().on, installed.size, opened], [false, 0, 0], '기본은 꺼짐');
  await s.set(['claude_code', 'codex']);
  assert.deepEqual(logins, ['내 맥 · 지난 세션']);
  assert.ok(views.some((v) => v.waiting));
  assert.deepEqual([s.view().on, s.view().waiting, opened], [true, false, 1]);
  assert.deepEqual([...installed], ['claude_code', 'codex']);
  await s.set(['codex']);
  assert.deepEqual([...installed], ['codex'], '도구 하나만 끈다');
  assert.deepEqual([s.has('claude_code'), s.has('codex')], [false, true]);
  await s.set([]);
  assert.deepEqual([installed.size, opened, existsSync(file)], [0, 0, false]);
  await s.set(['codex']);
  assert.equal(logins.length, 1);
});

test('승인하지 않으면 켜지지 않고 까닭을 보인다', async () => {
  refuse = new LoginError('연결을 거절했어요');
  const s = share();
  s.attach(SITE, '내 맥');
  await s.set(['codex']);
  assert.deepEqual(
    [s.view().on, s.view().error, s.view().waiting, installed.size],
    [false, '연결을 거절했어요', false, 0],
  );
});

test('설정 하나를 못 고치면 그 도구만 빼고 켠다', async () => {
  broken = 'claude_code';
  const s = share();
  s.attach(SITE, '내 맥');
  await s.set(['claude_code', 'codex']);
  assert.deepEqual(s.view().tools, ['codex']);
  assert.equal(s.view().error, '읽을 수 없는 설정');
});

test('앱을 다시 켜면 잇는다. 사람이 손으로 뺀 훅은 다시 넣지 않는다', async () => {
  const s = share();
  s.attach(SITE, '내 맥');
  await s.set(['claude_code', 'codex']);
  s.halt();
  assert.deepEqual([installed.size, opened], [2, 0], '앱을 꺼도 훅은 둔다');
  installed.delete('claude_code');
  const again = share();
  again.attach(SITE, '내 맥');
  assert.deepEqual([again.view().tools, opened], [['codex'], 1]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { tools: ['codex'] });
});

test('로그아웃 · 다른 서버 · 끝난 승인이면 훅을 빼고 끈다', async () => {
  const s = share();
  s.attach(SITE, '내 맥');
  await s.set(['codex']);
  expired = true;
  await assert.rejects(s.token());
  assert.deepEqual([s.view().on, installed.size, key], [false, 0, null]);
  assert.match(s.view().error ?? '', /다시 켜 주세요/);
  expired = false;
  await s.set(['codex']);
  assert.equal(logins.length, 2, '다시 켜면 다시 묻는다');
  s.attach('https://other.example', '내 맥');
  assert.deepEqual([s.view().on, installed.size], [false, 0]);
  s.attach(SITE, '내 맥');
  await s.set(['codex']);
  s.forget();
  assert.deepEqual([s.view().on, installed.size, key, opened], [false, 0, null, 0]);
  await s.set(['codex']);
  assert.equal(s.view().on, false, '로그아웃한 뒤에는 켜지 못한다');
});

test('찾기 MCP(F2): 켠 도구에만 넣고 끄면 뺀다. 손으로 뺀 것은 다시 넣지 않고, 못 넣어도 붙이기는 켜진다', async () => {
  const s = share();
  s.attach(SITE, '내 맥');
  await s.set(['claude_code', 'codex']);
  assert.deepEqual(s.view().past, ['claude_code', 'codex']);
  mcps.delete('claude_code');
  await s.set(['claude_code']);
  assert.deepEqual([...mcps], [], '손으로 뺀 Claude Code는 그대로, 끈 Codex는 뺀다');
  assert.deepEqual([s.view().tools, s.view().past], [['claude_code'], []]);
  mcpBroken = true;
  await s.set(['claude_code', 'codex']);
  assert.deepEqual(s.view().tools, ['claude_code', 'codex']);
  assert.equal(s.view().error, '넣지 못했어요');
  mcpBroken = false;
  await s.set([]);
  mcps.add('codex');
  share().attach(SITE, '내 맥');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(mcps.size, 0, '끄는 중에 앱이 닫혀 남은 것');
});

test('붙인 것의 기록(F3): 켜 둔 동안만 서버에서 읽고, 붙였을 때 다시 읽는다. 로그아웃하면 지운다', async () => {
  const s = share();
  s.attach(SITE, '내 맥');
  await s.mark({ planId: 'p', sessionId: 's', n: 1, mark: 'misfit' });
  assert.deepEqual(booked, [], '꺼 두면 읽지도 고치지도 않는다');
  await s.set(['codex']);
  const last = { at: new Date().toISOString(), tool: 'codex', ms: 10 } as const;
  s.note({ ...last, result: 'late' });
  s.note({ ...last, result: 'attached' });
  await s.mark({ planId: 'p', sessionId: 's', n: 1, mark: 'withhold' });
  s.forget();
  assert.deepEqual(booked, [
    'refresh',
    'add:late',
    'add:attached',
    'refresh',
    'mark:withhold',
    'clear',
  ]);
});

test('쓴 적이 없는 도구는 켜지 않고 알린다. 예전에 넣은 훅은 다시 켤 때 뺀다', async () => {
  unused = 'codex';
  const s = share();
  s.attach(SITE, '내 맥');
  await s.set(['claude_code', 'codex']);
  assert.deepEqual([s.view().tools, s.view().missing], [['claude_code'], ['codex']]);
  assert.deepEqual([[...installed], [...mcps]], [['claude_code'], ['claude_code']]);
  // 쓰기 시작한 뒤 고르면 켜진다
  unused = null;
  await s.set(['claude_code', 'codex']);
  assert.deepEqual([s.view().tools, s.view().missing], [['claude_code', 'codex'], []]);
  // 옛 버전이 쓰지 않는 도구에도 넣어 둔 것
  unused = 'codex';
  const again = share();
  again.attach(SITE, '내 맥');
  await again.set(again.view().tools);
  assert.deepEqual(
    [again.view().tools, [...installed], [...mcps]],
    [['claude_code'], ['claude_code'], ['claude_code']],
  );
});
