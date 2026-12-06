import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';

/** 작업에 남길 그림 하나 (플러그인 API 0.32) */
export interface RoomImage {
  /** 같은 값이면 한 번만 남는다 (그 공간 안에서) */
  requestId: string;
  title: string;
  note: string;
  /** 그림의 출처 주소 (버전 메모에 함께 적는다) */
  link: string | null;
  bytes: Buffer;
  mime: 'image/png' | 'image/jpeg';
}

/** 작업에 남긴 결과 */
export interface RoomImageKept {
  roomId: string;
  itemId: string;
  versionId: string;
}

/** 작업을 가진 모듈(workshop)이 주는 남기기: 부른 사람(에이전트)의 일이 가리키는 작업에. 파일 저장 · 짧은 트랜잭션은 그쪽이 연다 */
type Keeper = (actor: Actor, image: RoomImage) => Promise<RoomImageKept>;

// 일의 작업에 그림 남기기 (플러그인 API 0.32, 2026-12-06 G2 벤치마킹 판, docs/작업장.md 19.8):
// 기능 패키지(browser-tabs의 browser_read_keep)가 에이전트의 작업 토큰으로 불린 읽기 동작에서 work.keepImage로 부른다.
// 파일 저장은 트랜잭션 밖이어야 해서 읽기 동작(트랜잭션 없음)에서만 준다. 작업을 가진 모듈이 한 번 등록하고,
// platform은 작업이 무엇인지 모른다 (JobRooms와 같은 방식). 등록이 없으면 남길 곳이 없다
@Injectable()
export class RoomImages {
  private keeper: Keeper | null = null;

  /** 작업을 가진 모듈이 한 번 등록한다 */
  register(keeper: Keeper): void {
    if (this.keeper) throw new Error('작업에 그림 남기기는 한 곳만 등록해요');
    this.keeper = keeper;
  }

  /** 등록이 없으면 null */
  keep(actor: Actor, image: RoomImage): Promise<RoomImageKept | null> {
    return this.keeper ? this.keeper(actor, image) : Promise.resolve(null);
  }
}
