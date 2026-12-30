import type { Hub, HubGithubState } from '../../_hub/types';
import type { RemoteRepo } from '../../_task/types';

// 프로젝트 추가 창의 셈 (docs/허브.md 5d-8): 어디로 받나 · 저장소 줄 · 받는 단계

/** 컴퓨터 없이: 서버의 GitHub 토큰으로 보고 프로젝트만 만든다 */
export const NO_COMPUTER = 'none';

type Got = NonNullable<HubGithubState['get']>;

/** 저장소 하나의 줄 */
export type RepoRow = {
  name: string;
  closed: boolean;
  about: string;
  at: string | null;
  /** 그 컴퓨터에 이미 있는 폴더 */
  here: string | null;
};

/** 처음 고를 컴퓨터: 보던 컴퓨터가 켜져 있으면 그것, 아니면 켜진 첫 컴퓨터. 없으면 관리자는 컴퓨터 없이 */
export function firstPlace(
  hubs: readonly Pick<Hub, 'id' | 'online'>[],
  wanted: string | null,
  admin: boolean,
): string | null {
  const on = hubs.filter((h) => h.online);
  const pick = on.find((h) => h.id === wanted) ?? on[0];
  return pick?.id ?? (admin ? NO_COMPUTER : null);
}

export const remoteRow = (r: RemoteRepo): RepoRow => ({
  name: r.fullName,
  closed: r.private,
  about: r.repoId ? '등록된 저장소' : '',
  at: r.pushedAt,
  here: null,
});

/** 띄어 쓴 낱말이 이름 · 설명에 모두 있는 줄 */
export function findRepos(rows: readonly RepoRow[], text: string): readonly RepoRow[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => words.every((w) => `${r.name} ${r.about}`.toLowerCase().includes(w)));
}

/** 받을 자리: 받는 폴더 + 저장소 이름 (owner/ 빼고) */
export function placeOf(home: string, repo: string | null): string {
  if (!repo) return home;
  return `${home.replace(/[\\/]$/, '')}/${repo.slice(repo.lastIndexOf('/') + 1)}`;
}

export type AddStep = { key: string; label: string; state: 'past' | 'now' | 'next' };

/** 받는 단계. 이미 있는 폴더를 열 때는 받는 단계가 없다 */
export function addSteps(get: Got, computer: string): readonly AddStep[] {
  const all: [Got['step'], string][] = [
    ['allow', '폴더 허용하기'],
    ['register', '프로젝트로 등록하기'],
  ];
  if (!get.own)
    all.unshift(
      ['check', '저장소 확인하기'],
      ['receive', `${computer}로 코드 받기${get.step === 'receive' ? ` · ${get.percent}%` : ''}`],
    );
  const now = all.findIndex(([key]) => key === get.step);
  return all.map(([key, label], n) => ({
    key,
    label,
    state: n < now ? 'past' : n === now ? 'now' : 'next',
  }));
}
