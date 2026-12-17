import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import type { VerbContext } from '../hands';
import { DeskProcess } from './desk-client';
import { DesktopHand } from './desktop-hand';

// 진짜 창 시험 (H4d): 빌드한 손가락으로 메모장(Windows) · 텍스트 편집기(macOS)를 열고 읽고 치고 찍는다.
// 화면이 있는 컴퓨터에서만 돈다: MOIDA_DESK_SMOKE=1 일 때만 (CI의 Windows · macOS 칸, .github/workflows/ci.yml).
// 끝나면 연 앱을 끈다. 내 컴퓨터에서 돌리면 열려 있던 메모장도 꺼지니 CI에서만 쓴다

const ON = process.env.MOIDA_DESK_SMOKE === '1';
const APP = process.platform === 'win32' ? 'notepad' : 'TextEdit';
const LINE = 'Moida 손가락 시험 123';

function ctx(asked: string[]): VerbContext {
  return {
    signal: new AbortController().signal,
    scriptId: 'smoke',
    allows: () => true,
    ask: async (summary) => {
      asked.push(summary);
      return true;
    },
  };
}

function quit(): void {
  try {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/IM', 'notepad.exe', '/F'], { stdio: 'ignore' });
    else execFileSync('/usr/bin/pkill', ['-x', 'TextEdit'], { stdio: 'ignore' });
  } catch {
    // 이미 꺼졌다
  }
}

test('진짜 창: 열기 · 나무 · 글 · 키 · 찍기', { skip: !ON, timeout: 120_000 }, async (t) => {
  const path = DeskProcess.find();
  assert.ok(path, '손가락 실행 파일이 없어요 (MOIDA_HUB_DESK)');
  const desk = new DeskProcess(path);
  const hand = new DesktopHand(desk);
  const asked: string[] = [];
  const c = ctx(asked);
  const run = (verb: string, args: Record<string, unknown> = {}) => {
    const v = hand.verbs[verb];
    assert.ok(v, verb);
    return v.run(args, c) as Promise<Record<string, unknown>>;
  };
  t.after(() => {
    desk.close();
    quit();
  });

  const perm = (await desk.call('perm')) as Record<string, unknown>;
  console.log('perm', JSON.stringify(perm));
  assert.equal(perm.supported, true);
  if (process.platform === 'darwin' && perm.accessibility !== true) {
    t.skip('손쉬운 사용 권한이 없는 컴퓨터예요');
    return;
  }

  const opened = await run('open', { app: APP });
  console.log('open', JSON.stringify(opened));
  assert.equal(String(opened.app).toLowerCase(), APP.toLowerCase());

  const first = await run('tree');
  console.log(String(first.tree));
  const where = /- (textbox|document)\b[^\n]*\[ref=(d\d+)\]/.exec(String(first.tree));
  assert.ok(where, '글 칸이 나무에 없어요');

  const typed = await run('type', { ref: where[2], text: LINE });
  console.log('type', JSON.stringify(typed));
  const after = await run('read');
  console.log('read', JSON.stringify(after.text));
  assert.ok(String(after.text).includes(LINE), '친 글이 읽히지 않아요');

  // 대상 없이: 모두 고르고 지금 자리에 친다
  await run('key', { key: process.platform === 'win32' ? 'ctrl+a' : 'cmd+a' });
  await run('type', { text: 'second line' });
  const again = await run('read');
  console.log('read', JSON.stringify(again.text));
  assert.ok(String(again.text).includes('second line'));
  assert.ok(!String(again.text).includes(LINE), '모두 고르기가 듣지 않았어요');

  const shot = await run('shot').catch(
    (e: Error): Record<string, unknown> => ({ error: e.message }),
  );
  if (typeof shot.image === 'string') {
    assert.ok(shot.image.startsWith('/9j/'), 'JPEG이 아니에요');
    console.log('shot', shot.image.length);
  } else {
    // macOS는 화면 기록 권한이 따로다
    console.log('shot 건너뜀', JSON.stringify(shot));
    assert.equal(process.platform, 'darwin');
  }
  console.log(String((await run('tree')).tree));
});
