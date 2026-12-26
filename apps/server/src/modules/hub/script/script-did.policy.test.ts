import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScriptDidPolicy } from './script-did.policy';

// 앱이 보낸 결과에서 정한 칸만 남긴다 (D1c-1, docs/허브.md 5m장)

const keep = (did: unknown) => ScriptDidPolicy.keep({ status: 'done', did });

test('정한 칸만 남기고 모르는 까닭은 gave_up', () => {
  assert.deepEqual(
    keep({
      done: false,
      why: '민준이 없어요',
      app: 'KakaoTalk',
      with: '민준',
      text: '비밀',
      turns: 7.4,
      ms: 31_000,
      model: 'sonnet',
      pressed: 9,
      named: 7,
      routine: -3,
      routineNames: ['민준'],
      steps: { done: 1, total: 3, left: ['비밀'] },
    }),
    {
      status: 'done',
      did: {
        done: false,
        why: 'gave_up',
        app: 'kakaotalk',
        turns: 7,
        ms: 31_000,
        model: 'sonnet',
        pressed: 9,
        named: 7,
        routine: 0,
        steps: { done: 1, total: 3 },
      },
    },
  );
});

test('해냈으면 까닭이 없고, 사이트가 앱보다 먼저, 이름이 아닌 것은 비운다', () => {
  assert.deepEqual(
    keep({ done: true, why: 'loop', app: 'chrome', site: 'Mail.Example.com', turns: -1, ms: 'x' }),
    { status: 'done', did: { done: true, site: 'mail.example.com', turns: 0, ms: 0 } },
  );
  assert.deepEqual(keep({ done: true, app: '<b>', model: '모델', turns: 1, ms: 1 }), {
    status: 'done',
    did: { done: true, turns: 1, ms: 1 },
  });
});

test('Chrome 직접 연결을 썼는지는 정한 값만 남긴다', () => {
  const of = (way: unknown) => keep({ done: true, turns: 1, ms: 1, way });
  assert.deepEqual(of('page'), {
    status: 'done',
    did: { done: true, turns: 1, ms: 1, way: 'page' },
  });
  assert.deepEqual(of('다른 것'), { status: 'done', did: { done: true, turns: 1, ms: 1 } });
});

test('읽을 수 없는 결과는 뺀다', () => {
  for (const bad of [undefined, null, 'did', 3, { done: 'yes' }])
    assert.deepEqual(keep(bad), { status: 'done' });
});
