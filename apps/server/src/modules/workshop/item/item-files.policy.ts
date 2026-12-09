import { FileSniff, RuleViolation, TooLarge } from '../../platform';
import type { ItemRow, RoomRow } from '../workshop.tables';

// 작업에 올리는 파일 (docs/작업장.md 12.2 · 12.6): 받는 형식과 크기 한도.
// 형식은 앞부분(FileSniff)이 먼저: 그림(PNG · JPEG · GIF · WebP) · PDF. 앞부분으로 모르면 이름으로 글자(.md · .txt),
// 디자인 작업은 HTML(.html)도 받아 시안(draft)이 된다. 그 밖은 받지 않는다 (회원도 올리므로 좁게 둔다).
// 영상 작업(2026-12-09, 작업장.md 21장)은 앞부분으로 알아본 영상(mp4 · webm)도 받아 결과물 종류 video가 된다.
// 한도는 아직 설정이 아니라 값이다: 파일 하나 20MB(영상 작업은 100MB) · 작업 하나 2GB · 디스크 여유 1GB
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 올리기 · 가져오기 · 내려주기가 함께 쓴다
export class ItemFiles {
  static readonly FILE_MAX = 20 * 1024 * 1024;
  /** 영상 작업의 파일 하나 (task 결과물 한도와 같다) */
  static readonly VIDEO_MAX = 100 * 1024 * 1024;
  /** Penpot 파일의 .penpot 묶음 하나 (그림까지 담아 크다, W2d) */
  static readonly PENPOT_MAX = 200 * 1024 * 1024;
  static readonly ROOM_MAX = 2 * 1024 * 1024 * 1024;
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
  private static readonly VIDEOS = new Set([FileSniff.MP4, FileSniff.WEBM]);
  private static readonly BY_NAME: Readonly<Record<string, string>> = {
    md: 'text/markdown',
    markdown: 'text/markdown',
    txt: 'text/plain',
  };
  private static readonly HTML_NAMES = new Set(['html', 'htm']);
  /** 우리 주소에서 바로 보여도 되는 형식 (앞부분으로 알아본 것과 글자) */
  private static readonly INLINE = new Set([
    ...ItemFiles.SNIFFED,
    ...ItemFiles.VIDEOS,
    'text/markdown',
    'text/plain',
  ]);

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
    if (sniffed !== null && roomKind === 'video' && ItemFiles.VIDEOS.has(sniffed))
      return ['video', sniffed];
    const ext = ItemFiles.extension(name);
    if (sniffed === null && ItemFiles.BY_NAME[ext]) return ['file', ItemFiles.BY_NAME[ext]];
    if (sniffed === null && roomKind === 'design' && ItemFiles.HTML_NAMES.has(ext))
      return ['draft', ItemFiles.HTML];
    throw new RuleViolation(
      ItemFiles.ACCEPTS[roomKind] ?? '그림 · PDF · 글자(.md · .txt)만 올려요',
    ).because('file_type');
  }

  private static readonly ACCEPTS: Partial<Record<RoomRow['kind'], string>> = {
    design: '그림 · PDF · 글자(.md · .txt) · HTML만 올려요',
    video: '영상(mp4 · webm) · 그림 · PDF · 글자(.md · .txt)만 올려요',
  };

  /**
   * 가져온 결과물(주인이 고른 것 · 에이전트의 일이 낸 것)의 종류: 디자인 작업의 HTML은 시안,
   * 영상 작업의 영상(task가 앞부분으로 알아본 형식)은 영상, 나머지는 파일
   */
  static outputKind(name: string, mime: string, roomKind: RoomRow['kind']): ItemRow['kind'] {
    if (roomKind === 'design' && ItemFiles.HTML_NAMES.has(ItemFiles.extension(name)))
      return 'draft';
    if (roomKind === 'video' && ItemFiles.VIDEOS.has(mime)) return 'video';
    return 'file';
  }

  /** 그 작업의 파일 하나 한도 */
  static fileMax(roomKind: RoomRow['kind']): number {
    return roomKind === 'video' ? ItemFiles.VIDEO_MAX : ItemFiles.FILE_MAX;
  }

  /** 받기 전에: 알린 크기가 파일 한도를 넘으면 413 */
  static assertLength(length: number | null, roomKind: RoomRow['kind']): void {
    const max = ItemFiles.fileMax(roomKind);
    if (length !== null && length > max)
      throw new TooLarge(`파일 하나는 ${max / 1024 / 1024}MB까지예요`);
  }

  /** 받은 뒤 (잠금 안에서 센 합): 작업 · 디스크 한도 */
  static assertRoom(roomBytes: number, size: number, free: number): void {
    if (roomBytes + size > ItemFiles.ROOM_MAX) throw new TooLarge('작업 하나는 2GB까지 올려요');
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
