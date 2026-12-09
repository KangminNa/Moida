// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { TableColumns } from '../../../apps/server/src/plugin-api';

const { customType, integer, pgSchema, text } = TableColumns;
import type { UsageKind } from './tables';

const dateColumn = customType<{ data: string }>({ dataType: () => 'date' });
const emailSchema = pgSchema('email');

/** email.usage */
export const usage = emailSchema.table('usage', {
  day: dateColumn('day').notNull(),
  kind: text('kind').$type<UsageKind>().notNull(),
  sent: integer('sent').notNull(),
  blocked: integer('blocked').notNull(),
});
