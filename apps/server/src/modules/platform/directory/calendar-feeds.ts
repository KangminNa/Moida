import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';

/** 캘린더에 함께 보일 다른 모듈의 시각 하나 (일정이 아니라 읽기만) */
export interface CalendarFeed {
  /** 무엇의 시각인가: 자동화의 다음 실행 · 끝까지 모드의 시간 끝 */
  source: 'schedule' | 'project_run';
  title: string;
  at: Date;
  /** 콘솔 주소 (없으면 null) */
  link: string | null;
}

/** 시각을 가진 모듈(task)이 주는 창구 */
export interface CalendarFeedDesk {
  /** 공간의 from 이상 to 미만 시각들 (오름차순) */
  feeds(actor: Actor, spaceId: string, from: Date, to: Date): Promise<CalendarFeed[]>;
  /** 시각이 있는 공간들 (아침 알림이 돌 공간을 찾는다) */
  spaces(actor: Actor): Promise<string[]>;
  /** 아침 알림에 실을 지금 상태 한 줄들 (예: 기다리는 승인 수). 없으면 빈 목록 */
  brief(actor: Actor, spaceId: string): Promise<string[]>;
}

// 캘린더에 다른 모듈의 시각 싣기 (2026-12-11 캘린더 C1): 자동화의 다음 실행 · 끝까지 모드의 시간 끝을 캘린더 화면과
// 아침 알림에 함께 보인다. calendar는 task를 가져오지 못하므로 시각을 가진 모듈이 창구를 한 번 등록한다.
// 등록이 없으면 시각이 없는 것과 같다. platform은 시각이 무엇인지 모른다 (ProjectRepos와 같은 방식)
@Injectable()
export class CalendarFeeds {
  private desk: CalendarFeedDesk | null = null;

  /** 시각을 가진 모듈이 한 번 등록한다 */
  register(desk: CalendarFeedDesk): void {
    if (this.desk) throw new Error('캘린더 시각 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  async feeds(actor: Actor, spaceId: string, from: Date, to: Date): Promise<CalendarFeed[]> {
    return this.desk ? this.desk.feeds(actor, spaceId, from, to) : [];
  }

  async spaces(actor: Actor): Promise<string[]> {
    return this.desk ? this.desk.spaces(actor) : [];
  }

  async brief(actor: Actor, spaceId: string): Promise<string[]> {
    return this.desk ? this.desk.brief(actor, spaceId) : [];
  }
}
