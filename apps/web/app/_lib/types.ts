// 웹 전체가 함께 쓰는 것. 서버 응답 모양은 여기에 손으로 적지 않고 서버 view에서 import type으로
// app/_<모듈>/types.ts에 만든다 (scripts/check-structure.mjs). 오류 모양만은 모든 실패 응답의 모양이라 여기 둔다.

/**
 * 서버의 오류 모양: { code, message, reason?, fields?, stale? }. stale은 본 version이 낡은 409 (서버 StaleVersion),
 * reason은 화면이 가를 까닭 (서버 DomainError.because, 검색의 consent_required · login_required · quota_exceeded)
 */
export type ApiError = {
  code: string;
  message: string;
  reason?: string;
  fields?: Record<string, string>;
  stale?: boolean;
};

/** 기기 권한의 화면 이름 */
export const SCOPE_LABELS: Record<string, string> = {
  upload: '스크랩 담기',
  read_public: '공개 자료 읽기',
  read_all: '비공개까지 읽기',
  write: '비공개 글 쓰기 · 앱 코드 올리기',
  browse: '브라우저 쓰기',
  code: '코드 고치기',
  make: '파일 만들기',
  run: '작업 실행',
  delegate: '에이전트에게 맡기기',
  sandbox: '샌드박스',
  server: '서버 브라우저',
  news: '소식 읽기',
  inbox: '승인 · 질문 보기',
  sessions: '세션 올리기',
  memory: '지난 세션 읽기',
  hub: '허브 앱 (스크립트 받기)',
};
