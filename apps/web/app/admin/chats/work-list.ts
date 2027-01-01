import type { DirectSession } from '../../_hub/types';
import type { ChatSummary } from '../../_task/types';
import { folderName, railOrder } from './work-rail.ts';

// 왼쪽 목록의 기본 묶음 (2026-12-30, 앱의 작업 목록과 같게, docs/허브.md 5d-2장): 폴더 없이 하는 작업 · 프로젝트 · 서버의 대화

type ListChat = Pick<
  ChatSummary,
  'id' | 'state' | 'ask' | 'targetHubId' | 'projectId' | 'workDir' | 'title' | 'last' | 'ownerId'
>;
type ListDirect = Pick<DirectSession, 'folder'>;
type ListProject = { id: string; name: string; slug?: string };

/** 새 작업을 시작할 자리: 컴퓨터("server"나 허브 id. null이면 지금 고른 것) · 폴더 · 프로젝트 */
export type WorkSeat = {
  target: string | null;
  dir: string | null;
  projectId: string | null;
  /** 입력 칸을 채워 둘 글 (?ask=) */
  ask?: string;
};
/** 목록의 + 를 누르지 않은 새 작업 */
export const NO_SEAT: WorkSeat = { target: null, dir: null, projectId: null };

/** 프로젝트 하나. 같은 이름의 폴더는 컴퓨터가 달라도 한 묶음이다 (어느 컴퓨터인지는 줄마다 적는다) */
export type WorkProject<T, D> = {
  key: string;
  name: string;
  /** Moida의 프로젝트 (폴더만 있으면 null) */
  id: string | null;
  rows: T[];
  direct: D[];
};

export type WorkLists<T, D> = {
  /** 컴퓨터에서 하는, 폴더 없는 작업 */
  desk: T[];
  projects: WorkProject<T, D>[];
  /** 서버에서 하는, 프로젝트 없는 대화 */
  talk: T[];
};

const NO_FOLDER = '직접 연 세션';

/** 세션들을 세 묶음으로. 프로젝트의 차례는 최근 세션 → 직접 연 세션 → 세션 없는 프로젝트 */
export function workLists<T extends ListChat, D extends ListDirect = DirectSession>(
  chats: readonly T[],
  projects: readonly ListProject[] = [],
  direct: readonly D[] = [],
): WorkLists<T, D> {
  const groups = new Map<string, WorkProject<T, D>>();
  const group = (name: string): WorkProject<T, D> => {
    const key = name.toLowerCase();
    const project = projects.find((p) => p.name.toLowerCase() === key || p.slug === key);
    const at = project?.id ?? key;
    const found = groups.get(at) ?? {
      key: at,
      name: project?.name ?? name,
      id: project?.id ?? null,
      rows: [],
      direct: [],
    };
    groups.set(at, found);
    return found;
  };
  const desk: T[] = [];
  const talk: T[] = [];
  for (const chat of chats) {
    const name =
      projects.find((p) => p.id === chat.projectId)?.name ?? folderName(chat.workDir ?? null);
    if (name) group(name).rows.push(chat);
    else (chat.targetHubId ? desk : talk).push(chat);
  }
  for (const session of direct) group(session.folder || NO_FOLDER).direct.push(session);
  for (const project of projects) group(project.name);
  return { desk, projects: [...groups.values()], talk };
}

/** 프로젝트의 "+": 가장 최근에 그 프로젝트를 한 내 컴퓨터의 폴더에서. 없으면 프로젝트만 고른다 */
export function seatOf<T extends ListChat>(
  project: Pick<WorkProject<T, unknown>, 'id' | 'rows'>,
  mine: readonly { id: string }[],
): WorkSeat {
  const last = project.rows.find((c) => c.workDir && mine.some((hub) => hub.id === c.targetHubId));
  return {
    target: last?.targetHubId ?? (project.id ? 'server' : null),
    dir: last?.workDir ?? null,
    projectId: project.id,
  };
}

/** 화면에 보이는 차례 (Alt ↑↓) */
export function workOrder<T extends ListChat>(
  chats: readonly T[],
  projects: readonly ListProject[],
): T[] {
  const { desk, projects: groups, talk } = workLists(chats, projects);
  return [...desk, ...groups.flatMap((g) => g.rows), ...talk];
}

/** 묶는 기준마다의 차례 */
export function orderOf<T extends ListChat>(...args: Parameters<typeof railOrder<T>>): T[] {
  const [chats, by, , projects = []] = args;
  return by === 'work' ? workOrder(chats, projects) : railOrder(...args);
}
