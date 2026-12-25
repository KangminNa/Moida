import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HookFiles } from './hook-files';
import { MaskSwitch } from './mask-switch';
import { ToolHook } from './tool-hook';

const NAME = 'moida-mask';

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'mask-switch-'));
  const views: { on: boolean; error: string | null }[] = [];
  const script = join(__dirname, '../../hooks', `${NAME}.mjs`);
  const files = new HookFiles(home, script, 'linux', process.execPath, {}, NAME);
  const hooks = ['PreToolUse', 'PostToolUse'].map(
    (event) =>
      new ToolHook('claude_code', files.bin, 'linux', {}, home, {
        name: NAME,
        event,
        matcher: '*',
      }),
  );
  const settings = join(home, '.claude/settings.json');
  return {
    home,
    views,
    files,
    settings,
    mask: new MaskSwitch(home, (v) => views.push(v), files, hooks),
    place: join(home, 'bin', `${NAME}.json`),
  };
}

test('켜면 훅 둘을 넣고, 끄면 우리 것만 뺀다', () => {
  const { home, mask, settings, views, files, place } = setup();
  mask.open();
  assert.equal(existsSync(join(home, 'bin')), false, '꺼져 있으면 아무것도 쓰지 않는다');
  mask.set(true);
  const got = JSON.parse(readFileSync(settings, 'utf8'));
  assert.deepEqual(Object.keys(got.hooks), ['PreToolUse', 'PostToolUse']);
  assert.equal(got.hooks.PostToolUse[0].matcher, '*');
  got.hooks.PostToolUse.push({ hooks: [{ type: 'command', command: 'mine' }] });
  writeFileSync(settings, JSON.stringify(got));

  const { key } = JSON.parse(readFileSync(place, 'utf8'));
  mask.open();
  assert.equal(JSON.parse(readFileSync(place, 'utf8')).key, key, '열쇠는 그대로');

  mask.set(false);
  const left = JSON.parse(readFileSync(settings, 'utf8'));
  assert.deepEqual(left.hooks, {
    PostToolUse: [{ hooks: [{ type: 'command', command: 'mine' }] }],
  });
  assert.equal(existsSync(files.bin), false);
  assert.equal(existsSync(place), false);
  assert.deepEqual(
    views.map((v) => v.on),
    [false, true, true, false],
  );
});

test('읽을 수 없는 설정이면 고치지 않고 까닭을 보인다', () => {
  const { mask, settings, views } = setup();
  mask.set(true);
  writeFileSync(settings, '{ 깨짐');
  mask.set(true);
  assert.equal(readFileSync(settings, 'utf8'), '{ 깨짐');
  assert.equal(views.at(-1)?.on, false);
  assert.match(views.at(-1)?.error ?? '', /읽을 수 없는/);
});

test('넣은 실행 파일이 도구의 결과를 가린다', { skip: process.platform === 'win32' }, () => {
  const { mask, files, place } = setup();
  mask.set(true);
  // 저장소에서는 가리는 스크립트가 .ts라 읽는 도구를 먼저 싣는다. 앱에 실은 것은 .js다
  assert.match(JSON.parse(readFileSync(place, 'utf8')).main, /mask-hook-main\.[jt]s$/);
  const run = spawnSync(files.bin, ['claude_code'], {
    input: JSON.stringify({
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_response: { stdout: 'DB_PASSWORD=hunter22hunter' },
    }),
    env: { ...process.env, NODE_OPTIONS: `-r ${require.resolve('@swc-node/register')}` },
    encoding: 'utf8',
  });
  assert.match(run.stdout, /DB_PASSWORD=\[비밀 \w{4}\]/);
});
