import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Job } from './job';
import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 도구 하나 (next_jobs의 project_tools 한 줄). files는 칸 일에만 온다 */
class ProjectTool {
  constructor(
    readonly name: string,
    readonly description: string,
    readonly run: string,
    readonly files: ReadonlyMap<string, string> | null,
  ) {}
}

/**
 * 프로젝트 도구 (next_jobs의 project_tools, 2026-12-10 맡기면 끝까지 B): 그 프로젝트의 칸 일에서 에이전트가 만들어 tool_keep으로 남긴 스크립트.
 * 칸 일이면 러너가 파일을 자리의 tools/<이름>/에 풀고(작업 폴더에서 ../tools/<이름>/), 지시문에 목록을 그린다 (틀 project-tools).
 * 서버가 걸렀지만 러너도 이름 · 경로 · 크기를 다시 본다: 자리 밖에 쓰지 않게, 틀리면 그 도구는 없는 것으로 본다
 */
export class JobProjectTools {
  static readonly EMPTY = new JobProjectTools([]);
  private static readonly NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
  private static readonly PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
  private static readonly FILES_MAX = 20;
  private static readonly TOTAL_MAX = 200_000;

  private constructor(readonly tools: readonly ProjectTool[]) {}

  static from(raw: Json): JobProjectTools | null {
    if (!Array.isArray(raw.field('project_tools'))) return null;
    const tools = raw.list('project_tools').flatMap((t) => {
      const tool = JobProjectTools.read(t);
      return tool ? [tool] : [];
    });
    return tools.length > 0 ? new JobProjectTools(tools) : null;
  }

  static of(job: Job): JobProjectTools {
    return (
      job.notes.find((n): n is JobProjectTools => n instanceof JobProjectTools) ??
      JobProjectTools.EMPTY
    );
  }

  /** 파일을 받은 도구가 있나 (칸 일) */
  get unpacks(): boolean {
    return this.tools.some((t) => t.files !== null);
  }

  /** 파일을 dir/<이름>/<경로>에 쓴다 (러너가 handOver 전에, 넘기면 agent의 것) */
  async unpack(dir: string): Promise<void> {
    for (const tool of this.tools) {
      if (tool.files === null) continue;
      for (const [path, text] of tool.files) {
        const file = join(dir, tool.name, path);
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        await writeFile(file, text, { mode: 0o600 });
      }
    }
  }

  /** 지시문 단락 (틀 project-tools) */
  part(prompts: PromptPack): string {
    const lines = this.tools.map((t) => `- ${t.name}: ${t.description} — 실행: \`${t.run}\``);
    return prompts.fill('project-tools', { tools: lines.join('\n'), unpacked: this.unpacks });
  }

  private static read(t: Json): ProjectTool | null {
    const name = t.optionalText('name') ?? '';
    const description = (t.optionalText('description') ?? '').replace(/\s+/g, ' ').trim();
    const run = (t.optionalText('run') ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!JobProjectTools.NAME.test(name) || description === '' || run === '') return null;
    const value = t.field('files');
    if (value === null || value === undefined) return new ProjectTool(name, description, run, null);
    if (typeof value !== 'object' || Array.isArray(value)) return null;
    const files = new Map<string, string>();
    let total = 0;
    for (const [path, text] of Object.entries(value as Record<string, unknown>)) {
      if (typeof text !== 'string' || !JobProjectTools.safe(path)) return null;
      total += Buffer.byteLength(text, 'utf8');
      files.set(path, text);
    }
    if (files.size > JobProjectTools.FILES_MAX || total > JobProjectTools.TOTAL_MAX) return null;
    return new ProjectTool(name, description, run, files);
  }

  private static safe(path: string): boolean {
    return (
      path.length <= 120 &&
      JobProjectTools.PATH.test(path) &&
      path.split('/').every((s) => s !== '.' && s !== '..')
    );
  }
}
