import type { DirectOverlap, DirectSession } from '../../_hub/types';
import type { RailGroup, WorkState } from './work-rail';

// 사람이 직접 연 세션을 목록과 진행판에 섞는 셈 (docs/허브.md 5p-4)

/** 도구의 이름 */
const TOOL: Readonly<Record<string, string>> = {
  claude_code: 'Claude Code',
  codex: 'Codex',
  moda: 'Moda 작업',
};

export const toolName = (tool: string): string => TOOL[tool] ?? tool;

/** 휴대폰 알림의 주소 ?direct=<도구>:<세션> (허브.md 5p-8). 모양이 다르면 null */
export function directLink(value: string | undefined): { tool: string; session: string } | null {
  const [, tool, session] = /^([a-z_]{1,40}):(.{1,200})$/.exec(value ?? '') ?? [];
  return tool && session ? { tool, session } : null;
}

/** 상태의 문구 (앱의 작업 목록과 같은 말) */
export const DIRECT_TEXT: Readonly<Record<DirectSession['state'], string>> = {
  wait: '답을 기다려요',
  work: '일하는 중',
  done: '답을 마쳤어요',
  fail: '오류로 멈췄어요',
  halt: '멈췄어요',
  quiet: '확인 안 됨',
};

export function directTitle(s: Pick<DirectSession, 'tool' | 'folder'>): string {
  const tool = toolName(s.tool);
  return s.folder ? `${tool} · ${s.folder}` : tool;
}

/** 같은 파일을 고치는 다른 세션 한 줄 (허브.md 5p-6). ownerOf는 내 것이면 null */
export function overlapText(
  overlaps: readonly DirectOverlap[],
  ownerOf: (ownerId: string | null) => string | null,
): string | null {
  const [first] = overlaps;
  if (!first) return null;
  const files = [...new Set(overlaps.flatMap((o) => o.files))];
  const owner = ownerOf(first.ownerId);
  const who = `${owner ? `${owner}의` : '내'} ${toolName(first.tool)}`;
  const others = overlaps.length > 1 ? `${who} 외 ${overlaps.length - 1}개 세션과` : withAnd(who);
  const names = files.slice(0, 2).map((f) => f.split('/').at(-1));
  return `${others} 같은 파일 ${files.length}개 · ${names.join(', ')}`;
}

/** "Codex와" · "Moda 작업과" */
const withAnd = (who: string) => `${who}${who.endsWith('작업') ? '과' : '와'}`;

/** 진행판의 칸과 점. 오래 소식이 없는 것(quiet)은 도는지 알 수 없어 null */
export function directState(state: DirectSession['state']): WorkState | null {
  if (state === 'wait') return 'ask';
  if (state === 'work') return 'run';
  if (state === 'fail') return 'fail';
  return state === 'quiet' ? null : 'ok';
}

/** 화면에 보일 것: 상태를 아는 것만, 찾는 글이 있으면 도구 · 폴더 이름으로 거른다 */
export function directShown(all: readonly DirectSession[], find = ''): DirectSession[] {
  const q = find.trim().toLowerCase();
  return all.filter(
    (s) => directState(s.state) !== null && directTitle(s).toLowerCase().includes(q),
  );
}

/** 컴퓨터로 묶은 목록에 붙인다. 직접 연 세션만 있는 컴퓨터는 묶음을 새로 만든다 (맨 위에 둘 컴퓨터 first는 그대로 맨 위) */
export function withDirect<T>(
  groups: readonly RailGroup<T>[],
  direct: readonly DirectSession[],
  first: string | null = null,
): (RailGroup<T> & { direct: DirectSession[] })[] {
  const out = groups.map((g) => {
    const rows = direct.filter((s) => s.hubId === g.key);
    return { ...g, count: g.count + rows.length, direct: rows };
  });
  for (const s of direct) {
    if (out.some((g) => g.key === s.hubId)) continue;
    const rows = direct.filter((d) => d.hubId === s.hubId);
    out.push({ key: s.hubId, name: s.hub, count: rows.length, parts: [], direct: rows });
  }
  return out.sort((a, b) => Number(b.key === first) - Number(a.key === first));
}
