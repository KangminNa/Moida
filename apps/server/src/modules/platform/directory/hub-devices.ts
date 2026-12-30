import { Injectable } from '@nestjs/common';
import { Actor } from '../base/actor';

/** 허브를 가진 모듈(hub)이 주는 창구 */
export interface HubDeviceDesk {
  /** 부른 기기가 허브 앱이면 그 허브 id, 아니면 null */
  hubOf(actor: Actor): Promise<string | null>;
  /** 그 컴퓨터의 터미널에서 지금 답하는 중인 세션들의 번호 (도구 하나) */
  working(hubId: string, tool: string): readonly string[];
}

// 허브 앱에서 바로 시키기 (T7 2026-12-18, docs/허브.md 8d장): 허브 기기가 ask_agent로 연 대화는 그 컴퓨터를 대상으로 한다.
// 대화는 task, 허브는 hub의 표라 hub가 창구를 한 번 등록한다 (ChatTargets의 반대 방향. platform은 허브가 무엇인지 모른다)
@Injectable()
export class HubDevices {
  private desk: HubDeviceDesk | null = null;

  register(desk: HubDeviceDesk): void {
    if (this.desk) throw new Error('허브 기기 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  working(hubId: string, tool: string): readonly string[] {
    return this.desk?.working(hubId, tool) ?? [];
  }

  /** 허브 앱의 기기인가. 앱이 아직 서버에 컴퓨터를 알리지 않았어도(hello 전) 앱의 기기다 */
  static isApp(actor: Actor): boolean {
    return actor.kind === 'device' && actor.can(Actor.HUB) && actor.id !== null;
  }

  /** 허브 앱 기기가 아니면 묻지 않고 null. 앱이어도 hello 전이면 null이라 서버의 기기인지는 isApp으로 가른다 */
  async hubOf(actor: Actor): Promise<string | null> {
    if (!HubDevices.isApp(actor)) return null;
    if (!this.desk) throw new Error('허브 기기 창구를 등록한 모듈이 없어요');
    return this.desk.hubOf(actor);
  }
}
