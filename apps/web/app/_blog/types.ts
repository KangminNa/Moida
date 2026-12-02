import type {
  AppDomainListView,
  AppListView,
  AppView,
  PublicAppListView,
  PublicAppView,
} from '../../../server/src/modules/blog/app/app.view';
import type {
  AppCodeChangesView,
  AppCodePreviewView,
  AppCodeStateView,
  AppCodeView,
} from '../../../server/src/modules/blog/app-code/app-code.view';
import type {
  AppScreenRedirectView,
  AppScreenStaticView,
} from '../../../server/src/modules/blog/app-code/app-screen.view';
import type {
  BasketItemView,
  BasketView,
} from '../../../server/src/modules/blog/basket/basket.view';
import type {
  PageChangesView,
  PageDetailView,
  PageListView,
  PublicPageListView,
} from '../../../server/src/modules/blog/page/page.view';

// 서버가 돌려주는 모양. import 없는 view 파일의 toJSON()이 원본이다 (객체설계 6장).
// 서버 코드가 웹 번들에 들어가지 않게 반드시 import type으로만 가져온다.

/** 소재 하나 (세션 · 링크 · 메모) */
export type BasketItem = ReturnType<BasketItemView['toJSON']>;
export type Basket = ReturnType<BasketView['toJSON']>;
/** 페이지 목록 (AI가 만든 HTML 묶음). lastTaskId: 마지막 판을 만든 작업 */
export type PageList = ReturnType<PageListView['toJSON']>;
/** 방문자가 보는 공개 페이지 목록: 이름 · 제목 · 고친 때 */
export type PublicPageList = ReturnType<PublicPageListView['toJSON']>;
/** 페이지 하나와 판 목록 (새 판부터) */
export type PageDetail = ReturnType<PageDetailView['toJSON']>;
export type PageRevision = PageDetail['revisionList'][number];
/** 판 하나의 바뀐 점 (앞 판과 비교한 data.json, 2차 5단계 자라는 페이지) */
export type PageChanges = ReturnType<PageChangesView['toJSON']>;

/** 스토어의 앱 (방문자, 스토어 1단계): 종류 · 이름 · 주소 · 설명 · 아이콘 주소. 목록은 공개 앱만 순서대로 */
export type PublicApp = ReturnType<PublicAppView['toJSON']>;
export type PublicAppList = ReturnType<PublicAppListView['toJSON']>;
/** 앱 (관리자): 칸 전부 · 든 것의 수(목록) · version. 만들거나 고친 결과는 counts가 null */
export type AdminApp = ReturnType<AppView['toJSON']>;
export type AdminAppList = ReturnType<AppListView['toJSON']>;
/** 도메인으로 여는 공개 앱 (스토어 3-0): 연결을 확인한 도메인 → 앱 주소 */
export type AppDomainList = ReturnType<AppDomainListView['toJSON']>;

/** 앱 화면 하나 (스토어 1-6, 방문자). 다른 주소로 보낼 때는 redirect만 */
export type AppScreenRedirect = ReturnType<AppScreenRedirectView['toJSON']>;
/** 앱의 화면 (스토어 9.13, 2026-11-28부터 앱은 모두 정적 앱): 묶음의 파일 하나와 그 주소의 데이터 (moida: 2, 2026-12-02 글 · 메뉴 · 호를 뺐다) */
export type AppScreenStatic = ReturnType<AppScreenStaticView['toJSON']>;
export type AppScreenData = NonNullable<AppScreenStatic['data']>;
/** 앱 코드 (스토어 1-6, 관리자): 코드 탭 · 버전 한 줄 · 바뀐 점 · 미리 보기 주소 · 쓰기 결과 */
export type AppCode = ReturnType<AppCodeView['toJSON']>;
export type AppCodeVersion = AppCode['versions'][number];
export type AppCodeChanges = ReturnType<AppCodeChangesView['toJSON']>;
export type AppCodePreview = ReturnType<AppCodePreviewView['toJSON']>;
export type AppCodeState = ReturnType<AppCodeStateView['toJSON']>;
