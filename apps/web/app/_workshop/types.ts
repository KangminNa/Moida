import type { OidcStatusView } from '../../../server/src/modules/account/oidc/oidc.view';
import type { BriefView } from '../../../server/src/modules/workshop/brief/brief.view';
import type {
  CommentView,
  ItemBoardView,
  ItemView,
  PenpotFileListView,
} from '../../../server/src/modules/workshop/item/item.view';
import type {
  DesignFileListView,
  PenpotInviteView,
  PenpotPeopleView,
  PenpotSettingsView,
} from '../../../server/src/modules/workshop/penpot/penpot.view';
import type { HandoffListView } from '../../../server/src/modules/workshop/room/handoff.view';
import type {
  RoomDetailView,
  RoomListView,
  RoomView,
} from '../../../server/src/modules/workshop/room/room.view';
import type { RoomBoardView } from '../../../server/src/modules/workshop/room/room-board.view';
import type {
  CardTemplatesView,
  RoomTemplatesView,
  TemplateDetailView,
  TemplateListView,
} from '../../../server/src/modules/workshop/template/template.view';

// 작업장의 응답 모양 (docs/작업장.md 12.4 · 12.5): 서버 view에서 그대로 가져온다

export type Room = ReturnType<RoomView['toJSON']>;
export type RoomList = ReturnType<RoomListView['toJSON']>;
export type RoomDetail = ReturnType<RoomDetailView['toJSON']>;
/** 프로젝트 작업공간 (콘솔 K1): 종류마다 레인, 레인 사이의 넘김 */
export type RoomBoard = ReturnType<RoomBoardView['toJSON']>;
export type BoardRoom = RoomBoard['lanes'][number]['rooms'][number];
export type Item = ReturnType<ItemView['toJSON']>;
/** AI 제안 (W3e-1): 열린 것만, 결과물 하나에서는 글까지 */
export type Suggestion = Item['suggestions'][number];
export type ItemBoard = ReturnType<ItemBoardView['toJSON']>;
export type Comment = ReturnType<CommentView['toJSON']>;
/** 디자인 작업의 Penpot 팀 멤버 · 받지 않은 초대 (Penpot 사람 칸, 2026-12-09) */
export type PenpotPeople = ReturnType<PenpotPeopleView['toJSON']>;
/** 초대 하나와 그 받기 링크 */
export type PenpotInvite = ReturnType<PenpotInviteView['toJSON']>;
/** Penpot 연결 설정 · Moda 에이전트 (W2c) */
/** Penpot 로그인 점검: 서명 키 수 · 관리자 메일 */
export type OidcStatus = ReturnType<OidcStatusView['toJSON']>;
export type PenpotSettings = ReturnType<PenpotSettingsView['toJSON']>;
/** Penpot 프로젝트의 파일들과 가져온 버전 (W2d) */
export type PenpotFileList = ReturnType<PenpotFileListView['toJSON']>;
/** Penpot 화면의 파일 목록: 디자인 작업들의 Penpot 결과물 (콘솔 U4c) */
export type DesignFileList = ReturnType<DesignFileListView['toJSON']>;
/** Penpot 화면의 파일 하나 */
export type DesignFile = DesignFileList['files'][number];
/** 판 하나 */
export type ItemVersion = Item['versions'][number];
/** 작업 기억 (W3a): 끝내지 않은 줄 · 최근에 끝낸 줄 · 쓴 양 · 쓸 수 있는가 */
export type Brief = ReturnType<BriefView['toJSON']>;
export type BriefLine = Brief['lines'][number];
/** 템플릿 (W4a): 목록 · 하나(버전 · 회고의 제안) · 작업이 고른 것 */
export type TemplateList = ReturnType<TemplateListView['toJSON']>;
export type TemplateLine = TemplateList['templates'][number];
export type TemplateDetail = ReturnType<TemplateDetailView['toJSON']>;
export type TemplateVersion = TemplateDetail['versions'][number];
export type TemplateProposal = TemplateDetail['proposals'][number];
export type RoomTemplates = ReturnType<RoomTemplatesView['toJSON']>;
/** 카드뉴스를 찍을 때 고를 템플릿 (W4b): 그 작업에서 쓸 수 있는 카드뉴스 템플릿 · 슬롯 */
export type CardTemplates = ReturnType<CardTemplatesView['toJSON']>;
export type CardTemplate = CardTemplates['templates'][number];
/** 넘김 (H, docs/작업장.md 18장): 작업이 앞 작업에서 받은 것 · 다음 작업에 넘긴 것 */
export type HandoffList = ReturnType<HandoffListView['toJSON']>;
export type Handoff = HandoffList['received'][number];
