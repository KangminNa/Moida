import type {
  ConsentResultView,
  ConsentView,
  DeviceListView,
  DeviceSavedView,
  DeviceView,
} from '../../../server/src/modules/account/device/device.view';
import type {
  LoginLinkListView,
  LoginMethodListView,
  LoginMethodView,
} from '../../../server/src/modules/account/owner/external-login.view';
import type {
  InviteCreatedView,
  InviteListView,
  JoinView,
  MemberListView,
} from '../../../server/src/modules/account/owner/member.view';
import type {
  OwnerView,
  WebSessionListView,
} from '../../../server/src/modules/account/owner/owner.view';
import type {
  InstallStatusView,
  SpaceView,
} from '../../../server/src/modules/account/space/space.view';

// 서버가 돌려주는 모양. import 없는 view 파일의 toJSON()이 원본이다 (객체설계 6장).
// 서버 코드가 웹 번들에 들어가지 않게 반드시 import type으로만 가져온다.

/** 사이트 정보 (누구나) */
export type SpaceInfo = ReturnType<SpaceView['toJSON']>;
/** 설치 마법사의 다음 단계 */
export type InstallStatus = ReturnType<InstallStatusView['toJSON']>;
/** 기기 하나 (콘솔의 기기 메뉴, 세션의 기기 이름) */
export type Device = ReturnType<DeviceView['toJSON']>;
export type DeviceList = ReturnType<DeviceListView['toJSON']>;
/** 기기를 바꾼 결과. 토큰을 방금 만들었으면 원문이 이번 한 번만 실린다 */
export type DeviceSaved = ReturnType<DeviceSavedView['toJSON']>;
/** 승인 화면 (/connect, 설치 마법사의 첫 기기) */
export type Consent = ReturnType<ConsentView['toJSON']>;
/** 승인 · 거절 뒤 돌아갈 주소 */
export type ConsentResult = ReturnType<ConsentResultView['toJSON']>;
/** 팀원들 (O5a, docs/팀.md) */
export type MemberList = ReturnType<MemberListView['toJSON']>;
export type Member = MemberList['members'][number];
/** 쓰지 않은 초대들과 첫 초대인지 */
export type InviteList = ReturnType<InviteListView['toJSON']>;
/** 새 초대. 토큰은 이번 한 번만 실린다 */
export type InviteCreated = ReturnType<InviteCreatedView['toJSON']>;
/** 초대받은 사람이 보는 것 (/join/<토큰>) */
export type Join = ReturnType<JoinView['toJSON']>;
/** 로그인한 주인 (관리 화면 위쪽) */
export type Owner = ReturnType<OwnerView['toJSON']>;
/** 끝나지 않은 로그인들과 보안 설정 값 (설정 › 보안) */
export type WebSessionList = ReturnType<WebSessionListView['toJSON']>;
export type WebSessionItem = WebSessionList['sessions'][number];
/** 로그인 화면의 버튼 (켜진 로그인 플러그인) */
export type LoginMethod = ReturnType<LoginMethodView['toJSON']>;
export type LoginMethodList = ReturnType<LoginMethodListView['toJSON']>;
/** 주인에게 연결된 외부 계정들 */
export type LoginLinkList = ReturnType<LoginLinkListView['toJSON']>;
