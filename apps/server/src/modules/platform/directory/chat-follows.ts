import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 떨어진 검사 하나. output은 바깥에서 온 글이라 자료로만 쓴다 */
export interface FollowCheck {
  readonly name: string;
  readonly output: string;
}

/** 리뷰 의견 하나 (O6b). talk는 그 의견에 오간 말로, 바깥에서 온 글이라 자료로만 쓴다 */
export interface FollowOpinion {
  readonly id: string;
  /** 파일:줄. PR 전체에 단 의견이면 빈 글 */
  readonly at: string;
  readonly talk: string;
}

interface FollowTurnAsk {
  readonly branch: string;
  readonly attempt: number;
  readonly max: number;
}

/** 세션에 넣을 회차 하나: 떨어진 검사(ci)나 리뷰 의견(review)을 고친다 */
export type FollowAsk = FollowTurnAsk &
  (
    | { readonly kind: 'ci'; readonly checks: readonly FollowCheck[] }
    | { readonly kind: 'review'; readonly opinions: readonly FollowOpinion[] }
  );

/** 지켜보던 대화창에 상대의 새 말이 왔다 (V5b). 말 자체는 서버에 오지 않아 싣지 않는다 */
export interface FollowReply {
  readonly hubId: string;
  readonly watchId: string;
  readonly partner: string;
  readonly app: string;
}

/**
 * 넣은 회차의 지금: busy 세션이 다른 일을 해서 아직 넣지 않음 · working · done · failed(실패 · 사람이 멈춤) ·
 * gone(휴지통 · 관리자의 세션이 아님 · 컴퓨터의 폴더에서 일하지 않음)
 */
export type FollowTurnState = 'busy' | 'working' | 'done' | 'failed' | 'gone';

/** 넣은 회차. taskId는 그 회차의 일 (아직 넣지 않았으면 null) */
export interface FollowTurn {
  readonly state: FollowTurnState;
  readonly taskId: string | null;
}

/** 앱에 부탁한 올리기의 지금. held는 사람이 보고 올려야 하는 것, reason은 올리지 않은 까닭 */
export interface FollowPush {
  readonly state: 'open' | 'pushed' | 'held' | 'refused';
  readonly head: string | null;
  readonly reason: string | null;
}

/** 올릴 것: from(CI가 떨어진 커밋) 위에 쌓인 branch를 그 저장소(호스트/이름)로 */
export interface FollowPushAsk {
  readonly branch: string;
  readonly from: string;
  readonly repo: string;
}

/**
 * 회차가 그 폴더에서 한 일의 처음과 끝 커밋. start가 PR의 커밋이 아니면 사람이 올리지 않은 커밋이 끼어 있는 것이고,
 * to 뒤의 커밋은 이 회차의 것이 아니다 (2026-12-24)
 */
export interface FollowWork {
  readonly start: string;
  readonly to: string;
}

export interface FollowNotice {
  readonly title: string;
  readonly body: string;
  /** 같은 일의 알림을 묶는 열쇠 */
  readonly key: string;
}

/** 세션이 일하는 컴퓨터와 폴더 */
export interface FollowPlace {
  readonly hubId: string;
  readonly dir: string;
}

/** 대화를 가진 모듈(task)이 주는 창구 */
export interface FollowTurnDesk {
  /** 관리자의 세션이고 컴퓨터의 폴더에서 일하면 그 자리, 아니면 null */
  placeOf(sql: Sql, spaceId: string, chatId: string): Promise<FollowPlace | null>;
  /** 같은 requestId는 회차 하나. 부를 때마다 지금 상태를 준다 */
  turn(
    sql: Sql,
    spaceId: string,
    chatId: string,
    requestId: string,
    ask: FollowAsk,
  ): Promise<FollowTurn>;
  /** 상대의 새 말에 답할 회차. 그 컴퓨터를 대상으로 한 대화면 누구의 것이든 (V5b) */
  heard(
    sql: Sql,
    spaceId: string,
    chatId: string,
    requestId: string,
    reply: FollowReply,
  ): Promise<FollowTurn>;
  /** turn으로 넣은 회차가 끝난 뒤, 그 회차가 남긴 커밋의 처음과 끝. 옛 앱에서 돌아 적힌 것이 없으면 null */
  workOf(sql: Sql, spaceId: string, chatId: string, requestId: string): Promise<FollowWork | null>;
  tell(sql: Sql, spaceId: string, chatId: string, notice: FollowNotice): Promise<void>;
}

/** 컴퓨터를 가진 모듈(hub)이 주는 창구 */
export interface FollowPushDesk {
  /** 같은 requestId는 한 번만 올린다. 부를 때마다 지금 상태를 준다 */
  push(
    sql: Sql,
    spaceId: string,
    at: FollowPlace,
    requestId: string,
    ask: FollowPushAsk & FollowWork,
  ): Promise<FollowPush>;
  /** 그 앱 기기의 컴퓨터인가 */
  ownedBy(sql: Sql, hubId: string, deviceId: string): Promise<boolean>;
  /** 아직 올리지 않았으면 올리지 않는다 */
  drop(sql: Sql, spaceId: string, requestId: string): Promise<void>;
}

/** 동작 하나의 연결에 묶인 창구 (Work.follow) */
export class ChatFollow {
  constructor(
    private readonly sql: Sql,
    private readonly turns: FollowTurnDesk,
    private readonly pushes: FollowPushDesk,
  ) {}

  async ready(spaceId: string, chatId: string): Promise<boolean> {
    return (await this.turns.placeOf(this.sql, spaceId, chatId)) !== null;
  }

  /** 그 앱 기기의 컴퓨터에서 일하는 관리자의 세션인가 (0.42) */
  async onDevice(spaceId: string, chatId: string, deviceId: string): Promise<boolean> {
    const at = await this.turns.placeOf(this.sql, spaceId, chatId);
    return at !== null && this.pushes.ownedBy(this.sql, at.hubId, deviceId);
  }

  turn(spaceId: string, chatId: string, requestId: string, ask: FollowAsk): Promise<FollowTurn> {
    return this.turns.turn(this.sql, spaceId, chatId, requestId, ask);
  }

  heard(
    spaceId: string,
    chatId: string,
    requestId: string,
    reply: FollowReply,
  ): Promise<FollowTurn> {
    return this.turns.heard(this.sql, spaceId, chatId, requestId, reply);
  }

  /** requestId는 그 회차를 넣을 때(turn)의 것. 그 회차가 남긴 커밋만 올린다 */
  async push(
    spaceId: string,
    chatId: string,
    requestId: string,
    ask: FollowPushAsk,
  ): Promise<FollowPush> {
    const at = await this.turns.placeOf(this.sql, spaceId, chatId);
    if (!at) return { state: 'refused', head: null, reason: 'gone' };
    const work = await this.turns.workOf(this.sql, spaceId, chatId, requestId);
    if (!work) return { state: 'refused', head: null, reason: 'old_app' };
    return this.pushes.push(this.sql, spaceId, at, requestId, { ...ask, ...work });
  }

  drop(spaceId: string, requestId: string): Promise<void> {
    return this.pushes.drop(this.sql, spaceId, requestId);
  }

  tell(spaceId: string, chatId: string, notice: FollowNotice): Promise<void> {
    return this.turns.tell(this.sql, spaceId, chatId, notice);
  }
}

// PR의 CI 실패(O6a 2026-12-23, docs/허브.md 5w)와 리뷰 의견(O6b 2026-12-24, 5x)을 그 PR을 연 세션에서 이어 고치기 (플러그인 API 0.41).
// PR은 code-github 패키지, 세션은 task, 컴퓨터는 hub의 것이라 두 모듈이 창구를 한 번씩 등록하고
// 패키지는 work.follow로 부른다 (uses의 chat:follow). 지켜보던 대화의 새 말(V5b, 5z-3)은 hub가 같은 창구로 넣는다.
// 부르는 쪽의 트랜잭션에서 돌고 앱에 닿는 일은 하지 않는다
@Injectable()
export class ChatFollows {
  private turns: FollowTurnDesk | null = null;
  private pushes: FollowPushDesk | null = null;

  registerTurns(desk: FollowTurnDesk): void {
    if (this.turns) throw new Error('이어 고치기의 세션 창구는 한 곳만 등록해요');
    this.turns = desk;
  }

  registerPushes(desk: FollowPushDesk): void {
    if (this.pushes) throw new Error('이어 고치기의 올리기 창구는 한 곳만 등록해요');
    this.pushes = desk;
  }

  within(sql: Sql): ChatFollow {
    if (!this.turns || !this.pushes) throw new Error('이어 고치기 창구를 등록한 모듈이 없어요');
    return new ChatFollow(sql, this.turns, this.pushes);
  }
}
