import { Injectable } from '@nestjs/common';
import { RoomKeyActor } from '../base/actor';

/** 토큰을 가진 모듈(workshop)이 알려 주는 토큰의 자리 */
export interface RoomKeySeat {
  readonly spaceId: string;
  readonly memberId: string;
  readonly roomId: string;
  readonly keyId: string;
}

/** 토큰을 가진 모듈(workshop)이 주는 읽기. 요청마다 트랜잭션 밖에서 (Guard) */
interface RoomKeyHandle {
  /** 살아 있는(끊지 않았고 만료 전) 토큰의 자리. 아니면 null. 마지막 사용도 여기서 적는다 */
  open(token: string, now: Date): Promise<RoomKeySeat | null>;
}

// 작업장 회원의 AI 토큰 (W3d, docs/작업장.md 14.4): 요청자는 account의 ActorGuard가 정하는데 토큰은 작업에 묶여
// workshop에 있고 account는 workshop을 가져오지 않는다. workshop이 시작할 때 읽기를 등록하고 account가 /mcp에서 부른다
@Injectable()
export class RoomKeys {
  /** 토큰의 앞부분 (기기 토큰 · 작업 토큰과 가른다) */
  static readonly PREFIX = 'moida_room_';
  private handle: RoomKeyHandle | null = null;

  /** 토큰을 가진 모듈이 한 번 등록한다 */
  register(handle: RoomKeyHandle): void {
    if (this.handle) throw new Error('작업장 AI 토큰은 한 곳만 등록해요');
    this.handle = handle;
  }

  static isToken(token: string): boolean {
    return token.startsWith(RoomKeys.PREFIX);
  }

  /** 토큰의 요청자. 등록한 곳이 없거나 살아 있지 않으면 null (방문자와 같다) */
  async actorFor(token: string, now: Date): Promise<RoomKeyActor | null> {
    const seat = this.handle ? await this.handle.open(token, now) : null;
    return seat && new RoomKeyActor(seat.spaceId, seat.memberId, seat.roomId, seat.keyId);
  }
}
