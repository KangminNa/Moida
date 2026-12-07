import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import type { Sql } from '../base/database';

/** 작업 기억을 가진 모듈(workshop)이 주는 읽기 */
interface RoomHandle {
  /** 작업 하나의 이름 · 목표 · 기억 · 지난번 이후 바뀐 것. 없는 작업이면 null */
  forJob(actor: Actor, spaceId: string, roomId: string): Promise<{ toJSON(): unknown } | null>;
  /** 작업의 이번 달 회원 대화 예산 (USD micros, W3c). 닫혔거나 없는 작업이면 null */
  talkBudget(sql: Sql, spaceId: string, roomId: string): Promise<number | null>;
  /** 보관하지 않은 작업의 프로젝트 · 사이트 (C, 스케줄이 작업을 가리킬 때 · browse 일의 대상 채우기). 없는 작업이면 null */
  liveRoom(
    sql: Sql,
    spaceId: string,
    roomId: string,
  ): Promise<{ projectId: string | null; siteId: string | null } | null>;
  /** 시안 고르기의 Penpot 시안 버전 (G3, 보낸 순서대로, 없거나 그림이 아니면 null) */
  draftVersions(
    sql: Sql,
    spaceId: string,
    ids: readonly string[],
  ): Promise<(DraftVersion | null)[]>;
  /** 대화의 "이 파일" 참조 (콘솔 U4c): 보관하지 않은 디자인 작업의 Penpot 결과물. 없으면 null */
  designItems(sql: Sql, spaceId: string, ids: readonly string[]): Promise<(DesignItem | null)[]>;
  /** 일들이 연 작업 (회차에 연 작업 카드, 2026-12-07). 연 순서대로 */
  openedBy(sql: Sql, spaceId: string, taskIds: readonly string[]): Promise<OpenedRoom[]>;
}

/** 일이 연 작업 하나 (회차에 연 작업 카드) */
export interface OpenedRoom {
  taskId: string;
  id: string;
  name: string;
  kind: string;
  state: string;
  /** 여는 곳: 코드는 PR, 디자인은 Penpot AI 사본 (2026-12-07) */
  link: string | null;
}

/** 디자인 작업의 Penpot 결과물 하나 (콘솔 U4c) */
export interface DesignItem {
  itemId: string;
  roomId: string;
  title: string;
}

/** 작업의 그림 버전 하나 (시안 고르기, G3) */
export interface DraftVersion {
  versionId: string;
  itemId: string;
  roomId: string;
  title: string;
}

// 일에 작업 기억 싣기 (작업장 W3a, docs/작업장.md 14.1): 일을 빌려 주는 것은 task, 작업과 기억은 workshop에 있고
// workshop이 task를 쓰므로 task는 workshop을 가져오지 못한다. workshop이 시작할 때 읽기를 등록하고 task의 JobService가 부른다.
// platform은 작업이 무엇인지 모른다 (MemberSeats와 같은 방식)
@Injectable()
export class JobRooms {
  private handle: RoomHandle | null = null;

  /** 작업을 가진 모듈이 한 번 등록한다 */
  register(handle: RoomHandle): void {
    if (this.handle) throw new Error('작업 기억 읽기는 한 곳만 등록해요');
    this.handle = handle;
  }

  /** 등록한 곳이 없으면 null (작업장 없이 돈다) */
  forJob(actor: Actor, spaceId: string, roomId: string): Promise<{ toJSON(): unknown } | null> {
    return this.handle ? this.handle.forJob(actor, spaceId, roomId) : Promise.resolve(null);
  }

  /** 회원 대화의 예산 (task가 하위 작업을 맡길 때 본다). 등록한 곳이 없으면 null (닫힘) */
  talkBudget(sql: Sql, spaceId: string, roomId: string): Promise<number | null> {
    return this.handle ? this.handle.talkBudget(sql, spaceId, roomId) : Promise.resolve(null);
  }

  /** 작업이 살아 있는지와 그 프로젝트. 등록한 곳이 없으면 null (없는 작업) */
  liveRoom(
    sql: Sql,
    spaceId: string,
    roomId: string,
  ): Promise<{ projectId: string | null; siteId: string | null } | null> {
    return this.handle ? this.handle.liveRoom(sql, spaceId, roomId) : Promise.resolve(null);
  }

  /** 시안 고르기의 Penpot 시안 버전. 등록한 곳이 없으면 모두 null (없는 버전) */
  draftVersions(
    sql: Sql,
    spaceId: string,
    ids: readonly string[],
  ): Promise<(DraftVersion | null)[]> {
    return this.handle
      ? this.handle.draftVersions(sql, spaceId, ids)
      : Promise.resolve(ids.map(() => null));
  }

  /** "이 파일" 참조의 결과물. 등록한 곳이 없으면 모두 null (없는 결과물) */
  designItems(sql: Sql, spaceId: string, ids: readonly string[]): Promise<(DesignItem | null)[]> {
    return this.handle
      ? this.handle.designItems(sql, spaceId, ids)
      : Promise.resolve(ids.map(() => null));
  }

  /** 일들이 연 작업. 등록한 곳이 없으면 빈 목록 */
  openedBy(sql: Sql, spaceId: string, taskIds: readonly string[]): Promise<OpenedRoom[]> {
    return this.handle && taskIds.length > 0
      ? this.handle.openedBy(sql, spaceId, taskIds)
      : Promise.resolve([]);
  }
}
