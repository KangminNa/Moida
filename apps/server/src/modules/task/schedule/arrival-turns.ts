import type {
  ArrivalAsk,
  ArrivalDesk,
  ArrivalNews,
  ArrivalStanding,
  ArrivalTurn,
  Sql,
} from '../../platform';
import type { ChatPullFix } from '../chat/chat-pull-fix';
import { Schedule } from './schedule';
import { ScheduleRepository } from './schedule.repository';

// 새것이 오면 도는 스케줄 (계기 arrive, 2026-12-27, docs/허브.md 8p장, platform Arrivals에 등록).
// 세션에서 켠 것이라 그 대화에 회차를 넣고, 하루 한도는 다른 스케줄과 같이 센다
export class ArrivalTurns implements ArrivalDesk {
  private static readonly DAILY = 10;
  private static readonly ZONE = 'Asia/Seoul';

  constructor(private readonly chats: ChatPullFix) {}

  async open(sql: Sql, spaceId: string, ask: ArrivalAsk): Promise<void> {
    const store = new ScheduleRepository(sql);
    const now = new Date();
    const old = await store.lockFlow(spaceId, ask.flowId);
    const settings = {
      title: ask.name,
      mode: Schedule.MINUTELY,
      every_minutes: ask.everyMinutes,
      time_zone: ArrivalTurns.ZONE,
      instruction: ask.instruction,
      destination: Schedule.CHAT,
      trigger: Schedule.ARRIVE,
      flow_id: ask.flowId,
      daily_max: old?.dailyMax ?? ArrivalTurns.DAILY,
      enabled: true,
    };
    old?.configure(settings, now);
    const schedule = old ?? Schedule.open(spaceId, settings, now);
    schedule.bindChat(ask.chatId);
    await store.save(schedule);
  }

  async turn(sql: Sql, spaceId: string, flowId: string, on: boolean): Promise<ArrivalStanding> {
    const store = new ScheduleRepository(sql);
    const schedule = await store.lockFlow(spaceId, flowId);
    if (!schedule) return 'gone';
    schedule.switch(on, new Date());
    await store.save(schedule);
    return on ? 'on' : 'off';
  }

  async close(sql: Sql, spaceId: string, flowId: string): Promise<void> {
    const store = new ScheduleRepository(sql);
    const schedule = await store.lockFlow(spaceId, flowId);
    if (schedule) await store.remove(schedule);
  }

  async standing(sql: Sql, spaceId: string, flowId: string): Promise<ArrivalStanding> {
    const schedule = await new ScheduleRepository(sql).lockFlow(spaceId, flowId);
    if (!schedule) return 'gone';
    return schedule.enabled ? 'on' : 'off';
  }

  /** 새것 한 묶음을 그 대화의 회차로. 이미 넣은 묶음이면 그 지금 모습이고 하루 한도에 다시 세지 않는다 */
  async news(sql: Sql, spaceId: string, news: ArrivalNews): Promise<ArrivalTurn> {
    const store = new ScheduleRepository(sql);
    const schedule = await store.lockFlow(spaceId, news.flowId);
    if (!schedule?.chatId) return { state: 'gone', taskId: null };
    if (!schedule.enabled) return { state: 'busy', taskId: null };
    const now = new Date();
    const ask = {
      ...news,
      instruction: schedule.taskInstruction,
      room: schedule.follow(now) !== null,
    };
    const key = `${schedule.requestPrefix}${news.batch}`;
    const { fresh, ...turn } = await this.chats.arrived(sql, spaceId, schedule.chatId, key, ask);
    if (fresh) await store.save(schedule);
    return turn;
  }
}
