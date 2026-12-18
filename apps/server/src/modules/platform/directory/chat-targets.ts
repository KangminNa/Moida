import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';

/** 작업 토큰의 일이 속한 대화와 그 대화가 고른 컴퓨터. hubId가 null이면 이 서버에서 한다 */
export interface ChatTarget {
  chatId: string;
  hubId: string | null;
}

/** 대화를 가진 모듈(task)이 주는 창구 */
export interface ChatTargetDesk {
  /** 부른 사람(작업 토큰)의 일이 속한 대화. 작업 토큰이 아니거나 대화의 일이 아니면 null */
  of(actor: Actor): Promise<ChatTarget | null>;
}

// 대화의 대상 컴퓨터 (T3 2026-12-18, docs/허브.md 5b장): 관리자가 대화마다 "이 서버" 또는 연결된 컴퓨터 하나를 고른다.
// hub 모듈의 hub_run이 그 컴퓨터를 기본으로 쓰고 다른 컴퓨터는 거절한다. 대화는 task의 표라 task가 창구를 한 번 등록한다
// (ProjectRepos와 같은 방식. platform은 대화가 무엇인지 모른다)
@Injectable()
export class ChatTargets {
  private desk: ChatTargetDesk | null = null;

  register(desk: ChatTargetDesk): void {
    if (this.desk) throw new Error('대화 대상 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  of(actor: Actor): Promise<ChatTarget | null> {
    if (!this.desk) throw new Error('대화 대상 창구를 등록한 모듈이 없어요');
    return this.desk.of(actor);
  }
}
