import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CdpHold, type HoldRelay } from './cdp-hold';

// 내가 하기 (2026-12-01): 사람이 쥔 동안 관문이 AI의 명령을 붙잡고, 풀리면 읽기는 보내고 움직임은 다시 읽으라고 답한다

const cmd = (id: number, method: string, sessionId?: string) =>
  JSON.stringify({ id, method, ...(sessionId ? { sessionId } : {}) });
const NOW = 1_000_000;

describe('CdpHold', () => {
  test('쥐지 않았으면 모두 보낸다', () => {
    const hold = new CdpHold();
    const relay = hold.take(cmd(1, 'Input.dispatchMouseEvent'), () => {}, NOW);
    assert.equal(relay?.up, cmd(1, 'Input.dispatchMouseEvent'));
  });

  test('쥔 동안 움직임 · 읽기는 모으고, 준비 명령은 보낸다 (사람이 연 탭이 멈추지 않게)', () => {
    const hold = new CdpHold();
    hold.set(NOW + 60_000, NOW);
    const later: HoldRelay[] = [];
    const keep = (r: HoldRelay) => later.push(r);
    assert.equal(hold.take(cmd(1, 'Input.dispatchMouseEvent', 's1'), keep, NOW), null);
    assert.equal(hold.take(cmd(2, 'Runtime.callFunctionOn'), keep, NOW), null);
    const wake = hold.take(cmd(3, 'Runtime.runIfWaitingForDebugger'), keep, NOW);
    assert.equal(wake?.up, cmd(3, 'Runtime.runIfWaitingForDebugger'));
    // 넘겨주면: 움직임은 보내지 않고 다시 읽으라고 답하고, 읽기는 보낸다
    assert.equal(hold.set(null, NOW + 1_000), true);
    assert.equal(later.length, 2);
    const answered = JSON.parse(later[0]?.down ?? '{}');
    assert.deepEqual(
      [answered.id, answered.sessionId, answered.error.message],
      [1, 's1', CdpHold.NOTE],
    );
    assert.equal(later[1]?.up, cmd(2, 'Runtime.callFunctionOn'));
    // 이미 알렸으니 다음 움직임은 그대로
    assert.equal(
      hold.take(cmd(4, 'Input.insertText'), keep, NOW + 2_000)?.up,
      cmd(4, 'Input.insertText'),
    );
  });

  test('모아 둔 움직임이 없었으면 풀린 뒤 첫 움직임 하나에 다시 읽으라고 답한다', () => {
    const hold = new CdpHold();
    hold.set(NOW + 60_000, NOW);
    hold.set(null, NOW + 1_000);
    const first = hold.take(cmd(5, 'Page.navigate'), () => {}, NOW + 2_000);
    assert.equal(first?.up, null);
    assert.match(first?.down ?? '', /다시 읽고/);
    assert.equal(
      hold.take(cmd(6, 'Page.navigate'), () => {}, NOW + 3_000)?.up,
      cmd(6, 'Page.navigate'),
    );
  });

  test('기한이 지나면 쥐지 않은 것과 같다', () => {
    const hold = new CdpHold();
    hold.set(NOW + 10, NOW);
    assert.equal(hold.held(NOW + 5), true);
    assert.equal(hold.held(NOW + 11), false);
    assert.equal(hold.set(NOW - 1, NOW), true, '지난 시각은 풀림');
    hold.close();
  });
});
