import { Injectable, Logger } from '@nestjs/common';
import { type Actor, SystemActor } from '../base/actor';

/** 사이트 읽기 (account가 등록): [관리자가 정한 기본 도메인의 주소, 기본 도메인의 공간 id]. 정하기 전이면 null */
type SiteRead = (actor: Actor) => Promise<readonly [string | null, string | null]>;

/** HostGate가 보는 요청 (Express의 요청) */
type GateRequest = { siteSpaceId?: string };

/** 한 번 읽은 기본 도메인 (READ_MS 동안 쓴다) */
class HostSnapshot {
  constructor(
    readonly siteOrigin: string | null,
    /** 기본 도메인의 공간 (검색의 가입, 2026-11-26에 스토어 가입으로 시작) */
    readonly siteSpaceId: string | null,
    readonly at: number,
  ) {}
}

// 기본 도메인 (스토어 3-0에서 시작, 2026-12-05 S9에 앱 도메인 · 공통 앱 도메인을 앱과 함께 없앴다): account가 사이트 주소와
// 공간을 등록하고, 모든 요청에 request.siteSpaceId로 기본 도메인의 공간을 적는다 (검색의 가입 · 약관이 어느
// 공간인지). siteOrigin은 바깥 주소가 필요한 곳(OAuth 돌아올 주소)이 쓴다. 30초 동안 기억하고, 바뀌면 stale로 바로 다시 읽는다
@Injectable()
export class HostGate {
  private static readonly READ_MS = 30_000;
  private readonly logger = new Logger('HostGate');
  private site: SiteRead | null = null;
  private snapshot: HostSnapshot | null = null;
  private loading: Promise<HostSnapshot> | null = null;
  /** stale마다 하나씩 는다: 그 전에 시작한 읽기는 기억하지 않는다 */
  private generation = 0;

  /** account가 시작할 때 한 번: 사이트 주소와 공간 */
  registerSite(read: SiteRead): void {
    if (this.site) throw new Error('사이트 주소는 한 번만 등록해요');
    this.site = read;
  }

  /** 사이트 주소가 바뀌었다: 다음 요청에서 다시 읽는다 */
  stale(): void {
    this.generation += 1;
    this.snapshot = null;
    this.loading = null;
  }

  /** 기본 도메인의 출처 (https://example.com). 사이트 주소를 정하기 전이면 null */
  async siteOrigin(): Promise<string | null> {
    return (await this.read()).siteOrigin;
  }

  /** 기본 도메인의 공간 (미들웨어를 지나지 않는 웹소켓 업그레이드, 같이 쓰기 CollabHub) */
  async siteSpaceId(): Promise<string | null> {
    return (await this.read()).siteSpaceId;
  }

  /** HttpSetup이 본문 읽기 전에 건다 */
  middleware(): (req: GateRequest, res: unknown, next: (error?: unknown) => void) => void {
    return (req, _res, next) => {
      this.read().then((known) => {
        req.siteSpaceId = known.siteSpaceId ?? undefined;
        next();
      }, next);
    };
  }

  private async read(): Promise<HostSnapshot> {
    const now = Date.now();
    if (this.snapshot && now - this.snapshot.at < HostGate.READ_MS) return this.snapshot;
    if (this.loading) return this.loading;
    const loading = this.load(now, this.generation).finally(() => {
      if (this.loading === loading) this.loading = null;
    });
    this.loading = loading;
    return loading;
  }

  /** 다시 읽는다. 읽지 못하면 앞에 읽은 것을 그대로 쓴다 (처음이면 오류) */
  private async load(now: number, generation: number): Promise<HostSnapshot> {
    const actor = new SystemActor();
    try {
      const [siteUrl, siteSpaceId] = this.site ? await this.site(actor) : [null, null];
      const site = siteUrl ? new URL(siteUrl) : null;
      const read = new HostSnapshot(site?.origin ?? null, siteSpaceId, now);
      if (generation === this.generation) this.snapshot = read;
      return read;
    } catch (error) {
      if (!this.snapshot) throw error;
      this.logger.error(`사이트 주소를 다시 읽지 못했어요: ${String(error)}`);
      return this.snapshot;
    }
  }
}
