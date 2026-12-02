import type { AppCodeVersion, PublicApp } from './types';

// 앱의 화면 이름

/** 앱 종류 (서버 blog.tables의 APP_KIND) */
export const APP_KIND_LABELS: Record<PublicApp['kind'], string> = {
  blog: '블로그',
  magazine: '매거진',
  page: '페이지 앱',
  community: '커뮤니티',
};

/** 앱 코드 버전이 어디서 왔나 (서버 blog.tables의 APP_CODE_VERSION_SOURCE) */
export const CODE_SOURCE_LABELS: Record<AppCodeVersion['source'], string> = {
  starter: '시작 코드',
  upload: 'zip 올림',
  task: 'AI 작업',
  restore: '복원',
};
