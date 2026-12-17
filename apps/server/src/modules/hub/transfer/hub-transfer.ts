import {
  BaseEntity,
  type Blob,
  Conflict,
  NotFound,
  RuleViolation,
  TableEntity,
  TooLarge,
} from '../../platform';
import type { TransferNew, TransferRow } from '../hub.tables';

// 허브와 서버 사이에 옮긴 파일 하나 (hub.transfers, H3b 2026-12-17, docs/허브.md 8i장).
// 내용은 웹소켓이 아니라 HTTP로 흘려 받아 platform.blobs에 두고, 이 줄은 누가 · 어느 쪽으로 · 언제까지 쓰는지만 든다.
//   up: 스크립트의 files.send 단계가 올린 것 (그 스크립트가 도는 동안만 올릴 수 있다)
//   down: Moda가 hub_file_offer로 파일 메뉴의 파일을 고른 것 (그 허브만 받는다)
// 7일이 지나면 쓰지 못한다. 줄은 남고, 파일 메뉴에 남기지 않은 내용은 청소가 지운다
export class HubTransfer extends TableEntity<TransferRow, TransferNew> {
  /** 파일 하나의 한도 */
  static readonly MAX_BYTES = 100 * 1024 * 1024;
  static readonly DAYS = 7;
  private static readonly NAME_MAX = 255;

  static up(
    spaceId: string,
    hubId: string,
    scriptId: string,
    name: string,
    blob: Blob,
    now: Date,
  ): HubTransfer {
    return HubTransfer.open(spaceId, hubId, 'up', name, blob, now, {
      script_id: scriptId,
      request_id: null,
    });
  }

  static down(
    spaceId: string,
    hubId: string,
    requestId: string,
    name: string,
    blob: Blob,
    now: Date,
  ): HubTransfer {
    return HubTransfer.open(spaceId, hubId, 'down', name, blob, now, {
      script_id: null,
      request_id: requestId,
    });
  }

  private static open(
    spaceId: string,
    hubId: string,
    direction: 'up' | 'down',
    name: string,
    blob: Blob,
    now: Date,
    link: Pick<TransferNew, 'script_id' | 'request_id'>,
  ): HubTransfer {
    if (blob.size === 0) throw new RuleViolation('빈 파일이에요').because('empty_file');
    HubTransfer.assertSize(blob.size);
    return new HubTransfer(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        direction,
        name: HubTransfer.nameOf(name),
        mime: blob.mime.slice(0, 120),
        size_bytes: blob.size,
        blob_hash: blob.hash,
        created_at: now,
        expires_at: new Date(now.getTime() + HubTransfer.DAYS * 86_400_000),
        ...link,
      },
      true,
    );
  }

  static restore(row: TransferRow): HubTransfer {
    return new HubTransfer(row);
  }

  /** 100MB까지 (받기 전 Content-Length와 고른 파일 모두) */
  static assertSize(size: number): void {
    if (size > HubTransfer.MAX_BYTES)
      throw new TooLarge(`파일 하나는 ${HubTransfer.MAX_BYTES / 1024 / 1024}MB까지예요`);
  }

  /** 파일 이름: 경로를 떼고 끝 이름만, 제어 문자 없이 1~255자 */
  static nameOf(raw: string): string {
    const base = raw.replace(/\\/g, '/').split('/').pop() ?? '';
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 이름에서 제어 문자를 뺀다
    const name = base
      .normalize('NFC')
      .replace(/\p{Cc}/gu, '')
      .trim();
    if (name === '' || name === '.' || name === '..' || name.length > HubTransfer.NAME_MAX)
      throw new RuleViolation(`파일 이름은 1~${HubTransfer.NAME_MAX}자여야 해요`);
    return name;
  }

  /** 아직 쓸 수 있는가. 지났으면 404 expired */
  assertLive(now: Date): void {
    if (this.row.expires_at.getTime() <= now.getTime())
      throw new NotFound('7일이 지난 파일이에요. 다시 옮겨 주세요').because('expired');
  }

  /** 같은 요청 id로 다시 고른 것: 같은 파일이어야 한다 (다르면 409) */
  assertResent(hash: string): void {
    if (this.row.blob_hash !== hash)
      throw new Conflict('같은 request_id로 다른 파일을 골랐어요').because('request_reused');
  }

  /** 파일 메뉴에 남길 수 있는가: 허브가 올린(up) 것만 */
  assertUp(): void {
    if (this.row.direction !== 'up')
      throw new RuleViolation('허브가 올린 파일만 남길 수 있어요').because('not_up');
  }

  /** 파일 메뉴에 남길 이름 (주지 않으면 올린 이름) 과 내용 */
  keepAs(name: string | null): { name: string; hash: string } {
    return { name: name ?? this.row.name, hash: this.row.blob_hash };
  }

  get hubId(): string {
    return this.row.hub_id;
  }
}
