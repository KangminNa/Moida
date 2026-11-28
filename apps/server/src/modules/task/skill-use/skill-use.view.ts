import type { SkillUseSource } from '../task.tables';

// use_skill의 답 (MCP, snake_case, 2026-11-28 역할마다 스킬을 키운다). 역할별 점수의 응답(콘솔)은 skill.view.ts

/** use_skill의 답: 그 스킬의 지금 판 (본문은 SKILL.md, 참고 글은 references/) */
export class SkillUsedView {
  constructor(
    private readonly name: string,
    private readonly source: SkillUseSource,
    private readonly revision: number | null,
    private readonly hash: string,
    private readonly files: Readonly<Record<string, string>>,
  ) {}

  toJSON() {
    return {
      name: this.name,
      source: this.source,
      revision: this.revision,
      hash: this.hash,
      files: this.files,
      note: '이 스킬을 따른다. references/의 글은 SKILL.md가 가리킬 때 읽는다',
    };
  }
}
