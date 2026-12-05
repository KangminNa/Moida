import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 대화를 가진 모듈(task)이 주는 회원 대화의 길. 부르는 쪽의 트랜잭션에서 돈다 */
interface TalkDesk {
  /** 회원의 말 하나 (없으면 대화를 연다). 같은 requestId는 한 번만 */
  send(
    sql: Sql,
    spaceId: string,
    roomId: string,
    memberId: string,
    requestId: string,
    text: string,
    now: Date,
  ): Promise<void>;
  /** 회원이 보는 대화 (말 · 답 · 일하는 중 · 새 말을 받지 않는 까닭 closed) */
  read(
    sql: Sql,
    spaceId: string,
    roomId: string,
    memberId: string,
    closed: string | null,
  ): Promise<{ toJSON(): unknown }>;
  /** 이 작업의 회원 대화들이 now의 달(UTC)에 쓴 돈 (USD micros) */
  spent(sql: Sql, spaceId: string, roomId: string, now: Date): Promise<number>;
  /** 회원 대화의 일을 돌릴 API 키 엔진이 있는가 */
  keyReady(sql: Sql, spaceId: string): Promise<boolean>;
}

// 회원의 대화 (작업장 W3c, docs/작업장.md 14.3): 대화 · 일 · 비용은 task에, 작업 · 권한 · 예산은 workshop에 있고
// workshop이 task를 쓰지만 task의 Service를 부르지 않고 (트랜잭션 하나에 권한 확인과 말하기를 묶으려고) 이 길로 부른다.
// task가 시작할 때 등록한다. platform은 대화가 무엇인지 모른다 (PluginChats와 같은 방식)
@Injectable()
export class RoomTalks {
  private desk: TalkDesk | null = null;

  /** 대화를 가진 모듈이 한 번 등록한다 */
  register(desk: TalkDesk): void {
    if (this.desk) throw new Error('회원 대화는 한 곳만 등록해요');
    this.desk = desk;
  }

  send(
    sql: Sql,
    spaceId: string,
    roomId: string,
    memberId: string,
    requestId: string,
    text: string,
    now: Date,
  ): Promise<void> {
    return this.required().send(sql, spaceId, roomId, memberId, requestId, text, now);
  }

  read(sql: Sql, spaceId: string, roomId: string, memberId: string, closed: string | null) {
    return this.required().read(sql, spaceId, roomId, memberId, closed);
  }

  spent(sql: Sql, spaceId: string, roomId: string, now: Date): Promise<number> {
    return this.required().spent(sql, spaceId, roomId, now);
  }

  keyReady(sql: Sql, spaceId: string): Promise<boolean> {
    return this.required().keyReady(sql, spaceId);
  }

  private required(): TalkDesk {
    if (!this.desk) throw new Error('회원 대화가 등록되지 않았어요 (task 모듈)');
    return this.desk;
  }
}
