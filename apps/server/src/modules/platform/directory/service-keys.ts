import { Injectable } from '@nestjs/common';
import { ServiceKeyActor } from '../base/actor';

/** 키를 가진 모듈(task)이 알려 주는 키의 자리 */
export interface ServiceKeySeat {
  readonly spaceId: string;
  readonly keyId: string;
  readonly projectId: string;
}

/** 요청의 서명을 볼 재료 (X-Moida-Signature, 경로는 쿼리까지, 본문은 받은 글자 그대로 · 없으면 "") */
export interface ServiceKeyProof {
  readonly signature: string | null;
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

/** 키를 가진 모듈(task)이 주는 읽기. 요청마다 트랜잭션 밖에서 (Guard) */
interface ServiceKeyHandle {
  /**
   * 살아 있는(끊지 않은) 키의 자리. 아니면 null. 서명이 맞지 않으면 던진다(401 bad_signature).
   * 마지막 사용도 여기서 적는다
   */
  open(token: string, proof: ServiceKeyProof, now: Date): Promise<ServiceKeySeat | null>;
}

// 바깥 연결의 키 (docs/바깥연결.md, 2026-12-07): 요청자는 account의 ActorGuard가 정하는데 키는 프로젝트에 묶여 task에 있고
// account는 task를 가져오지 않는다. task가 시작할 때 읽기를 등록하고 account가 /api/ext/에서 부른다 (RoomKeys와 같은 방식)
@Injectable()
export class ServiceKeys {
  /** 키의 앞부분 (기기 · 작업 · 작업장 토큰과 가른다) */
  static readonly PREFIX = 'moida_svc_';
  /** 요청 서명의 머리글 (웹훅과 같은 모양 t=<초>,v1=<hex>) */
  static readonly SIGNATURE = 'x-moida-signature';
  /** 키가 요청자가 되는 주소의 앞부분 */
  static readonly PATH = '/api/ext/';
  private handle: ServiceKeyHandle | null = null;

  /** 키를 가진 모듈이 한 번 등록한다 */
  register(handle: ServiceKeyHandle): void {
    if (this.handle) throw new Error('바깥 연결 키는 한 곳만 등록해요');
    this.handle = handle;
  }

  static isToken(token: string): boolean {
    return token.startsWith(ServiceKeys.PREFIX);
  }

  /** 키의 요청자. 등록한 곳이 없거나 살아 있지 않으면 null (방문자와 같다) */
  async actorFor(
    token: string,
    proof: ServiceKeyProof,
    now: Date,
  ): Promise<ServiceKeyActor | null> {
    const seat = this.handle ? await this.handle.open(token, proof, now) : null;
    return seat && new ServiceKeyActor(seat.spaceId, seat.keyId, seat.projectId);
  }
}
