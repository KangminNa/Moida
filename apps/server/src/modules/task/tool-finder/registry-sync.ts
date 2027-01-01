import { TableEntity } from '../../platform';
import type { ToolCatalogSyncNew, ToolCatalogSyncRow } from '../task.tables';

// 레지스트리의 사본을 어디까지 받았나 (task.tool_catalog_syncs의 한 줄, docs/MCP.md 13장).
// 하루에 한 번 바뀐 것만, 30일에 한 번은 전부 받는다 (레지스트리가 자료를 비울 수 있다고 알린다).
// 한 쪽을 받을 때마다 적어 서버가 다시 떠도 이어 받는다. 끝까지 받은 뒤에만 다음 차례의 시작을 옮긴다
export class RegistrySync extends TableEntity<ToolCatalogSyncRow, ToolCatalogSyncNew> {
  static readonly ID = 'registry';
  /** 서버가 처음 뜬 뒤 받기까지: 켜자마자 몰리지 않게 */
  static readonly FIRST_MS = 10 * 60_000;
  static readonly EVERY_MS = 24 * 60 * 60_000;
  static readonly RETRY_MS = 60 * 60_000;
  private static readonly FULL_MS = 30 * RegistrySync.EVERY_MS;
  /** 바뀐 것을 물을 때 앞 차례와 겹치는 만큼 */
  private static readonly OVERLAP_MS = 60 * 60_000;

  static first(now: Date): RegistrySync {
    const next = new Date(now.getTime() + RegistrySync.FIRST_MS);
    return new RegistrySync({ id: RegistrySync.ID, next_at: next }, true);
  }

  static restore(row: ToolCatalogSyncRow): RegistrySync {
    return new RegistrySync(row);
  }

  get nextAt(): Date {
    return this.row.next_at;
  }

  get cursor(): string | null {
    return this.row.cursor ?? null;
  }

  get since(): Date | null {
    return this.row.since ?? null;
  }

  /** 받는 중인 차례의 시작 */
  get startedAt(): Date | null {
    return this.row.started_at ?? null;
  }

  /** 새 차례를 연다. 받던 차례가 하루를 넘겼으면 쪽 번호를 버리고 처음부터 */
  begin(now: Date): void {
    const { started_at: started, synced_at: synced, full_at: full } = this.row;
    if (started && now.getTime() - started.getTime() < RegistrySync.EVERY_MS) return;
    const changed = synced && full && now.getTime() - full.getTime() < RegistrySync.FULL_MS;
    this.put('started_at', now);
    this.put('since', changed ? new Date(synced.getTime() - RegistrySync.OVERLAP_MS) : null);
    this.put('cursor', null);
    this.put('next_at', now);
  }

  /** 한 쪽을 받았다. 다음 쪽이 없으면 이 차례를 마친다. 전부 받은 차례였으면 true */
  turn(next: string | null): boolean {
    this.put('error', null);
    const started = this.startedAt;
    if (next !== null || started === null) {
      this.put('cursor', next);
      return false;
    }
    const full = this.since === null;
    this.put('synced_at', started);
    if (full) this.put('full_at', started);
    this.put('next_at', new Date(started.getTime() + RegistrySync.EVERY_MS));
    this.put('started_at', null);
    this.put('since', null);
    this.put('cursor', null);
    return full;
  }

  /** 받지 못했다: 앞의 사본을 그대로 쓰고 한 시간 뒤에 이어 받는다 */
  fail(why: string, now: Date): void {
    this.put('error', why.slice(0, 300));
    this.put('next_at', new Date(now.getTime() + RegistrySync.RETRY_MS));
  }
}
