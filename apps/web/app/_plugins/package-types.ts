import type { ReactNode } from 'react';

// 기능 패키지의 콘솔 화면이 받는 값 (목록 파일 menu의 page). 화면은 react와 자기 폴더만 가져오므로
// 서버 호출과 알림을 콘솔이 넘겨 준다. call은 /api/p/<패키지>/<경로>를 부른다.
// '/api/'로 시작하는 경로는 코어의 읽기(GET)만 부를 수 있다 (주인 세션 그대로, 쓰기는 패키지 경로로만).
export type PackageCall = (method: string, path: string, body?: object) => Promise<PackageReply>;
export type PackageReply = { ok: true; data: unknown } | { ok: false; message: string };
export type PackagePageProps = {
  call: PackageCall;
  notify: (text: string) => void;
  /** 이 패키지의 설정 (플러그인 API 0.29 콘솔 U3). 읽는 중이면 null */
  settings: PackageSettings | null;
};

/**
 * 패키지 화면이 자기 설정을 읽고 고치는 값 (콘솔 U3). 콘솔이 /api/plugins/<패키지>를 읽어 넘긴다.
 * 비밀값은 값 없이 넣었는지 · 넣은 때만. 저장은 본 version과 함께 보내 그 사이 바뀌었으면 409로 막는다
 */
export type PackageSettings = {
  /** 비밀이 아닌 칸의 지금 값 (넣은 적 없으면 없음) */
  values: Record<string, string>;
  /** 비밀 칸 → 넣었는가 */
  secrets: Record<string, boolean>;
  /** 비밀 칸 → 넣은 때 (ISO, 넣지 않았으면 null) */
  secretsAt: Record<string, string | null>;
  version: number;
  /** 저장 중 · 동작 중 */
  busy: boolean;
  /** 마지막 저장 · 동작의 오류 문구 */
  problem: string | null;
  /** 바꾼 칸만 보낸다 (빈 글자는 지우기). 됐으면 true */
  save(changes: Record<string, string>): Promise<boolean>;
  /** 패키지의 관리 동작 (목록 파일이 아니라 서버 코드의 addAction, 예: 메일 test) */
  action(name: string): Promise<PackageReply>;
};

/** 메서드 꼴로 둔다: 화면마다 자기 props만 받아도 들어갈 수 있게 */
export type PackageEntry = {
  plugin: string;
  group: string;
  name: string;
  icon: string;
  Page(props: PackagePageProps): ReactNode;
  /** 옆 칸 화면 (목록 파일 menu.aside, 콘솔 U2): 있으면 독에 이 패키지의 칸이 생긴다 */
  Aside?(props: PackageAsideProps): ReactNode;
};

/** 옆 칸 화면이 받는 값: 서버 호출과 알림만 */
export type PackageAsideProps = { call: PackageCall; notify: (text: string) => void };
