import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LiveRuns } from './live-runs';
import type { RunStop } from './run-stop';

// 같은 일을 다시 빌리면 앞 실행이 물러나고, 그 끝을 기다린 뒤 새 실행이 시작한다 (2026-12-24)

/** 멈추라는 말을 듣고 endMs 뒤에 끝나는 일 */
class Desk {
  readonly log: string[] = [];
  readonly stops: RunStop[] = [];

  work(name: string, endMs = 5) {
    return async (stop: RunStop): Promise<void> => {
      this.stops.push(stop);
      this.log.push(`${name} 시작`);
      if (!stop.aborted)
        await new Promise<void>((done) =>
          stop.signal.addEventListener('abort', () => setTimeout(done, endMs), { once: true }),
        );
      this.log.push(`${name} 끝: ${stop.ending.note}`);
    };
  }
}

const OVER = '다른 실행이 이 일을 맡았어요';
const OFF = '러너가 멈춰요';
const settled = () => new Promise((done) => setTimeout(done, 5));

describe('같은 일을 다시 빌린 실행 (LiveRuns)', () => {
  test('앞 실행을 물리고 그 끝을 기다린 뒤 시작한다. 다른 일은 건드리지 않는다', async () => {
    const off = new AbortController();
    const [runs, desk] = [new LiveRuns(off.signal), new Desk()];
    const other = runs.take('b', desk.work('다른 일'));
    const first = runs.take('a', desk.work('1', 30));
    await settled();
    const second = runs.take('a', desk.work('2'));
    await first;
    await settled();
    assert.deepEqual(desk.log, ['다른 일 시작', '1 시작', `1 끝: ${OVER}`, '2 시작']);
    off.abort();
    await Promise.all([second, other]);
    // 러너가 멈춘 실행은 일을 돌려준다
    assert.deepEqual(desk.log.slice(4).sort(), [`2 끝: ${OFF}`, `다른 일 끝: ${OFF}`]);
    assert.deepEqual(
      desk.stops.map((s) => s.ending.releaseReason),
      [OFF, null, OFF],
    );
  });

  test('기다리는 사이 또 다시 빌리면 가운데 실행은 시작하지 않고, 마지막이 첫 실행의 끝을 기다린다', async () => {
    const off = new AbortController();
    const [runs, desk] = [new LiveRuns(off.signal), new Desk()];
    const first = runs.take('a', desk.work('1', 40));
    await settled();
    const second = runs.take('a', desk.work('2'));
    await settled();
    const third = runs.take('a', desk.work('3'));
    await Promise.all([first, second]);
    await settled();
    assert.deepEqual(desk.log, ['1 시작', `1 끝: ${OVER}`, '3 시작']);
    off.abort();
    await third;
  });

  test('앞 실행이 끝나지 않으면 정한 만큼만 기다린다', async () => {
    const off = new AbortController();
    const [runs, desk] = [new LiveRuns(off.signal, 20), new Desk()];
    const first = runs.take('a', desk.work('1', 200));
    const second = runs.take('a', desk.work('2'));
    await new Promise((done) => setTimeout(done, 60));
    assert.deepEqual(desk.log, ['1 시작', '2 시작']);
    off.abort();
    await Promise.all([first, second]);
  });

  test('실패한 실행의 자리도 비고, 다음 실행을 막지 않는다', async () => {
    const [runs, desk] = [new LiveRuns(new AbortController().signal), new Desk()];
    await assert.rejects(
      runs.take('a', async () => {
        throw new Error('못 했어요');
      }),
      /못 했어요/,
    );
    const off = new AbortController();
    const again = runs.take('a', async (stop) => {
      desk.log.push(stop.replaced ? '물러남' : '시작');
      off.abort();
    });
    await again;
    assert.deepEqual(desk.log, ['시작']);
  });
});
