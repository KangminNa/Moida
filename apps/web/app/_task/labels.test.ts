import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  ACTION_LABELS,
  actionLabel,
  bytes,
  elapsed,
  ORIGINS_SITE,
  remaining,
  share,
  taskStatusLabel,
  tokens,
} from './labels.ts';

// 작업 · 승인의 화면 문구와 숫자 표시. 화면 곳곳(대화 머리 · 에이전트 칸 · 결과물 · 승인 칸반)이 같은 함수를 쓴다

describe('taskStatusLabel', () => {
  test('기다리는 작업은 무엇을 기다리는지로, 모르는 까닭은 승인 대기로', () => {
    assert.equal(taskStatusLabel('waiting', 'subtasks'), '에이전트 기다리는 중');
    assert.equal(taskStatusLabel('waiting', 'lead'), 'Moda의 답 기다림');
    assert.equal(taskStatusLabel('waiting', 'new_reason'), '승인 대기');
    assert.equal(taskStatusLabel('waiting'), '승인 대기');
  });

  test('기다리는 까닭은 waiting일 때만 본다. 모르는 상태는 그대로', () => {
    assert.equal(taskStatusLabel('running', 'subtasks'), '일하는 중');
    assert.equal(taskStatusLabel('paused'), 'paused');
  });
});

describe('actionLabel', () => {
  test('승인 동작마다 이름이 있고, 모르는 동작은 그대로 보인다', () => {
    assert.equal(actionLabel(ORIGINS_SITE), '사이트 허용 출처 더하기');
    assert.equal(
      actionLabel('email.news.send'),
      '가입자에게 소식 메일 보내기 (없앤 기능)',
      '기록으로 남은 승인',
    );
    assert.equal(actionLabel('plugin.new.thing'), 'plugin.new.thing');
  });

  test('이름은 모두 화면 문구다 (비거나 점이 든 식별자가 아니다)', () => {
    for (const [action, label] of Object.entries(ACTION_LABELS)) {
      assert.ok(label.trim().length > 0, action);
      assert.equal(label.includes('.'), false, `${action}: ${label}`);
    }
  });
});

describe('지난 때 · 남은 때', () => {
  const start = Date.parse('2026-11-29T00:00:00Z');
  const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();

  test('elapsed: 1분 전은 방금, 한 시간부터는 시간 · 분, 앞으로의 시각도 방금', () => {
    assert.equal(elapsed(at(0), start + 59_000), '방금');
    assert.equal(elapsed(at(0), start + 45 * 60_000), '45분째');
    assert.equal(elapsed(at(0), start + 125 * 60_000), '2시간 5분째');
    assert.equal(elapsed(at(10), start), '방금', '시계가 어긋나 앞선 시각');
  });

  test('remaining: 기한이 지나면 기한 지남, 남은 분은 올림', () => {
    assert.equal(remaining(at(0), start), '기한 지남');
    assert.equal(remaining(at(-5), start), '기한 지남');
    assert.equal(remaining(at(30), start + 1), '30분 남음');
    assert.equal(remaining(at(90), start), '1시간 30분 남음');
  });
});

describe('숫자 표시', () => {
  test('tokens: 1만 아래는 쉼표, 1만부터는 만 단위 소수 한 자리', () => {
    assert.equal(tokens(9_999), '9,999');
    assert.equal(tokens(10_000), '1만');
    assert.equal(tokens(17_000), '1.7만');
    assert.equal(tokens(12_345), '1.2만');
    assert.equal(tokens(1_234_567), '123.5만');
  });

  test('share: 조금이라도 있으면 0%로 보이지 않는다, 전체가 0이면 0%', () => {
    assert.equal(share(0, 0), '0%');
    assert.equal(share(1, 1000), '1% 미만');
    assert.equal(share(0, 1000), '0%');
    assert.equal(share(1, 3), '33%');
    assert.equal(share(3, 3), '100%');
  });

  test('bytes: 1KB 아래는 B, 10 아래는 소수 한 자리, 위로 올라간다', () => {
    assert.equal(bytes(1023), '1023B');
    assert.equal(bytes(1536), '1.5KB');
    assert.equal(bytes(10 * 1024), '10KB');
    assert.equal(bytes(5 * 1024 ** 3), '5GB');
    assert.equal(bytes(3 * 1024 ** 5), '3072TB', 'TB에서 멈춘다');
  });
});
