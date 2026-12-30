import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';

/** 사람이 직접 쓴 세션 하나 (Claude Code · Codex) */
export interface PastSession {
  readonly id: string;
  readonly title: string | null;
  readonly ownerId: string | null;
  readonly cwd: string | null;
  readonly branch: string | null;
  readonly deviceId: string | null;
  readonly tool: string;
  readonly turns: number;
  readonly lastAt: Date | null;
}

/** 그 세션이 어디서 왔는가. sourceId는 그 도구가 붙인 번호 */
export type PastOrigin = Pick<PastSession, 'tool' | 'ownerId' | 'deviceId'> & {
  readonly sourceId: string | null;
};

/** 그 세션의 회차 하나: 사람의 말과 마지막 답. 답이 없으면 아직 끝나지 않은 것 */
export interface PastTurn {
  readonly n: number;
  readonly at: Date | null;
  /** 서버에 처음 들어온 때 */
  readonly heardAt: Date;
  readonly ask: string;
  readonly answer: string;
}

/** 세션을 가진 모듈(session)이 주는 창구 */
export interface PastSessionDesk {
  /** 이어받을 수 있는 세션 하나. 없으면 404, Moda의 세션 · 하위 에이전트의 세션이면 422 not_takeable */
  head(actor: Actor, id: string): Promise<PastSession>;
  /** 이름을 붙일 만큼만 (지난 세션의 제목 · 주인). 없으면 null */
  nameOf(spaceId: string, id: string): Promise<Pick<PastSession, 'title' | 'ownerId'> | null>;
  /** 사람이 직접 연 세션이 어디서 왔는지. 없거나 Moda · 하위 에이전트의 세션이면 null */
  originOf(spaceId: string, id: string): Promise<PastOrigin | null>;
  /** 대화가 그 컴퓨터에 남긴 마지막 CLI 세션 파일 (러너의 세션 자리에서 본 경로). 없으면 null */
  keptBy(
    spaceId: string,
    chatId: string,
  ): Promise<{ tool: string; file: string; at: Date | null } | null>;
  /** to회차까지 끝에서 count개 (오래된 것부터). 글은 cut자까지 */
  turns(id: string, to: number, count: number, cut: number): Promise<readonly PastTurn[]>;
}

// 지난 세션의 회차 (O5c 2026-12-23, docs/팀.md 8장): 이어받은 대화에 그 회차까지의 이야기를 붙인다.
// 대화는 task, 세션은 session의 표라 session이 창구를 한 번 등록한다 (platform은 세션이 무엇인지 모른다)
@Injectable()
export class PastSessions {
  private desk: PastSessionDesk | null = null;

  register(desk: PastSessionDesk): void {
    if (this.desk) throw new Error('지난 세션 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  get open(): PastSessionDesk {
    if (!this.desk) throw new Error('지난 세션 창구를 등록한 모듈이 없어요');
    return this.desk;
  }
}
