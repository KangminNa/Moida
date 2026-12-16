import type { Readable } from 'node:stream';
import { RuleViolation } from '../base/errors';
import { ZipLimits, ZipReader } from '../base/zip-reader';
import type { ZipPart } from '../base/zip-stream';

/** 열 때 읽는 큰 파일 (작업장의 결과물 파일 · 카드뉴스 장). 내보내기에서만 생긴다 */
interface LazyBody {
  readonly size: number;
  open(): Promise<Readable>;
}

// 보관 형식(docs/보관형식.md)의 파일 하나. 경로와 내용만 가진다 (경계를 넘는 데이터).
// 각 모듈이 자기 데이터를 이 파일들로 만들고, 백업 zip이 이 파일들을 그대로 담는다.
// 큰 파일(작업장 W5)은 열 때 읽는다(stream): zip으로 흘려 보내고 메모리에 올리지 않는다. 그 파일의 body는 읽을 수 없다
export class ArchiveFile {
  /**
   * 맨 위 파일은 moida.json, 옛 백업(2026-11-28 이름 cairn → moida 전)은 cairn.json (복원이 읽는다).
   * blog · community · assets는 앱 · 커뮤니티를 지우기 전(2026-12-05 S9)의, search는 뉴스레터를 지우기 전(2026-12-06)의,
   * workshop은 작업장을 지우기 전(2026-12-16)의 백업을 읽을 때만 나온다 (복원은 그 몫을 건너뛴다). drive는 파일 D1(2026-12-11)부터, session은 S1f(2026-12-16)부터
   */
  private static readonly PATH =
    /^((moida|cairn)\.json|(blog|vault|community|assets|search|workshop|drive|session)\/[^\0]+)$/;
  /** 따옴표 없이 쓸 수 있는 YAML 글자: 글자로 시작하고 기호가 뜻을 갖지 않는 것 */
  private static readonly PLAIN = /^\p{L}[\p{L}\p{N} _./-]*(?<![ ])$/u;
  private static readonly RESERVED = /^(?:null|true|false|yes|no|on|off|y|n)$/i;
  /** 쌓인 내용을 담는 경로. 나머지(moida.json, 빈 카테고리 목록, 빈 선 목록)만 있으면 빈 Moida이다 */
  private static readonly CONTENT =
    /^(?:vault\/wikis|vault\/sessions|blog\/posts|blog\/pages|community\/apps|assets|search|workshop|drive|session)\//;
  /** 모르는 앞부분 키를 보관하는 meta 칸 */
  private static readonly META_KEY = 'frontmatter';

  private constructor(
    readonly path: string,
    private readonly content: Buffer | LazyBody,
  ) {
    if (!ArchiveFile.PATH.test(path) || path.includes('..')) {
      throw new RuleViolation(`보관 형식 밖의 경로예요: ${path}`);
    }
  }

  static text(path: string, content: string): ArchiveFile {
    return new ArchiveFile(path, Buffer.from(content, 'utf8'));
  }

  static bytes(path: string, body: Buffer): ArchiveFile {
    return new ArchiveFile(path, body);
  }

  /** 열 때 읽는 파일 (size는 미리 아는 크기, 다르면 zip이 멈춘다) */
  static stream(path: string, size: number, open: () => Promise<Readable>): ArchiveFile {
    return new ArchiveFile(path, { size, open });
  }

  /** 내용. 열 때 읽는 파일은 읽을 수 없다 (zip으로만 나간다) */
  get body(): Buffer {
    if (!Buffer.isBuffer(this.content)) throw new Error(`흘려 읽는 보관 파일이에요: ${this.path}`);
    return this.content;
  }

  /** 흘려 쓰는 zip에 넣을 모양 */
  zipPart(): ZipPart {
    return { path: this.path, content: this.content };
  }

  /** zip을 풀어 보관 파일로. 형식 밖의 경로와 위험한 이름, 한도를 넘는 묶음은 거절한다 */
  static unzip(zip: Buffer, limits: ZipLimits = ZipLimits.DEFAULT): readonly ArchiveFile[] {
    return [...ZipReader.read(zip, limits)].map(([path, body]) => new ArchiveFile(path, body));
  }

  /**
   * 앞부분(frontmatter)과 본문으로 된 md. 앞부분은 옵시디언 속성과 맞게 평평한 키만 쓴다.
   * kept: 복원 때 보관한 모르는 키 (적힌 글자 그대로 맨 뒤에 돌려준다)
   */
  static markdown(
    path: string,
    head: Readonly<Record<string, unknown>>,
    body: string,
    kept: Readonly<Record<string, string>> = {},
  ): ArchiveFile {
    const lines = [
      ...Object.entries(head).map(([key, value]) => `${key}: ${ArchiveFile.yaml(value)}`),
      ...Object.entries(kept).map(([key, raw]) => `${key}:${raw}`),
    ];
    return ArchiveFile.text(path, `---\n${lines.join('\n')}\n---\n\n${body}`);
  }

  /** 행의 meta에 보관할 값. 모르는 키가 없으면 빈 값. jsonb는 객체의 키 순서를 바꾸므로 [키, 글자] 쌍의 목록으로 둔다 */
  static metaOf(kept: Readonly<Record<string, string>>): Record<string, unknown> {
    const pairs = Object.entries(kept);
    return pairs.length === 0 ? {} : { [ArchiveFile.META_KEY]: pairs };
  }

  /** 행의 meta에서 꺼낸 모르는 키들 */
  static keptIn(meta: unknown): Readonly<Record<string, string>> {
    const pairs = (meta as Record<string, unknown> | null)?.[ArchiveFile.META_KEY];
    return Object.fromEntries((pairs ?? []) as [string, string][]);
  }

  /** 쌓인 내용이 든 경로인가 (세션·wiki·글·페이지·사진) */
  static holdsContent(path: string): boolean {
    return ArchiveFile.CONTENT.test(path);
  }

  /** 항목 목록을 담은 yml (예: vault/categories.yml). 값은 평평하다 */
  static yamlList(path: string, items: readonly Readonly<Record<string, unknown>>[]): ArchiveFile {
    if (items.length === 0) return ArchiveFile.text(path, '[]\n');
    const blocks = items.map((item) =>
      Object.entries(item)
        .map(([key, value], i) => `${i === 0 ? '- ' : '  '}${key}: ${ArchiveFile.yaml(value)}`)
        .join('\n'),
    );
    return ArchiveFile.text(path, `${blocks.join('\n')}\n`);
  }

  /** 값 하나를 YAML로. 문자열 따옴표는 JSON과 같다 (YAML은 JSON 문자열을 그대로 읽는다) */
  private static yaml(value: unknown): string {
    if (value === null || value === undefined) return 'null';
    if (value instanceof Date) return JSON.stringify(value.toISOString());
    if (Array.isArray(value)) return `[${value.map((v) => ArchiveFile.yaml(v)).join(', ')}]`;
    if (typeof value !== 'string') return JSON.stringify(value);
    const plain = ArchiveFile.PLAIN.test(value) && !ArchiveFile.RESERVED.test(value);
    return plain ? value : JSON.stringify(value);
  }

  asText(): string {
    return this.body.toString('utf8');
  }
}
