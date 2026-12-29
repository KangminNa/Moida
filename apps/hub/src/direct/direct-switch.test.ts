import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HookFiles } from '../share/hook-files';
import { ToolHook } from '../share/tool-hook';
import type { DirectEvent } from './direct-sessions';
import { DirectSwitch, type DirectSwitchView } from './direct-switch';
import { DirectWindow } from './direct-window';

function setup(version: string | null = '2.1.358', tools = ['.claude', '.codex']) {
  const home = mkdtempSync(join(tmpdir(), 'direct-'));
  for (const t of tools) mkdirSync(join(home, t));
  const script = join(__dirname, '../../hooks/moida-state.mjs');
  const files = new HookFiles(home, script, 'linux', process.execPath, {}, 'moida-state');
  const heard: DirectEvent[] = [];
  const place = join(home, 'direct-window.json');
  let view: DirectSwitchView | null = null;
  const at = { version };
  const power = new DirectSwitch({
    hook: (tool, kind) => new ToolHook(tool, files.bin, 'linux', {}, home, kind),
    files,
    window: new DirectWindow(place, (e) => heard.push(e)),
    claudeVersion: async () => at.version,
    changed: (v) => {
      view = v;
    },
  });
  const hooks = (file: string) => {
    const path = join(home, file);
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).hooks : undefined;
  };
  return { home, power, files, heard, place, at, hooks, view: () => view };
}
const CLAUDE = '.claude/settings.json';
const CODEX = '.codex/hooks.json';

test('켜면 두 도구에 훅을 넣고, 끄면 우리 것만 뺀다', async () => {
  const { home, power, hooks, view, files, place } = setup();
  const mine = { Stop: [{ hooks: [{ type: 'command', command: 'mine' }] }] };
  writeFileSync(join(home, CLAUDE), JSON.stringify({ model: 'x', hooks: mine }));
  await power.open();
  assert.deepEqual([view()?.on, existsSync(files.bin)], [false, false], '기본은 꺼짐');
  await power.set(true);
  assert.deepEqual(view(), {
    on: true,
    busy: false,
    tools: ['claude_code', 'codex'],
    error: null,
  });
  const claude = hooks(CLAUDE);
  assert.equal(
    claude.PermissionRequest[0].hooks[0].async,
    true,
    'Claude Code를 기다리게 하지 않는다',
  );
  assert.equal(claude.SessionEnd[0].hooks[0].async, undefined);
  assert.ok(claude.Interrupt);
  assert.equal(hooks(CODEX).Stop[0].hooks[0].async, undefined);
  assert.equal(existsSync(place), true);
  await power.set(false);
  assert.deepEqual(JSON.parse(readFileSync(join(home, CLAUDE), 'utf8')), {
    model: 'x',
    hooks: mine,
  });
  assert.equal(hooks(CODEX), undefined);
  assert.deepEqual([existsSync(files.bin), existsSync(place), view()?.on], [false, false, false]);
});

test('옛 Claude Code에는 넣지 않고 까닭을 보인다. 버전을 올리면 새 훅을 더한다', async () => {
  const { power, hooks, view, at } = setup('2.1.100');
  await power.set(true);
  assert.equal(hooks(CLAUDE), undefined);
  assert.deepEqual(view()?.tools, ['codex']);
  assert.match(view()?.error ?? '', /2\.1\.101 이상/);
  at.version = '2.1.200';
  await power.set(true);
  assert.deepEqual([hooks(CLAUDE).Interrupt, view()?.error], [undefined, null]);
  at.version = '2.2.0';
  await power.open();
  assert.ok(hooks(CLAUDE).Interrupt);
  power.halt();
});

test('쓰지 않는 도구의 폴더는 만들지 않는다', async () => {
  const one = setup('2.1.358', ['.claude']);
  await one.power.set(true);
  assert.equal(existsSync(join(one.home, '.codex')), false);
  one.power.halt();
  const none = setup('2.1.358', []);
  await none.power.set(true);
  assert.deepEqual([none.view()?.on, existsSync(none.files.bin)], [false, false]);
  assert.match(none.view()?.error ?? '', /찾지 못했어요/);
});

test('훅은 말 · 답 · 명령 없이 상태만 보내고 아무것도 찍지 않는다', {
  skip: process.platform === 'win32',
}, async () => {
  const { power, files, heard } = setup();
  await power.set(true);
  const { CLAUDE_CODE_ENTRYPOINT: _, MOIDA_BY_MODA: __, ...own } = process.env;
  const run = (more: object, env: object = {}) =>
    new Promise<string>((resolve) => {
      const p = spawn(files.bin, ['claude_code'], { env: { ...own, ...env } });
      let out = '';
      p.stdout.on('data', (d) => {
        out += d;
      });
      p.on('close', (code) => resolve(`${code}${out}`));
      p.stdin.end(
        JSON.stringify({
          hook_event_name: 'PermissionRequest',
          session_id: 's1',
          cwd: '/home/kim/work/moida',
          tool_name: 'Bash',
          tool_input: { command: 'rm -rf secret' },
          prompt: '비밀 계획',
          ...more,
        }),
      );
    });
  assert.equal(await run({}), '0');
  assert.equal(await run({ hook_event_name: 'PostToolUse' }), '0');
  assert.equal(heard.length, 2);
  assert.deepEqual([heard[0]?.files, heard[1]?.files], [[], []]);
  assert.ok(heard[0]?.cwd?.endsWith('/moida'), '모으지 않을 폴더인지 보게 전체 경로를 앱에');
  assert.deepEqual([heard[0]?.folder, heard[0]?.act], ['moida', heard[1]?.act]);
  const rest = heard.map((e) => ({ ...e, cwd: null }));
  assert.doesNotMatch(JSON.stringify(rest), /비밀|secret|Bash|kim/, '경로는 cwd 칸에만');
  await run({}, { MOIDA_BY_MODA: '1' });
  await run({}, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' });
  assert.equal(heard.length, 2, 'Moda와 스크립트가 띄운 것은 세지 않는다');
  // 고친 파일 (5p-6): 편집 도구가 끝났을 때 경로만. 내용은 싣지 않는다
  const edit = (tool_name: string, tool_input: unknown, hook_event_name = 'PostToolUse') =>
    run({ hook_event_name, tool_name, tool_input });
  await edit('Edit', { file_path: '/home/kim/work/moida/a.ts', new_string: '비밀 계획' });
  await edit('Read', { file_path: '/home/kim/work/moida/b.ts' });
  await edit('Write', { file_path: '/home/kim/work/moida/c.ts' }, 'PermissionRequest');
  const patch = [
    '*** Begin Patch',
    '*** Update File: src/d.ts',
    '*** Move to: src/e.ts',
    '-비밀 계획',
    '*** Add File: ../f.ts',
    '*** End Patch',
  ].join('\n');
  await edit('apply_patch', { command: ['apply_patch', patch] });
  const at = '/home/kim/work';
  assert.deepEqual(
    heard.slice(2).map((e) => e.files),
    [[`${at}/moida/a.ts`], [], [], [`${at}/moida/src/d.ts`, `${at}/moida/src/e.ts`, `${at}/f.ts`]],
  );
  assert.doesNotMatch(JSON.stringify(heard.slice(2)), /비밀/);
  power.halt();
  const from = Date.now();
  assert.equal(await run({}), '0');
  assert.ok(Date.now() - from < 1_500, '앱이 꺼져 있으면 바로 끝난다');
});
