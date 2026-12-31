import {
  DomainEvent,
  NotFound,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repos } from './schema';
import type { RepoRow } from './tables';

// 코드 작업 하나를 여는 규칙 (코드 작업 4단계 · 2026-11-15 C): 관리자가 코드 메뉴에서 맡길 때(RequestCode)와
// 에이전트의 요청이 승인됐을 때(StartAsked)가 같은 줄을 지난다. 작업은 코어가 만든다 (task.task.requested, kind code)

export const CODE_KIND = 'code';
/** CI가 돌리는 곳은 맡기지 않는다 (러너의 CodeSpec.ALWAYS_BLOCKED와 같은 곳) */
const CI_PATHS = /^\.(github|forgejo|gitea)\/(workflows|actions)(\/|$)/i;
export const PATHS_MAX = 20;
export const PATH_MAX = 200;
const TITLE_MAX = 120;
// biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자를 막는 것이 목적이다
export const CONTROL = /[\u0000-\u001f\u007f]/;

/** 고칠 수 있는 곳: 저장소 안의 상대 경로 접두어. "."은 저장소 전체 (러너의 CodeSpec이 다시 본다) */
export function checkPaths(paths: readonly string[]): readonly string[] {
  const clean = paths.map((p) => p.trim().replace(/\/+$/, '')).filter(Boolean);
  if (clean.length === 0) throw new RuleViolation('고칠 수 있는 곳(paths)을 하나 이상 적어 주세요');
  const wrong = clean.filter(
    (p) => p.startsWith('/') || p.split('/').includes('..') || CONTROL.test(p) || CI_PATHS.test(p),
  );
  if (wrong.length > 0)
    throw new RuleViolation(
      `저장소 안의 상대 경로만 (.. · / 로 시작 · .github의 workflows · actions는 안 돼요): ${wrong.join(', ')}`,
    );
  return [...new Set(clean)];
}

export async function repoOf(work: Work, spaceId: string, id: string): Promise<RepoRow> {
  const row = await work.row(repos, { id, space_id: spaceId });
  if (!row) throw new NotFound('없는 저장소예요');
  return row;
}

/** 코드 작업을 여는 이벤트. 그때의 저장소 값(주소 · 기준 · 명령)이 작업에 실린다. 같은 requestId는 작업 하나 */
export function codeTaskRequested(
  space: string,
  repo: RepoRow,
  requestId: string,
  instruction: string,
  paths: readonly string[],
  agentId: string | null,
  /**
   * map: 프로젝트 지도 만들기 일 (러너가 지시문에 지도 만들기 단락을 더한다).
   * read: 읽기만 하는 일 (G4 저장소 분석: 러너가 검사 · 올리기 · PR 없이 AI의 답을 결과로, 코어는 경로가 겹쳐도 막지 않는다).
   * parentId: 이 일을 요청한 작업 (코어가 그 아래에 붙인다, 2026-12-07).
   * parentWaits: 그 작업이 이 일을 기다린다 (플러그인 API 0.34: 에이전트가 도구로 연 일, 끝나면 그 에이전트가 깨어 결과를 받는다)
   * continues: 이어서 고칠 PR (2026-12-10, docs/코드작업.md 9j): 러너가 새 브랜치 대신 그 PR의 브랜치에 앞 변경을 다시 얹고 같은 PR을 고친다
   */
  opts: {
    map?: boolean;
    read?: boolean;
    parentId?: string | null;
    parentWaits?: boolean;
    continues?: { taskId: string; branch: string } | null;
  } = {},
): DomainEvent {
  // 제목은 지시문의 첫 글줄. 틀의 머리("# 할 일")는 무슨 일인지 말해 주지 않아 건너뛴다
  const lines = instruction
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines.find((l) => !l.startsWith('#')) ?? lines[0]?.replace(/^#+\s*/, '') ?? '';
  return new DomainEvent('task.task.requested', 1, space, {
    requestId,
    kind: CODE_KIND,
    title: `${repo.name}: ${first}`.slice(0, TITLE_MAX),
    instruction,
    agentId,
    ...(opts.parentId ? { parentId: opts.parentId } : {}),
    ...(opts.parentId && opts.parentWaits ? { parentWaits: true } : {}),
    payload: {
      code: {
        repo: { id: repo.id, url: repo.url, base: repo.base },
        paths,
        setup: repo.setup,
        checks: repo.checks,
        ...(opts.map ? { map: true } : {}),
        ...(opts.read ? { read: true } : {}),
        ...(opts.continues
          ? { continue: { task_id: opts.continues.taskId, branch: opts.continues.branch } }
          : {}),
      },
    },
  });
}
