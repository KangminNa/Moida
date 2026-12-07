import type { SearchHit, TreeEntry } from './forge-read.gateway';
import type { RepoRow } from './tables';

// repo_tree · repo_read · repo_search의 답 (MCP, snake_case). 저장소는 id · 이름 · 주소만 싣는다

type RepoRef = Pick<RepoRow, 'id' | 'name' | 'url'>;

function repoOf(repo: RepoRef) {
  return { id: repo.id, name: repo.name, url: repo.url };
}

export class RepoTreeView {
  constructor(
    private readonly repo: RepoRef,
    private readonly ref: string,
    private readonly entries: readonly TreeEntry[],
    private readonly truncated: boolean,
  ) {}
  toJSON() {
    return {
      repo: repoOf(this.repo),
      ref: this.ref,
      entries: this.entries,
      truncated: this.truncated,
    };
  }
}

export class RepoFileView {
  constructor(
    private readonly repo: RepoRef,
    private readonly ref: string,
    private readonly path: string,
    private readonly startLine: number,
    private readonly text: string,
    private readonly totalLines: number,
    private readonly truncated: boolean,
  ) {}
  toJSON() {
    return {
      repo: repoOf(this.repo),
      ref: this.ref,
      path: this.path,
      start_line: this.startLine,
      text: this.text,
      total_lines: this.totalLines,
      truncated: this.truncated,
    };
  }
}

export class RepoSearchView {
  constructor(
    private readonly repo: RepoRef,
    private readonly hits: readonly SearchHit[],
    private readonly truncated: boolean,
  ) {}
  toJSON() {
    return { repo: repoOf(this.repo), hits: this.hits, truncated: this.truncated };
  }
}
