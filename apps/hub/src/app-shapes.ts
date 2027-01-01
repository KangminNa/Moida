import type { OptionsView } from './ask/hub-options';
import type { EnginesView, RivalsView } from './ask/hub-rivals';
import type { TalkView } from './ask/hub-talk';
import type { TodosView } from './ask/hub-todos';
import type { WorksView } from './ask/hub-works';
import type { PhotoView } from './ask/photo-box';
import type { RecentView } from './ask/recent-asks';
import type { TrailView } from './ask/work-trail';
import type { HeldView } from './auto/held-sends';
import type { AutosView } from './auto/hub-autos';
import type { StartupView } from './auto/startup';
import type { CodeLook } from './code/code-look';
import type { ConnectsView } from './connect/hub-connects';
import type { Rect } from './desktop/desk-seat';
import type { LabelsView } from './desktop/open-labels';
import type { MapsView } from './desktop/open-maps';
import type { SeatView } from './desktop/open-seat';
import type { SheetsView } from './desktop/open-sheets';
import type { DirectView } from './direct/open-direct';
import type { GithubView } from './github/add-project';
import type { WebAddView } from './github/web-consent';
import type { HandoffView } from './handoff/handoff';
import type { LiveView } from './live/live-view';
import type { OverlapView } from './overlap/overlap-desk';
import type { PageScreen } from './page/open-page';
import type { MaskView } from './share/mask-switch';
import type { ShipView } from './ship/work-ships';
import type { ShotsView } from './shot/page-shots';
import type { TeachView } from './teach/teach-view';
import type { WalksView } from './walk/hub-walks';
// 앱 화면과 core 사이의 작은 모양들 (app-bridge.ts)

/** 이 컴퓨터의 준비 (T4): 브라우저를 찾았나 · 데스크톱 손가락이 있나 · 빠른 모델은 어디서 (이 컴퓨터 · 서버 · 없음) */
export interface HubReady {
  readonly desktop: boolean;
  readonly l2: 'local' | 'server' | 'none';
}

/** 로그인 상태: 열쇠 없음 · 브라우저에서 승인 기다림 · 붙음 */
export type LoginState = 'needed' | 'waiting' | 'done';

export interface AppBridgeOptions {
  /** 확인 창에 실을 지금 화면 (Hands.thumb) */
  readonly thumb?: () => Promise<string | null>;
  /** 웹의 이 컴퓨터 화면 주소 (hubId가 있을 때) */
  readonly web?: (hubId: string) => string;
  readonly confirmMs?: number;
}

/** 앱 화면에 모습 그대로 보내는 것들 (AppBridge.tell) */
export interface Told {
  /** 화면에 연 작업의 대화 (5d-2) */
  job: TalkView;
  /** 물은 폴더의 사본에서 할 수 있나 */
  jobPlace: { readonly folder: string; readonly copy: boolean | null };
  /** 연 작업의 폴더에서 본 것. 볼 수 없으면 refused가 까닭 */
  jobCode: CodeLook & { readonly chatId: string; readonly copy: string | null } & Readonly<
      Record<string, unknown>
    >;
  /** 새 작업에 고를 수 있는 후보 (5t) */
  engines: EnginesView;
  /** 고를 수 있는 모델 · 생각 정도 (5d-9) */
  options: OptionsView;
  /** 붙인 사진 하나를 올린 결과 (5d-9) */
  photo: PhotoView;
  /** 보고 있는 작업의 후보들 (5t) */
  rivals: RivalsView;
  /** 보고 있는 작업의 전후 사진 (5d-3) */
  jobShots: ShotsView;
  /** 보고 있는 작업의 개발 서버 화면과 찾은 문제 (5d-10) */
  jobLive: LiveView;
  /** 보고 있는 작업의 커밋 · 올리기 · PR (5d-4) */
  jobShip: ShipView;
  works: WorksView;
  /** 보고 있는 작업이 화면과 코드를 오간 순서 (5d-11) */
  trail: TrailView;
  /** 프로젝트 추가 창 (5d-7) */
  github: GithubView;
  /** 웹에서 고른 저장소를 받아도 되는지 (5d-8) */
  webAdd: WebAddView;
  todos: TodosView;
  /** 보내기 직전에 멈춰 둔 일 · 이 컴퓨터의 자동화 · 컴퓨터를 켤 때 켜기 (8r장) */
  held: HeldView;
  autos: AutosView;
  startup: StartupView;
  /** 팀의 서비스 · 이 컴퓨터의 사이트 · 찾은 연결 (docs/MCP.md 13장) */
  connects: ConnectsView;
  /** 메뉴 알아보기 (8n-9장) */
  walks: WalksView;
  /** 한 번 보여 준 일 (8r-2장) */
  teach: TeachView;
  handoff: HandoffView;
  mask: MaskView;
  direct: DirectView;
  /** 같은 파일을 고치는 다른 세션 (5p-6) */
  overlaps: OverlapView;
  page: PageScreen;
  seat: SeatView;
  /** 지금 일하는 창의 자리 (손가락의 단위). O.D가 그리로 간다. 일이 끝나면 null */
  seatAt: { readonly box: Rect | null };
  /** 지금 다루는 창의 자리. 껍데기가 그 모니터에 테두리를 두른다. 끝나면 null */
  workAt: { readonly box: Rect | null; readonly behind: boolean };
  sheets: SheetsView;
  /** 알려 준 아이콘 이름 (8n-2장) */
  labels: LabelsView;
  /** 사이트 지도 (8n-6장) */
  maps: MapsView;
  asks: RecentView;
}
