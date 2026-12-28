import { join } from 'node:path';
import type { Json } from './json';
import type { PromptPack, PromptValues } from './prompt-pack';

/**
 * 이 일에서 받은 대화의 사진 (대화에 사진 넣기 ②-b, JobPhotos가 받는다). 사진 하나의 지시문 자리를 정한다:
 * 받았으면 파일 경로(AI가 읽는다) 또는 붙인 순서(지시에 붙인다), 받지 못했으면 받지 못한 사진
 */
export class RefPhotos {
  constructor(
    /** true: 지시에 붙인다 (codex exec --image), false: 받은 파일을 AI가 읽는다 (Claude Read) */
    private readonly attach: boolean,
    private readonly workDir: string,
    /** 받은 사진: 결과물 id → 작업 폴더 안의 경로 (받은 순서 = 붙이는 순서) */
    private readonly files: ReadonlyMap<string, string>,
    /** 글 파일마다의 지시문 자리 (JobTexts) */
    private readonly texts: ReadonlyMap<string, PromptValues> = new Map(),
  ) {}

  /** 지시문 틀 ref의 글 파일 자리 */
  text(id: string): PromptValues {
    return this.texts.get(id) ?? { textMissed: true };
  }

  /** 지시문 틀 ref의 사진 자리 */
  fields(id: string): PromptValues {
    const file = this.files.get(id);
    if (file === undefined) return { photoMissed: true };
    if (!this.attach) return { photoPath: join(this.workDir, file) };
    return { photoNumber: [...this.files.keys()].indexOf(id) + 1 };
  }

  /** 지시에 붙일 파일 (작업 폴더 안의 경로: 쉼표 없는 이름이라 --image 값으로 나뉘지 않는다) */
  get attached(): readonly string[] {
    return this.attach ? [...this.files.values()] : [];
  }
}

/** 참조 한 줄 (서버가 확인해 payload.refs에 적은 것) */
class JobRef {
  /** 글로 읽는 파일 (웹의 chat-paste.ts와 같다) */
  private static readonly TEXT = /\.(md|markdown|txt|csv|tsv|json|ya?ml|log|html?|xml|srt)$/i;
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  constructor(
    readonly kind: string,
    readonly id: string | null,
    readonly title: string,
    readonly hidden: boolean,
    readonly url: string | null,
    /** 서버가 사진(앞부분으로 알아본 PNG · JPEG · GIF · WebP)으로 본 결과물 */
    readonly image: boolean,
    /** kind screen만: 관리자가 끌어 가리킨 영역의 글 (화면 비율, 콘솔 U4b). 없으면 null */
    readonly area: string | null = null,
    /** kind session만: 사람이 고른 회차 (없으면 세션 전체, C4a) */
    readonly n: number | null = null,
  ) {}

  /** 가리킨 영역 → "왼쪽 10% · 위 25% · 폭 50% · 높이 12%". 모양이 틀리면 null (좌표만 온다, 그림은 없다) */
  private static areaOf(raw: Json): string | null {
    if (!raw.field('area')) return null;
    const area = raw.child('area');
    const parts = (['x', 'y', 'w', 'h'] as const).map((k) => area.optionalNumber(k));
    if (parts.some((n) => n === null || n < 0 || n > 1)) return null;
    const [x, y, w, h] = parts.map((n) => Math.round((n ?? 0) * 100));
    return `왼쪽 ${x}% · 위 ${y}% · 폭 ${w}% · 높이 ${h}%`;
  }

  static from(raw: Json): JobRef | null {
    const id = raw.optionalText('id');
    const url = raw.optionalText('url');
    if (id !== null && !JobRef.UUID.test(id)) return null;
    if (url !== null && !/^https?:\/\//i.test(url)) return null;
    if (id === null && url === null) return null;
    const kind = raw.text('kind');
    return new JobRef(
      kind,
      id,
      raw.text('title').slice(0, 200),
      raw.flag('private'),
      url,
      kind === 'output' && id !== null && raw.flag('image'),
      kind === 'screen' ? JobRef.areaOf(raw) : null,
      kind === 'session' ? JobRef.turnOf(raw) : null,
    );
  }

  /** 세션 참조의 회차 (1 이상의 정수). 없거나 틀리면 null */
  private static turnOf(raw: Json): number | null {
    const n = raw.optionalNumber('n');
    return n !== null && Number.isInteger(n) && n > 0 ? n : null;
  }

  /** 받아서 읽는 글 파일인가 */
  get text(): boolean {
    return (
      this.kind === 'output' && this.id !== null && !this.image && JobRef.TEXT.test(this.title)
    );
  }

  /** session_plan의 pins 한 칸: "<id>" 또는 "<id>#<회차>" */
  get pin(): string | null {
    if (this.kind !== 'session' || this.id === null) return null;
    return this.n === null ? this.id : `${this.id}#${this.n}`;
  }

  /**
   * 지시문의 한 줄 (틀 ref). 어떤 도구로 읽는지는 종류로 고른다.
   * photos: 사진을 받은 일이면 그 사진 자리 (칸의 일 · 사진이 없는 일은 null: 결과물 줄 그대로)
   */
  line(prompts: PromptPack, photos: RefPhotos | null): string {
    const kind = this.kind;
    const file =
      photos === null || !(this.image || this.text)
        ? null
        : this.image
          ? photos.fields(this.id ?? '')
          : photos.text(this.id ?? '');
    return prompts.fill('ref', {
      title: this.title || (this.url ?? this.id ?? ''),
      private: this.hidden,
      id: this.id ?? '',
      url: this.url ?? '',
      handoff: kind === 'output' && file === null,
      // 이 화면 (B3, 2026-12-05): 관리자가 보던 서버 브라우저의 탭. 브라우저 담당에게 넘기면 그 탭에서 이어 한다
      screen: kind === 'screen' && this.url !== null,
      area: this.area ?? '',
      // 주소는 read_url로만 읽는다. 옛 대화의 "서버 브라우저로 열 주소"(browser: true)는 둘러보기와 함께 없앴다 (2026-12-06 B4)
      read: kind !== 'screen' && this.url !== null,
      // 사람이 @로 넣은 세션 (C4a): 묶음 맨 위에 실리고, 더 보려면 session_read로
      session: kind === 'session' && this.id !== null,
      turn: this.n === null ? '' : String(this.n),
      ...file,
    });
  }
}

// 관리자가 대화에 넣은 참조 (2026-11-15 B, payload.refs): 결과물 · 스크랩 · 페이지 · 주소 · 화면.
// 디자인 파일(Penpot) 참조는 2026-12-16에 작업장과 함께 지웠다.
// 위키 참조는 vault와 함께 없앴다 (2026-12-09). 세션 참조는 C4a(2026-12-21)에 session 모듈의 세션으로 다시 생겼다. 주소는 AI가 read_url로 읽는다.
// 글 파일은 받아서 읽게 하고 (JobTexts, 2026-12-28), 그 밖의 결과물 파일은 이름만 보인다 (사진은 아래)
// (비공개 참조는 위임으로 셸 있는 담당에게 넘기지 못한다: 서버의 TaskRefs.handOn).
// 사진(image)은 칸 밖의 일이 work/photos/에 받아 AI CLI가 직접 본다 (JobPhotos, 대화에 사진 넣기 ②-b).
// 모양이 틀린 줄은 버린다 (서버의 값이지만 지시문에 그대로 싣기 전에 한 번 더 거른다)
export class JobRefs {
  private static readonly MAX = 10;
  /** 한 번에 받는 사진 (서버의 TaskRefs.PHOTOS_MAX와 같다) */
  private static readonly PHOTOS_MAX = 4;
  static readonly NONE = new JobRefs([]);

  private constructor(
    private readonly refs: readonly JobRef[],
    private readonly received: RefPhotos | null = null,
  ) {}

  static from(payload: Json): JobRefs {
    const refs = payload
      .list('refs')
      .map((r) => JobRef.from(r))
      .filter((r): r is JobRef => r !== null);
    return refs.length === 0 ? JobRefs.NONE : new JobRefs(refs.slice(0, JobRefs.MAX));
  }

  get empty(): boolean {
    return this.refs.length === 0;
  }

  /** 사람이 넣은 세션: session_plan의 pins (3개까지, 서버의 TaskRefs.SESSIONS_MAX와 같다) */
  get pins(): string[] {
    return this.refs.flatMap((r) => (r.pin ? [r.pin] : [])).slice(0, 3);
  }

  /** 받아 둘 결과물 (id) */
  get outputs(): string[] {
    return this.refs.flatMap((r) => (r.kind === 'output' && r.id ? [r.id] : []));
  }

  /** 사진인 결과물: id → 이름 (넣은 순서, 4장까지) */
  get photos(): ReadonlyMap<string, string> {
    const photos = this.refs.flatMap((r) => (r.image && r.id ? [[r.id, r.title] as const] : []));
    return new Map(photos.slice(0, JobRefs.PHOTOS_MAX));
  }

  /** 글 파일인 결과물: id → 이름 */
  get texts(): ReadonlyMap<string, string> {
    return new Map(this.refs.flatMap((r) => (r.text && r.id ? [[r.id, r.title] as const] : [])));
  }

  /** 받은 사진 · 글 파일을 실은 같은 참조 (JobPhotos) */
  withPhotos(received: RefPhotos): JobRefs {
    return new JobRefs(this.refs, received);
  }

  /** 지시에 붙일 사진 파일 (작업 폴더 안의 경로, codex exec --image). 없으면 빈 목록 */
  get attachedPhotos(): readonly string[] {
    return this.received?.attached ?? [];
  }

  /** 지시문 단락 (틀 refs) */
  brief(prompts: PromptPack): string {
    const lines = this.refs.map((r) => r.line(prompts, this.received));
    return prompts.fill('refs', { lines: lines.join('\n') });
  }
}
