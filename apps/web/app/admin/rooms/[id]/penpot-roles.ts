/** 관리자가 고를 수 있는 Penpot 역할 (서버 PenpotPersonInput.ROLES) */
export type PenpotRole = 'viewer' | 'editor';

/** Penpot 역할 → 화면 문구 (owner · admin은 Penpot에서만 바뀐다) */
export const PENPOT_ROLE_LABELS: Record<string, string> = {
  owner: '팀 주인',
  admin: '관리',
  editor: '편집',
  viewer: '보기',
};
