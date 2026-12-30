import type { SessionLines } from '../../_session/types';
import type { TakeLinks } from '../../_task/types';

// 사람이 직접 연 세션의 정리본 줄을 대화처럼 묶는다 (허브.md 5p-7)

type Line = Pick<SessionLines['lines'][number], 'seq' | 'at' | 'role' | 'tool' | 'text'>;

export type StoryBlock =
  | { kind: 'ask'; key: number; at: string | null; text: string }
  | { kind: 'steps'; key: number; rows: { seq: number; text: string }[] }
  | { kind: 'answer'; key: number; text: string };

/** 도구 이름 → 한 일. 없는 것은 도구 이름 그대로 */
const STEP: Readonly<Record<string, string>> = {
  Read: '읽음',
  Edit: '고침',
  MultiEdit: '고침',
  Write: '씀',
  apply_patch: '고침',
  Bash: '명령',
  shell: '명령',
  exec_command: '명령',
  Grep: '찾음',
  Glob: '찾음',
  WebFetch: '가져옴',
  WebSearch: '검색',
};

/** 한 줄로 보일 글자 수 */
const STEP_MAX = 160;

/** 도구 줄 "이름 대상 → 결과"에서 한 일과 대상만. 폴더 안의 경로는 폴더를 뗀다 */
export function stepText(line: Pick<Line, 'tool' | 'text'>, folder: string | null = null): string {
  const tool = line.tool ?? '';
  const head = (line.text.split(' → ')[0] ?? '').split('\n')[0] ?? '';
  const target = head.startsWith(tool) ? head.slice(tool.length).trim() : head;
  const near = folder ? target.replaceAll(`${folder}/`, '').replaceAll(`${folder}\\`, '') : target;
  const text = `${STEP[tool] ?? tool} ${near}`.trim();
  return text.length > STEP_MAX ? `${text.slice(0, STEP_MAX)}…` : text;
}

/** 사람의 말 · 한 일들 · 답으로. 이어진 도구 줄과 이어진 답은 한 덩이로. 요약과 신호 줄은 뺀다 */
export function storyOf(lines: readonly Line[], folder: string | null = null): StoryBlock[] {
  const out: StoryBlock[] = [];
  for (const line of lines) {
    const last = out.at(-1);
    if (line.role === 'user') {
      const at = line.at ? String(line.at) : null;
      out.push({ kind: 'ask', key: line.seq, at, text: line.text });
    } else if (line.role === 'assistant') {
      if (last?.kind === 'answer') last.text += `\n\n${line.text}`;
      else out.push({ kind: 'answer', key: line.seq, text: line.text });
    } else if (line.role === 'tool') {
      const row = { seq: line.seq, text: stepText(line, folder) };
      if (last?.kind === 'steps') last.rows.push(row);
      else out.push({ kind: 'steps', key: line.seq, rows: [row] });
    }
  }
  return out;
}

/** 폴더가 그 컴퓨터에서 쓰기를 허락한 폴더 안인가 */
export function folderOpen(
  path: string,
  found: { anyWrite: boolean; folders: readonly { path: string; granted: string | null }[] },
): boolean {
  if (found.anyWrite) return true;
  return found.folders.some(
    (f) =>
      f.granted === 'write' &&
      (path === f.path || path.startsWith(`${f.path}/`) || path.startsWith(`${f.path}\\`)),
  );
}

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const quotedWin = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** 이어서 한 대화를 그 컴퓨터의 터미널에서 다시 잇는 명령. 러너의 세션 자리(apps/runner runner-config.ts)와 같아야 한다 */
export function terminalCommand({ path, tool, file }: NonNullable<TakeLinks['back']>): string {
  // 드라이브 글자로 시작하면 Windows (PowerShell)
  const windows = /^[A-Za-z]:[\\/]/.test(path);
  if (tool === 'codex') return windows ? codexWin(path, file) : codexCommand(path, file);
  if (windows)
    return `cd ${quotedWin(path)}; claude --resume "$env:TEMP\\moida-runner-lineages--1\\${file.replaceAll('/', '\\')}" --fork-session`;
  return `cd ${quoted(path)} && claude --resume "\${TMPDIR:-/tmp}/moida-runner-lineages-$(id -u)/"${quoted(file)} --fork-session`;
}

// Codex는 파일의 자리로 열지 못한다: 자기 세션 폴더로 옮겨 번호로 가른다. sessions/moida에 둔 것은 앱이 다시 모으지 않는다
// (packages/transcript session-files.ts). -a: Moida에서 쓴 승인 방식(묻지 않고 거절)이 따라오지 않게 (0.180.0에서 잼)
const codexFork = (file: string) => `codex fork ${rolloutId(file)} -a on-request`;
const rolloutId = (file: string) => file.match(/([0-9a-f-]{36})\.jsonl$/)?.[1] ?? '';

function codexCommand(path: string, file: string): string {
  const to = '"${CODEX_HOME:-$HOME/.codex}/sessions/moida"';
  const from = `"\${TMPDIR:-/tmp}/moida-runner-lineages-$(id -u)/"${quoted(file)}`;
  return `cd ${quoted(path)} && mkdir -p ${to} && cp ${from} ${to} && ${codexFork(file)}`;
}

function codexWin(path: string, file: string): string {
  const home = '$(if ($env:CODEX_HOME) { $env:CODEX_HOME } else { "$HOME\\.codex" })';
  const from = `"$env:TEMP\\moida-runner-lineages--1\\${file.replaceAll('/', '\\')}"`;
  const make = `$to = "${home}\\sessions\\moida"; New-Item -ItemType Directory -Force $to | Out-Null`;
  return `cd ${quotedWin(path)}; ${make}; Copy-Item ${from} $to; ${codexFork(file)}`;
}
