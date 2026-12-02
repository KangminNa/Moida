import { RuleViolation } from '../../platform';
import type { AppTableReadRule, AppTableWriteRule } from '../community.tables';
import { AppTable } from './app-table';

/** 공개한 줄을 RSS로 내는 법 (선언의 feed, Moida 2 S5a) */
export interface AppTableFeed {
  title: string;
  summary: string | null;
  path: string;
}

// 앱이 선언한 표 하나를 다시 본다 (AppTable에서 나눔, 2026-12-02 Moida 2 S5a): blog가 검사한 값이지만 SQL의 이름이 되므로
// community도 이름 · 칸 · 규칙 · 공개 · 기록 · RSS를 거른다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳 (AppTable이 만들고 다시 선언할 때 부른다)
export class AppTableDeclared {
  static readonly NAME = /^[a-z][a-z0-9_]{0,39}$/;

  /** 이벤트로 온 선언 하나를 다시 본다 (blog가 검사한 값이지만 SQL의 이름이 되므로 여기서도 거른다) */
  static of(
    name: string,
    spec: unknown,
  ): {
    columns: Record<string, string>;
    read: AppTableReadRule;
    write: AppTableWriteRule;
    publish: boolean;
    history: boolean;
    feed: AppTableFeed | null;
  } {
    const { columns, read, write, publish, history, feed } = (spec ?? {}) as Record<
      string,
      unknown
    >;
    const listed = Object.entries((columns ?? {}) as Record<string, unknown>);
    const reserved =
      publish === true
        ? [...AppTable.BUILT_IN, AppTable.STATUS, AppTable.PUBLISHED_AT]
        : AppTable.BUILT_IN;
    const named = (text: string) => AppTableDeclared.NAME.test(text) && !reserved.includes(text);
    if (!AppTableDeclared.NAME.test(name) || name.includes('__') || listed.length === 0)
      throw new RuleViolation(`표 선언이 틀렸어요: ${name}`);
    for (const [column, type] of listed)
      if (!named(column) || typeof type !== 'string' || !(type in AppTable.SQL_TYPES))
        throw new RuleViolation(`칸 선언이 틀렸어요: ${name}.${column}`);
    if (!['anyone', 'member', 'owner', 'admin'].includes(String(read)))
      throw new RuleViolation(`읽기 규칙이 틀렸어요: ${name}`);
    if (!['member', 'owner', 'admin'].includes(String(write)))
      throw new RuleViolation(`쓰기 규칙이 틀렸어요: ${name}`);
    const kinds = Object.fromEntries(listed) as Record<string, string>;
    return {
      columns: kinds,
      read: read as AppTableReadRule,
      write: write as AppTableWriteRule,
      publish: publish === true,
      history: history === true,
      feed: publish === true ? AppTableDeclared.feedOf(name, feed, kinds) : null,
    };
  }

  /** RSS 선언 (blog가 검사한 값: 칸이 이 표의 text 칸인지만 다시 본다) */
  private static feedOf(
    name: string,
    raw: unknown,
    columns: Readonly<Record<string, string>>,
  ): AppTableFeed | null {
    if (raw === undefined || raw === null) return null;
    const { title, summary, path } = raw as Record<string, unknown>;
    const text = (value: unknown) => typeof value === 'string' && columns[value] === 'text';
    if (!text(title) || (summary != null && !text(summary)) || typeof path !== 'string')
      throw new RuleViolation(`RSS 선언이 틀렸어요: ${name}`);
    return { title: String(title), summary: summary == null ? null : String(summary), path };
  }
}
