import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/**
 * 결재를 가진 모듈(task)이 주는 창구: 기능 패키지의 트랜잭션(sql)에 묶어 연다.
 * withdraw는 그 대상을 가리키는 기다리는 결재를 취소하고 거둔 수를, sendBack은 그 대상 · 동작의 기다리는 결재를
 * 수정 요청으로 닫고 돌려보낸 수를 준다
 */
export interface PluginApprovalDesk {
  withdraw(
    spaceId: string,
    targetKind: string,
    targetId: string,
    handedOver?: string | null,
  ): Promise<number>;
  sendBack(
    spaceId: string,
    targetKind: string,
    targetId: string,
    action: string,
    deciderId: string,
    note: string,
  ): Promise<number>;
}

// 닫힌 대상의 기다리는 결재 거두기 (플러그인 API 0.21, 2026-11-30): 기능 패키지가 자기 대상(붙잡은 클릭 · 파일 칸 …)을
// 스스로 닫으면 그 대상을 가리키는 기다리는 결재도 함께 닫는다 (남은 카드를 승인하면 "승인한 클릭이 아니에요"가 뜨던 것).
// 돌려보내기 (플러그인 API 0.31, 2026-12-06 K3b-2): 기능 패키지의 판단(PR 검토의 fix)으로 기다리는 결재를 수정 요청으로 닫고
// 그 작업이 고칠 말을 받아 다시 하게 한다.
// 결재를 가진 모듈(task)이 시작할 때 창구를 등록하고, 패키지는 쓰기 동작에서 work.withdrawApprovals · sendBackApprovals로 부른다.
// 둘 다 무엇도 승인하거나 실행하지 않는다 (원칙 7). platform은 누가 등록하는지 모른다.
@Injectable()
export class PluginApprovals {
  private desk: ((sql: Sql) => PluginApprovalDesk) | null = null;

  /** 결재를 가진 모듈이 한 번 등록한다 */
  register(open: (sql: Sql) => PluginApprovalDesk): void {
    if (this.desk) throw new Error('결재 창구는 한 곳만 등록해요');
    this.desk = open;
  }

  /** 공간에서 그 대상을 가리키는 기다리는 결재를 취소한다 (부르는 쪽의 트랜잭션에서). 거둔 수, 없으면 0 */
  withdraw(
    sql: Sql,
    spaceId: string,
    targetKind: string,
    targetId: string,
    handedOver: string | null = null,
  ): Promise<number> {
    return this.open(sql).withdraw(spaceId, targetKind, targetId, handedOver);
  }

  /** 그 대상 · 동작의 기다리는 결재를 수정 요청으로 돌려보낸다 (부르는 쪽의 트랜잭션에서). 돌려보낸 수 */
  sendBack(
    sql: Sql,
    spaceId: string,
    targetKind: string,
    targetId: string,
    action: string,
    deciderId: string,
    note: string,
  ): Promise<number> {
    return this.open(sql).sendBack(spaceId, targetKind, targetId, action, deciderId, note);
  }

  private open(sql: Sql): PluginApprovalDesk {
    if (!this.desk) throw new Error('결재 창구를 등록한 모듈이 없어요');
    return this.desk(sql);
  }
}
