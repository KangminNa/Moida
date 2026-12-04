import type {
  AccountAdminView,
  AccountSuspendedView,
} from '../../../server/src/modules/community/account/account.view';
import type {
  AppFeedView,
  AppRowFoundView,
  AppRowsView,
  AppTablesView,
} from '../../../server/src/modules/community/data/app-data.view';
import type { AppFileView } from '../../../server/src/modules/community/data/app-file.view';
import type {
  AppFunctionsView,
  FunctionCallView,
} from '../../../server/src/modules/community/function/app-function.view';
import type {
  AccountSelfView,
  MemberMeView,
  MemberSelfView,
} from '../../../server/src/modules/community/member/member.view';
import type {
  AdminMemberView,
  AdminPageView,
  AdminReportView,
  AdminTopicLineView,
  AdminTopicView,
  DecisionView,
  MemberResetView,
} from '../../../server/src/modules/community/moderation/moderation.view';
import type {
  TermsAdminView,
  TermView,
} from '../../../server/src/modules/community/terms/terms.view';
import type {
  TopicSavedView,
  TopicView,
} from '../../../server/src/modules/community/topic/topic.view';

// 커뮤니티의 응답 모양 (스토어 3-2). 서버 view에서 만든다 (web 규칙: 손으로 적지 않는다)

/** GET /api/community/me: 이 브라우저에 로그인한 스토어 계정 · 이 앱의 회원(참여 전이면 null)과 쓰기 확인 값 */
export type MemberMe = ReturnType<MemberMeView['toJSON']>;
export type MemberSelf = ReturnType<MemberSelfView['toJSON']>;
/** 스토어 계정 (2026-11-26): 메일 · 아이디 · 채우지 않은 것(needs) */
export type AccountSelf = ReturnType<AccountSelfView['toJSON']>;
/** GET /api/community/topics/:id (보이는 댓글과 함께) */
export type TopicDetail = ReturnType<TopicView['toJSON']>;
export type TopicSaved = ReturnType<TopicSavedView['toJSON']>;
/** GET /api/community/terms/:kind: 공개된 약관 (3-4) */
export type Term = ReturnType<TermView['toJSON']>;
/** GET /api/community/admin/:appId/terms: 약관 둘의 지금 버전과 초안 */
export type TermsAdmin = ReturnType<TermsAdminView['toJSON']>;
export type TermsAdminItem = TermsAdmin['items'][number];

// 관리자 화면 (앱 관리의 커뮤니티 탭, 3-1c 관리 API)

/** 관리 목록 한 쪽 */
type AdminPage<V extends { toJSON(): object }> = ReturnType<AdminPageView<V>['toJSON']>;
export type AdminTopicPage = AdminPage<AdminTopicLineView>;
export type AdminTopicLine = AdminTopicPage['items'][number];
export type AdminTopic = ReturnType<AdminTopicView['toJSON']>;
export type AdminReportPage = AdminPage<AdminReportView>;
export type AdminReport = AdminReportPage['items'][number];
export type AdminMemberPage = AdminPage<AdminMemberView>;
export type AdminMember = AdminMemberPage['items'][number];
export type DecisionPage = AdminPage<DecisionView>;
/** GET /api/community/admin/accounts: 공간의 스토어 계정 목록 (설정 › 회원 계정) */
export type AccountPage = AdminPage<AccountAdminView>;
export type AccountLine = AccountPage['items'][number];
/** 계정 정지 · 풀기의 답 */
export type AccountSuspended = ReturnType<AccountSuspendedView['toJSON']>;
/** 비밀번호 초기화의 답: 임시 비밀번호는 이 응답에만 */
export type MemberReset = ReturnType<MemberResetView['toJSON']>;

// 앱 데이터 (앱 플랫폼, 스토어 12.4): 앱 관리의 데이터 탭

/** GET /api/community/admin/:appId/data: 앱이 선언한 표와 줄 수 */
export type AppTableList = ReturnType<AppTablesView['toJSON']>;
export type AppTableLine = AppTableList['tables'][number];
/** GET /api/community/admin/:appId/data/:table: 줄 (관리자에게는 쓴 회원까지) */
export type AppRowPage = ReturnType<AppRowsView['toJSON']>;
/** POST /api/community/admin/:appId/files: 올린 그림 { hash, mime, size } (표의 file 칸에 넣는 값, S5 남은 일) */
export type AppFileValue = ReturnType<AppFileView['toJSON']>;
/** GET /api/community/feed/:appId: 앱 표의 RSS 줄 (Moida 2 S5b, 웹의 /<앱>/rss.xml) */
export type AppFeed = ReturnType<AppFeedView['toJSON']>;
/** GET /api/community/admin/rows/:rowId: 공개하는 표의 줄 하나 (승인 화면, S5c) */
export type AppRowFound = ReturnType<AppRowFoundView['toJSON']>;

/** GET /api/community/admin/:appId/functions: 앱 함수 탭 (함수 · 계기 · 나갈 주소 · 비밀 이름과 값이 있는지 · 최근 호출, docs/앱함수.md) */
export type AppFunctions = ReturnType<AppFunctionsView['toJSON']>;
export type AppFunctionLine = AppFunctions['functions'][number];
/** 함수 하나를 부른 답 (시험 호출 · moida.fn) */
export type FunctionCallResult = ReturnType<FunctionCallView['toJSON']>;
