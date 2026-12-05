import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 보낼 수 있는 곳 하나 (구독 메일은 흐름: 질문 · 때 · 모양). label은 관리자에게만 보인다 */
export interface PublishPlace {
  readonly ref: string;
  readonly label: string;
  /** 지금 받을 사람 수 */
  readonly readers: number;
}

/** 승인한 발행 한 건 */
export interface PublishOrder {
  readonly spaceId: string;
  /** 발행 계획 id: 같은 계획은 한 번만 받는다 */
  readonly publishId: string;
  readonly place: string;
  readonly subject: string;
  /** 본문 (첫 문단 + 글). 그림은 images로 따로 */
  readonly markdown: string;
  /** 카드뉴스의 장 (차례대로). 대상이 자기 방식으로 싣는다 */
  readonly images: readonly { hash: string; width: number; height: number }[];
}

/** 보낸 것의 지금 상태 (사람 정보 없이 수만) */
export interface PublishProgress {
  readonly status: string;
  readonly readers: number;
  readonly sent: number;
  readonly failed: number;
}

/** 대상을 가진 모듈이 주는 길. 모두 부르는 쪽의 트랜잭션에서 돈다 */
interface PublishTarget {
  places(sql: Sql, spaceId: string): Promise<PublishPlace[]>;
  /** 받는다. 없는 곳 422 no_place, 받을 사람 없음 422 no_readers, 보낼 수 없음 422 mail_closed */
  queue(sql: Sql, order: PublishOrder, now: Date): Promise<{ ref: string; readers: number }>;
  progress(
    sql: Sql,
    spaceId: string,
    refs: readonly string[],
  ): Promise<Map<string, PublishProgress>>;
}

// 바깥 발행의 대상 (작업장 W4c, docs/작업장.md 15.3): 발행 계획 · 승인은 workshop에, 보내기는 대상을 가진 모듈(첫 대상 letter는
// search의 구독 메일)에 있다. workshop은 search를 가져오지 않고 이 길로 부른다. 대상 모듈이 시작할 때 이름마다 등록한다.
// 다음 대상(인스타 · 블로그)은 같은 길에 이름 하나를 더한다. platform은 대상이 무엇인지 모른다 (RoomTalks와 같은 방식)
@Injectable()
export class Publishers {
  private readonly targets = new Map<string, PublishTarget>();

  /** 대상 모듈이 이름마다 한 번 등록한다 */
  register(name: string, target: PublishTarget): void {
    if (this.targets.has(name)) throw new Error(`이미 등록한 발행 대상이에요: ${name}`);
    this.targets.set(name, target);
  }

  /** 등록한 대상인가 (없으면 그 대상의 계획을 받지 않는다) */
  has(name: string): boolean {
    return this.targets.has(name);
  }

  places(sql: Sql, name: string, spaceId: string): Promise<PublishPlace[]> {
    return this.required(name).places(sql, spaceId);
  }

  queue(
    sql: Sql,
    name: string,
    order: PublishOrder,
    now: Date,
  ): Promise<{ ref: string; readers: number }> {
    return this.required(name).queue(sql, order, now);
  }

  progress(
    sql: Sql,
    name: string,
    spaceId: string,
    refs: readonly string[],
  ): Promise<Map<string, PublishProgress>> {
    if (refs.length === 0) return Promise.resolve(new Map());
    return this.required(name).progress(sql, spaceId, refs);
  }

  private required(name: string): PublishTarget {
    const target = this.targets.get(name);
    if (!target) throw new Error(`발행 대상이 등록되지 않았어요: ${name}`);
    return target;
  }
}
