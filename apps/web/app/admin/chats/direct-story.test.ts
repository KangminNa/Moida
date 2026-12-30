import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folderOpen, stepText, storyOf, terminalCommand } from './direct-story.ts';

const line = (seq: number, role: string, text: string, tool: string | null = null) => ({
  seq,
  role,
  text,
  tool,
  at: null,
});

test('줄을 사람의 말 · 한 일 · 답으로 묶는다. 요약과 신호는 뺀다', () => {
  const story = storyOf(
    [
      line(1, 'user', '고쳐줘'),
      line(2, 'tool', 'Read /w/shop/src/a.ts → 1 줄', 'Read'),
      line(3, 'signal', '훅'),
      line(4, 'tool', 'Bash pnpm test\n둘째 줄 → 통과', 'Bash'),
      line(5, 'assistant', '고쳤어요'),
      line(6, 'assistant', '테스트도 통과해요'),
      line(7, 'summary', '요약'),
      line(8, 'user', '고마워'),
    ] as never,
    '/w/shop',
  );
  assert.deepEqual(
    story.map((b) => (b.kind === 'steps' ? b.rows.map((r) => r.text) : b.text)),
    ['고쳐줘', ['읽음 src/a.ts', '명령 pnpm test'], '고쳤어요\n\n테스트도 통과해요', '고마워'],
  );
});

test('모르는 도구는 이름 그대로, 긴 것은 자른다', () => {
  assert.equal(stepText({ tool: 'mcp__x__y', text: 'mcp__x__y {"a":1}' }), 'mcp__x__y {"a":1}');
  assert.equal(stepText({ tool: 'Bash', text: `Bash ${'a'.repeat(400)}` }).length, 161);
});

test('폴더 권한: 허락한 폴더와 그 아래만. 이름이 앞부분만 같은 폴더는 아니다', () => {
  const found = (granted: string | null) => ({
    anyWrite: false,
    folders: [{ path: '/w/shop', granted }],
  });
  assert.equal(folderOpen('/w/shop/web', found('write')), true);
  assert.equal(folderOpen('/w/shop2', found('write')), false);
  assert.equal(folderOpen('/w/shop', found('read')), false);
  assert.equal(folderOpen('/else', { anyWrite: true, folders: [] }), true);
});

test('터미널 명령: 폴더 이름에 빈칸 · 따옴표가 있어도 한 덩어리', () => {
  assert.equal(
    terminalCommand({ hubId: 'h', path: "/w/it's a $(shop)", file: '0a/config/s.jsonl' }),
    `cd '/w/it'\\''s a $(shop)' && claude --resume "\${TMPDIR:-/tmp}/moida-runner-lineages-$(id -u)/"'0a/config/s.jsonl' --fork-session`,
  );
  assert.equal(
    terminalCommand({ hubId: 'h', path: 'C:\\w\\shop', file: '0a/config/s.jsonl' }),
    `cd 'C:\\w\\shop'; claude --resume "$env:TEMP\\moida-runner-lineages--1\\0a\\config\\s.jsonl" --fork-session`,
  );
});
