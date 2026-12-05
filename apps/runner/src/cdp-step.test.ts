import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CdpStep } from './cdp-step';

const cmd = (method: string, params: Record<string, unknown> = {}) =>
  JSON.stringify({ id: 1, method, params, sessionId: 's' });

describe('CdpStep: 관문을 지난 명령의 단계', () => {
  test('이름으로 나누고, 누르기만 자리를 담는다 (글은 담지 않는다)', () => {
    const click = CdpStep.classify(
      cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: 120.4, y: 33.6 }),
    );
    assert.deepEqual([click?.kind, click?.x, click?.y], ['click', 120, 34]);
    assert.equal(CdpStep.classify(cmd('Input.dispatchMouseEvent', { type: 'mouseMoved' })), null);
    assert.equal(
      CdpStep.classify(cmd('Input.dispatchMouseEvent', { type: 'mouseWheel' }))?.kind,
      'scroll',
    );
    const typed = CdpStep.classify(cmd('Input.insertText', { text: '비밀번호123' }));
    assert.equal(typed?.kind, 'type');
    assert.ok(!JSON.stringify(typed).includes('비밀번호'), '입력한 글은 담지 않는다');
    assert.equal(
      CdpStep.classify(cmd('Page.navigate', { url: 'https://a.com' }))?.kind,
      'navigate',
    );
    assert.equal(CdpStep.classify(cmd('Page.captureScreenshot'))?.kind, 'look');
    assert.equal(CdpStep.classify(cmd('Runtime.callFunctionOn'))?.kind, 'read');
    assert.equal(CdpStep.classify(cmd('Accessibility.getFullAXTree'))?.kind, 'read');
    assert.equal(CdpStep.classify(cmd('Network.enable')), null);
    assert.equal(CdpStep.classify('{깨진'), null);
  });

  test('움직임은 잠깐 읽기로 덮지 않고, 명령이 없었으면 알릴 단계가 없다', () => {
    const step = new CdpStep();
    assert.equal(step.take(), null);
    step.saw(cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1, y: 2 }), 1_000);
    step.saw(cmd('Runtime.evaluate'), 1_500);
    assert.equal(step.take()?.kind, 'click');
    assert.equal(step.take(), null, '지난 알림 뒤 명령이 없다');
    step.saw(cmd('Runtime.evaluate'), 1_000 + CdpStep.STICKY_MS + 1);
    assert.equal(step.take()?.kind, 'read');
  });

  test('단계가 바뀌면 기다림이 바로 끝난다', async () => {
    const step = new CdpStep();
    const stop = new AbortController();
    const started = Date.now();
    const waiting = step.wait(5_000, stop.signal);
    step.saw(cmd('Page.navigate'));
    await waiting;
    assert.ok(Date.now() - started < 1_000);
    stop.abort();
  });
});
