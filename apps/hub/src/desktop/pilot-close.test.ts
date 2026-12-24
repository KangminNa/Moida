import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPilot } from './pilot-answer';
import { PilotReading } from './pilot-reading';
import { sameWords } from './same-words';

// 크게 보고 읽기 · 보낸 글 확인 (V5a, docs/허브.md 5z-1장)

const plan = (more: object) => readPilot(JSON.stringify({ say: '', do: [], done: true, ...more }));

test('zoom 명령: 네모는 뒤집혀 와도 바로 읽고, 모양이 틀리면 답 전체를 못 읽은 것으로 본다', () => {
  assert.deepEqual(readPilot('{"do":[{"zoom":[900,400,300,80]}]}')?.acts, [
    { kind: 'zoom', box: [300, 80, 900, 400] },
  ]);
  for (const bad of ['[1,2,3]', '[1,2,3,"4"]', '"대화창"'])
    assert.equal(readPilot(`{"do":[{"zoom":${bad}}]}`), null);
});

test('읽기: 크게 보지 않고 옮긴 글은 한 번 돌려보내고, 그래도 그대로면 rough로 적는다', () => {
  const r = new PilotReading();
  r.add(plan({ read: { with: '김민준', text: '나: 붙게요' } }));
  assert.match(String(r.owes()), /zoom/);
  assert.equal(r.owes(), null);
  assert.equal(r.view().rough, true);
  r.closer();
  r.add(plan({ read: { with: '김민준', text: '나: 볼게요' } }));
  assert.deepEqual(r.view(), { with: '김민준', read: '나: 볼게요' });
});

test('보내기: 크게 본 뒤 뜬 글이 친 글과 같아야 seen이다', () => {
  const sent = (shown: string | null, near = true, still = false) => {
    const r = new PilotReading();
    r.sent('김민준', '네 2시에\n볼게요');
    if (still) r.still();
    if (near) r.closer();
    r.add(plan(shown === null ? {} : { sent: shown }));
    return { owes: r.owes(), state: (r.view().sent as { state: string }).state };
  };
  assert.deepEqual(sent('네 2시에 볼게요'), { owes: null, state: 'seen' });
  assert.deepEqual(sent('앞에 보낸 말'), { owes: null, state: 'unseen' });
  assert.deepEqual(sent(''), { owes: null, state: 'unseen' });
  // 크게 보기 전의 답은 믿지 않고 한 번 시킨다
  const early = sent('네 2시에 볼게요', false);
  assert.equal(early.state, 'unseen');
  assert.match(String(early.owes), /다시 보내지 않습니다/);
  assert.match(String(sent(null).owes), /zoom/);
  // 같은 글이 앞에도 있었다: 화면이 그대로면 보낸 것이 아니다
  assert.deepEqual(sent('네 2시에 볼게요', true, true), { owes: null, state: 'unseen' });
});

test('같은 글: 띄어쓰기는 보지 않고, 긴 글은 앞부분만 보여도 되며, 짧은 글은 글자까지 같아야 한다', () => {
  assert.ok(sameWords('네 좋아요!\n이따 봐요', '네좋아요! 이따 봐요'));
  assert.ok(!sameWords('2시에 봬요', '3시에 봬요'));
  assert.ok(!sameWords('안녕', ''));
  const long = '가나다라마바사아자차'.repeat(20);
  assert.ok(sameWords(long, long.slice(0, 80)));
  assert.ok(!sameWords(long, long.slice(0, 20)));
  assert.ok(!sameWords('안녕하세요 반갑습니다', '안녕하세요 반갑습니다 그리고 하나 더 있어요'));
});
