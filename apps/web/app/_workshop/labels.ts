import type {
  BriefLine,
  GrantLine,
  Item,
  ItemVersion,
  Publish,
  Role,
  Room,
  RoomRequest,
  TemplateLine,
} from './types';

// 작업장의 값 → 화면 문구 (docs/작업장.md 5장 권한, 4.1 결과물 종류)

export const ROOM_KIND_LABELS: Record<Room['kind'], string> = {
  blog: '글',
  design: '디자인',
  code: '코드',
  browser: '브라우저',
};

/** 권한: 아래 것을 모두 포함한다 (view < comment < edit < request < talk) */
export const ROLE_LABELS: Record<Role, string> = {
  view: '보기',
  comment: '댓글',
  edit: '편집',
  request: '요청',
  talk: '대화',
};
export const ROLES = Object.keys(ROLE_LABELS) as Role[];

export const GRANT_STATE_LABELS: Record<GrantLine['state'], string> = {
  invited: '초대 보냄',
  requested: '참여 청함',
  active: '참여 중',
  declined: '거절',
  left: '빠짐',
};

export const ITEM_KIND_LABELS: Record<Item['kind'], string> = {
  post: '글',
  file: '파일',
  draft: '시안',
  penpot: 'Penpot',
  card: '카드뉴스',
  link: '링크',
};

export const BY_LABELS: Record<Item['byKind'], string> = {
  owner: '관리자',
  member: '회원',
  agent: '에이전트',
};

/** 판을 만든 엔진의 이름. own_ai는 참여자가 토큰으로 붙인 자기 AI (W3d) */
export const engineLabel = (engine: string): string => (engine === 'own_ai' ? '자기 AI' : engine);

/** 올릴 수 있는 형식 (서버 ItemFiles와 같은 값): 그림 · PDF는 앞부분으로, .md · .txt · .html(디자인)은 이름으로 */
const FILE_BASE = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.md,.markdown,.txt';
/** 링크 결과물의 종류 · 상태 (코드 작업, 서버 ItemLink) */
export const LINK_KIND_LABELS: Record<string, string> = {
  pull_request: 'PR',
  preview: '미리 보기',
  branch: '브랜치',
};
export const LINK_STATE_LABELS: Record<string, string> = {
  open: '열림',
  merged: '머지됨',
  closed: '닫힘',
  ready: '준비됨',
  failed: '실패',
};

/** HTML 시안은 디자인 작업에만 (서버 ItemFiles) */
export const FILE_ACCEPT: Record<Room['kind'], string> = {
  blog: FILE_BASE,
  design: `${FILE_BASE},.html,.htm`,
  code: FILE_BASE,
  browser: FILE_BASE,
};
/** 파일 하나 20MB · 작업 2GB · 회원 1GB (서버 ItemFiles) */
export const FILE_MAX_MB = 20;

/** 기억의 칸 (서버 workshop.brief_lines.section, 이 차례로 그린다) */
export const BRIEF_SECTION_LABELS: Record<BriefLine['section'], string> = {
  goal: '목표',
  decision: '결정',
  rejected: '버린 안',
  feedback: '피드백',
  question: '열린 질문',
  next: '다음 할 일',
};
export const BRIEF_SECTIONS = Object.keys(BRIEF_SECTION_LABELS) as BriefLine['section'][];

/** 회원의 요청 (W3b) */
/** 발행 계획의 상태 (W4c) */
export const PUBLISH_STATE_LABELS: Record<Publish['state'], string> = {
  pending: '승인 대기',
  approved: '보냄',
  rejected: '버림',
  withdrawn: '거둠',
};

export const REQUEST_STATE_LABELS: Record<RoomRequest['state'], string> = {
  pending: '승인 대기',
  approved: '승인',
  rejected: '반려',
  withdrawn: '거둠',
};

/** 회원 대화(W3c)가 새 말을 받지 않는 까닭 (서버 TalkGate) */
export const TALK_CLOSED_LABELS: Readonly<Record<string, string>> = {
  talk_closed: '관리자가 이 작업의 대화를 열지 않았어요',
  talk_no_engine: '지금은 대화할 수 없어요. 관리자에게 알려 주세요',
  talk_budget: '이번 달 대화 예산을 다 썼어요',
};

type VersionReview = NonNullable<ItemVersion['review']>;

/** 검토 먼저 (W3e-2): 판정 */
export const REVIEW_VERDICT_LABELS: Record<NonNullable<VersionReview['verdict']>, string> = {
  pass: '통과',
  fix: '고칠 것',
  reject: '다시',
};

/** 버전의 검토 한 마디 (검토가 없으면 null) */
export function reviewLabel(review: ItemVersion['review']): string | null {
  if (!review) return null;
  if (review.state === 'done' && review.verdict)
    return `검토 ${REVIEW_VERDICT_LABELS[review.verdict]}`;
  if (review.state === 'queued') return '검토 대기';
  if (review.state === 'open') return '검토 중';
  if (review.state === 'failed') return '검토 못 함';
  return review.skipReason === 'daily_limit' ? '검토 건너뜀 (하루 수)' : null;
}

/** 템플릿 종류 (W4a) */
export const TEMPLATE_KIND_LABELS: Record<TemplateLine['kind'], string> = {
  post: '글',
  card: '카드뉴스',
  screen: '화면',
};
