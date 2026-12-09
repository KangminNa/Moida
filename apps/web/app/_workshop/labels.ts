import type { BriefLine, Item, ItemVersion, Room, TemplateLine } from './types';

// 작업장의 값 → 화면 문구 (docs/작업장.md 5장 권한, 4.1 결과물 종류)

export const ROOM_KIND_LABELS: Record<Room['kind'], string> = {
  blog: '글',
  design: '디자인',
  code: '코드',
  browser: '브라우저',
  video: '영상',
};

export const ITEM_KIND_LABELS: Record<Item['kind'], string> = {
  post: '글',
  file: '파일',
  draft: '시안',
  penpot: 'Penpot',
  card: '카드뉴스',
  link: '링크',
  video: '영상',
};

export const BY_LABELS: Record<Item['byKind'], string> = {
  owner: '관리자',
  agent: '에이전트',
};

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

/** HTML 시안은 디자인 작업에만, 영상(mp4 · webm)은 영상 작업에만 (서버 ItemFiles) */
export const FILE_ACCEPT: Record<Room['kind'], string> = {
  blog: FILE_BASE,
  design: `${FILE_BASE},.html,.htm`,
  code: FILE_BASE,
  browser: FILE_BASE,
  video: `${FILE_BASE},.mp4,.webm`,
};
/** 파일 하나 20MB(영상 작업은 100MB) · 작업 2GB (서버 ItemFiles.fileMax) */
export function fileMaxMb(kind: Room['kind']): number {
  return kind === 'video' ? 100 : 20;
}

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

/** AI 사본을 본 파일로 적용하기 전에 묻는 말 (K2c, 결과물 화면 · 작업공간) */
export const APPLY_COPY_CONFIRM =
  "지금 본 파일은 '· 이전' 이름으로 남고, AI 제안이 본 파일이 돼요. 적용할까요?";
