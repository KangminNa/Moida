import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 회원 한 사람의 주소 · 가입한 때 */
export interface MemberProfile {
  readonly email: string;
  readonly joinedAt: Date;
}

/** 회원을 가진 모듈(account)이 주는 읽기. 부르는 쪽의 트랜잭션에서 돈다 */
interface MemberHandle {
  /** 탈퇴하지 않은 회원의 메일 주소 · 가입한 때 (id → 값). 없거나 탈퇴했으면 빠진다 */
  profiles(sql: Sql, ids: readonly string[]): Promise<Map<string, MemberProfile>>;
}

// 회원 주소록 (docs/작업장.md 12.1, W-D12): 회원은 account에 있고 작업장(workshop)이 초대 · 참여 화면에서 주소를 읽는다.
// workshop은 account를 가져오지 않으므로 account가 시작할 때 읽기를 등록하고 workshop이 부른다.
// 주소는 보내는 순간에만 읽는다: 다른 모듈의 표 · 화면 · AI에 주소를 옮겨 두지 않는다 (platform은 누가 등록하는지 모른다)
@Injectable()
export class MemberDirectory {
  private handle: MemberHandle | null = null;

  /** 회원을 가진 모듈이 한 번 등록한다 */
  register(handle: MemberHandle): void {
    if (this.handle) throw new Error('회원 주소록은 한 곳만 등록해요');
    this.handle = handle;
  }

  profiles(sql: Sql, ids: readonly string[]): Promise<Map<string, MemberProfile>> {
    if (!this.handle) throw new Error('회원 주소록이 등록되지 않았어요 (account 모듈)');
    return this.handle.profiles(sql, ids);
  }
}
