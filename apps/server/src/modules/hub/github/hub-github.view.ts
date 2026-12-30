// 그 컴퓨터로 저장소 받기 (2026-12-30, docs/허브.md 5d-8). 표 행이 아니라 서버 메모리의 마지막 github.state다

/** 앱의 github.state 모양 (protocol.v1, 앱 core GithubView와 같다). repos의 null은 서버가 앞의 목록으로 채운다 */
export interface HubGithubState {
  readonly account: {
    readonly state: 'checking' | 'out' | 'installing' | 'waiting' | 'in';
    /** GitHub 페이지에 넣을 한 번짜리 코드 */
    readonly code: string | null;
    readonly error: string | null;
  };
  /** here는 그 컴퓨터에 이미 있는 폴더 */
  readonly repos: readonly {
    readonly name: string;
    readonly closed: boolean;
    readonly about: string;
    readonly at: string | null;
    readonly here: string | null;
  }[];
  readonly loading: boolean;
  readonly more: boolean;
  readonly error: string | null;
  /** 받는 폴더 */
  readonly home: string;
  readonly get: {
    readonly name: string;
    readonly to: string;
    /** 이미 있는 폴더를 여는 것 */
    readonly own: boolean;
    /** ask는 그 컴퓨터에서 허용하기를 기다림 */
    readonly step: 'ask' | 'check' | 'receive' | 'allow' | 'register' | 'done' | 'failed';
    readonly percent: number;
    readonly error: string | null;
    /** 같은 이름의 폴더가 있을 때 대신 쓸 이름 */
    readonly free: string | null;
    readonly folder: string | null;
    readonly projectId: string | null;
    readonly note: string | null;
  } | null;
}

/** api/hubs/:id/repos: 연결돼 있는가 · 앱이 마지막으로 알린 모습. 아직 묻지 않았으면 null */
export class HubGithubView {
  constructor(
    private readonly online: boolean,
    private readonly state: HubGithubState | null,
  ) {}

  toJSON() {
    return { online: this.online, state: this.online ? this.state : null };
  }
}
