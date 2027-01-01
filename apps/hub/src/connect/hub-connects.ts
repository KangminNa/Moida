import type { PushCaller } from '@moida/transcript';
import type { OftenSite } from '../walk/visit-book';
import { type KnownService, pickSites, type SitePick } from './site-picks';

// 앱의 연결 화면 (docs/MCP.md 13장): 팀이 붙여 둔 서비스와 이 컴퓨터의 사이트, 이름이나 주소로 찾기.
// 자주 쓰는 곳(site-picks.ts)은 서버가 준 아는 서비스의 도메인과 이 컴퓨터 안에서 맞춘다: 어느 사이트를 쓰는지 서버로 보내지 않는다.
// 서버에는 이 앱의 로그인으로만 닿는 도구(services_here · services_known · service_find · sites_here · site_add · site_remove)로 묻는다.
// 서비스 더하기와 로그인은 웹에서 한다. 옛 서버에는 도구가 없어 화면도 보이지 않는다(can)

/** 붙여 둔 서비스 하나. state: ready · off · login · key · changed · failed · waiting */
export interface ConnectService {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly state: string;
  readonly tools: number;
  readonly held: number;
}

export interface ConnectSite {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly site: string;
  readonly reads: readonly string[];
  readonly watchMinutes: number | null;
}

/** MCP로 붙이는 길 하나 */
export interface ConnectWay {
  readonly title: string;
  readonly does: string;
  readonly publisher: string;
  readonly official: boolean;
  /** oauth · key · open. 더할 때 아는 것이면 null */
  readonly login: string | null;
  readonly added: boolean;
}

export interface ConnectFound {
  readonly title: string | null;
  readonly official: ConnectWay | null;
  readonly others: readonly ConnectWay[];
  readonly site: string | null;
  readonly syncedAt: string | null;
}

export interface ConnectsView {
  readonly can: boolean;
  /** 서비스를 찾고 더할 수 있는가 (관리자의 앱) */
  readonly canAdd: boolean;
  readonly services: readonly ConnectService[];
  readonly sites: readonly ConnectSite[];
  /** 자주 쓰는 곳에서 권하는 것 */
  readonly picks: readonly SitePick[];
  /** 둘러보기: 분류와 회사가 직접 만든 연결. 옛 서버면 비어 있다 */
  readonly kinds: readonly { readonly key: string; readonly title: string }[];
  readonly shelf: readonly KnownService[];
  /** 찾는 말과 찾은 것. 찾는 중이면 found는 null */
  readonly asked: string | null;
  readonly found: ConnectFound | null;
  readonly busy: boolean;
  readonly error: string | null;
}

/** 연결 화면에서 누른 것 */
export type ConnectPress =
  | { readonly do: 'open' | 'close' }
  /** 비우면 찾기를 그만둔다 */
  | { readonly do: 'find'; readonly q: string }
  | { readonly do: 'site'; readonly name: string; readonly url: string }
  | { readonly do: 'drop'; readonly id: string }
  /** 권한 것을 넘긴다: 다시 권하지 않는다 */
  | { readonly do: 'no'; readonly site: string }
  /** 웹에서 더하기 · 로그인. q면 그것을 찾은 화면으로 */
  | { readonly do: 'web'; readonly q: string };

/** 이 컴퓨터에서 일한 사이트 */
export interface OwnSites {
  often(): readonly OftenSite[];
  walked(site: string): boolean;
  decline(site: string): void;
}

type Row = Readonly<Record<string, unknown>>;

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
const maybe = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const count = (v: unknown): number => (typeof v === 'number' ? v : 0);
const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

export class HubConnects {
  private static readonly EVERY_MS = 10_000;
  private static readonly EMPTY: ConnectsView = {
    ...{ can: false, canAdd: false, services: [], sites: [], picks: [], kinds: [], shelf: [] },
    ...{ asked: null, found: null, busy: false, error: null },
  };

  private now: ConnectsView = HubConnects.EMPTY;
  /** 도는 고리의 번호. 바뀌면 앞 고리는 멈춘다 */
  private round = 0;
  /** 읽기 · 찾기의 번호. 늦게 온 옛 답이 새것을 덮지 않게 */
  private reads = 0;
  private finds = 0;
  private open = false;
  /** 서버가 아는 서비스. 옛 서버면 빈 채로 */
  private known: readonly KnownService[] = [];

  constructor(
    private readonly caller: PushCaller,
    private readonly loggedIn: () => boolean,
    private readonly changed: (view: ConnectsView) => void,
    /** 사람이 쓰는 브라우저로 웹 콘솔의 연결 화면을 연다 */
    private readonly web: (q: string) => void,
    private readonly own: OwnSites | null = null,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((done) => setTimeout(done, ms)),
  ) {}

  press(press: ConnectPress): void {
    if (press.do === 'open' || press.do === 'close') this.watch(press.do === 'open');
    if (press.do === 'web') this.web(press.q);
    if (!this.loggedIn()) return;
    if (press.do === 'no') {
      this.own?.decline(press.site);
      this.repick();
    }
    if (press.do === 'find') void this.find(press.q.trim());
    if (press.do === 'site') void this.act('site_add', { name: press.name, url: press.url });
    if (press.do === 'drop') void this.act('site_remove', { site_id: press.id });
  }

  /** 로그아웃: 비우고 멈춘다 */
  clear(): void {
    this.round += 1;
    this.reads += 1;
    this.finds += 1;
    this.open = false;
    this.known = [];
    this.show(HubConnects.EMPTY);
  }

  /** 일한 사이트나 알아본 사이트가 바뀌었다 */
  repick(): void {
    if (this.now.can) this.show({ picks: this.picks(this.now.canAdd) });
  }

  private picks(canAdd: boolean): readonly SitePick[] {
    const { own, known } = this;
    return own && known.length > 0
      ? pickSites(own.often(), known, canAdd, (site) => own.walked(site))
      : [];
  }

  private watch(open: boolean): void {
    if (this.open === open) return;
    this.open = open;
    this.round += 1;
    if (open && this.loggedIn()) void this.follow(this.round);
  }

  private show(part: Partial<ConnectsView>): void {
    this.now = { ...this.now, ...part };
    this.changed(this.now);
  }

  private async follow(round: number): Promise<void> {
    while (this.round === round) {
      await this.read();
      await this.sleep(HubConnects.EVERY_MS);
    }
  }

  /** 읽지 못하면 앞의 목록을 둔다. 웹에서 더하고 로그인한 것이 여기 나타난다 */
  private async read(): Promise<void> {
    const mine = ++this.reads;
    try {
      const [services, sites, known] = await Promise.all([
        this.caller.call('services_here', {}),
        this.caller.call('sites_here', {}),
        this.caller.call('services_known', {}),
      ]);
      if (mine !== this.reads) return;
      if ('refused' in services || 'refused' in sites) {
        const old = [services, sites].some((r) => 'refused' in r && r.refused.scope === 'tool');
        if (old) this.show({ can: false });
        return;
      }
      const canAdd = services.value.can_add === true;
      const list = 'refused' in known ? {} : known.value;
      this.known = rows(list.services).map(HubConnects.knownOf);
      this.show({
        ...{ can: true, canAdd, picks: this.picks(canAdd) },
        kinds: rows(list.kinds).map((k) => ({ key: textOf(k.key), title: textOf(k.title) })),
        shelf: this.known.filter((s) => s.kind !== null),
        services: rows(services.value.services).flatMap(HubConnects.service),
        sites: rows(sites.value.sites).flatMap(HubConnects.site),
      });
    } catch {
      // 다음에 다시 읽는다
    }
  }

  private async find(q: string): Promise<void> {
    const mine = ++this.finds;
    if (!q) return this.show({ asked: null, found: null, error: null });
    if (!this.now.canAdd) return this.show({ asked: q, found: HubConnects.own(q), error: null });
    this.show({ asked: q, found: null, error: null });
    const reply = await this.ask('service_find', { q });
    if (mine !== this.finds) return;
    if ('error' in reply) this.show({ error: reply.error });
    else this.show({ found: HubConnects.foundOf(reply.value) });
  }

  /** 사이트 더하기 · 빼기. 답이 새 목록이다 */
  private async act(tool: string, args: Row): Promise<void> {
    if (this.now.busy) return;
    this.show({ busy: true, error: null });
    const mine = ++this.reads;
    const round = this.finds;
    const reply = await this.ask(tool, args);
    if ('error' in reply) return this.show({ busy: false, error: reply.error });
    const sites = rows(reply.value.sites).flatMap(HubConnects.site);
    this.show({ busy: false, ...(mine === this.reads ? { sites } : {}) });
    // 더했으면 찾던 것을 닫고 목록으로
    if (tool === 'site_add' && round === this.finds) void this.find('');
  }

  private async ask(tool: string, args: Row): Promise<{ value: Row } | { error: string }> {
    try {
      const reply = await this.caller.call(tool, args);
      return 'refused' in reply ? { error: reply.refused.message || '하지 못했어요' } : reply;
    } catch {
      return { error: '서버에 닿지 않아요. 잠시 뒤 다시 해 주세요' };
    }
  }

  /** 팀원의 앱: 서비스는 찾지 않고 적은 것을 사이트의 주소로 */
  private static own(site: string): ConnectFound {
    return { title: null, official: null, others: [], site, syncedAt: null };
  }

  private static service(this: void, r: Row): ConnectService[] {
    const id = maybe(r.id);
    if (!id) return [];
    const { title, kind, state, tools, held } = r;
    return [
      {
        ...{ id, title: textOf(title), kind: textOf(kind), state: textOf(state) },
        ...{ tools: count(tools), held: count(held) },
      },
    ];
  }

  private static knownOf(this: void, r: Row): KnownService {
    return {
      ...{ title: textOf(r.title), does: textOf(r.does), kind: maybe(r.kind) },
      domains: Array.isArray(r.domains) ? r.domains.map(String) : [],
      added: r.added === true,
    };
  }

  private static site(this: void, r: Row): ConnectSite[] {
    const id = maybe(r.id);
    if (!id) return [];
    return [
      {
        ...{ id, name: textOf(r.name), url: textOf(r.url), site: textOf(r.site) },
        reads: Array.isArray(r.reads) ? r.reads.map(String) : [],
        watchMinutes: typeof r.watchMinutes === 'number' ? r.watchMinutes : null,
      },
    ];
  }

  private static foundOf(v: Row): ConnectFound {
    return {
      title: maybe(v.title),
      official: v.official ? HubConnects.way(v.official as Row) : null,
      others: rows(v.others).map(HubConnects.way),
      site: maybe(v.site),
      syncedAt: maybe(v.syncedAt),
    };
  }

  private static way(this: void, r: Row): ConnectWay {
    return {
      ...{ title: textOf(r.title), does: textOf(r.does), publisher: textOf(r.publisher) },
      ...{ official: r.official === true, login: maybe(r.login), added: r.added === true },
    };
  }
}
