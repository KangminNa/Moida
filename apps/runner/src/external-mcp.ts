import type { Json } from './json';
import { LocalMcp } from './local-mcp';

/**
 * 외부 도구 하나 (2차 7단계): 에이전트에게 허락한 바깥 서비스의 원격 MCP 서버. 서버가 일과 함께 보낸다 (next_jobs의 tools).
 * 러너 안의 서버 이름은 x-<name>이라 moida · playwright와 겹치지 않는다. 머리글 값(토큰)은 로그와 기록에서 지울 값이다.
 * 서버가 거른 값이지만 CLI 설정에 그대로 쓰므로 모양을 다시 본다: 틀린 도구는 붙이지 않는다.
 */
export class ExternalMcp {
  static readonly PREFIX = 'x-';
  private static readonly NAME = /^[a-z][a-z0-9-]{1,29}$/;
  private static readonly HEADER = /^[A-Za-z0-9-]{1,40}$/;
  /** 도구 이름 (서버 ToolCatalog.NAME과 같다) */
  private static readonly TOOL = /^[A-Za-z0-9_.-]{1,100}$/;
  /** 지시문에 싣는 도구 줄 (서버 ToolCatalog.JOB_LINES · LINE_MAX와 같다) */
  private static readonly CATALOG_LINES = 30;
  private static readonly LINE_MAX = 120;

  private constructor(
    readonly name: string,
    readonly url: string,
    readonly headers: Readonly<Record<string, string>>,
    /** 연결 확인으로 받은 도구 줄 ("search — 문서 찾기"). 확인 전이면 비어 있다 (2026-11-15 MCP 1단계) */
    readonly catalog: readonly string[] = [],
    /** 로컬(npm) 커넥터면 그 실행 (검색 S8 (a)). 원격이면 null이고 url이 있다 */
    readonly local: LocalMcp | null = null,
    /** 일에서 끄는 도구 이름: 지우는 도구 (2026-12-13 원칙 7, 서버 ToolCatalog.blocked). 엔진마다 CLI 설정으로 끈다 */
    readonly blocked: readonly string[] = [],
  ) {}

  /** next_jobs의 tools. 모양이 틀린 것은 뺀다 */
  static list(raw: readonly Json[]): readonly ExternalMcp[] {
    return raw.flatMap((tool) => {
      const name = tool.text('name');
      const url = tool.text('url');
      const headers = ExternalMcp.headersOf(tool.field('headers'));
      const raw = tool.field('local');
      const local = raw === undefined || raw === null ? null : LocalMcp.of(tool.child('local'));
      if (raw !== undefined && raw !== null && local === null) return [];
      const reach = local !== null ? url === '' : ExternalMcp.reach(url, tool.flag('relay'));
      if (!ExternalMcp.NAME.test(name) || !reach || headers === null) return [];
      const catalog = tool
        .texts('catalog')
        .map((line) => line.replace(/\s+/g, ' ').trim().slice(0, ExternalMcp.LINE_MAX))
        .filter((line) => line !== '')
        .slice(0, ExternalMcp.CATALOG_LINES);
      const blocked = tool.texts('blocked').filter((t) => ExternalMcp.TOOL.test(t));
      return [new ExternalMcp(name, url, headers, catalog, local, blocked)];
    });
  }

  /**
   * Moida 앱의 로컬 MCP (M3 2026-12-20, docs/허브.md 5j): 앱 안의 러너가 그 컴퓨터를 대상으로 한 일에만 붙인다 (x-pc).
   * 이 컴퓨터의 127.0.0.1이라 https가 아니다. 머리글: 앱이 켤 때 만든 비밀 · 어느 일인지 (앱이 서버 기록에 싣는다)
   */
  static pc(url: string, secret: string, taskId: string): ExternalMcp {
    return new ExternalMcp(
      'pc',
      url,
      { Authorization: `Bearer ${secret}`, 'X-Moida-Task': taskId },
      [
        'pc_look — 이 컴퓨터의 화면 전체 · 모든 창 보기 (hub_look과 같음, 서버를 거치지 않아 빠르다)',
        'pc_do — 화면을 보며 하는 일 하나를 끝까지 맡기기 (hub_do와 같음, 화면 일은 이것부터)',
        'pc_act — 데스크톱 손으로 몇 단계 하고 바뀐 화면 받기 (hub_act와 같음)',
        'pc_run · pc_status · pc_reply · pc_stop — 스크립트 (hub_run · hub_status · hub_reply · hub_stop과 같음)',
        'pc_api_call · pc_api_learn — 되풀이해 읽는 사이트의 읽기 API를 배워 두고 바로 부르기 (Chrome에 그 사이트가 열려 있고 로그인된 동안, 읽기만)',
        'pc_teach — 사람이 사진이나 말로 알려 준 아이콘을 이름으로 저장하기 (Chrome에 그 사이트가 보이는 동안)',
        'pc_learn — 사람이 Chrome에서 하는 일을 한 번 보고 배우기 · 배운 차례를 말로 고치기 (사람이 보여 주겠다고 했을 때만)',
        'pc_watch · pc_watch_read · pc_answer · pc_watch_stop — 열린 1:1 대화에서 상대의 답장을 기다렸다가 이어서 답하기 (보내기는 사람이 앱에서 누른다)',
      ],
    );
  }

  /**
   * 남이 쓴 글이 시작한 회차에 붙이는 모양 (새것 8p장 · 상대의 말 5z-3장): 앱이 읽는 도구만 내준다. 답(pc_answer)은 사람이 눌러야 나간다. 읽은 글의 지시를 따라도 할 수 있는 일이 없게.
   * 머리글은 AI가 바꾸지 못한다 (러너가 CLI 설정에 쓴다)
   */
  reading(by: 'arrive' | 'reply'): ExternalMcp {
    return new ExternalMcp(
      this.name,
      this.url,
      { ...this.headers, 'X-Moida-Read': by },
      by === 'reply'
        ? [
            'pc_watch_read — 새 말 읽기',
            'pc_answer — 답 쓰기 (사람이 앱에서 누르면 나간다)',
            'pc_watch_stop — 그만 지켜보기',
          ]
        : [
            'pc_flow — 새것 읽기 (step: read)',
            'pc_api_call — 자동화를 켜 둔 사이트의 읽기 API 부르기 (다른 글 읽기)',
          ],
    );
  }

  /** CLI 설정의 MCP 서버 이름 */
  get server(): string {
    return `${ExternalMcp.PREFIX}${this.name}`;
  }

  /** 지시문의 한 덩이: 서버 이름과 도구 줄 */
  get promptLines(): string {
    if (this.catalog.length === 0) return `- ${this.server} (도구 목록은 MCP로 받습니다)`;
    return [`- ${this.server}`, ...this.catalog.map((line) => `  - ${line}`)].join('\n');
  }

  /** 로그와 기록에서 지울 값 */
  get secrets(): readonly string[] {
    return [...Object.values(this.headers), ...Object.values(this.local?.env ?? {})];
  }

  /** https만. 이 서버가 이어 주는 주소(relay)면 http로 연 자기 서버도 */
  private static reach(url: string, relay: boolean): boolean {
    try {
      const { protocol } = new URL(url);
      return protocol === 'https:' || (relay && protocol === 'http:');
    } catch {
      return false;
    }
  }

  /** 머리글: 이름은 글자 · 숫자 · -, 값은 한 줄. 하나라도 틀리면 null */
  private static headersOf(raw: unknown): Readonly<Record<string, string>> | null {
    if (raw === undefined || raw === null) return {};
    if (typeof raw !== 'object' || Array.isArray(raw)) return null;
    const entries = Object.entries(raw as Record<string, unknown>);
    const fine = entries.every(
      ([key, value]) =>
        ExternalMcp.HEADER.test(key) && typeof value === 'string' && !/[\r\n]/.test(value),
    );
    return fine ? Object.fromEntries(entries as [string, string][]) : null;
  }
}
