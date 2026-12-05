import { join } from 'node:path';
import type { AgentUser, FolderEntry } from './agent-user';
import { ScreenFile } from './screen-file';

// 결과 화면 찍기에 올릴 묶음 (2026-11-28): 이번에 낸 파일. 낸 HTML(슬라이드 · 한 장 페이지)이 있을 때만 찍는다: index.html, 없으면 이름순 첫 .html.
// 낸 파일은 agent 권한으로 읽는다 (AI가 둔 링크를 러너가 따라가지 않게). 한도를 넘어 내용을 읽지 않은 파일은 이름만 안다(known).
// 앞 버전(앱 코드 · 페이지) 위에 얹던 것은 2026-12-05 S9에 앱 · 페이지와 함께 없앴다
export class ShotBundle {
  private static readonly ENTRY = 'index.html';
  /** 파일 하나 · 묶음 전체를 메모리에 드는 한도 */
  private static readonly FILE_MAX = 8 * 1024 * 1024;
  private static readonly TOTAL_MAX = 48 * 1024 * 1024;
  private static readonly SCREEN = /\.(html?|css)$/i;
  private static readonly HTML = /\.html?$/i;
  /** 시안 (P4, docs/운영.md 13.4): 디자이너 에이전트가 draft-1.html ~ draft-3.html로 낸 동작하는 HTML */
  static readonly DRAFT = /^draft-[1-9]\.html$/i;

  private constructor(
    readonly files: ReadonlyMap<string, Buffer>,
    readonly known: ReadonlySet<string>,
    /** 열 파일. 찍지 않으면 null */
    readonly entry: string | null,
    /** 이번에 화면(HTML · CSS)을 냈는가: 참고 화면과의 비교를 받는다 */
    readonly screens: boolean,
    /** 이번에 낸 파일의 이름 (디자인 기준은 이것만 따진다) */
    readonly made: readonly string[] = [],
    /** 찍을 시안 (이름순) */
    readonly drafts: readonly string[] = [],
  ) {}

  /** 묶음의 파일을 디자인 기준 검사의 모양으로: 글(HTML · CSS)만 내용을 싣는다 */
  entries(only: ReadonlySet<string> | null = null): ScreenFile[] {
    const text = (name: string, body: Buffer) =>
      /\.(html?|css)$/i.test(name) ? body.toString('utf8') : null;
    const all = [...this.files].map(([n, b]) => new ScreenFile(n, b.length, text(n, b)));
    return only === null ? all : all.filter((f) => only.has(f.name));
  }

  static async gather(
    agent: AgentUser,
    dir: string,
    made: readonly FolderEntry[],
  ): Promise<ShotBundle> {
    const files = new Map<string, Buffer>();
    const known = new Set<string>();
    const names = await ShotBundle.read(agent, dir, made, files, known);
    const screens = names.some((n) => ShotBundle.SCREEN.test(n));
    const drafts = names.filter((n) => ShotBundle.DRAFT.test(n) && files.has(n)).sort();
    // 문은 시안이 아닌 HTML: index.html, 없으면 이름순 첫 것
    const html = names.filter((n) => ShotBundle.HTML.test(n) && !ShotBundle.DRAFT.test(n)).sort();
    const entry = html.includes(ShotBundle.ENTRY) ? ShotBundle.ENTRY : (html[0] ?? null);
    return new ShotBundle(files, known, entry, entry !== null && screens, names, drafts);
  }

  /** 낸 파일을 읽어 묶음에 얹는다. 읽은 이름들 */
  private static async read(
    agent: AgentUser,
    dir: string,
    made: readonly FolderEntry[],
    files: Map<string, Buffer>,
    known: Set<string>,
  ): Promise<string[]> {
    let total = 0;
    for (const { name, size } of made) {
      const fits = size <= ShotBundle.FILE_MAX && total + size <= ShotBundle.TOTAL_MAX;
      const body = fits ? await agent.readBytes(join(dir, name), ShotBundle.FILE_MAX) : null;
      if (body === null) {
        files.delete(name);
        known.add(name);
        continue;
      }
      total += body.length;
      files.set(name, body);
    }
    return made.map((f) => f.name);
  }
}
