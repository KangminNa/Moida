import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ClaudeCli } from './claude-cli';
import { Job } from './job';
import { Json } from './json';
import { OverlapNote } from './overlap-note';
import { PromptPack } from './prompt-pack';

const dir = mkdtempSync(join(tmpdir(), 'notes-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const CHAT = '0193e000-0000-7000-8000-000000000124';
const file = join(dir, `${CHAT}.txt`);
const job = (chat: object = {}, folder: object = { workDir: '/w/shop' }) =>
  Job.from(
    Json.of({
      task: {
        ...{ id: 't1', kind: 'general', title: '쿠폰' },
        payload: { chat: { chatId: CHAT, turn: 2, ...chat }, ...folder },
      },
      instruction: '쿠폰을 고쳐 줘',
      agent: { name: 'Moda', role: '', tool: 'claude' },
      run_token: 'run-token',
    }),
  );
const pack = PromptPack.read(join(__dirname, '../../../skills'));

test('차례를 시작할 때 와 있는 글을 지시문에 한 번 붙인다', () => {
  writeFileSync(file, '지은도 a.ts를 고침\n\n');
  assert.equal(OverlapNote.onto(job({ reply: true }), dir).notes.length, job().notes.length);
  assert.match(OverlapNote.onto(job(), dir).prompt(pack, false), /지은도 a\.ts를 고침/);
  assert.deepEqual(readdirSync(dir), []);
  assert.doesNotMatch(OverlapNote.onto(job(), dir).prompt(pack, false), /지은/);
  writeFileSync(file, '어제 것');
  utimesSync(file, new Date(), new Date(Date.now() - OverlapNote.FRESH_MS - 1000));
  assert.doesNotMatch(OverlapNote.onto(job(), dir).prompt(pack, false), /어제 것/);
  assert.equal(existsSync(file), false);
  writeFileSync(file, '바깥 글');
  assert.doesNotMatch(OverlapNote.onto(job(), null).prompt(pack, false), /바깥 글/, '앱 밖의 러너');
  rmSync(file);
});

test('Claude가 일하는 동안 온 글은 파일을 만진 뒤의 훅이 한 번 붙인다', () => {
  assert.deepEqual(OverlapNote.hooks(job({}, {}), dir), [], '폴더가 없는 일');
  assert.deepEqual(OverlapNote.hooks(job(), null), []);
  const { hooks } = JSON.parse(
    ClaudeCli.settings(undefined, '/w/shop', OverlapNote.hooks(job(), dir)),
  );
  assert.equal(hooks.PostToolUse.length, 2, '비밀값 가리기는 그대로');
  assert.equal(hooks.PostToolUse[1].matcher, 'Read|Edit|Write');
  const [hook] = hooks.PostToolUse[1].hooks;
  const run = () => spawnSync(hook.command, hook.args, { input: '{}', encoding: 'utf8' }).stdout;
  assert.equal(run(), '');
  writeFileSync(file, '지은도 고침\n');
  assert.deepEqual(JSON.parse(run()).hookSpecificOutput, {
    hookEventName: 'PostToolUse',
    additionalContext: '지은도 고침',
  });
  assert.equal(run(), '');
});
