import { NotFound, TooManyRequests } from '../../../apps/server/src/plugin-api';
import type { SearchGateway, SearchHit } from './search.gateway';

// 검색 한 번의 문지기 (Moida 2 찾기): 같은 검색어 10분 기억 → 일마다 상한 → 하루 상한 → 회사 부르기.
// 셈은 서버 메모리에만 둔다 (서버를 다시 켜면 0부터: 그래서 기본 상한을 작게 둔다). 설정을 바꾸면 플러그인이 다시 등록되므로
// 셈은 클래스에 둔다 (map의 MapLookup과 같은 방식)
export class SearchLookup {
  static readonly DAILY_DEFAULT = 200;
  /** 일 하나가 부를 수 있는 수 */
  static readonly PER_TASK = 20;
  static readonly REMEMBER_MS = 10 * 60_000;
  private static readonly REMEMBER_MAX = 300;
  private static readonly TASKS_MAX = 2000;
  private static readonly remembered = new Map<string, { at: number; hits: SearchHit[] }>();
  private static readonly tasks = new Map<string, number>();
  private static spent = { day: '', count: 0 };

  constructor(
    /** 키가 비면 null (검색을 쓰지 못한다) */
    private readonly gateway: SearchGateway | null,
    readonly dailyLimit: number,
  ) {}

  /** 오늘(UTC) 회사를 부른 수 */
  static spentToday(now: number = Date.now()): number {
    return SearchLookup.spent.day === SearchLookup.day(now) ? SearchLookup.spent.count : 0;
  }

  async answer(
    taskId: string,
    key: string,
    ask: (gateway: SearchGateway) => Promise<SearchHit[]>,
    now: number = Date.now(),
  ): Promise<SearchHit[]> {
    if (!this.gateway)
      throw new NotFound('웹 검색의 API 키를 넣지 않았어요 (설정 › 플러그인 › web-search)');
    const used = SearchLookup.tasks.get(taskId) ?? 0;
    if (used >= SearchLookup.PER_TASK)
      throw new TooManyRequests(
        `이 일의 검색 ${SearchLookup.PER_TASK}번을 다 썼어요. 찾은 것으로 답하고 모르는 것은 모른다고 적어요`,
      );
    SearchLookup.count(taskId, used + 1);
    const kept = SearchLookup.remembered.get(key);
    if (kept && now - kept.at < SearchLookup.REMEMBER_MS) return kept.hits;
    const day = SearchLookup.day(now);
    if (SearchLookup.spent.day !== day) SearchLookup.spent = { day, count: 0 };
    if (SearchLookup.spent.count >= this.dailyLimit)
      throw new TooManyRequests(
        `오늘 웹 검색 한도(${this.dailyLimit}번)를 다 썼어요. read_url로 아는 주소를 읽거나 내일 다시 찾아요`,
      );
    SearchLookup.spent.count += 1;
    const hits = await ask(this.gateway);
    SearchLookup.remembered.set(key, { at: now, hits });
    if (SearchLookup.remembered.size > SearchLookup.REMEMBER_MAX) {
      const oldest = SearchLookup.remembered.keys().next().value;
      if (oldest !== undefined) SearchLookup.remembered.delete(oldest);
    }
    return hits;
  }

  /** 시험만: 셈을 비운다 */
  static reset(): void {
    SearchLookup.remembered.clear();
    SearchLookup.tasks.clear();
    SearchLookup.spent = { day: '', count: 0 };
  }

  private static count(taskId: string, n: number): void {
    SearchLookup.tasks.set(taskId, n);
    if (SearchLookup.tasks.size > SearchLookup.TASKS_MAX) {
      const oldest = SearchLookup.tasks.keys().next().value;
      if (oldest !== undefined) SearchLookup.tasks.delete(oldest);
    }
  }

  private static day(now: number): string {
    return new Date(now).toISOString().slice(0, 10);
  }
}
