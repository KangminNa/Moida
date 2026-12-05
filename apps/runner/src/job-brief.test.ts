import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';
import { JobBrief } from './job-brief';
import { Json } from './json';
import { PromptPack } from './prompt-pack';
import { Redactor, RunLog } from './redactor';

// 지시서 (Moda 2 S4a): 서버가 실은 payload.brief를 틀 brief로. 빈 지시서는 단락이 없다
const SKILLS = resolve(__dirname, '../../../skills');

describe('JobBrief', () => {
  const pack = PromptPack.choose(null, SKILLS, new RunLog(new Redactor([])));

  test('목표 · 완료 조건 · 하지 말 것 · 쓸 도구 · 기간', () => {
    const brief = JobBrief.from(
      Json.of({
        brief: {
          goal: '후보를 고르려고',
          doneWhen: ['후보가 셋이다'],
          mustNot: ['광고 글'],
          tools: ['read_url', 'browser_read'],
          freshDays: 30,
        },
      }),
    );
    assert.ok(brief);
    const part = brief.part(pack);
    assert.match(part, /^# 지시서 \(맡긴 쪽이 정함\)\n- 목표: 후보를 고르려고/);
    assert.match(part, /## 완료 조건[^\n]*\n- 후보가 셋이다/);
    assert.match(part, /## 하지 말 것\n- 광고 글/);
    assert.match(part, /먼저 쓸 도구: read_url · browser_read/);
    assert.match(part, /최근 30일 안의 자료만/);
  });

  test('지시서가 없거나 비었으면 단락이 없다', () => {
    assert.equal(JobBrief.from(Json.of({})), null);
    assert.equal(JobBrief.from(Json.of({ brief: {} })), null);
  });
});
