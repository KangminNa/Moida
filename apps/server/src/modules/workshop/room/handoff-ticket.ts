import { Forbidden, type SecretBox } from '../../platform';

// 넘겨받은 파일 받기 표 (K3b-1, docs/작업장.md 18.5). task의 재료 내려받기 표(DownloadTicket)를 거울처럼 따른다:
// 작업 토큰은 REST에서 통하지 않고(ActorGuard) 파일 본문은 MCP의 JSON으로 보내지 않는다.
// 서버 키로 봉인하고(용도 고정, 10분), 받는 작업 · 버전 · 파일 하나에 묶인다
export class HandoffTicket {
  static readonly HEADER = 'x-moida-download-room';
  static readonly PATH = '/api/room-versions/download';
  private static readonly PURPOSE = 'room-download';
  private static readonly TTL_SECONDS = 600;

  constructor(
    readonly spaceId: string,
    readonly roomId: string,
    readonly versionId: string,
    readonly part: string,
  ) {}

  seal(box: SecretBox, now: Date): string {
    return box.pack(
      HandoffTicket.PURPOSE,
      JSON.stringify([this.spaceId, this.roomId, this.versionId, this.part]),
      HandoffTicket.TTL_SECONDS,
      now,
    );
  }

  static expiresAt(now: Date): Date {
    return new Date(now.getTime() + HandoffTicket.TTL_SECONDS * 1000);
  }

  /** 표를 연다. 없거나 · 틀리거나 · 끝났거나 · 다른 용도면 403 */
  static open(box: SecretBox, token: string | null, now: Date): HandoffTicket {
    const value = box.unpack(HandoffTicket.PURPOSE, token, now);
    if (value === null)
      throw new Forbidden(
        'download_ticket',
        '받기 표가 맞지 않거나 끝났어요. 표를 다시 받아 주세요',
      );
    const [spaceId, roomId, versionId, part] = JSON.parse(value) as [
      string,
      string,
      string,
      string,
    ];
    return new HandoffTicket(spaceId, roomId, versionId, part);
  }
}
