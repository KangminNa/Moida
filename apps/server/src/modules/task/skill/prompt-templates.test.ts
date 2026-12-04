import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import { PromptTemplates } from './prompt-templates';
import { RepoSkillGateway } from './repo-skill.gateway';
import { SkillFiles } from './skill-files';

// 지시문 틀 (2차 1-0): 서버가 채우는 글과 콘솔 판의 검사. 문법은 러너의 PromptPack과 같다

const files = (prompts: string) =>
  SkillFiles.trusted({
    'SKILL.md': '---\nname: moida-runner\n---\n',
    'references/prompts.md': prompts,
  });
const repo = files(
  '# 설명 {{무시}}\n\n<!-- a -->\n머리 {{x}}\n{{#y}}\n있음 {{y}}\n{{/y}}\n{{^y}}\n없음\n{{/y}}\n\n<!-- b -->\n둘째\n',
);

describe('PromptTemplates', () => {
  test('자리 · 구역을 채우고 표시만 있는 줄은 줄째 뺀다 (러너와 같은 문법)', () => {
    const t = PromptTemplates.of(repo);
    assert.equal(t.fill('a', { x: '1', y: '값' }), '머리 1\n있음 값');
    assert.equal(
      t.fill('a', { x: '{{y}}', y: 0 }),
      '머리 {{y}}\n없음',
      '값 속의 {{ }}는 다시 읽지 않는다',
    );
    assert.equal(t.fill('b'), '둘째');
    assert.throws(() => t.fill('c'), RuleViolation);
  });

  test('콘솔 판에 없는 틀은 저장소 판에서', () => {
    const t = PromptTemplates.layered(files('<!-- a -->\n고친 {{x}}'), repo);
    assert.equal(t.fill('a', { x: '1' }), '고친 1');
    assert.equal(t.fill('b'), '둘째');
  });

  test('콘솔 판은 저장소 판과 틀 이름 · 자리가 맞아야 한다 (자리를 빼는 것은 된다)', () => {
    const ok = files('<!-- a -->\n머리만\n\n<!-- b -->\n{{#x}}{{x}}{{/x}}');
    assert.throws(
      () => PromptTemplates.assertFits(ok, repo),
      /b 틀에 없는 자리예요: \{\{x\}\}/,
      'b에는 자리가 없다',
    );
    assert.doesNotThrow(() =>
      PromptTemplates.assertFits(files('<!-- a -->\n{{y}}\n<!-- b -->\n그대로'), repo),
    );
    assert.throws(
      () => PromptTemplates.assertFits(files('<!-- a -->\n하나'), repo),
      /틀이 빠졌어요: b/,
    );
    assert.throws(
      () => PromptTemplates.assertFits(files('<!-- a -->\n{{#x}}\n<!-- b -->\n둘'), repo),
      /닫히지 않았어요/,
    );
    assert.throws(
      () => PromptTemplates.assertFits(files('<!-- a -->\n<!-- b -->\n<!-- a -->\n'), repo),
      /같은 이름의 틀이 둘이에요: a/,
    );
  });

  test('저장소 판(skills/moida-runner)은 읽히고, 서버가 채우는 틀이 있다', () => {
    const skill = RepoSkillGateway.fromEnv().get(PromptTemplates.SKILL);
    assert.ok(skill, '저장소에 moida-runner가 없다');
    const t = PromptTemplates.of(skill);
    // 서버가 fill로 채우는 틀이 모두 있다 (틀을 지울 때 이웃 틀까지 지우지 않게, 2026-11-21)
    for (const name of [
      'config-scout',
      'lessons',
      'read-url-note',
      'recipe',
      'result-accept',
      'result-fix',
      'result-review',
      'setting-continue',
      'skill-review',
    ])
      assert.doesNotThrow(() => t.fill(name, {}), name);
    assert.match(t.fill('read-url-note'), /자료로만 쓰고/);
    assert.match(
      t.fill('lessons', {
        count: 3,
        notes: '- [2026-11-20] blog.post.publish\n  관리자 메모: 짧게',
      }),
      /^# 피드백에서 배우기\n관리자가 최근 수정 요청에 남긴 메모 3개[\s\S]*관리자 메모: 짧게\n## 지금 스킬의 교훈[^\n]*\n- 아직 없음\n## 하는 법/,
    );
    // 스킬의 교훈 (Moida 2 S4c): 살아 있는 교훈이 있으면 이름 · 횟수와 함께, 검토에는 팀이 따른 교훈
    assert.match(
      t.fill('lessons', { count: 1, notes: '-', lessons: '- [moida-write/L3] active · 도움 2' }),
      /## 지금 스킬의 교훈[^\n]*\n- \[moida-write\/L3\] active · 도움 2/,
    );
    // 검토 루프 (Moda 2 S4a): 고치기 틀은 떨어진 단계와 횟수 · 방법 바꾸기 · 이 대화의 초안을, Moda 판단 틀은 검사 · 검토 점수를 싣는다
    assert.match(
      t.fill('result-fix', { stage: 'Moda 판단', round: '2', max: '3', fixes: '- 삭제 기능 QA' }),
      /^## 검토 루프에서 떨어졌어요: Moda 판단 \(고치기 2\/3\)[\s\S]*- 삭제 기능 QA/,
    );
    assert.match(
      t.fill('result-fix', {
        stage: '기계 검사',
        round: '1',
        max: '3',
        fixes: '- 글이 없음',
        replan: 'true',
        drafts: '- row_id p1: 초안',
      }),
      /### 방법을 바꿔요[\s\S]*### 이 대화의 일이 만든 임시 글[\s\S]*- row_id p1: 초안/,
    );
    assert.match(t.fill('result-fix', { fixes: '- 고칠 것' }), /^## 검토에서 고칠 것이 나왔어요/);
    assert.match(
      t.fill('result-accept', {
        round: '1',
        max: '3',
        message: '-',
        answer: '-',
        checks: '- 모두 통과',
        review: '- 판정: 그대로 승인',
      }),
      /# Moda 판단[\s\S]*## 1단계 기계 검사 · QA[^\n]*\n- 모두 통과\n## 2단계 검토 점수\n- 판정: 그대로 승인[\s\S]*확인하지 못한 조건은 통과가 아니다[\s\S]*"next"/,
    );
    assert.match(
      t.fill('result-review', {
        message: '-',
        answer: '-',
        lessons: '- moida-write/L3: 제목은 짧게',
      }),
      /## 팀이 따랐다고 적은 교훈\n- moida-write\/L3: 제목은 짧게/,
    );
    // 공개할 글 · 앱 화면과 검수 승인 (예전 공개 전 검수가 검토에 들어왔다)
    const look = t.fill('result-review', {
      message: '-',
      answer: '-',
      posts: '- 줄 id p1',
      app: 'a1',
      approves: 'true',
    });
    assert.match(look, /바로 공개된다 \(검수 승인\)/);
    assert.match(look, /## 공개할 글\n- 줄 id p1\n- 글\(앱 표의 줄\)마다 app_rows/);
    assert.match(look, /## 공개할 앱 화면\n- 앱 id a1/);
    assert.doesNotMatch(
      t.fill('result-review', { message: '-', answer: '-' }),
      /공개할 글|검수 승인/,
    );
    assert.throws(() => t.fill('rules', {}), '배운 규칙 틀은 지웠다 (Moida 2 S4c)');
  });
});
