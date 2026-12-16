import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import type { Tool } from '@moida/transcript';
import { CliError } from './terminal';

/** 세션 파일 하나 */
export interface SessionFile {
  tool: Tool;
  path: string;
  /** 도구의 홈에서의 상대 경로. 같은 파일이 .jsonl과 .jsonl.zst 둘로 있으면 하나로 본다 */
  key: string;
  bytes: number;
  mtime: Date;
}

// 이 컴퓨터의 Claude Code · Codex 세션 파일 찾기 (docs/세션.md 3장).
//   Claude Code: $CLAUDE_CONFIG_DIR(쉼표로 여럿) 또는 ~/.config/claude · ~/.claude 의 projects/** (하위 에이전트 subagents/ 포함)
//   Codex:       $CODEX_HOME(쉼표로 여럿) 또는 ~/.codex 의 sessions/** · archived_sessions/** (.jsonl · .jsonl.zst)
// 같은 Codex 파일이 sessions와 archived_sessions에 둘 다 있으면 sessions 쪽, 압축본과 둘 다 있으면 압축 안 한 쪽 (ccusage와 같은 판단)
export class SessionFiles {
  /** --tool의 값 → 도구 */
  private static readonly TOOLS: Record<string, Tool> = { claude: 'claude_code', codex: 'codex' };
  static readonly LABEL: Record<Tool, string> = { claude_code: 'Claude Code', codex: 'Codex' };

  constructor(
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly home = homedir(),
  ) {}

  /** 명령의 --tool · --since를 읽는다 */
  static pick(tool: string | null, since: string | null): { tool?: Tool; since?: Date } {
    const picked = tool === null ? undefined : SessionFiles.TOOLS[tool];
    if (tool !== null && !picked) throw new CliError('--tool은 claude · codex 중 하나예요');
    const date = since === null ? undefined : new Date(since);
    if (date && Number.isNaN(date.getTime()))
      throw new CliError('--since는 날짜로 (예: 2026-11-01)');
    return { tool: picked, since: date };
  }

  find(tool?: Tool, since?: Date): SessionFile[] {
    const files = [
      ...(tool === 'codex' ? [] : this.claude()),
      ...(tool === 'claude_code' ? [] : this.codex()),
    ];
    // mtime만 믿지 않는다: 하루 여유를 둔다 (복원한 파일은 mtime이 옛날일 수 있다)
    const floor = since ? since.getTime() - 86_400_000 : null;
    return files.filter((f) => floor === null || f.mtime.getTime() >= floor);
  }

  /**
   * Codex가 세션 파일 밖에 두는 제목 (<CODEX_HOME>/session_index.jsonl의 { id, thread_name }, S1e).
   * 줄이 쌓이기만 하는 파일이라 같은 id는 나중 줄이 이긴다. 깨진 줄 · 빈 제목은 넘긴다
   */
  codexTitles(): Map<string, string> {
    const titles = new Map<string, string>();
    for (const root of this.roots('CODEX_HOME', [join(this.home, '.codex')])) {
      let text: string;
      try {
        text = readFileSync(join(root, 'session_index.jsonl'), 'utf8');
      } catch {
        continue;
      }
      for (const line of text.split('\n')) {
        try {
          const row = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
          const name = typeof row.thread_name === 'string' ? row.thread_name.trim() : '';
          if (typeof row.id === 'string' && name) titles.set(row.id, name);
        } catch {}
      }
    }
    return titles;
  }

  /** Codex 세션 파일의 id (rollout-<시각>-<uuid>.jsonl의 uuid). 모르면 null */
  static codexId(file: SessionFile): string | null {
    return (
      /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(
        file.key,
      )?.[1] ?? null
    );
  }

  /** 한 줄씩 읽는다 (큰 파일도 메모리에 다 올리지 않는다) */
  static lines(file: SessionFile): AsyncIterable<string> {
    const raw = createReadStream(file.path);
    const input = file.path.endsWith('.zst') ? raw.pipe(createZstdDecompress()) : raw;
    return createInterface({ input, crlfDelay: Infinity });
  }

  private claude(): SessionFile[] {
    const roots = this.roots('CLAUDE_CONFIG_DIR', [
      join(this.env.XDG_CONFIG_HOME ?? join(this.home, '.config'), 'claude'),
      join(this.home, '.claude'),
    ]).map((dir) => (dir.endsWith('/projects') ? dir.slice(0, -'/projects'.length) : dir));
    const seen = new Set<string>();
    const out: SessionFile[] = [];
    for (const root of roots)
      for (const path of SessionFiles.walk(join(root, 'projects'), /\.jsonl$/)) {
        const key = relative(root, path);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(SessionFiles.entry('claude_code', path, key));
      }
    return out;
  }

  private codex(): SessionFile[] {
    const roots = this.roots('CODEX_HOME', [join(this.home, '.codex')]);
    const byKey = new Map<string, { rank: number; file: SessionFile }>();
    for (const root of roots)
      for (const [folder, folderRank] of [
        ['sessions', 0],
        ['archived_sessions', 2],
      ] as const)
        for (const path of SessionFiles.walk(join(root, folder), /\.jsonl(\.zst)?$/)) {
          const key = relative(join(root, folder), path).replace(/\.zst$/, '');
          // 작을수록 앞: sessions가 archived_sessions보다, 압축 안 한 쪽이 압축본보다
          const rank = folderRank + (path.endsWith('.zst') ? 1 : 0);
          const found = byKey.get(key);
          if (!found || rank < found.rank)
            byKey.set(key, { rank, file: SessionFiles.entry('codex', path, key) });
        }
    return [...byKey.values()].map((v) => v.file);
  }

  private roots(name: string, defaults: string[]): string[] {
    const set = this.env[name]?.trim();
    const list = set
      ? set.split(',').map((d) => d.trim().replace(/^~(?=\/|$)/, this.home))
      : defaults;
    return [...new Set(list.filter((d) => d && existsSync(d)))];
  }

  private static entry(tool: Tool, path: string, key: string): SessionFile {
    const stat = statSync(path);
    return { tool, path, key, bytes: stat.size, mtime: stat.mtime };
  }

  /** 폴더 아래의 파일. 심볼릭 링크는 따라가지 않는다 */
  private static *walk(dir: string, pattern: RegExp): Generator<string> {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) yield* SessionFiles.walk(path, pattern);
      else if (entry.isFile() && pattern.test(entry.name)) yield path;
    }
  }
}
