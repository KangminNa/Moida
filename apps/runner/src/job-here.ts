import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/**
 * 지금 자리 (next_jobs의 here, 2026-12-07): Moda 회차에 서버가 싣는 대화의 프로젝트와 이은 저장소.
 * 맡기기 전에 repo_* · screen_read로 직접 보게 역할 소개 뒤 앞쪽에 그린다 (틀 here). Moda의 일에만 온다
 */
export class JobHere {
  private constructor(
    readonly projectId: string,
    readonly name: string,
    readonly repoId: string | null,
  ) {}

  static from(raw: Json): JobHere | null {
    const value = raw.field('here');
    if (typeof value !== 'object' || value === null) return null;
    const here = raw.child('here');
    if (typeof here.field('project') !== 'object' || here.field('project') === null) return null;
    const project = here.child('project');
    const id = project.optionalText('id') ?? '';
    if (id === '') return null;
    return new JobHere(
      id,
      project.optionalText('name')?.trim() ?? '',
      here.optionalText('repo_id'),
    );
  }

  /** 지시문 단락 (틀 here) */
  part(prompts: PromptPack): string {
    return prompts.fill('here', { id: this.projectId, name: this.name, repo: this.repoId });
  }
}
