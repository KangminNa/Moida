import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 등록하는 쪽이 주는 거두기: 기능 패키지의 트랜잭션에서, 거둔 결재 수를 돌려준다 */
type Withdrawer = (
  sql: Sql,
  spaceId: string,
  targetKind: string,
  targetId: string,
) => Promise<number>;

// 닫힌 대상의 기다리는 결재 거두기 (플러그인 API 0.21, 2026-11-30): 기능 패키지가 자기 대상(붙잡은 클릭 · 파일 칸 …)을
// 스스로 닫으면 그 대상을 가리키는 기다리는 결재도 함께 닫는다 (남은 카드를 승인하면 "승인한 클릭이 아니에요"가 뜨던 것).
// 결재를 가진 모듈(task)이 시작할 때 거두기를 등록하고, 패키지는 쓰기 동작에서 work.withdrawApprovals로 부른다.
// 거두기는 취소뿐이다: 무엇도 승인하거나 실행하지 않는다 (원칙 7). platform은 누가 등록하는지 모른다 (PluginChats와 같은 방식).
@Injectable()
export class PluginApprovals {
  private withdrawer: Withdrawer | null = null;

  /** 결재를 가진 모듈이 한 번 등록한다 */
  register(withdrawer: Withdrawer): void {
    if (this.withdrawer) throw new Error('결재 거두기는 한 곳만 등록해요');
    this.withdrawer = withdrawer;
  }

  /** 공간에서 그 대상을 가리키는 기다리는 결재를 취소한다 (부르는 쪽의 트랜잭션에서). 거둔 수, 없으면 0 */
  withdraw(sql: Sql, spaceId: string, targetKind: string, targetId: string): Promise<number> {
    if (!this.withdrawer) throw new Error('결재 거두기를 등록한 모듈이 없어요');
    return this.withdrawer(sql, spaceId, targetKind, targetId);
  }
}
