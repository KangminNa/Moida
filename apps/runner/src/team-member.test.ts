import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';
import { Json } from './json';
import { PromptPack } from './prompt-pack';
import { Redactor, RunLog } from './redactor';
import { TeamMember } from './team-member';

// 에이전트 한 줄의 엔진별 성적 (2026-11-28 대표가 엔진을 고른다): 서버가 엔진마다 나눠 센 최근 30일과 지금 돌릴 수 있는지
const SKILLS = resolve(__dirname, '../../../skills');

describe('TeamMember 엔진별 성적', () => {
  const pack = PromptPack.choose(null, SKILLS, new RunLog(new Redactor([])));

  test('엔진마다 끝냄 · 실패 · 고쳐 달라 · 토큰 · 분, 기록이 없으면 그렇게 적는다', () => {
    const member = TeamMember.from(
      Json.of({
        agent_id: 'a1',
        name: '작가',
        role: '글을 쓴다',
        status: 'active',
        kinds: ['general'],
        tool: 'claude',
        scorecard: { judged: 0, decided: 0, finished: 6, passed: 3, pass_rate: 50 },
        engines: [
          {
            engine: 'claude',
            live: true,
            done: 4,
            failed: 1,
            revised: 1,
            passed: 3,
            tokens_per_done: 1200,
            minutes_per_done: 12,
          },
          { engine: 'gemini', live: true, done: 0, failed: 0, revised: 0 },
          {
            engine: 'codex',
            live: false,
            done: 2,
            failed: 0,
            revised: 0,
            tokens_per_done: null,
            minutes_per_done: null,
          },
        ],
      }),
    );
    assert.equal(
      member.engines,
      'claude(지금 가능) 끝냄 4 · 실패 1 · 고쳐 달라 · 반려 1 · 한 번에 통과 3 · 일 하나에 토큰 1200 · 12분; ' +
        'gemini(지금 가능) 기록 없음; codex(러너 없음) 끝냄 2 · 실패 0 · 고쳐 달라 · 반려 0',
    );
    assert.match(member.line(pack), /엔진별 30일: claude\(지금 가능\)/);
    assert.match(member.line(pack), /한 번에 통과 3\/6 \(50%\)/, '주 지표 (Moida 2 S4a)');
  });

  test('엔진 칸이 없는 옛 서버면 줄에 싣지 않는다', () => {
    const member = TeamMember.from(
      Json.of({ agent_id: 'a2', name: '리서처', role: '', status: 'active', kinds: [] }),
    );
    assert.equal(member.engines, null);
    assert.doesNotMatch(member.line(pack), /엔진별/);
  });
});
