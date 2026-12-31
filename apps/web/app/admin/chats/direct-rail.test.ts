import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  directLink,
  directShown,
  directState,
  directTitle,
  overlapText,
  withDirect,
} from './direct-rail.ts';

const row = (hubId: string, state: 'work' | 'wait' | 'done' | 'fail' | 'halt' | 'quiet') => ({
  hubId,
  hub: `${hubId} PC`,
  ownerId: null,
  tool: 'claude_code',
  session: `${hubId}-${state}`,
  folder: 'shop',
  state,
  at: '2026-12-28T09:00:00.000Z',
  overlaps: [],
});

test('휴대폰 알림의 주소에서 도구와 세션 번호를 읽는다', () => {
  assert.deepEqual(directLink('claude_code:ab-1:2'), { tool: 'claude_code', session: 'ab-1:2' });
  for (const bad of [undefined, '', 'codex', 'codex:', '../x:1'])
    assert.equal(directLink(bad), null);
});

test('직접 연 세션의 칸: 답을 기다림 · 일하는 중 · 끝남. 소식이 없는 것은 두지 않는다', () => {
  assert.deepEqual((['wait', 'work', 'done', 'halt', 'fail', 'quiet'] as const).map(directState), [
    'ask',
    'run',
    'ok',
    'ok',
    'fail',
    null,
  ]);
  const all = [row('a', 'work'), row('a', 'quiet')];
  assert.deepEqual(directShown(all), [all[0]]);
  assert.equal(directShown(all, 'claude code').length, 1);
  assert.equal(directShown(all, '없는 것').length, 0);
  assert.equal(directTitle({ tool: 'codex', folder: '' }), 'Codex');
});

test('같은 파일을 고치는 세션 한 줄: 누구의 무엇과, 몇 개, 어떤 파일', () => {
  const with_ = (ownerId: string | null, tool: string, ...files: string[]) => ({
    ...{ hub: 'PC', ownerId, tool, files, kind: 'copy' as const, working: true },
    at: '2026-12-28T09:00:00.000Z',
  });
  const ownerOf = (id: string | null) => (id ? '민지' : null);
  assert.equal(overlapText([], ownerOf), null);
  assert.equal(
    overlapText([with_('m', 'claude_code', 'src/pay/charge.ts')], ownerOf),
    '민지의 Claude Code와 같은 파일 1개 · charge.ts',
  );
  assert.equal(
    overlapText([with_(null, 'moda', 'a.ts')], ownerOf),
    '내 Moda 작업과 같은 파일 1개 · a.ts',
  );
  assert.equal(
    overlapText([with_('m', 'codex', 'a.ts'), with_(null, 'moda', 'a.ts', 'x/b.ts')], ownerOf),
    '민지의 Codex 외 1개 세션과 같은 파일 2개 · a.ts, b.ts',
  );
});

test('컴퓨터 묶음: 있는 묶음에 붙이고, 없으면 만들고, 컴퓨터가 섞이지 않는다', () => {
  const groups = [{ key: 'a', name: 'a PC', count: 2, parts: [] }];
  const got = withDirect(groups, [row('a', 'work'), row('b', 'wait'), row('b', 'done')], 'b');
  assert.deepEqual(
    got.map((g) => [g.key, g.name, g.count, g.direct.map((s) => s.hubId)]),
    [
      ['b', 'b PC', 2, ['b', 'b']],
      ['a', 'a PC', 3, ['a']],
    ],
  );
  assert.deepEqual(withDirect(groups, []), [{ ...groups[0], direct: [] }]);
});
