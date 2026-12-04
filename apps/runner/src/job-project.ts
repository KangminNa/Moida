import type { Job } from './job';
import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/**
 * 프로젝트 지도 (next_jobs의 project, docs/운영.md 13.2): 프로젝트 대화의 일에 서버가 싣는
 * 그 프로젝트의 이름 · 지도(구조 · 규칙 · 주의할 곳) · 스택 · 명령. 나에 대한 기록 바로 다음, 할 일보다 앞에 그린다 (틀 project).
 * 지도가 빈 프로젝트는 단락을 그리지 않는다. 코드 작업은 그 저장소의 프로젝트를 지도가 없어도 받는다 (P2):
 * 명령(setup · test · lint)을 저장소 설정 다음 차례로 쓰고, 스택이 비었으면 러너가 읽은 값을 알린다 (CodeEnv)
 */
export class JobProject {
  private constructor(
    readonly id: string,
    readonly name: string,
    readonly map: string,
    readonly stack: readonly string[],
    readonly commands: readonly { name: string; line: string }[],
  ) {}

  static from(raw: Json): JobProject | null {
    const value = raw.field('project');
    if (typeof value !== 'object' || value === null) return null;
    const project = raw.child('project');
    const map = project.optionalText('map')?.trim() ?? '';
    const id = project.optionalText('id') ?? '';
    if (map === '' && id === '') return null;
    const commands = project.field('commands');
    return new JobProject(
      id,
      project.optionalText('name')?.trim() ?? '',
      map,
      Array.isArray(project.field('stack')) ? project.texts('stack') : [],
      typeof commands === 'object' && commands !== null && !Array.isArray(commands)
        ? Object.entries(commands).flatMap(([name, line]) =>
            typeof line === 'string' && line.trim() !== '' ? [{ name, line: line.trim() }] : [],
          )
        : [],
    );
  }

  /** 그 일의 프로젝트 (next_jobs의 project). 없으면 null */
  static of(job: Job): JobProject | null {
    return job.notes.find((n): n is JobProject => n instanceof JobProject) ?? null;
  }

  /** 그 이름의 명령 (없으면 null) */
  command(name: string): string | null {
    return this.commands.find((c) => c.name === name)?.line ?? null;
  }

  /** 지시문 단락 (틀 project): 지도 글 그대로, 스택은 한 줄, 명령은 "- 이름: 명령" 목록. 지도가 비었으면 그리지 않는다 */
  part(prompts: PromptPack): string {
    if (this.map === '') return '';
    return prompts.fill('project', {
      name: this.name,
      map: this.map,
      stack: this.stack.length === 0 ? null : this.stack.join(' · '),
      commands:
        this.commands.length === 0
          ? null
          : this.commands.map((c) => `- ${c.name}: \`${c.line}\``).join('\n'),
    });
  }
}
