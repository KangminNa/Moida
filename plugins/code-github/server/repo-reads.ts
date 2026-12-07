import {
  Actor,
  NotFound,
  Read,
  RuleViolation,
  type ToolAnswer,
  TooManyRequests,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { ForgeReadGateway } from './forge-read.gateway';
import { RepoFileView, RepoSearchView, RepoTreeView } from './repo-read-views';
import { repos } from './schema';
import type { RepoRow } from './tables';

// Moda가 직접 보는 저장소 (2026-12-07, docs/코드작업.md 9f): repo_tree · repo_read · repo_search.
// 맡기지 않고 그 회차 안에서 바로 읽는다. 읽기만이라 승인이 없고, 서버가 GitHub를 읽어 답만 준다 (토큰은 AI에게 가지 않는다).
// 저장소는 repo_id, 없으면 이 공간의 보관하지 않은 저장소가 하나일 때 그것. 한도는 일 하나에 읽기 200 · 검색 20 (프로세스 메모리)

type Common = { repoId: string | null; ref: string | null };

/** 일마다 부른 수 (서버가 다시 켜지면 0부터: 한도는 GitHub 쿼터를 지키려는 것이라 기록하지 않는다) */
class ReadBudget {
  private static readonly KEEP = 2000;
  private readonly used = new Map<string, number>();

  constructor(
    private readonly max: number,
    private readonly what: string,
  ) {}

  take(taskId: string | null): void {
    const key = taskId ?? 'none';
    const n = (this.used.get(key) ?? 0) + 1;
    if (n > this.max)
      throw new TooManyRequests(`이 일에서 ${this.what}를 ${this.max}번 넘게 불렀어요`).because(
        'read_limit',
      );
    if (this.used.size >= ReadBudget.KEEP && !this.used.has(key)) this.used.clear();
    this.used.set(key, n);
  }
}

/** 세 도구가 함께 쓰는 길: 저장소 고르기 · GitHub 길 · 거절을 RuleViolation으로 */
abstract class RepoRead<I extends Common> extends Read<I> {
  readonly allow = Actor.AGENT;

  constructor(
    protected readonly forges: ForgeSource,
    private readonly budget: ReadBudget,
  ) {
    super();
  }

  protected common(raw: unknown): Common {
    const id = (raw as { repo_id?: unknown } | null)?.repo_id;
    return this.fields(raw, (f) => ({
      repoId: id === undefined || id === null ? null : f.uuid('repo_id'),
      ref: f.optionalText('ref', 200),
    }));
  }

  async run(work: Work, actor: Actor, input: I): Promise<ToolAnswer> {
    const space = actor.requireSpace();
    this.budget.take(actor.runTask());
    const repo = await this.repo(work, space, input.repoId);
    const forge = await ForgeReadGateway.of(this.forges, space);
    if (!forge)
      throw new RuleViolation(
        'GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요',
      ).because('code_credential');
    try {
      return await this.read(forge, repo, input.ref ?? repo.base, input);
    } catch (error) {
      if (!(error instanceof ForgeRefused)) throw error;
      if (/ 404:/.test(error.message)) throw new NotFound('없는 경로나 가지예요');
      throw new RuleViolation(error.message).because('forge_refused');
    }
  }

  protected abstract read(
    forge: ForgeReadGateway,
    repo: RepoRow,
    ref: string,
    input: I,
  ): Promise<ToolAnswer>;

  private async repo(work: Work, space: string, id: string | null): Promise<RepoRow> {
    if (id) return repoOf(work, space, id);
    const live = await work.rows(repos, { space_id: space, archived_at: null });
    if (live.length === 1 && live[0]) return live[0];
    if (live.length === 0)
      throw new RuleViolation('이 공간에 저장소가 없어요').because('repo_missing');
    throw new RuleViolation('저장소가 여럿이에요. repo_id를 주세요').because('repo_required');
  }
}

type TreeInput = Common & { path: string };

/** repo_tree: 가지의 파일 · 폴더 (path 아래만, 1000개까지) */
export class RepoTree extends RepoRead<TreeInput> {
  readonly name = 'repoTree';

  constructor(forges: ForgeSource) {
    super(forges, new ReadBudget(200, '저장소 읽기'));
  }

  input(raw: unknown): TreeInput {
    const path = this.fields(raw, (f) => f.optionalText('path', 500));
    return { ...this.common(raw), path: (path ?? '').replace(/^\/+/, '') };
  }

  protected async read(forge: ForgeReadGateway, repo: RepoRow, ref: string, input: TreeInput) {
    const tree = await forge.tree(repo.url, ref, input.path);
    return new RepoTreeView(repo, ref, tree.entries, tree.truncated);
  }
}

type FileInput = Common & { path: string; startLine: number; lines: number };

/** repo_read: 파일 하나의 줄 범위 (2000줄 · 200KB까지) */
export class RepoFile extends RepoRead<FileInput> {
  readonly name = 'repoRead';
  private static readonly LINES_MAX = 2000;

  constructor(forges: ForgeSource) {
    super(forges, new ReadBudget(200, '저장소 읽기'));
  }

  input(raw: unknown): FileInput {
    const own = this.fields(raw, (f) => ({
      path: f.text('path', 500).replace(/^\/+/, ''),
      startLine: f.optionalInteger('start_line', 1, 1_000_000) ?? 1,
      lines: f.optionalInteger('lines', 1, RepoFile.LINES_MAX) ?? RepoFile.LINES_MAX,
    }));
    return { ...this.common(raw), ...own };
  }

  protected async read(forge: ForgeReadGateway, repo: RepoRow, ref: string, input: FileInput) {
    const text = await forge.file(repo.url, input.path, ref);
    if (text.includes('\u0000'))
      throw new RuleViolation(`글자가 아닌 파일이에요: ${input.path}`).because('binary');
    const all = text.split('\n');
    const from = Math.min(input.startLine, all.length);
    let part = all.slice(from - 1, from - 1 + input.lines).join('\n');
    const cut = part.length > ForgeReadGateway.FILE_MAX;
    if (cut) part = part.slice(0, ForgeReadGateway.FILE_MAX);
    const truncated = cut || from - 1 + input.lines < all.length;
    return new RepoFileView(repo, ref, input.path, from, part, all.length, truncated);
  }
}

type SearchInput = Common & { query: string; path: string };

/** repo_search: GitHub 코드 검색 (기본 가지만, 일 하나에 20번) */
export class RepoSearch extends RepoRead<SearchInput> {
  readonly name = 'repoSearch';

  constructor(forges: ForgeSource) {
    super(forges, new ReadBudget(20, '코드 검색'));
  }

  input(raw: unknown): SearchInput {
    const own = this.fields(raw, (f) => ({
      query: f.text('query', 200),
      path: (f.optionalText('path', 500) ?? '').replace(/^\/+/, ''),
    }));
    return { ...this.common(raw), ...own };
  }

  protected async read(forge: ForgeReadGateway, repo: RepoRow, _ref: string, input: SearchInput) {
    const found = await forge.search(repo.url, input.query, input.path);
    return new RepoSearchView(repo, found.hits, found.truncated);
  }
}
