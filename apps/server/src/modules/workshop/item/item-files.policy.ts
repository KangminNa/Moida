import { FileSniff, RuleViolation, TooLarge } from '../../platform';
import type { ItemRow, RoomRow } from '../workshop.tables';

// 작업에 올리는 파일 (docs/작업장.md 12.2 · 12.6): 받는 형식과 크기 한도.
// 형식은 앞부분(FileSniff)이 먼저: 그림(PNG · JPEG · GIF · WebP) · PDF. 앞부분으로 모르면 이름으로 글자(.md · .txt),
// 디자인 작업은 HTML(.html)도 받아 시안(draft)이 된다. 그 밖은 받지 않는다 (회원도 올리므로 좁게 둔다).
// 한도는 아직 설정이 아니라 값이다: 파일 하나 20MB · 작업 하나 2GB · 회원 한 사람 1GB · 디스크 여유 1GB
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 올리기 · 가져오기 · 내려주기가 함께 쓴다
export class ItemFiles {
  static readonly FILE_MAX = 20 * 1024 * 1024;
  /** Penpot 파일의 .penpot 묶음 하나 (그림까지 담아 크다, W2d) */
  static readonly PENPOT_MAX = 200 * 1024 * 1024;
  static readonly ROOM_MAX = 2 * 1024 * 1024 * 1024;
  static readonly MEMBER_MAX = 1024 * 1024 * 1024;
  static readonly NAME_MAX = 120;
  private static readonly DISK_RESERVE = 1024 * 1024 * 1024;
  static readonly HTML = 'text/html';
  private static readonly SNIFFED = new Set([
    FileSniff.PNG,
    FileSniff.JPEG,
    FileSniff.GIF,
    FileSniff.WEBP,
    FileSniff.PDF,
  ]);
  private static readonly BY_NAME: Readonly<Record<string, string>> = {
    md: 'text/markdown',
    markdown: 'text/markdown',
    txt: 'text/plain',
  };
  private static readonly HTML_NAMES = new Set(['html', 'htm']);
  /** 우리 주소에서 바로 보여도 되는 형식 (앞부분으로 알아본 것과 글자) */
  private static readonly INLINE = new Set([...ItemFiles.SNIFFED, 'text/markdown', 'text/plain']);

  /** 파일 이름: 1~120자, 경로 · 제어 문자 없음 */
  static assertName(name: string): void {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자를 막는다
    if (name.length < 1 || name.length > ItemFiles.NAME_MAX || /[/\\\u0000-\u001f]/.test(name))
      throw new RuleViolation('파일 이름은 1~120자, / \\ 없이 써 주세요').because('file_name');
  }

  /** 받는 형식이면 [결과물 종류, mime]. 아니면 422 file_type */
  static kindOf(
    name: string,
    sniffed: string | null,
    roomKind: RoomRow['kind'],
  ): [ItemRow['kind'], string] {
    if (sniffed !== null && ItemFiles.SNIFFED.has(sniffed)) return ['file', sniffed];
    const ext = ItemFiles.extension(name);
    if (sniffed === null && ItemFiles.BY_NAME[ext]) return ['file', ItemFiles.BY_NAME[ext]];
    if (sniffed === null && roomKind === 'design' && ItemFiles.HTML_NAMES.has(ext))
      return ['draft', ItemFiles.HTML];
    throw new RuleViolation(
      roomKind === 'design'
        ? '그림 · PDF · 글자(.md · .txt) · HTML만 올려요'
        : '그림 · PDF · 글자(.md · .txt)만 올려요',
    ).because('file_type');
  }

  /** 가져온 결과물(주인이 고른 것)의 종류: 디자인 작업의 HTML은 시안, 나머지는 파일 */
  static outputKind(name: string, roomKind: RoomRow['kind']): ItemRow['kind'] {
    return roomKind === 'design' && ItemFiles.HTML_NAMES.has(ItemFiles.extension(name))
      ? 'draft'
      : 'file';
  }

  /** 받기 전에: 알린 크기가 파일 한도를 넘으면 413 */
  static assertLength(length: number | null): void {
    if (length !== null && length > ItemFiles.FILE_MAX)
      throw new TooLarge(`파일 하나는 ${ItemFiles.FILE_MAX / 1024 / 1024}MB까지예요`);
  }

  /** 받은 뒤 (잠금 안에서 센 합): 작업 · 회원 · 디스크 한도 */
  static assertRoom(
    roomBytes: number,
    memberBytes: number | null,
    size: number,
    free: number,
  ): void {
    if (roomBytes + size > ItemFiles.ROOM_MAX) throw new TooLarge('작업 하나는 2GB까지 올려요');
    if (memberBytes !== null && memberBytes + size > ItemFiles.MEMBER_MAX)
      throw new TooLarge('한 사람이 1GB까지 올려요');
    if (free - size < ItemFiles.DISK_RESERVE) throw new TooLarge('서버 디스크가 모자라요');
  }

  /** 우리 주소에서 바로 보여도 되는가. HTML 시안은 격리해서 여는 따로의 길 (ItemFile) */
  static canInline(mime: string): boolean {
    return ItemFiles.INLINE.has(mime);
  }

  private static extension(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  }
}
