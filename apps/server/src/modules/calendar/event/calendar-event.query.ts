import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  BaseQuery,
  CalendarFeeds,
  Database,
  NotFound,
  RuleViolation,
} from '../../platform';
import { settings } from '../calendar.schema';
import type { EventRow } from '../calendar.tables';
import { CalendarFeedSecret } from '../setting/calendar-feed-secret.policy';
import { CalendarEvent } from './calendar-event';
import type { CalendarRangeInput } from './calendar-event.input';
import { CalendarEventView, CalendarFeedView, CalendarRangeView } from './calendar-event.view';
import { CalendarIcs } from './calendar-ics.policy';
import { EventRepeat } from './event-repeat.policy';

/** 일정의 한 차례 (미리 알림 · 아침 알림이 쓴다) */
export interface EventOccurrence {
  row: EventRow;
  at: Date;
}

// 일정 읽기 (캘린더 C1). 관리자만 (메모에 비공개 일이 적혀 있을 수 있다). 미리 알림 · 아침 알림 작업은 서버 자신으로.
// 반복은 저장하지 않고 읽을 때 펼친다 (EventRepeat)
@Injectable()
export class CalendarEventQuery extends BaseQuery {
  /** 일정 하나에서 펼치는 차례 */
  private static readonly PER_EVENT = 100;
  private static readonly DAY_MS = 86_400_000;
  /** 구독 ics의 기간 (C4): 지난 30일 ~ 앞으로 1년, 매일 반복도 다 들어가게 */
  private static readonly FEED_PAST_DAYS = 30;
  private static readonly FEED_AHEAD_DAYS = 366;
  private static readonly FEED_PER_EVENT = 400;

  constructor(
    db: Database,
    private readonly feeds: CalendarFeeds,
  ) {
    super(db);
  }

  /** GET api/calendar: 기간에 걸친 일정 차례(시작 순서)와 다른 모듈의 시각 */
  async range(actor: Actor, req: CalendarRangeInput): Promise<CalendarRangeView> {
    actor.assertOwner();
    return this.collect(actor, actor.requireSpace(), req);
  }

  /** MCP calendar (C3): 에이전트가 그 공간의 일정과 자동화 · 끝까지 모드의 시각을 읽는다 (GET과 같은 모양) */
  async forAgent(actor: Actor, req: CalendarRangeInput): Promise<CalendarRangeView> {
    const { spaceId } = AgentActor.require(actor);
    return this.collect(actor, spaceId, req);
  }

  private async collect(
    actor: Actor,
    spaceId: string,
    req: CalendarRangeInput,
  ): Promise<CalendarRangeView> {
    if (req.to <= req.from) throw new RuleViolation('기간의 끝이 시작보다 앞이에요');
    if (req.to.getTime() - req.from.getTime() > 62 * CalendarEventQuery.DAY_MS)
      throw new RuleViolation('기간은 62일까지예요');
    const found = (await this.occurrences(spaceId, req.from, req.to)).map(
      (o) => new CalendarEventView(o.row, o.at),
    );
    const feeds = (await this.feeds.feeds(actor, spaceId, req.from, req.to)).map(
      (f) => new CalendarFeedView(f.source, f.title, f.at, f.link),
    );
    return new CalendarRangeView(found, feeds);
  }

  /** 기간 [from, to)에 걸친 차례들 (시작 순서). 아침 알림의 오늘 일정 */
  async overlapping(
    actor: Actor,
    spaceId: string,
    from: Date,
    to: Date,
  ): Promise<EventOccurrence[]> {
    actor.assertOwnerOrSystem();
    return this.occurrences(spaceId, from, to);
  }

  /**
   * 폰 캘린더 구독 (C4, GET api/calendar/feed/<토큰>.ics): 폰 캘린더는 로그인하지 못해 주소의 토큰이 권한이다 (요청자는 방문자).
   * 지난 30일부터 앞으로 1년까지의 차례를 ics로. 틀리거나 끈 토큰은 404 (있는지 없는지를 가르지 않는다)
   */
  async ics(_actor: Actor, token: string, now: Date): Promise<string> {
    const hash = CalendarFeedSecret.isToken(token) ? CalendarFeedSecret.hashOf(token) : null;
    const row = hash && (await this.row(settings, { feed_token_hash: hash }));
    if (!row) throw new NotFound('없는 캘린더 주소예요');
    const from = new Date(
      now.getTime() - CalendarEventQuery.FEED_PAST_DAYS * CalendarEventQuery.DAY_MS,
    );
    const to = new Date(
      now.getTime() + CalendarEventQuery.FEED_AHEAD_DAYS * CalendarEventQuery.DAY_MS,
    );
    const found = await this.occurrences(row.space_id, from, to, CalendarEventQuery.FEED_PER_EVENT);
    return CalendarIcs.render(found, now);
  }

  /** 권한을 본 뒤에만 부른다 (range · forAgent · overlapping · ics) */
  private async occurrences(
    spaceId: string,
    from: Date,
    to: Date,
    perEvent = CalendarEventQuery.PER_EVENT,
  ): Promise<EventOccurrence[]> {
    const rows = await this.sql<EventRow[]>`
      SELECT * FROM calendar.events
      WHERE space_id = ${spaceId} AND deleted_at IS NULL AND starts_at < ${to}
        AND (repeat->>'every' <> 'none' OR ends_at >= ${from})`;
    const found: EventOccurrence[] = [];
    for (const row of rows) {
      // 길이만큼 앞에서 시작한 차례도 기간에 걸친다
      const length = row.ends_at.getTime() - row.starts_at.getTime();
      const since = new Date(from.getTime() - length);
      for (const at of EventRepeat.starts(row, since, to, perEvent))
        if (at.getTime() + length > from.getTime() || at >= from) found.push({ row, at });
    }
    return found.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  /**
   * 미리 알릴 차례들: 미리 알림 시각(시작 - 분)이 (now - catchUp, now]에 든 것 가운데 아직 보내지 않은 것.
   * 늦게 깨어났으면 catchUp 안의 것만 보낸다 (몰아서 보내지 않는다)
   */
  async dueReminders(
    actor: Actor,
    now: Date,
    catchUp: number,
  ): Promise<(EventOccurrence & { minutes: number })[]> {
    actor.assertOwnerOrSystem();
    const ahead = new Date(now.getTime() + CalendarEvent.REMIND_MAX * 60_000);
    const rows = await this.sql<EventRow[]>`
      SELECT * FROM calendar.events
      WHERE deleted_at IS NULL AND cardinality(remind_minutes) > 0 AND starts_at <= ${ahead}
        AND (repeat->>'every' <> 'none' OR starts_at > ${new Date(now.getTime() - catchUp)})`;
    const due: (EventOccurrence & { minutes: number })[] = [];
    for (const row of rows)
      for (const minutes of row.remind_minutes) {
        const lead = minutes * 60_000;
        const from = new Date(now.getTime() - catchUp + lead + 1);
        const to = new Date(now.getTime() + lead + 1);
        for (const at of EventRepeat.starts(row, from, to, 2)) due.push({ row, at, minutes });
      }
    if (due.length === 0) return [];
    const sent = await this.sql<{ event_id: string; occurs_at: Date; minutes: number }[]>`
      SELECT event_id, occurs_at, minutes FROM calendar.reminder_marks
      WHERE event_id = ANY(${[...new Set(due.map((d) => d.row.id))]}::uuid[])
        AND occurs_at >= ${new Date(now.getTime() - catchUp)}`;
    const key = (id: string, at: Date, m: number) => `${id}:${at.getTime()}:${m}`;
    const done = new Set(sent.map((s) => key(s.event_id, s.occurs_at, s.minutes)));
    return due.filter((d) => !done.has(key(d.row.id, d.at, d.minutes)));
  }

  /** 일정이 있는 공간들 (아침 알림) */
  async spaces(actor: Actor): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ space_id: string }[]>`
      SELECT DISTINCT space_id FROM calendar.events WHERE deleted_at IS NULL
      UNION SELECT space_id FROM calendar.settings`;
    return rows.map((r) => r.space_id);
  }
}
