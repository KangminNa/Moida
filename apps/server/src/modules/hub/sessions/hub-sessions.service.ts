import { Injectable } from '@nestjs/common';
import { type Actor, ChangeSignal, Conflict, Database } from '../../platform';
import { Hub } from '../computer/hub';
import { HubQuery } from '../computer/hub.query';
import { HubLinks } from '../link/hub-links';
import type { HubSessionsAutoInput, HubSessionsStateInput } from './hub-sessions.input';
import { HubSessionsQuery } from './hub-sessions.query';
import type { HubSessionsView } from './hub-sessions.view';

// 앱의 세션 탭을 웹에서 (L1 2026-12-20, docs/허브.md 5k). DB에 쓰지 않아 트랜잭션이 없다 (HubL2Service와 같은 자리).
// 앱이 sessions.state로 알린 마지막 상태를 연결 메모리(HubLinks)에 두고(읽기는 HubSessionsQuery), 웹의 누름은 sessions.set · sessions.import로 앱에 보낸다.
// 실제 켜기 · 보내기는 앱이 한다: 세션 파일은 그 컴퓨터에 있고, 앱의 설정 파일이 원본이다. 그 컴퓨터의 주인만
@Injectable()
export class HubSessionsService {
  /** 가져오는 중(busy)의 알림은 이 간격에 한 번만 웹을 깨운다. 끝난 상태는 늘 */
  private static readonly SIGNAL_GAP_MS = 1500;
  private readonly signaled = new Map<string, number>();

  constructor(
    private readonly db: Database,
    private readonly query: HubQuery,
    private readonly links: HubLinks,
    private readonly sessions: HubSessionsQuery,
  ) {}

  /** 앱의 sessions.state (연결이 hello를 마친 허브) */
  async note(actor: Actor, hubId: string, input: HubSessionsStateInput): Promise<void> {
    const now = Date.now();
    this.links.noteSessions(hubId, input.state, new Date(now));
    const last = this.signaled.get(hubId) ?? 0;
    if (input.state.busy !== null && now - last < HubSessionsService.SIGNAL_GAP_MS) return;
    this.signaled.set(hubId, now);
    // 웹의 세션 탭을 깨운다 (변경 신호 hub, 내용은 GET이 메모리에서 읽는다)
    await ChangeSignal.send(this.db.sql, [
      new ChangeSignal(actor.requireSpace(), Hub.SIGNAL, hubId),
    ]);
  }

  /** 저절로 모으기 켜기 · 끄기 · 도구 (앱의 세션 탭 스위치와 같다) */
  async auto(actor: Actor, input: HubSessionsAutoInput): Promise<HubSessionsView> {
    return this.order(actor, input.hubId, 'sessions.set', input.toJSON());
  }

  /** 지금 가져오기 (앱의 "가져오기" 단추와 같다) */
  async importNow(actor: Actor, hubId: string): Promise<HubSessionsView> {
    return this.order(actor, hubId, 'sessions.import', {});
  }

  private async order(
    actor: Actor,
    hubId: string,
    type: string,
    data: Readonly<Record<string, unknown>>,
  ): Promise<HubSessionsView> {
    actor.assertPerson();
    await this.query.gateOf(actor, hubId);
    if (!this.links.send(hubId, type, data))
      throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    return this.sessions.view(actor, hubId);
  }
}
