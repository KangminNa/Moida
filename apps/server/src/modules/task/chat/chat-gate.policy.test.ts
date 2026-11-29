import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ChatGateStage } from './chat.view';
import { ChatGate, type ChatGateInput } from './chat-gate.policy';
import { ChatResult } from './chat-result.policy';
import { ChatReview } from './chat-review.policy';

// 전달 전 검토 (2026-11-29): 기계 검사 · QA → 검토자 → 대표 확인을 차례로, 떨어지면 고치고 처음부터, 한도 · 정체면 멈춘다

const PASS = JSON.stringify({
  verdict: 'pass',
  summary: '조건을 채움',
  checklist: [{ item: '삭제 기능', score: 5, ok: true, note: '앱 QA가 눌러 봄' }],
});
const FIX = JSON.stringify({
  verdict: 'fix',
  summary: '빠짐',
  checklist: [{ item: '삭제 기능', score: 2, ok: false, note: '버튼이 없음' }],
  fixes: ['삭제 버튼을 단다'],
});

const base: ChatGateInput = {
  root: 'done',
  qa: [],
  reviewer: true,
  reviewStatus: null,
  review: null,
  acceptStatus: null,
  accept: null,
  before: [],
  roundsMax: 3,
};

describe('ChatGate', () => {
  test('만든 것을 내는 회차만: 카드에 실을 것이 있고 받을 것이 짧은 답이 아니다', () => {
    assert.equal(ChatGate.gated('file', 1), true);
    assert.equal(ChatGate.gated(null, 2), true);
    assert.equal(ChatGate.gated('answer', 1), false);
    assert.equal(ChatGate.gated('html', 0), false);
  });

  test('1단계: 떨어진 검사 · 찍지 못함 · 미검증은 통과가 아니다', () => {
    const failed = ChatGate.qaOf([
      {
        checks: [
          { name: '결과물 파일', ok: true, how: '열어 봄', retried: false },
          { name: '결과 화면', ok: false, how: '찍지 못함', retried: false },
          { name: '앱 QA', ok: true, how: '미검증 2개', retried: false },
        ],
      },
      { text: '검사 없음' },
    ]);
    assert.deepEqual(failed, ['결과 화면: 찍지 못함', '앱 QA: 미검증 2개']);
  });

  test('앱 QA의 배포 뒤 확인할 것: 떨어진 것이 아니라 QA 단계의 메모 · 대표 확인의 자리로 간다', () => {
    const results = [
      {
        checks: [{ name: '앱 QA', ok: true, how: '기능 3/3 통과 · 배포 뒤 확인할 것 2개' }],
        qa: {
          afterDeploy: [
            'api.example.com의 실제 응답 (QA는 테스트용 응답)',
            '비밀값 API_KEY: 앱 관리 › 함수에서 넣은 실제 값 (QA는 테스트용 값)',
          ],
        },
      },
      { checks: [], qa: { afterDeploy: ['api.example.com의 실제 응답 (QA는 테스트용 응답)'] } },
    ];
    assert.deepEqual(ChatGate.qaOf(results), [], '배포 뒤 확인할 것은 1단계를 떨어뜨리지 않는다');
    const after = ChatGate.afterDeployOf(results);
    assert.equal(after.length, 2, '같은 것은 한 번');
    const judged = ChatGate.judge({ ...base, afterDeploy: after });
    assert.deepEqual(judged.stages[0], { stage: ChatGate.QA, ok: true, notes: after, score: null });
    assert.match(ChatGate.acceptFields([], null, after).afterDeploy ?? '', /^- api\.example\.com/);
    assert.equal(ChatGate.acceptFields([], null).afterDeploy, null);
    assert.equal(
      ChatGate.askedAdmin('배포 뒤 확인할 것: api.example.com의 실제 응답'),
      null,
      '목록으로 적는 것은 관리자에게 맡기는 말이 아니다',
    );
  });

  test('관리자에게 테스트를 맡기는 말을 찾는다 (실제 답) · 승인 안내는 아니다', () => {
    const real =
      '앱에서 삭제를 눌러 본 적은 없어서 실제로 지워지는지 확인하지 못했습니다. 새로고침해서 삭제해 보시고 알려 주세요';
    assert.ok(ChatGate.askedAdmin(real));
    assert.ok(ChatGate.askedAdmin('화면에서 확인해 주세요'));
    assert.ok(ChatGate.askedAdmin('버튼을 눌러 보시고 말씀해 주세요'));
    assert.equal(ChatGate.askedAdmin('결과 카드에서 승인하면 공개돼요'), null);
  });

  test('3단계: 확인하지 못한 조건 · 관리자에게 테스트를 맡긴 답 · 조건 없는 통과는 떨어진다', () => {
    assert.equal(ChatGate.acceptOf(PASS, '삭제 기능을 고쳤어요').verdict, ChatReview.PASS);
    const unverified = ChatGate.acceptOf(
      JSON.stringify({
        verdict: 'pass',
        checklist: [
          { item: '삭제 기능', score: 4, ok: true, note: '확인하지 못함: 눌러 보지 않음' },
        ],
      }),
      '고쳤어요',
    );
    assert.equal(unverified.verdict, ChatReview.FIX);
    assert.deepEqual(
      unverified.checklist.map((l) => [l.ok, l.score]),
      [[false, 2]],
    );
    assert.match(unverified.fixes.join('\n'), /삭제 기능: 확인하지 못함/);
    const asked = ChatGate.acceptOf(PASS, '고쳤어요. 새로고침해서 삭제해 보시고 알려 주세요');
    assert.equal(asked.verdict, ChatReview.FIX);
    assert.match(asked.fixes.join('\n'), /관리자에게 테스트를 맡김/);
    const empty = ChatGate.acceptOf(JSON.stringify({ verdict: 'pass', checklist: [] }), '-');
    assert.equal(empty.verdict, ChatReview.FIX);
    assert.equal(ChatGate.acceptOf('그냥 좋아요', '-').verdict, ChatReview.UNKNOWN);
  });

  test('단계는 차례로: QA가 떨어지면 검토자 없이 고치고, 통과하면 검토자 → 대표 확인 → 카드', () => {
    const qa = ChatGate.judge({ ...base, qa: ['앱 QA: 삭제 안 됨'] });
    assert.equal(qa.step, ChatResult.QA_FIX);
    assert.deepEqual(
      qa.stages.map((s) => [s.stage, s.ok]),
      [['qa', false]],
    );
    assert.equal(ChatGate.judge(base).step, ChatResult.REVIEW);
    const reviewed = { ...base, reviewStatus: 'done', review: ChatReview.parse(PASS) };
    assert.equal(
      ChatGate.judge({ ...reviewed, review: ChatReview.parse(FIX) }).step,
      ChatResult.REVIEW_FIX,
    );
    assert.equal(ChatGate.judge(reviewed).step, ChatResult.ACCEPT);
    const accepted = { ...reviewed, acceptStatus: 'done', accept: ChatGate.acceptOf(PASS, '-') };
    const card = ChatGate.judge(accepted);
    assert.equal(card.step, ChatResult.CARD);
    const trail = ChatGate.trail([], card.stages, card.stopped);
    assert.deepEqual([trail.passed, trail.stopped, trail.rounds[0]?.length], [true, null, 3]);
  });

  test('한도를 다 쓰거나 고쳐도 점수가 오르지 않으면 · 승인을 기다리는 회차면 멈추고 통과가 아니다', () => {
    const failing = { ...base, reviewStatus: 'done', review: ChatReview.parse(FIX) };
    const round: ChatGateStage[] = [
      { stage: 'qa', ok: true, notes: [], score: null },
      { stage: 'review', ok: false, notes: ['삭제 버튼을 단다'], score: 2 },
    ];
    const cap = ChatGate.judge({ ...failing, before: [round, round, round] });
    assert.deepEqual([cap.step, cap.stopped], [ChatResult.CARD, 'rounds']);
    const stalled = ChatGate.judge({ ...failing, before: [round] });
    assert.deepEqual([stalled.step, stalled.stopped], [ChatResult.CARD, 'stalled']);
    const unread = ChatGate.judge({
      ...base,
      reviewStatus: 'done',
      review: ChatReview.parse('좋아요'),
    });
    assert.deepEqual(
      [unread.step, unread.stopped],
      [ChatResult.CARD, 'unfinished'],
      '읽지 못한 판정은 고치지 않는다',
    );
    const waiting = ChatGate.judge({ ...failing, root: 'waiting' });
    assert.deepEqual([waiting.step, waiting.stopped], [ChatResult.CARD, 'waiting']);
    const trail = ChatGate.trail([round], cap.stages, cap.stopped);
    assert.deepEqual([trail.passed, trail.stopped, trail.rounds.length], [false, 'rounds', 2]);
  });

  test('고친 회차의 기록: payload에 남기고 이어진 고친 회차에서 오래된 것부터 읽는다', () => {
    const stages: ChatGateStage[] = [
      { stage: 'qa', ok: false, notes: ['앱 QA: 떨어짐'], score: null },
    ];
    const payload = ChatGate.stamp(stages)({ chat: { chatId: 'c', fix: true, fixBy: 'qa' } });
    const plain = { payload: { chat: { chatId: 'c' } } };
    const setting = { payload: { chat: { fix: true, fixBy: 'setting' } } };
    assert.deepEqual(ChatGate.roundsIn([plain, { payload }, setting, { payload }]), [
      stages,
      stages,
    ]);
    assert.deepEqual(ChatGate.roundsIn([{ payload }, plain]), []);
  });
});
