import { BaseEntity, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { WebFindNew, WebFindRow } from '../task.tables';
import { WebFindToolView } from './web-find.view';

// 찾기 하나 (task.web_finds, 2026-12-12). 관리자가 물음을 내면 리서처 에이전트의 일(web_find)을 열고,
// 에이전트가 서버 브라우저로 읽은 결과를 web_find_result로 여러 번 덮다가 done이면 닫는다. 닫힌 결과는 바뀌지 않는다
export class WebFind extends TableEntity<WebFindRow, WebFindNew> {
  /** 일의 요청 id 앞머리. 상태는 이 요청 id의 일에서 읽는다 (WebFindQuery) */
  static readonly REQUEST_PREFIX = 'web-find:';
  /** 저장할 때마다 내는 변경 신호의 주제 (결과 화면이 다시 읽는다, id는 찾기) */
  static readonly CHANGED = 'task.web_find.changed';
  /** 대화보다 뒤, 스킬 점검 같은 뒷일보다 앞 */
  private static readonly PRIORITY = 2;

  /** browser: 서버 브라우저로 읽는 도구가 동작하는가 (browser-tabs) */
  static open(
    spaceId: string,
    q: string,
    conditions: readonly string[],
    browser: boolean,
    now: Date,
  ): WebFind {
    if (!browser) throw new RuleViolation('찾기는 browser-tabs 플러그인이 동작해야 해요');
    const text = q.trim();
    if (text.length === 0) throw new RuleViolation('찾을 말을 적어 주세요');
    const chips = [...new Set(conditions.map((c) => c.trim()).filter((c) => c.length > 0))];
    const find = new WebFind(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        q: text,
        conditions: chips,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    find.record(
      new DomainEvent('task.task.requested', 1, spaceId, {
        requestId: `${WebFind.REQUEST_PREFIX}${find.id}`,
        kind: 'web_find',
        title: `찾기 · ${text}`.slice(0, 200),
        instruction: WebFind.instructionOf(find.id, text, chips),
        payload: { webFindId: find.id, q: text, conditions: chips },
        priority: WebFind.PRIORITY,
      }),
    );
    return find;
  }

  static restore(row: WebFindRow): WebFind {
    return new WebFind(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 에이전트의 결과 (MCP web_find_result). 닫힌 찾기에는 쓰지 못한다. 카드 · 뺀 것의 주소는 http · https만 */
  report(result: Readonly<Record<string, unknown>>, done: boolean, now: Date): void {
    if (this.row.done_at !== null) throw new RuleViolation('이미 끝난 찾기예요');
    for (const url of WebFind.urlsOf(result))
      if (!WebFind.isWebUrl(url))
        throw new RuleViolation(`http · https 주소만 담아요: ${url.slice(0, 80)}`);
    this.put('result', result);
    if (done) this.put('done_at', now);
    this.put('updated_at', now);
  }

  /** web_find_result의 답 */
  toolView(): WebFindToolView {
    return new WebFindToolView(this.row);
  }

  /** 일의 지시. 조건이 있으면 관리자가 고른 것이라 바꾸지 않는다 (원칙 3) */
  private static instructionOf(id: string, q: string, conditions: readonly string[]): string {
    const lines = [`찾을 것: ${q}`, `web_find_id: ${id}`];
    if (conditions.length > 0)
      lines.push(`관리자가 고른 조건 (모두 지킨다): ${conditions.join(' · ')}`);
    return lines.join('\n');
  }

  private static urlsOf(result: Readonly<Record<string, unknown>>): string[] {
    const urls: string[] = [];
    for (const key of ['cards', 'dropped']) {
      const list = result[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const url = (item as { url?: unknown }).url;
        if (typeof url === 'string') urls.push(url);
      }
    }
    return urls;
  }

  private static isWebUrl(url: string): boolean {
    if (!URL.canParse(url)) return false;
    const parsed = new URL(url);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username;
  }
}
