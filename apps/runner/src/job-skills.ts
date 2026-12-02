import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 에이전트가 더 고를 수 있는 스킬 한 줄 (next_jobs의 skill_choices) */
interface SkillChoice {
  name: string;
  description: string;
  mine: boolean;
  score: number | null;
  tasks: number;
}

/**
 * 역할마다 스킬을 키운다 (next_jobs의 skill_choices, 2026-11-28): 일 종류의 기본 스킬 말고 더 고를 수 있는 스킬을
 * "# 쓸 수 있는 스킬"(틀 skill-choices)로 싣는다. 자기 역할 것은 점수와 설명까지, 다른 역할 것은 이름만.
 * 본문은 AI가 use_skill로 받고, 맞는 것이 없으면 찾거나 만들어 propose_skill로 제안한다 (틀이 방법을 적는다)
 */
export class JobSkills {
  constructor(readonly choices: readonly SkillChoice[]) {}

  static from(list: readonly Json[]): JobSkills {
    return new JobSkills(
      list
        .map((c) => ({
          name: c.text('name').trim(),
          description: c.text('description').trim(),
          mine: c.flag('mine'),
          score: c.optionalNumber('score'),
          tasks: c.optionalNumber('tasks') ?? 0,
        }))
        .filter((c) => /^[a-z0-9][a-z0-9-]{0,39}$/.test(c.name)),
    );
  }

  /** 지시문 단락 (틀 skill-choices). 고를 스킬이 없어도 싣는다: 찾고 만드는 법이 함께 있다 */
  part(prompts: PromptPack): string {
    const mine = this.choices.filter((c) => c.mine).map((c) => JobSkills.line(c));
    const others = this.choices.filter((c) => !c.mine).map((c) => c.name);
    return prompts.fill('skill-choices', {
      mine: mine.length > 0 ? mine.join('\n') : '- (아직 없음)',
      others: others.join(', '),
    });
  }

  private static line(c: SkillChoice): string {
    const score =
      c.score === null ? `판단 보류 · ${c.tasks}건` : `한 번에 통과 ${c.score}% · ${c.tasks}건`;
    return `- ${c.name} (${score}): ${c.description}`;
  }
}
