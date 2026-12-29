import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';

/** 작업 토큰의 일이 속한 대화와 그 대화가 고른 컴퓨터. hubId가 null이면 이 서버에서 한다 */
export interface ChatTarget {
  chatId: string;
  hubId: string | null;
}

/** 일 하나가 도는 곳 (M3): 아직 끝나지 않았는가, 어느 컴퓨터의 앱 러너가 쥐었는가(null이면 서버 러너) */
export interface TaskHost {
  open: boolean;
  /** 손을 놓았는가: 끝났거나(done · failed · cancelled) 사람이 대화를 멈췄다(waiting paused) */
  over: boolean;
  runsOn: string | null;
  /** 그 일이 속한 대화 (나눈 일이면 맨 위 회차의 것). 대화의 일이 아니면 null */
  chatId: string | null;
  /** 새것이 와서 저절로 시작한 일인가: 읽기만 하고 다른 자동화를 켜지 못한다 (docs/허브.md 8p장) */
  arrived: boolean;
}

/** 이어받은 원본들 (O5c) */
export interface TakenSources {
  readonly chatIds: readonly string[];
  readonly sessionIds: readonly string[];
}

/** 대화를 가진 모듈(task)이 주는 창구 */
export interface ChatTargetDesk {
  /** 부른 사람(작업 토큰)의 일이 속한 대화. 작업 토큰이 아니거나 대화의 일이 아니면 null */
  of(actor: Actor): Promise<ChatTarget | null>;
  /** 그 공간의 일 하나가 도는 곳. 없는 일이면 null */
  hostOf(spaceId: string, taskId: string): Promise<TaskHost | null>;
  /** 그 대화의 일이 지금 도는가 (O2: 도는 중에는 사본을 지우지 않는다) */
  busy(spaceId: string, chatId: string): Promise<boolean>;
  /** 그 컴퓨터에서 지금 도는 대화들이 일하는 폴더 (O3: 그 폴더의 되돌리기를 막는다). 사본이면 사본의 경로 */
  workingIn(spaceId: string, hubId: string): Promise<string[]>;
  /** 그 대화가 이어받은 대화 · 세션 (거슬러 올라가며, O5c). 이어받지 않았으면 빈 목록 */
  takenBy(spaceId: string, chatId: string): Promise<TakenSources>;
  /** 그 일이 후보이거나 후보가 나눈 일이면 그 후보의 일 id (O4b). 아니면 null */
  rivalOf(spaceId: string, taskId: string): Promise<string | null>;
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

  /**
   * 앱의 로컬 MCP로 돈 스크립트(M3, docs/허브.md 5j)를 받기 전에 hub가 묻는다: 그 일이 아직 열려 있고 그 컴퓨터의 앱 러너가 쥐었는가
   */
  hostOf(spaceId: string, taskId: string): Promise<TaskHost | null> {
    if (!this.desk) throw new Error('대화 대상 창구를 등록한 모듈이 없어요');
    return this.desk.hostOf(spaceId, taskId);
  }

  busy(spaceId: string, chatId: string): Promise<boolean> {
    if (!this.desk) throw new Error('대화 대상 창구를 등록한 모듈이 없어요');
    return this.desk.busy(spaceId, chatId);
  }

  workingIn(spaceId: string, hubId: string): Promise<string[]> {
    if (!this.desk) throw new Error('대화 대상 창구를 등록한 모듈이 없어요');
    return this.desk.workingIn(spaceId, hubId);
  }

  takenBy(spaceId: string, chatId: string): Promise<TakenSources> {
    if (!this.desk) throw new Error('대화 대상 창구를 등록한 모듈이 없어요');
    return this.desk.takenBy(spaceId, chatId);
  }

  rivalOf(spaceId: string, taskId: string): Promise<string | null> {
    if (!this.desk) throw new Error('대화 대상 창구를 등록한 모듈이 없어요');
    return this.desk.rivalOf(spaceId, taskId);
  }
}
