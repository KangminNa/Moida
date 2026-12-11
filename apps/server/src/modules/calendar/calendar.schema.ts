// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { EventMadeBy, EventRevisionChangedBy } from './calendar.tables';

const calendarSchema = pgSchema('calendar');

/** calendar.event_revisions */
export const eventRevisions = calendarSchema.table('event_revisions', {
  id: uuid('id').notNull(),
  event_id: uuid('event_id').notNull(),
  revision: integer('revision').notNull(),
  title: text('title').notNull(),
  note: text('note').notNull(),
  starts_at: timestamp('starts_at', { withTimezone: true }).notNull(),
  ends_at: timestamp('ends_at', { withTimezone: true }).notNull(),
  all_day: boolean('all_day').notNull(),
  time_zone: text('time_zone').notNull(),
  repeat: jsonb('repeat').notNull(),
  remind_minutes: integer('remind_minutes').array().notNull(),
  project_id: uuid('project_id'),
  deleted: boolean('deleted').notNull(),
  changed_by: text('changed_by').$type<EventRevisionChangedBy>().notNull(),
  changed_by_task: uuid('changed_by_task'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** calendar.events */
export const events = calendarSchema.table('events', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  request_id: text('request_id').notNull(),
  title: text('title').notNull(),
  note: text('note').notNull(),
  starts_at: timestamp('starts_at', { withTimezone: true }).notNull(),
  ends_at: timestamp('ends_at', { withTimezone: true }).notNull(),
  all_day: boolean('all_day').notNull(),
  time_zone: text('time_zone').notNull(),
  repeat: jsonb('repeat').notNull(),
  remind_minutes: integer('remind_minutes').array().notNull(),
  project_id: uuid('project_id'),
  made_by: text('made_by').$type<EventMadeBy>().notNull(),
  made_by_task: uuid('made_by_task'),
  revision: integer('revision').notNull(),
  version: integer('version').notNull(),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** calendar.reminder_marks */
export const reminderMarks = calendarSchema.table('reminder_marks', {
  event_id: uuid('event_id').notNull(),
  occurs_at: timestamp('occurs_at', { withTimezone: true }).notNull(),
  minutes: integer('minutes').notNull(),
  sent_at: timestamp('sent_at', { withTimezone: true }).notNull(),
});

/** calendar.settings */
export const settings = calendarSchema.table('settings', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  today_at: integer('today_at'),
  default_remind: integer('default_remind').array().notNull(),
  time_zone: text('time_zone').notNull(),
  today_sent_on: text('today_sent_on'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  feed_token_hash: text('feed_token_hash'),
  feed_prefix: text('feed_prefix'),
  feed_made_at: timestamp('feed_made_at', { withTimezone: true }),
});
