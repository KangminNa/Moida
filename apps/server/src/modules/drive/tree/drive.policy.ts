import { FileSniff, NotFound, RuleViolation } from '../../platform';

// 파일 D1의 규칙 한 곳 (2026-12-11): 이름, 폴더 깊이, 파일 형식 · 미리 보기, 한도.
// 형식은 파일 앞부분(FileSniff)을 먼저 믿고, 표시가 없는 글자 파일 · 문서만 이름으로 정한다.
// 이름으로 정한 형식은 미리 보기를 열지 않는다 (늘 내려받기): 그림 이름을 붙인 HTML이 우리 주소에서 열리지 않게.
// 한도: 파일 하나 100MB(결과물과 같다), 공간의 모든 버전 합은 MOIDA_DRIVE_MAX_GB, 디스크 여유는 결과물과 같은 MOIDA_DISK_RESERVE_GB
export class DrivePolicy {
  static readonly NAME_MAX = 120;
  static readonly DEPTH_MAX = 8;
  /** 문서 본문(md)의 한도: JSON 본문 한도(512KB) 안에 들어가게 (파일 D2) */
  static readonly DOC_MAX = 480 * 1024;
  /** 문서의 형식 */
  static readonly DOC_MIME = 'text/markdown';
  static readonly FILE_MAX = 100 * 1024 * 1024;
  static readonly OCTET = 'application/octet-stream';
  private static readonly GB = 1024 * 1024 * 1024;
  private static readonly DEFAULT_MAX_GB = 40;
  private static readonly DEFAULT_RESERVE_GB = 20;
  /** 앞부분으로 알아본 형식 중 미리 보기(inline)를 열어도 되는 것 */
  private static readonly INLINE = new Set([
    FileSniff.PNG,
    FileSniff.JPEG,
    FileSniff.GIF,
    FileSniff.WEBP,
    FileSniff.PDF,
    FileSniff.MP4,
    FileSniff.WEBM,
  ]);
  /** 확장자 → 형식. 앞부분에 표시가 없거나 zip인 것만 (그림 · PDF · 영상은 앞부분으로만) */
  private static readonly BY_EXTENSION: Readonly<Record<string, string>> = {
    md: 'text/markdown',
    txt: 'text/plain',
    csv: 'text/csv',
    tsv: 'text/tab-separated-values',
    json: 'application/json',
    html: 'text/html',
    htm: 'text/html',
    svg: 'image/svg+xml',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    hwp: 'application/x-hwp',
    hwpx: 'application/hwp+zip',
    zip: 'application/zip',
  };

  constructor(
    /** 공간의 모든 파일 버전을 더한 한도 (휴지통 포함: 영구 삭제가 없다) */
    readonly maxBytes: number,
    /** 디스크에 늘 남길 바이트 */
    readonly reserveBytes: number,
  ) {}

  static fromEnv(env: Readonly<Record<string, string | undefined>> = process.env): DrivePolicy {
    const gb = (value: string | undefined, fallback: number) => {
      const parsed = value === undefined || value.trim() === '' ? fallback : Number(value);
      if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`GB 값이 틀려요: ${value}`);
      return Math.floor(parsed * DrivePolicy.GB);
    };
    return new DrivePolicy(
      gb(env.MOIDA_DRIVE_MAX_GB, DrivePolicy.DEFAULT_MAX_GB),
      gb(env.MOIDA_DISK_RESERVE_GB, DrivePolicy.DEFAULT_RESERVE_GB),
    );
  }

  /** 폴더 · 파일 이름: 1~120자, 앞뒤 빈칸 · / \ · 제어 문자 없이, . 과 .. 은 안 된다 */
  static nameOf(value: string): string {
    const name = value.normalize('NFC');
    if (
      name.length === 0 ||
      name.length > DrivePolicy.NAME_MAX ||
      name !== name.trim() ||
      name === '.' ||
      name === '..' ||
      /[/\\]/.test(name) ||
      // biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자를 거르는 것이 이 검사의 일이다
      /[\u0000-\u001f\u007f]/.test(name)
    )
      throw new RuleViolation(
        `이름은 ${DrivePolicy.NAME_MAX}자까지, 앞뒤 빈칸 · / \\ · 제어 문자 없이 써요`,
      ).because('bad_name');
    return name;
  }

  /** 폴더 깊이: 맨 위 폴더가 1 */
  static assertDepth(depth: number): void {
    if (depth > DrivePolicy.DEPTH_MAX)
      throw new RuleViolation(`폴더는 ${DrivePolicy.DEPTH_MAX}단계까지예요`).because('too_deep');
  }

  /**
   * 맨 위부터 그 폴더까지의 줄(DriveFolderRepository.chain)이 모두 살아 있으면 그 id들, 아니면 404:
   * 휴지통에 간 폴더 안은 없는 것처럼 다룬다 (그 안에 만들기 · 옮기기 · 보기 막음)
   */
  static aliveIds(chain: readonly { id: string; deleted_at: Date | null }[]): string[] {
    if (chain.length === 0 || chain.some((f) => f.deleted_at !== null))
      throw new NotFound('폴더를 찾을 수 없어요');
    return chain.map((f) => f.id);
  }

  /** 저장할 형식. zip은 이름이 더 자세하다 (docx · xlsx · pptx) */
  static mimeOf(name: string, sniffed: string | null): string {
    if (sniffed !== null && sniffed !== FileSniff.ZIP) return sniffed;
    return DrivePolicy.BY_EXTENSION[DrivePolicy.extension(name)] ?? sniffed ?? DrivePolicy.OCTET;
  }

  /** 문서를 내려받을 이름: 끝이 .md가 아니면 붙인다 */
  static docFileName(name: string): string {
    return /\.md$/i.test(name) ? name : `${name}.md`;
  }

  /** 미리 보기(inline)를 열어도 되는 형식인가 */
  /** AI가 글로 읽을 수 있는 형식인가 (D4 drive_read): text/* · JSON. 나머지는 정보만 */
  static isText(mime: string): boolean {
    return mime.startsWith('text/') || mime === 'application/json';
  }

  static canInline(mime: string): boolean {
    return DrivePolicy.INLINE.has(mime);
  }

  /** 공간 전체 · 디스크: 지금 쓰는 바이트와 디스크 여유에 이 파일을 더해도 되는가 */
  assertRoom(usedBytes: number, freeBytes: number, size: number): void {
    if (usedBytes + size > this.maxBytes)
      throw new RuleViolation(
        `파일 저장 공간(${DrivePolicy.gbText(this.maxBytes)})이 찼어요`,
      ).because('drive_full');
    if (freeBytes - size < this.reserveBytes)
      throw new RuleViolation(
        `서버 디스크 여유가 ${DrivePolicy.gbText(this.reserveBytes)}보다 적어져 받지 않아요`,
      ).because('disk_full');
  }

  private static extension(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot < 1 ? '' : name.slice(dot + 1).toLowerCase();
  }

  private static gbText(bytes: number): string {
    return `${Math.round((bytes / DrivePolicy.GB) * 10) / 10}GB`;
  }
}
