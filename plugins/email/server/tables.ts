// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** email.app_mail */
export interface AppMailRow {
  app_id: string;
  space_id: string;
  daily_max: number;
  quiet_from: number | null;
  quiet_to: number | null;
  time_zone: string;
  sender_name: string | null;
  post_notices: boolean;
  updated_at: Date;
}
export type AppMailNew = Partial<AppMailRow> & Pick<AppMailRow, 'app_id' | 'space_id'>;

/** email.deliveries.status (값 목록 CHECK) */
export const DELIVERY_STATUS = ['queued', 'sending', 'sent', 'failed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUS)[number];
/** email.deliveries */
export interface DeliveryRow {
  send_id: string;
  subscriber_id: string;
  status: DeliveryStatus;
  error: string | null;
  claimed_at: Date | null;
  sent_at: Date | null;
}
export type DeliveryNew = Partial<DeliveryRow> & Pick<DeliveryRow, 'send_id' | 'subscriber_id' | 'status'>;

/** email.lists */
export interface ListRow {
  id: string;
  space_id: string;
  name: string;
  daily_max: number;
  created_at: Date;
  updated_at: Date;
}
export type ListNew = Partial<ListRow> & Pick<ListRow, 'id' | 'space_id' | 'name'>;

/** email.notify_apps */
export interface NotifyAppRow {
  app_id: string;
  space_id: string;
  enabled_at: Date;
}
export type NotifyAppNew = Partial<NotifyAppRow> & Pick<NotifyAppRow, 'app_id' | 'space_id'>;

/** email.notify_members */
export interface NotifyMemberRow {
  member_id: string;
  space_id: string;
  app_id: string;
  token: string;
  created_at: Date;
}
export type NotifyMemberNew = Partial<NotifyMemberRow> & Pick<NotifyMemberRow, 'member_id' | 'space_id' | 'app_id' | 'token'>;

/** email.notify_notes.status (값 목록 CHECK) */
export const NOTIFY_NOTE_STATUS = ['queued', 'sending', 'sent', 'failed'] as const;
export type NotifyNoteStatus = (typeof NOTIFY_NOTE_STATUS)[number];
/** email.notify_notes */
export interface NotifyNoteRow {
  id: string;
  space_id: string;
  app_id: string;
  member_id: string;
  subject: string;
  body: string;
  status: NotifyNoteStatus;
  error: string | null;
  created_at: Date;
  claimed_at: Date | null;
  sent_at: Date | null;
}
export type NotifyNoteNew = Partial<NotifyNoteRow> & Pick<NotifyNoteRow, 'id' | 'space_id' | 'app_id' | 'member_id' | 'subject' | 'body'>;

/** email.sends.status (값 목록 CHECK) */
export const SEND_STATUS = ['draft', 'ready', 'waiting', 'sending', 'done', 'cancelled'] as const;
export type SendStatus = (typeof SEND_STATUS)[number];
/** email.sends.kind (값 목록 CHECK) */
export const SEND_KIND = ['post', 'news', 'app', 'list', 'direct'] as const;
export type SendKind = (typeof SEND_KIND)[number];
/** email.sends.source (값 목록 CHECK) */
export const SEND_SOURCE = ['function', 'agent'] as const;
export type SendSource = (typeof SEND_SOURCE)[number];
/** email.sends */
export interface SendRow {
  id: string;
  space_id: string;
  app_id: string | null;
  app_name: string | null;
  post_id: string | null;
  title: string;
  link: string | null;
  status: SendStatus;
  total: number;
  sent: number;
  failed: number;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  kind: SendKind;
  body: string | null;
  request_id: string | null;
  approval_id: string | null;
  posts: readonly string[];
  send_after: Date | null;
  source: SendSource | null;
  list_id: string | null;
}
export type SendNew = Partial<SendRow> & Pick<SendRow, 'id' | 'space_id' | 'title' | 'status'>;

/** email.subscribers.status (값 목록 CHECK) */
export const SUBSCRIBER_STATUS = ['pending', 'active'] as const;
export type SubscriberStatus = (typeof SUBSCRIBER_STATUS)[number];
/** email.subscribers.asked (값 목록 CHECK) */
export const SUBSCRIBER_ASKED = ['posts', 'news'] as const;
export type SubscriberAsked = (typeof SUBSCRIBER_ASKED)[number];
/** email.subscribers */
export interface SubscriberRow {
  id: string;
  app_id: string | null;
  app_name: string | null;
  address: string;
  status: SubscriberStatus;
  token: string;
  confirm_sent_at: Date | null;
  confirmed_at: Date | null;
  created_at: Date;
  space_id: string | null;
  account_id: string | null;
  member_id: string | null;
  list_id: string | null;
  person_name: string | null;
  gets_posts: boolean;
  gets_news: boolean;
  asked: readonly SubscriberAsked[];
  ask_sent_at: Date | null;
  move_to: string | null;
  move_token: string | null;
  move_sent_at: Date | null;
}
export type SubscriberNew = Partial<SubscriberRow> & Pick<SubscriberRow, 'id' | 'address' | 'status' | 'token'>;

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
