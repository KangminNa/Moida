// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** email.usage.kind (값 목록 CHECK) */
export const USAGE_KIND = ['code', 'notice', 'answer', 'test', 'confirm', 'post', 'news', 'notify', 'app', 'list', 'direct', 'letter'] as const;
export type UsageKind = (typeof USAGE_KIND)[number];
/** email.usage */
export interface UsageRow {
  day: string;
  kind: UsageKind;
  sent: number;
  blocked: number;
}
export type UsageNew = Partial<UsageRow> & Pick<UsageRow, 'day' | 'kind'>;
