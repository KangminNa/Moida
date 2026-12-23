import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Gathered } from './gather';
import type { CopiedFile } from './worktree-include';

/** 이 컴퓨터에 만든 사본 하나. making이면 만들다 만 것 (다시 만들 때 버린다) */
export interface WorkspaceEntry {
  readonly id: string;
  readonly source: string;
  readonly path: string;
  readonly branch: string;
  /** 시작한 커밋 */
  readonly base: string;
  readonly state: 'making' | 'ready' | 'removed';
  readonly copied: readonly CopiedFile[];
  /** 나눈 일의 사본이면 마지막 합치기의 결과 (O4a) */
  readonly gathered?: Gathered;
  /** 세션의 사본에 지금 합치는 나눈 사본의 id (O4a). 앱이 꺼졌다 켜지면 되돌린다 */
  readonly merging?: string | null;
  /** 지금 테스트를 돌리는 커밋 (O4c). 앱이 꺼졌다 켜지면 테스트가 남긴 것을 되돌린다 */
  readonly checking?: string | null;
}

/** 만든 사본의 장부 (workspaces.json). 여기 적힌 브랜치 · 폴더만 앱이 만든 것으로 본다 */
export class WorkspaceBook {
  private readonly entries = new Map<string, WorkspaceEntry>();

  constructor(private readonly file: string) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { workspaces: WorkspaceEntry[] };
      for (const one of saved.workspaces) this.entries.set(one.id, one);
    } catch {
      // 없거나 깨졌으면 빈 장부: 모르는 폴더는 건드리지 않는다
    }
  }

  get(id: string): WorkspaceEntry | null {
    return this.entries.get(id) ?? null;
  }

  get ready(): readonly WorkspaceEntry[] {
    return [...this.entries.values()].filter((e) => e.state === 'ready');
  }

  put(entry: WorkspaceEntry): void {
    this.entries.set(entry.id, entry);
    mkdirSync(dirname(this.file), { recursive: true });
    const text = JSON.stringify({ workspaces: [...this.entries.values()] }, null, 2);
    writeFileSync(`${this.file}.tmp`, text, { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
}
