// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** calendar.event_revisions.changed_by (값 목록 CHECK) */
export const EVENT_REVISION_CHANGED_BY = ['owner', 'moda'] as const;
export type EventRevisionChangedBy = (typeof EVENT_REVISION_CHANGED_BY)[number];
/** calendar.event_revisions */
export interface EventRevisionRow {
  id: string;
  event_id: string;
  revision: number;
  title: string;
  note: string;
  starts_at: Date;
  ends_at: Date;
  all_day: boolean;
  time_zone: string;
  repeat: unknown;
  remind_minutes: readonly number[];
  project_id: string | null;
  deleted: boolean;
  changed_by: EventRevisionChangedBy;
  changed_by_task: string | null;
  created_at: Date;
}
export type EventRevisionNew = Partial<EventRevisionRow> & Pick<EventRevisionRow, 'id' | 'event_id' | 'revision' | 'title' | 'note' | 'starts_at' | 'ends_at' | 'all_day' | 'time_zone' | 'repeat' | 'remind_minutes' | 'changed_by'>;

/** calendar.events.made_by (값 목록 CHECK) */
export const EVENT_MADE_BY = ['owner', 'moda'] as const;
export type EventMadeBy = (typeof EVENT_MADE_BY)[number];
/** calendar.events */
export interface EventRow {
  id: string;
  space_id: string;
  request_id: string;
  title: string;
  note: string;
  starts_at: Date;
  ends_at: Date;
  all_day: boolean;
  time_zone: string;
  repeat: unknown;
  remind_minutes: readonly number[];
  project_id: string | null;
  made_by: EventMadeBy;
  made_by_task: string | null;
  revision: number;
  version: number;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}
export type EventNew = Partial<EventRow> & Pick<EventRow, 'id' | 'space_id' | 'request_id' | 'title' | 'starts_at' | 'ends_at' | 'time_zone' | 'made_by'>;

/** calendar.reminder_marks */
export interface ReminderMarkRow {
  event_id: string;
  occurs_at: Date;
  minutes: number;
  sent_at: Date;
}
export type ReminderMarkNew = Partial<ReminderMarkRow> & Pick<ReminderMarkRow, 'event_id' | 'occurs_at' | 'minutes'>;

/** calendar.settings */
export interface SettingRow {
  id: string;
  space_id: string;
  today_at: number | null;
  default_remind: readonly number[];
  time_zone: string;
  today_sent_on: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  feed_token_hash: string | null;
  feed_prefix: string | null;
  feed_made_at: Date | null;
}
export type SettingNew = Partial<SettingRow> & Pick<SettingRow, 'id' | 'space_id' | 'time_zone'>;
