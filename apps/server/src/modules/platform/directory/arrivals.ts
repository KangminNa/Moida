import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';
import type { FollowTurn, FollowTurnState } from './chat-follows';

/** 켠 자동화 하나: 어느 대화에서 무엇을 할지 */
export interface ArrivalAsk {
  readonly flowId: string;
  readonly chatId: string;
  readonly name: string;
  readonly everyMinutes: number;
  readonly instruction: string;
}

/** 앱이 찾은 새것 한 묶음. 내용은 서버에 오지 않아 수뿐이다 */
export interface ArrivalNews {
  readonly flowId: string;
  readonly hubId: string;
  /** 같은 묶음은 회차 하나 */
  readonly batch: string;
  readonly name: string;
  readonly site: string;
  readonly count: number;
  /** 확인하지 못한 사이에 지나간 것이 있을 수 있다 */
  readonly missed: boolean;
}

/** 넣은 회차의 지금. limit은 오늘 할 만큼 했다 */
export interface ArrivalTurn {
  readonly state: FollowTurnState | 'limit';
  readonly taskId: FollowTurn['taskId'];
}

export type ArrivalStanding = 'on' | 'off' | 'gone';

/** 스케줄을 가진 모듈(task)이 주는 창구. 모두 부르는 쪽의 트랜잭션에서 돈다 */
export interface ArrivalDesk {
  open(sql: Sql, spaceId: string, ask: ArrivalAsk): Promise<void>;
  /** 스케줄의 켬 · 끔을 맞춘다. 돌려주는 것은 그 뒤의 지금 */
  turn(sql: Sql, spaceId: string, flowId: string, on: boolean): Promise<ArrivalStanding>;
  close(sql: Sql, spaceId: string, flowId: string): Promise<void>;
  standing(sql: Sql, spaceId: string, flowId: string): Promise<ArrivalStanding>;
  news(sql: Sql, spaceId: string, news: ArrivalNews): Promise<ArrivalTurn>;
}

// 새것이 오면 도는 자동화 (2026-12-27, docs/허브.md 8p장): 확인하는 앱은 hub의 것, 스케줄과 대화는 task의 것이라
// task가 창구를 한 번 등록하고 hub가 부른다. 웹에서 켜고 끈 것은 이벤트 task.flow.switched로 거꾸로 간다
@Injectable()
export class Arrivals {
  private registered: ArrivalDesk | null = null;

  register(desk: ArrivalDesk): void {
    if (this.registered) throw new Error('새것 자동화의 창구는 한 곳만 등록해요');
    this.registered = desk;
  }

  open(sql: Sql, spaceId: string, ask: ArrivalAsk): Promise<void> {
    return this.desk.open(sql, spaceId, ask);
  }

  turn(sql: Sql, spaceId: string, flowId: string, on: boolean): Promise<ArrivalStanding> {
    return this.desk.turn(sql, spaceId, flowId, on);
  }

  close(sql: Sql, spaceId: string, flowId: string): Promise<void> {
    return this.desk.close(sql, spaceId, flowId);
  }

  standing(sql: Sql, spaceId: string, flowId: string): Promise<ArrivalStanding> {
    return this.desk.standing(sql, spaceId, flowId);
  }

  news(sql: Sql, spaceId: string, news: ArrivalNews): Promise<ArrivalTurn> {
    return this.desk.news(sql, spaceId, news);
  }

  private get desk(): ArrivalDesk {
    if (!this.registered) throw new Error('새것 자동화의 창구를 등록한 모듈이 없어요');
    return this.registered;
  }
}
