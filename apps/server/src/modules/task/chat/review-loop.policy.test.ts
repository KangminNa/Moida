import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ReviewStage } from './chat.view';
import { ChatResult } from './chat-result.policy';
import { ChatReview } from './chat-review.policy';
import { ModaCheck } from './moda-check.policy';
import { ReviewLoop, type ReviewLoopInput } from './review-loop.policy';

// 검토 루프 하나 (Moda 2 S4a): 기계 검사 → 검토 점수 → Moda 판단을 차례로, 떨어지면 고치고 처음부터,
// 정체면 한 번 방법을 바꾸고, 한도 · 다시 정체 · 그만이면 멈춘다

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

const base: ReviewLoopInput = {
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

describe('ReviewLoop', () => {
  test('루프를 도는 회차: 카드에 실을 것이 있거나 받을 것이 빠졌다 (짧은 답만이면 돌지 않는다)', () => {
    assert.equal(ReviewLoop.gated(1, false), true);
    assert.equal(ReviewLoop.gated(0, true), true);
    assert.equal(ReviewLoop.gated(0, false), false);
  });

  test('1단계: 받을 것이 빠졌으면 러너 검사와 함께 떨어진다', () => {
    const judged = ReviewLoop.judge({
      ...base,
      missing: ['받을 것(HTML)이 결과에 없음: .html 결과물'],
      qa: ['결과 화면: 찍지 못함'],
    });
    assert.equal(judged.step, ChatResult.QA_FIX);
    assert.deepEqual(judged.stages[0]?.notes, [
      '받을 것(HTML)이 결과에 없음: .html 결과물',
      '결과 화면: 찍지 못함',
    ]);
  });

  test('1단계: 떨어진 검사 · 찍지 못함 · 미검증은 통과가 아니다', () => {
    const failed = ReviewLoop.qaOf([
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
    assert.deepEqual(ReviewLoop.qaOf(results), [], '배포 뒤 확인할 것은 1단계를 떨어뜨리지 않는다');
    const after = ReviewLoop.afterDeployOf(results);
    assert.equal(after.length, 2, '같은 것은 한 번');
    const judged = ReviewLoop.judge({ ...base, afterDeploy: after });
    assert.deepEqual(judged.stages[0], {
      stage: ReviewLoop.QA,
      ok: true,
      notes: after,
      score: null,
    });
    assert.match(ModaCheck.acceptFields([], null, after).afterDeploy ?? '', /^- api\.example\.com/);
    assert.equal(ModaCheck.acceptFields([], null).afterDeploy, null);
    assert.equal(
      ModaCheck.askedAdmin('배포 뒤 확인할 것: api.example.com의 실제 응답'),
      null,
      '목록으로 적는 것은 관리자에게 맡기는 말이 아니다',
    );
  });

  test('관리자에게 테스트를 맡기는 말을 찾는다 (실제 답) · 승인 안내는 아니다', () => {
    const real =
      '앱에서 삭제를 눌러 본 적은 없어서 실제로 지워지는지 확인하지 못했습니다. 새로고침해서 삭제해 보시고 알려 주세요';
    assert.ok(ModaCheck.askedAdmin(real));
    assert.ok(ModaCheck.askedAdmin('화면에서 확인해 주세요'));
    assert.ok(ModaCheck.askedAdmin('버튼을 눌러 보시고 말씀해 주세요'));
    assert.equal(ModaCheck.askedAdmin('결과 카드에서 승인하면 공개돼요'), null);
  });

  test('3단계: 확인하지 못한 조건 · 관리자에게 테스트를 맡긴 답 · 조건 없는 통과는 떨어진다', () => {
    assert.equal(ModaCheck.acceptOf(PASS, '삭제 기능을 고쳤어요').verdict, ChatReview.PASS);
    const unverified = ModaCheck.acceptOf(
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
    const asked = ModaCheck.acceptOf(PASS, '고쳤어요. 새로고침해서 삭제해 보시고 알려 주세요');
    assert.equal(asked.verdict, ChatReview.FIX);
    assert.match(asked.fixes.join('\n'), /관리자에게 테스트를 맡김/);
    const empty = ModaCheck.acceptOf(JSON.stringify({ verdict: 'pass', checklist: [] }), '-');
    assert.equal(empty.verdict, ChatReview.FIX);
    assert.equal(ModaCheck.acceptOf('그냥 좋아요', '-').verdict, ChatReview.UNKNOWN);
  });

  test('단계는 차례로: QA가 떨어지면 검토자 없이 고치고, 통과하면 검토자 → 대표 확인 → 카드', () => {
    const qa = ReviewLoop.judge({ ...base, qa: ['앱 QA: 삭제 안 됨'] });
    assert.equal(qa.step, ChatResult.QA_FIX);
    assert.deepEqual(
      qa.stages.map((s) => [s.stage, s.ok]),
      [['qa', false]],
    );
    assert.equal(ReviewLoop.judge(base).step, ChatResult.REVIEW);
    const reviewed = { ...base, reviewStatus: 'done', review: ChatReview.parse(PASS) };
    assert.equal(
      ReviewLoop.judge({ ...reviewed, review: ChatReview.parse(FIX) }).step,
      ChatResult.REVIEW_FIX,
    );
    assert.equal(ReviewLoop.judge(reviewed).step, ChatResult.ACCEPT);
    const accepted = { ...reviewed, acceptStatus: 'done', accept: ModaCheck.acceptOf(PASS, '-') };
    const card = ReviewLoop.judge(accepted);
    assert.equal(card.step, ChatResult.CARD);
    const trail = ReviewLoop.trail([], card.stages, card.stopped);
    assert.deepEqual([trail.passed, trail.stopped, trail.rounds[0]?.length], [true, null, 3]);
  });

  test('한도를 다 쓰거나 고쳐도 점수가 오르지 않으면 · 승인을 기다리는 회차면 멈추고 통과가 아니다', () => {
    const failing = { ...base, reviewStatus: 'done', review: ChatReview.parse(FIX) };
    const round: ReviewStage[] = [
      { stage: 'qa', ok: true, notes: [], score: null },
      { stage: 'review', ok: false, notes: ['삭제 버튼을 단다'], score: 2 },
    ];
    const cap = ReviewLoop.judge({ ...failing, before: [round, round] });
    assert.deepEqual([cap.step, cap.stopped], [ChatResult.CARD, 'rounds'], '처음 회차까지 3회차');
    const stalled = ReviewLoop.judge({ ...failing, before: [round] });
    assert.deepEqual(
      [stalled.step, stalled.stopped, stalled.replan],
      [ChatResult.REVIEW_FIX, null, true],
      '처음 정체면 방법을 바꿔 다시',
    );
    const again = ReviewLoop.judge({ ...failing, before: [round], replanned: true });
    assert.deepEqual([again.step, again.stopped], [ChatResult.CARD, 'stalled'], '또 정체면 멈춤');
    const unread = ReviewLoop.judge({
      ...base,
      reviewStatus: 'done',
      review: ChatReview.parse('좋아요'),
    });
    assert.deepEqual(
      [unread.step, unread.stopped],
      [ChatResult.CARD, 'unfinished'],
      '읽지 못한 판정은 고치지 않는다',
    );
    const waiting = ReviewLoop.judge({ ...failing, root: 'waiting' });
    assert.deepEqual(
      [waiting.step, waiting.stopped],
      [ChatResult.REVIEW_FIX, null],
      '승인만 기다리는 회차도 고친다 (기다리는 승인은 서버가 거둔다)',
    );
    const trail = ReviewLoop.trail([round], cap.stages, cap.stopped);
    assert.deepEqual([trail.passed, trail.stopped, trail.rounds.length], [false, 'rounds', 2]);
  });

  test('Moda 판단의 next: stop이면 바로 멈추고, replan이면 방법을 바꿔 다시', () => {
    const reviewed = { ...base, reviewStatus: 'done', review: ChatReview.parse(PASS) };
    const fail = (next: string) =>
      ReviewLoop.judge({
        ...reviewed,
        acceptStatus: 'done',
        accept: ModaCheck.acceptOf(JSON.stringify({ ...JSON.parse(FIX), next }), '-'),
      });
    assert.deepEqual([fail('stop').step, fail('stop').stopped], [ChatResult.CARD, 'stopped']);
    assert.deepEqual([fail('replan').step, fail('replan').replan], [ChatResult.ACCEPT_FIX, true]);
    assert.deepEqual([fail('').step, fail('').replan], [ChatResult.ACCEPT_FIX, false]);
  });

  test('방법을 바꾼 회차: payload에 남기고 이어진 고친 회차에서 찾는다', () => {
    const replanned = ReviewLoop.stamp([], true)({ chat: { fix: true, fixBy: 'review' } });
    const fixed = ReviewLoop.stamp([])({ chat: { fix: true, fixBy: 'review' } });
    const plain = { payload: { chat: { chatId: 'c' } } };
    assert.equal(ReviewLoop.replannedIn([plain, { payload: replanned }, { payload: fixed }]), true);
    assert.equal(ReviewLoop.replannedIn([{ payload: replanned }, plain]), false);
  });

  test('고친 회차의 기록: payload에 남기고 이어진 고친 회차에서 오래된 것부터 읽는다', () => {
    const stages: ReviewStage[] = [
      { stage: 'qa', ok: false, notes: ['앱 QA: 떨어짐'], score: null },
    ];
    const payload = ReviewLoop.stamp(stages)({ chat: { chatId: 'c', fix: true, fixBy: 'qa' } });
    const plain = { payload: { chat: { chatId: 'c' } } };
    const setting = { payload: { chat: { fix: true, fixBy: 'setting' } } };
    assert.deepEqual(ReviewLoop.roundsIn([plain, { payload }, setting, { payload }]), [
      stages,
      stages,
    ]);
    assert.deepEqual(ReviewLoop.roundsIn([{ payload }, plain]), []);
  });

  test('회차는 처음 회차를 포함해 review_rounds번, 끝나면 가장 나은 회차를 고른다 (2026-12-08)', () => {
    const stage = (name: string, ok: boolean, score: number | null): ReviewStage => ({
      stage: name,
      ok,
      notes: ok ? [] : ['고칠 것'],
      score,
    });
    const qaFail = [stage('qa', false, null)];
    const review2 = [stage('qa', true, null), stage('review', false, 2)];
    const review4 = [stage('qa', true, null), stage('review', false, 4)];
    assert.equal(ReviewLoop.best([review2, review4, qaFail]), 1, '통과한 단계 수 → 점수');
    assert.equal(ReviewLoop.best([review4, review4]), 1, '같으면 나중 회차');
    assert.equal(ReviewLoop.best([]), null);
    const trail = ReviewLoop.trail([review2, review4], qaFail, 'rounds');
    assert.deepEqual([trail.passed, trail.best], [false, 1]);
    const passed = ReviewLoop.trail(
      [review2],
      [stage('qa', true, null), stage('review', true, 5), stage('accept', true, 5)],
      null,
    );
    assert.deepEqual([passed.passed, passed.best], [true, 1], '통과하면 그 회차 (일찍 끝)');
    assert.match(String(ReviewLoop.history([review2, review4])), /2회차 \(지금까지 가장 나음\)/);
    const one = ReviewLoop.judge({
      ...base,
      reviewStatus: 'done',
      review: ChatReview.parse(FIX),
      roundsMax: 1,
    });
    assert.deepEqual([one.step, one.stopped], [ChatResult.CARD, 'rounds'], '1회차면 고치지 않는다');
  });

  test('이번 루프의 회차 작업: 끝의 고친 회차들과 그 앞의 처음 회차', () => {
    const turn = (id: string, fix: boolean) => ({
      id,
      payload: { chat: fix ? { fix: true } : {} },
    });
    const turns = [turn('a', false), turn('b', false), turn('c', true), turn('d', true)];
    assert.deepEqual(
      ReviewLoop.turnsIn(turns).map((t) => t.id),
      ['b', 'c', 'd'],
    );
  });
});

describe('가장 나은 회차의 결과물 (ChatResult.superseded, 2026-12-08)', () => {
  test('같은 이름은 마지막 것만, upTo가 있으면 그 앞(가장 나은 회차까지)의 것', () => {
    const made = [
      { id: '01-a', name: 'index.html' },
      { id: '02-b', name: 'index.html' },
      { id: '03-c', name: 'index.html' },
      { id: '04-d', name: 'notes.html' },
    ];
    assert.deepEqual(
      ChatResult.superseded(made).map((o) => o.id),
      ['01-a', '02-b'],
    );
    assert.deepEqual(
      ChatResult.superseded(made, '03').map((o) => o.id),
      ['01-a', '03-c'],
      '3회차 앞까지의 index.html, 그 뒤에만 있는 이름은 그대로',
    );
  });
});
