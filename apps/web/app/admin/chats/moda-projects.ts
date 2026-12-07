// Moda 화면의 프로젝트 줄 (콘솔 U4d 2026-12-07, docs/작업장.md 19.12): 대화를 프로젝트(chats.project_id)마다 묶는다.
// 최근에 움직인 프로젝트가 위, 대화가 없는 프로젝트는 그 아래(프로젝트가 바뀐 때 차례), 프로젝트 없는 옛 대화는 맨 끝 한 줄

/** 프로젝트 없는 대화를 모은 줄의 열쇠 */
export const NO_PROJECT = 'none';

/** 묶는 데 쓰는 대화의 칸 (GET api/chats의 한 줄) */
type ChatLine = {
  id: string;
  title: string;
  state: string;
  projectId: string | null;
  updatedAt: string;
};

/** 묶는 데 쓰는 프로젝트의 칸 (GET api/projects의 한 줄) */
type ProjectRef = { id: string; name: string; archivedAt: string | null; updatedAt: string };

/** 프로젝트 한 줄: 그 대화들(최근 것부터)과 상태 */
export type ProjectLine<C extends ChatLine = ChatLine> = {
  key: string;
  name: string;
  chats: C[];
  updatedAt: string;
  working: boolean;
  needsMe: boolean;
};

/** 대화들을 프로젝트마다 묶는다. 보관한 프로젝트는 대화가 있을 때만 */
export function groupByProject<C extends ChatLine>(
  chats: readonly C[],
  projects: readonly ProjectRef[],
  needsMe: readonly string[],
): ProjectLine<C>[] {
  const known = new Map(projects.map((p) => [p.id, p]));
  const groups = new Map<string, C[]>();
  for (const c of [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const key = c.projectId && known.has(c.projectId) ? c.projectId : NO_PROJECT;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const line = (key: string, name: string, list: C[], at: string): ProjectLine<C> => ({
    key,
    name,
    chats: list,
    updatedAt: list[0]?.updatedAt ?? at,
    working: list.some((c) => c.state === 'working'),
    needsMe: list.some((c) => needsMe.includes(c.state)),
  });
  const talked: ProjectLine<C>[] = [];
  const quiet: ProjectLine<C>[] = [];
  for (const p of projects) {
    const list = groups.get(p.id);
    if (list) talked.push(line(p.id, p.name, list, p.updatedAt));
    else if (!p.archivedAt) quiet.push(line(p.id, p.name, [], p.updatedAt));
  }
  const byTime = (a: ProjectLine<C>, b: ProjectLine<C>) => b.updatedAt.localeCompare(a.updatedAt);
  const none = groups.get(NO_PROJECT);
  return [
    ...talked.sort(byTime),
    ...quiet.sort(byTime),
    ...(none ? [line(NO_PROJECT, '프로젝트 없는 대화', none, '')] : []),
  ];
}
