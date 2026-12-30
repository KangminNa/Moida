import { Injectable } from '@nestjs/common';
import { BaseEntity, type SocketLink } from '../../platform';
import type { DirectNote } from '../direct/hub-direct.view';
import type { HubSessionsState } from '../sessions/hub-sessions.view';

/** 기억해 둔 결과 하나 */
type KeptResult = { readonly value: unknown; readonly until: number };

// 연결된 허브들 (H1 2026-12-17, docs/허브.md 4장). 이 서버 프로세스의 메모리에만 둔다 (task의 RunLiveBoard와 같은 자리):
// 연결은 지나가는 상태이고 남는 것은 표(hub.scripts · script_events)다. 서버가 다시 뜨면 비고, 허브가 다시 붙으며 채운다.
// - 허브마다 연결 하나 (새 연결이 오면 옛 연결을 닫는다)
// - 스크립트를 기다리는 쪽 (hub_run · hub_status의 wait): Moda에게 물었거나(escalate) 끝나면(script.end) 깨운다
// - 결과 본문(script.end의 result)은 10분만 기억한다. 화면 · 파일 내용일 수 있어 DB에 쓰지 않는다
// 보내는 메시지는 봉투 하나: { type, id, ts, data } (허브 프로토콜 v1, apps/hub/protocol.v1.json)
@Injectable()
export class HubLinks {
  static readonly RESULT_MS = 10 * 60_000;
  /** 기억할 결과의 한도 (메모리 상한). 넘으면 오래된 것부터 버린다 */
  static readonly RESULTS_MAX = 200;
  private readonly links = new Map<string, SocketLink>();
  private readonly waiters = new Map<string, Set<() => void>>();
  private readonly results = new Map<string, KeptResult>();
  /** 허브마다 그 컴퓨터의 사람이 손대지 않은 초 (마지막 state, 배경 창 모드 5i) */
  private readonly idle = new Map<string, number>();
  /** 나눈 일의 사본을 만들고 합칠 줄 아는 앱 (hello의 parts, O4a). 옛 앱이면 나눈 일을 같은 폴더에서 차례로 한다 */
  private readonly parts = new Set<string>();
  /** 사본에서 테스트를 돌릴 줄 아는 앱 (hello의 checks, O4c) */
  private readonly checkers = new Set<string>();
  /** 허락(O5b)을 동작마다 볼 줄 아는 앱 (hello의 shares). 모르는 앱에는 남이 시킨 일을 보내지 않는다 */
  private readonly sharers = new Set<string>();
  /** 새 권한을 앱에서 한 번 더 묻는 허브 (5z-4장) */
  private readonly askers = new Set<string>();
  /** 원격 브랜치에서 사본을 만들고 저장소를 견줄 줄 아는 앱 (hello의 takes, O5c) */
  private readonly takers = new Set<string>();
  /** CI 실패를 고친 커밋을 올릴 줄 아는 앱 (hello의 follows, O6a) */
  private readonly followers = new Set<string>();
  /** 기능 카드를 받을 줄 아는 앱 (hello의 featuresVersion, V5c) */
  private readonly carded = new Set<string>();
  /** 이보다 짧게 쉬었으면 사람이 쓰는 중 */
  static readonly IN_USE_S = 60;
  /** 답을 기다리는 물음 (허브:메시지 id) */
  private readonly asked = new Map<string, (value: unknown) => void>();
  /** 허브마다 앱의 세션 탭 마지막 상태 (sessions.state, L1 5k). 앱이 원본이라 끊기면 버린다 */
  private readonly sessions = new Map<string, { state: HubSessionsState; at: Date }>();
  /** 허브마다 사람이 직접 연 세션과 고친 파일 (direct.state, 5p-4 · 5p-6). 끊기면 버리고, 다시 붙은 앱이 지금 것을 보낸다 */
  private readonly direct = new Map<string, DirectNote>();
  /** 허브마다 마지막에 알린 겹친 세션 (direct.overlap) */
  private readonly overlaps = new Map<string, string>();

  /** 허브 연결을 놓는다. 같은 허브의 옛 연결은 닫는다 */
  /** 서버가 보내는 메시지 하나의 모양 {type, id, ts, data} (protocol.v1) */
  static envelope(type: string, data: object): object {
    return { type, id: BaseEntity.newId(), ts: new Date().toISOString(), data };
  }

  attach(hubId: string, link: SocketLink): void {
    const before = this.links.get(hubId);
    if (before && before !== link) before.close('다른 연결이 이어졌어요');
    this.links.set(hubId, link);
    this.direct.delete(hubId);
    this.overlaps.delete(hubId);
  }

  /** 끊긴 연결을 뺀다 (그 사이 새 연결이 왔으면 그대로) */
  detach(hubId: string, link: SocketLink): void {
    if (this.links.get(hubId) !== link) return;
    this.links.delete(hubId);
    this.idle.delete(hubId);
    this.parts.delete(hubId);
    this.checkers.delete(hubId);
    this.sharers.delete(hubId);
    this.askers.delete(hubId);
    this.takers.delete(hubId);
    this.followers.delete(hubId);
    this.carded.delete(hubId);
    this.sessions.delete(hubId);
    this.direct.delete(hubId);
    this.overlaps.delete(hubId);
  }

  noteParts(hubId: string, able: boolean): void {
    if (able) this.parts.add(hubId);
    else this.parts.delete(hubId);
  }

  splits(hubId: string): boolean {
    return this.links.has(hubId) && this.parts.has(hubId);
  }

  noteChecks(hubId: string, able: boolean): void {
    if (able) this.checkers.add(hubId);
    else this.checkers.delete(hubId);
  }

  checks(hubId: string): boolean {
    return this.links.has(hubId) && this.checkers.has(hubId);
  }

  noteShares(hubId: string, able: boolean): void {
    if (able) this.sharers.add(hubId);
    else this.sharers.delete(hubId);
  }

  shares(hubId: string): boolean {
    return this.links.has(hubId) && this.sharers.has(hubId);
  }

  noteConfirms(hubId: string, able: boolean): void {
    if (able) this.askers.add(hubId);
    else this.askers.delete(hubId);
  }

  noteTakes(hubId: string, able: boolean): void {
    if (able) this.takers.add(hubId);
    else this.takers.delete(hubId);
  }

  takes(hubId: string): boolean {
    return this.links.has(hubId) && this.takers.has(hubId);
  }

  noteFollows(hubId: string, able: boolean): void {
    if (able) this.followers.add(hubId);
    else this.followers.delete(hubId);
  }

  follows(hubId: string): boolean {
    return this.links.has(hubId) && this.followers.has(hubId);
  }

  noteFeatures(hubId: string, able: boolean): void {
    if (able) this.carded.add(hubId);
    else this.carded.delete(hubId);
  }

  /** 기능 카드 (V5c). 옛 앱은 모르는 메시지라 보내지 않는다 */
  sendFeatures(hubId: string, view: Readonly<Record<string, unknown>>): void {
    if (this.carded.has(hubId)) this.send(hubId, 'features', view);
  }

  /** 앱이 알린 세션 탭 상태 */
  noteSessions(hubId: string, state: HubSessionsState, at: Date): void {
    this.sessions.set(hubId, { state, at });
  }

  /** 마지막 세션 탭 상태. 연결이 없거나 아직 알리지 않았으면 null */
  sessionsOf(hubId: string): { state: HubSessionsState; at: Date } | null {
    return this.sessions.get(hubId) ?? null;
  }

  /** 그 사이 끊긴 연결의 것은 두지 않는다 */
  noteDirect(hubId: string, note: DirectNote): void {
    if (this.links.has(hubId)) this.direct.set(hubId, note);
  }

  directHubs(): string[] {
    return [...this.direct.keys()];
  }

  directOf(hubId: string): DirectNote | null {
    return this.direct.get(hubId) ?? null;
  }

  /** 터미널에서 지금 답하는 중인 세션 (5p-7: 이어서 하기는 그 답이 끝나기를 기다린다) */
  working(hubId: string, tool: string): readonly string[] {
    const items = this.direct.get(hubId)?.items ?? [];
    return items.flatMap((s) => (s.tool === tool && s.state === 'work' ? [s.session] : []));
  }

  /** 같은 파일을 고치는 다른 세션의 목록 전체 (5p-6). 바뀌었을 때만, 받을 줄 아는 앱에만 (works를 보낸 앱) */
  sendOverlaps(hubId: string, items: readonly object[]): void {
    if (!this.direct.get(hubId)?.works) return;
    const text = JSON.stringify(items);
    if (text === (this.overlaps.get(hubId) ?? '[]')) return;
    if (this.send(hubId, 'direct.overlap', { items })) this.overlaps.set(hubId, text);
  }

  /** 허브가 알린 쉰 초. 허브는 쓰는 중 · 아님이 바뀔 때 다시 보낸다 */
  noteIdle(hubId: string, seconds: number): void {
    this.idle.set(hubId, seconds);
  }

  /** 그 컴퓨터의 사람이 쓰는 중인가. 연결이 없거나 알리지 않는 허브는 null */
  inUse(hubId: string): boolean | null {
    if (!this.links.has(hubId)) return null;
    const seconds = this.idle.get(hubId);
    return seconds === undefined ? null : seconds < HubLinks.IN_USE_S;
  }

  online(hubId: string): boolean {
    return this.links.has(hubId);
  }

  /** 허브에 메시지 하나. 연결이 없으면 false (끝나지 않은 스크립트는 다시 붙을 때 다시 보낸다) */
  send(hubId: string, type: string, data: Readonly<Record<string, unknown>>): boolean {
    const link = this.links.get(hubId);
    if (!link) return false;
    return link.send(HubLinks.envelope(type, data));
  }

  /** 허브에 묻고 답을 기다린다 (O2: repo.look · workspace.remove). 연결이 없거나 ms 안에 답이 없으면 null */
  ask<T>(
    hubId: string,
    type: string,
    data: Readonly<Record<string, unknown>>,
    ms: number,
  ): Promise<T | null> {
    const link = this.links.get(hubId);
    if (!link) return Promise.resolve(null);
    const message = HubLinks.envelope(type, data) as { id: string };
    const key = `${hubId}:${message.id}`;
    return new Promise((resolve) => {
      const done = (value: unknown) => {
        clearTimeout(timer);
        this.asked.delete(key);
        resolve(value as T | null);
      };
      const timer = setTimeout(() => done(null), ms);
      this.asked.set(key, done);
      if (!link.send(message)) done(null);
    });
  }

  /** 허브의 답 (물은 메시지의 id로). 이미 기다리지 않으면 버린다 */
  answer(hubId: string, re: string, value: unknown): void {
    this.asked.get(`${hubId}:${re}`)?.(value);
  }

  /** 허브의 지금 상태(멈춤 · 권한 · 허락)를 연결된 허브에 보낸다 (welcome 뒤로 바뀔 때마다) */
  sendState(
    hubId: string,
    view: {
      toJSON(): {
        paused: boolean;
        grants: readonly object[];
        waits: readonly object[];
        shares: readonly object[];
        asks: readonly object[];
      };
    },
  ): void {
    const { paused, grants, waits, shares, asks } = view.toJSON();
    // 옛 앱은 모르는 칸이 있는 메시지를 버린다: 권한까지 못 받지 않게 허락 · 기다리는 권한은 아는 앱에만
    this.send(hubId, 'grants', {
      paused,
      grants,
      ...(this.shares(hubId) ? { shares, asks } : {}),
      ...(this.askers.has(hubId) ? { waits } : {}),
    });
  }

  /** 스크립트가 멈추거나(물음 · 끝) ms가 지날 때까지 기다린다 */
  wait(scriptId: string, ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const set = this.waiters.get(scriptId) ?? new Set();
      this.waiters.set(scriptId, set);
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        if (set.size === 0 && this.waiters.get(scriptId) === set) this.waiters.delete(scriptId);
        resolve();
      };
      const timer = setTimeout(done, ms);
      set.add(done);
    });
  }

  /** 기다리는 쪽을 깨운다 (물음 · 끝 · 멈춤) */
  settle(scriptId: string): void {
    for (const done of [...(this.waiters.get(scriptId) ?? [])]) done();
  }

  /** 결과 본문을 10분 기억한다 */
  keep(scriptId: string, value: unknown, now: number): void {
    this.results.delete(scriptId);
    this.results.set(scriptId, { value, until: now + HubLinks.RESULT_MS });
    while (this.results.size > HubLinks.RESULTS_MAX) {
      const oldest = this.results.keys().next().value;
      if (oldest === undefined) break;
      this.results.delete(oldest);
    }
  }

  /** 기억한 결과 (지났으면 버리고 null) */
  resultOf(scriptId: string, now: number): unknown {
    const kept = this.results.get(scriptId);
    if (!kept) return null;
    if (kept.until < now) {
      this.results.delete(scriptId);
      return null;
    }
    return kept.value;
  }
}
