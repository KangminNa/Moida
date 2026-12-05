import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 자리를 가진 모듈(workshop)이 주는 읽기. 부르는 쪽의 트랜잭션에서 돈다 */
interface SeatHandle {
  /** 이 회원이 그 공간에서 바깥 도구(종류)를 쓸 자리가 있는가 */
  has(sql: Sql, spaceId: string, memberId: string, tool: string): Promise<boolean>;
}

// 회원의 바깥 도구 자리 (docs/작업장.md 13.7, W2c): 로그인(account의 OIDC)은 Penpot에 들어올 회원을 가려야 하는데
// 작업 참여는 workshop에 있고 account는 workshop을 가져오지 않는다. workshop이 시작할 때 읽기를 등록하고 account가 부른다.
// platform은 도구가 무엇인지, 자리가 무엇인지 모른다
@Injectable()
export class MemberSeats {
  private handle: SeatHandle | null = null;

  /** 자리를 가진 모듈이 한 번 등록한다 */
  register(handle: SeatHandle): void {
    if (this.handle) throw new Error('회원 자리는 한 곳만 등록해요');
    this.handle = handle;
  }

  /** 등록한 곳이 없으면 아무에게도 자리가 없다 */
  has(sql: Sql, spaceId: string, memberId: string, tool: string): Promise<boolean> {
    return this.handle ? this.handle.has(sql, spaceId, memberId, tool) : Promise.resolve(false);
  }
}
