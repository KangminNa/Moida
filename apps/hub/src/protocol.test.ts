import assert from 'node:assert/strict';
import { test } from 'node:test';
import file from '../protocol.v1.json';
import { Protocol, ProtocolError } from './protocol';

// protocol.v1.json의 예시는 맞고 틀린 예시는 틀려야 한다. 서버(hub-protocol.test)도 같은 예시로 시험한다

test('예시 메시지는 모두 맞다', () => {
  for (const { dir, message } of file.examples)
    assert.deepEqual(Protocol.problems(dir as 'up' | 'down', message), [], message.type);
});

test('틀린 예시는 모두 틀리다', () => {
  for (const { dir, why, message } of file.invalid)
    assert.notDeepEqual(Protocol.problems(dir as 'up' | 'down', message), [], why);
});

test('봉투를 만들 때 모양이 틀리면 보내지 않는다', () => {
  const msg = Protocol.up('pause', { paused: true });
  assert.equal(msg.type, 'pause');
  assert.match(msg.id, /^[0-9a-f-]{36}$/);
  assert.throws(() => Protocol.up('pause', { paused: 'yes' }), ProtocolError);
  assert.throws(() => Protocol.up('state', { l2: { ready: true }, extra: 1 }), ProtocolError);
  // 배경 창 모드 (5i): 사람이 쉰 초
  assert.equal(Protocol.up('state', { l2: { ready: true }, user_idle_s: 12 }).type, 'state');
  assert.throws(
    () => Protocol.up('state', { l2: { ready: true }, user_idle_s: -1 }),
    ProtocolError,
  );
});

test('서버의 refused는 봉투가 아니어도 읽는다', () => {
  assert.deepEqual(Protocol.readDown({ type: 'refused', code: 'forbidden' }), {
    type: 'refused',
    code: 'forbidden',
  });
  assert.throws(() => Protocol.readDown({ type: 'script', id: 'x', data: {} }), ProtocolError);
});

test('단계는 exact와 intent 중 하나의 모양만', () => {
  assert.deepEqual(Protocol.problemsOf('step', { kind: 'intent', text: '메일 열기' }), []);
  assert.deepEqual(
    Protocol.problemsOf('step', { kind: 'exact', hand: 'browser', verb: 'open', args: {} }),
    [],
  );
  assert.notDeepEqual(Protocol.problemsOf('step', { kind: 'exact', text: '섞임' }), []);
  assert.notDeepEqual(Protocol.problemsOf('step', { kind: 'exact', hand: 'phone', verb: 'x' }), []);
});
