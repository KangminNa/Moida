import { BaseEntity, Conflict, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { WebFindNew, WebFindRow } from '../task.tables';
import { type WebFindResultShape, WebFindToolView } from './web-find.view';
import { WebFindDoc } from './web-find-doc';

// 찾기 하나 (task.web_finds, 2026-12-12). 관리자가 물음을 내면 리서처 에이전트의 일(web_find)을 열고,
// 에이전트가 서버 브라우저로 읽은 결과를 web_find_result로 여러 번 덮다가 done이면 닫는다. 닫힌 결과는 바뀌지 않는다.
// 이어 묻기(follows_id): 끝난 마지막 찾기에만 하나. 조건 · 프로젝트를 물려받고, 앞 차례들을 지시에 싣는다.
// 로그인(logins): 앞 결과가 로그인 필요로 적은 곳의 호스트만. 그 호스트를 읽기 허락(login:<호스트>)으로 작업 토큰에 봉인한다.
// 프로젝트로 정리(project_id): 흐름 전체를 한 프로젝트에 묶고, 끝난 차례가 늘 때마다 문서를 다시 낸다 (drive가 비춘다)
export class WebFind extends TableEntity<WebFindRow, WebFindNew> {
  /** 일의 요청 id 앞머리. 상태는 이 요청 id의 일에서 읽는다 (WebFindQuery) */
  static readonly REQUEST_PREFIX = 'web-find:';
  /** 저장할 때마다 내는 변경 신호의 주제 (결과 화면이 다시 읽는다, id는 찾기) */
  static readonly CHANGED = 'task.web_find.changed';
  /** 프로젝트로 정리한 흐름의 문서 (drive의 FindMirrorHandler가 받는다) */
  static readonly FILED = 'task.web_find.filed';
  /** 로그인 허락의 앞머리 (browser-tabs의 browser_read가 login일 때 본다) */
  static readonly LOGIN_GRANT = 'login:';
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
    return WebFind.start(spaceId, q, conditions, [], [], browser, now);
  }

  /**
   * 이어 묻기. thread는 첫 찾기부터 앞 찾기까지 (마지막이 앞 찾기), finished는 앞 찾기가 끝났는가(일이 실패해도 끝),
   * followed는 앞 찾기에 이미 이어 물은 것이 있는가. conditions가 null이면 앞 찾기의 조건
   */
  static follow(
    thread: readonly WebFind[],
    finished: boolean,
    followed: boolean,
    q: string,
    conditions: readonly string[] | null,
    logins: readonly string[],
    browser: boolean,
    now: Date,
  ): WebFind {
    const prev = thread.at(-1);
    if (!prev) throw new RuleViolation('이어 물을 찾기가 없어요');
    if (!finished) throw new Conflict('앞 찾기가 끝나면 이어 물어요');
    if (followed) throw new Conflict('마지막 찾기에서 이어 물어요');
    const allowed = prev.loginHosts();
    const hosts = [...new Set(logins.map((h) => WebFind.hostOf(h)))];
    for (const host of hosts)
      if (!allowed.includes(host))
        throw new RuleViolation(
          `로그인이 필요하다고 적힌 곳만 고를 수 있어요: ${host.slice(0, 80)}`,
        );
    const find = WebFind.start(
      prev.spaceId,
      q,
      conditions ?? (prev.row.conditions as string[]),
      thread,
      hosts,
      browser,
      now,
    );
    find.put('follows_id', prev.id);
    find.put('project_id', prev.row.project_id);
    return find;
  }

  /**
   * 흐름 전체를 프로젝트 하나로 (관리자). 이미 같은 프로젝트면 그대로, 다른 프로젝트면 409.
   * 끝난 차례가 있으면 문서를 낸다 (마지막 찾기에 이벤트를 싣는다)
   */
  static fileThread(
    thread: readonly WebFind[],
    projectId: string,
    projectName: string,
    now: Date,
  ): void {
    for (const find of thread) {
      const current = find.row.project_id;
      if (current !== null && current !== projectId)
        throw new Conflict('이미 다른 프로젝트로 정리한 찾기예요');
      if (current === null) {
        find.put('project_id', projectId);
        find.put('updated_at', now);
      }
    }
    WebFind.refile(thread, projectName);
  }

  /** 새 프로젝트의 이름: 관리자가 적은 이름, 없으면 첫 물음 */
  static projectNameOf(thread: readonly WebFind[], name: string | null): string {
    return name?.trim() || thread[0]?.row.q || '찾기';
  }

  /**
   * 프로젝트로 정리한 흐름의 문서를 다시 낸다 (차례가 끝날 때). 끝난 차례 수가 문서의 버전이다.
   * projectName은 처음 정리할 때만: drive가 프로젝트 폴더를 아직 못 갖췄을 때 쓰는 이름 (이벤트는 순서대로 오지 않을 수 있다)
   */
  static refile(thread: readonly WebFind[], projectName: string | null = null): void {
    const first = thread[0];
    const last = thread.at(-1);
    const projectId = last?.row.project_id ?? null;
    if (!first || !last || projectId === null) return;
    const n = thread.filter((f) => f.row.done_at !== null).length;
    if (n === 0) return;
    last.record(
      new DomainEvent(WebFind.FILED, 1, last.spaceId, {
        webFindId: first.id,
        n,
        projectId,
        projectName,
        title: `찾기 · ${first.row.q}`.slice(0, 200),
        body: new WebFindDoc(thread.map((f) => f.row)).markdown(),
      }),
    );
  }

  static restore(row: WebFindRow): WebFind {
    return new WebFind(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 프로젝트로 정리한 흐름인가 (끝날 때 문서를 다시 낸다) */
  get filed(): boolean {
    return this.row.project_id !== null;
  }

  /** 에이전트의 결과 (MCP web_find_result). 닫힌 찾기에는 쓰지 못한다. 카드 · 뺀 것 · 로그인 주소는 http · https만 */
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

  /** 결과가 로그인 필요로 적은 곳의 호스트 (앞의 www. 없이) */
  private loginHosts(): string[] {
    const sources = (this.row.result as WebFindResultShape | null)?.sources ?? [];
    return sources.flatMap((s) =>
      s.loginUrl && URL.canParse(s.loginUrl) ? [WebFind.hostOf(new URL(s.loginUrl).hostname)] : [],
    );
  }

  private static start(
    spaceId: string,
    q: string,
    conditions: readonly string[],
    thread: readonly WebFind[],
    logins: readonly string[],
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
        logins: [...logins],
        created_at: now,
        updated_at: now,
      },
      true,
    );
    const earlier = thread.length > 0 ? new WebFindDoc(thread.map((f) => f.row)).earlier() : '';
    find.record(
      new DomainEvent('task.task.requested', 1, spaceId, {
        requestId: `${WebFind.REQUEST_PREFIX}${find.id}`,
        kind: 'web_find',
        title: `찾기 · ${text}`.slice(0, 200),
        instruction: WebFind.instructionOf(find.id, text, chips, earlier, logins),
        payload: {
          webFindId: find.id,
          q: text,
          conditions: chips,
          followsId: thread.at(-1)?.id ?? null,
          logins: [...logins],
          loginGrants: logins.map((h) => `${WebFind.LOGIN_GRANT}${h}`),
        },
        priority: WebFind.PRIORITY,
      }),
    );
    return find;
  }

  /** 일의 지시. 조건이 있으면 관리자가 고른 것이라 바꾸지 않는다 (원칙 3) */
  private static instructionOf(
    id: string,
    q: string,
    conditions: readonly string[],
    earlier: string,
    logins: readonly string[],
  ): string {
    const lines = [`찾을 것: ${q}`, `web_find_id: ${id}`];
    if (conditions.length > 0)
      lines.push(`관리자가 고른 조건 (모두 지킨다): ${conditions.join(' · ')}`);
    if (logins.length > 0)
      lines.push(
        `관리자가 로그인한 곳 (browser_read에 login: true로 그 곳만 읽는다): ${logins.join(' · ')}`,
      );
    if (earlier)
      lines.push(
        '',
        '이어 묻는 물음이다. 앞에서 찾은 것 (먼저 이것으로 거르고, 모자랄 때만 더 읽는다):',
        earlier,
      );
    return lines.join('\n');
  }

  /** 호스트를 비교하는 모양: 작은 글자, 앞의 www. 없이 */
  private static hostOf(host: string): string {
    return host
      .trim()
      .toLowerCase()
      .replace(/^www\./, '');
  }

  private static urlsOf(result: Readonly<Record<string, unknown>>): string[] {
    const urls: string[] = [];
    for (const [key, field] of [
      ['cards', 'url'],
      ['dropped', 'url'],
      ['sources', 'loginUrl'],
    ] as const) {
      const list = result[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const url = (item as Record<string, unknown>)[field];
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
