import type { DirectReport } from './direct/direct-report';
import type { WebAdd } from './github/web-add';
import type { Confirm, Hands } from './hands';
import type { HubBooks } from './hub-books';
import type { HubStatus } from './hub-status';
import type { L2 } from './l2';
import type { OverlapDesk } from './overlap/overlap-desk';
import type { PreviewMode } from './preview-mode';
import type { RunObserver } from './run-board';
import type { SessionOrders } from './sessions/session-state';
import type { ShellProcs } from './shell/shell-procs';
import type { ReplyWatches } from './watch/reply-watches';
import type { Workspaces } from './workspace/workspaces';

// 서버 연결(HubLink)이 받는 것들: 웹소켓의 모양 · 이 컴퓨터의 이름 · 손과 화면

/** 웹소켓의 필요한 부분 (Node 22의 전역 WebSocket, 시험은 가짜) */
export interface Socket {
  readonly readyState: number;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'close', fn: () => void): void;
  addEventListener(type: 'message', fn: (event: { data: unknown }) => void): void;
}

export type SocketFactory = (url: string, token: string) => Socket;

export interface HubIdentity {
  readonly name: string;
  readonly os: 'macos' | 'windows' | 'linux';
  readonly arch: string;
  readonly appVersion: string;
}

export interface HubLinkOptions {
  readonly server: string;
  /** 허브 기기 토큰. 함수면 연결할 때마다 묻는다 (끝나 가면 새로 받는 HubLogin.token). 거절(LoginError)이면 다시 붙지 않는다 */
  readonly token: string | (() => Promise<string>);
  readonly identity: HubIdentity;
  readonly hands: Hands;
  readonly l2: L2;
  readonly confirm: Confirm;
  readonly socket?: SocketFactory;
  /** 새 권한을 앱 화면에서 한 번 더 묻는가 (5z-4장) */
  readonly asksGrants?: boolean;
  /** 상태가 바뀔 때 (앱 화면의 머리 · 권한 탭) */
  readonly onStatus?: (status: HubStatus) => void;
  /** 스크립트의 시작 · 사건 · Moda의 답 (앱 화면의 지금 탭, RunBoard) */
  readonly observer?: RunObserver;
  /** 서버의 빠른 모델이 답했다 (l2.answer, T2) */
  readonly onL2Answer?: (re: string, body: Readonly<Record<string, unknown>>) => void;
  /** 오래 도는 명령 (H3b): 목록은 state.procs로, 서버의 proc.stop으로 끈다 */
  readonly procs?: ShellProcs;
  /** 명령 책 (T8c) · 앱별 사용법 (V3b): hello에 판을 싣고, 서버의 commands · notes로 바꾼다 */
  readonly books?: HubBooks;
  /** 이 컴퓨터의 미리 보기 모드 (H4h) */
  readonly preview?: PreviewMode;
  /** 웹의 세션 탭에서 누른 것 (L1: sessions.set · sessions.import) */
  readonly sessions?: SessionOrders;
  /** 사람이 직접 연 세션 (5p-4) */
  readonly direct?: Pick<DirectReport, 'joined' | 'refused'>;
  /** 서버가 찾은, 같은 파일을 고친 다른 세션 (5p-6) */
  readonly overlaps?: Pick<OverlapDesk, 'take' | 'clear'>;
  /** 저장소의 사본 (O2, docs/허브.md 5n) */
  readonly workspaces?: Pick<Workspaces, 'copies' | 'take'>;
  /** 웹의 프로젝트 추가 창에서 누른 것 (5d-8) */
  readonly github?: Pick<WebAdd, 'take'>;
  /** 답장을 기다리는 대화창 (V5b) */
  readonly watches?: Pick<ReplyWatches, 'hello' | 'take'>;
}
