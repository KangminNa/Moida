import { RuleViolation } from '../../platform';

/** 공개한 줄을 RSS로 내는 법 (feed, Moida 2 S5a): 제목 · 요약 칸, 줄 하나의 앱 안 주소({id}가 줄 id) */
export interface AppFeedSpec {
  title: string;
  summary: string | null;
  path: string;
}

/**
 * 선언한 표 하나 (moida.json의 tables, 스토어 12.1): 칸 이름 → 타입, 읽기 · 쓰기 규칙.
 * publish (2026-12-01): 공개하는 표. Moida가 status 칸(draft · published) · published_at(처음 공개한 때)을 붙이고 방문자 · 회원은 공개한 줄만 본다.
 * 쓰기는 임시(draft)까지이고 공개는 관리자의 [공개]나 승인(app.row.publish)으로만 (원칙 7).
 * history (Moida 2 S5a): 고치기 · 지우기 전의 모습을 추가만 하는 기록 표에 남긴다 (글의 판을 대신한다, 원칙 2).
 * feed (Moida 2 S5a): 공개하는 표의 공개한 줄을 RSS로 (앱마다 하나)
 */
export interface AppTableSpec {
  columns: Readonly<Record<string, string>>;
  read: string;
  write: string;
  publish?: boolean;
  history?: boolean;
  feed?: AppFeedSpec;
}

// moida.json의 tables를 읽는다 (AppManifest에서 나눔, Moida 2 S5a). 이름은 SQL의 이름이 되므로 모양을 좁게 본다:
// 영문 소문자로 시작하는 소문자 · 숫자 · _ 40자, 기록 표(<표>__history)와 겹치지 않게 __는 쓰지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 선언서의 한 칸을 읽는 규칙 한 곳 (AppManifest가 부른다)
export class AppTableSpecs {
  static readonly TABLES_MAX = 20;
  static readonly COLUMNS_MAX = 30;
  static readonly TYPES: readonly string[] = [
    'text',
    'int',
    'number',
    'bool',
    'time',
    'json',
    'file',
  ];
  static readonly READS: readonly string[] = ['anyone', 'member', 'owner', 'admin'];
  static readonly WRITES: readonly string[] = ['member', 'owner', 'admin'];
  /** Moida가 모든 표에 붙이는 칸 (선언하지 않는다) */
  static readonly BUILT_IN: readonly string[] = ['id', 'owner', 'created_at', 'updated_at'];
  /** 공개하는 표에 더 붙이는 칸 */
  static readonly PUBLISH_BUILT_IN: readonly string[] = ['status', 'published_at'];
  private static readonly NAME = /^[a-z][a-z0-9_]{0,39}$/;
  /** 앱 안의 주소: 앞 / 없이, 줄 id 자리 {id} 하나 */
  private static readonly PATH = /^[A-Za-z0-9._~\-/?=&#]*\{id\}[A-Za-z0-9._~\-/?=&#]*$/;
  private static readonly PATH_MAX = 200;

  static of(raw: unknown): Record<string, AppTableSpec> {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new RuleViolation('표(tables)는 이름 → 선언의 객체로 적어요');
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length > AppTableSpecs.TABLES_MAX)
      throw new RuleViolation(`표는 ${AppTableSpecs.TABLES_MAX}개까지예요`);
    const tables: Record<string, AppTableSpec> = {};
    for (const [name, spec] of entries) tables[name] = AppTableSpecs.tableOf(name, spec);
    if (Object.values(tables).filter((t) => t.feed).length > 1)
      throw new RuleViolation('RSS(feed)는 앱마다 표 하나에만 적어요');
    return tables;
  }

  /** 정리한 모양 (apps.code_manifest · app.app_code.shown): 켠 옵션만 싣는다 */
  static toJSON(t: AppTableSpec): AppTableSpec {
    return {
      columns: { ...t.columns },
      read: t.read,
      write: t.write,
      ...(t.publish ? { publish: true } : {}),
      ...(t.history ? { history: true } : {}),
      ...(t.feed ? { feed: { ...t.feed } } : {}),
    };
  }

  private static tableOf(name: string, raw: unknown): AppTableSpec {
    if (!AppTableSpecs.NAME.test(name) || name.includes('__'))
      throw new RuleViolation(
        `표 이름은 영문 소문자로 시작하는 소문자 · 숫자 · _ 40자까지예요 (__는 빼고): ${name}`,
      );
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new RuleViolation(`표 ${name}의 선언은 객체로 적어요`);
    const { columns, read, write, publish, history, feed } = raw as Record<string, unknown>;
    for (const [key, value] of [
      ['publish', publish],
      ['history', history],
    ] as const)
      if (value !== undefined && typeof value !== 'boolean')
        throw new RuleViolation(`표 ${name}의 ${key}는 true · false로 적어요`);
    const reserved =
      publish === true
        ? [...AppTableSpecs.BUILT_IN, ...AppTableSpecs.PUBLISH_BUILT_IN]
        : AppTableSpecs.BUILT_IN;
    if (columns === null || typeof columns !== 'object' || Array.isArray(columns))
      throw new RuleViolation(`표 ${name}의 칸(columns)은 이름 → 타입의 객체로 적어요`);
    const listed = Object.entries(columns as Record<string, unknown>);
    if (listed.length === 0 || listed.length > AppTableSpecs.COLUMNS_MAX)
      throw new RuleViolation(`표 ${name}의 칸은 1~${AppTableSpecs.COLUMNS_MAX}개예요`);
    for (const [column, type] of listed) {
      if (!AppTableSpecs.NAME.test(column) || reserved.includes(column))
        throw new RuleViolation(
          `쓸 수 없는 칸 이름이에요: ${name}.${column} (${reserved.join(' · ')}는 Moida가 붙여요)`,
        );
      if (typeof type !== 'string' || !AppTableSpecs.TYPES.includes(type))
        throw new RuleViolation(
          `칸의 타입은 ${AppTableSpecs.TYPES.join(' · ')} 중 하나예요: ${name}.${column}`,
        );
    }
    if (typeof read !== 'string' || !AppTableSpecs.READS.includes(read))
      throw new RuleViolation(
        `표 ${name}의 읽기 규칙(read)은 ${AppTableSpecs.READS.join(' · ')} 중 하나예요`,
      );
    if (typeof write !== 'string' || !AppTableSpecs.WRITES.includes(write))
      throw new RuleViolation(
        `표 ${name}의 쓰기 규칙(write)은 ${AppTableSpecs.WRITES.join(' · ')} 중 하나예요`,
      );
    const kinds = Object.fromEntries(listed) as Record<string, string>;
    return {
      columns: kinds,
      read,
      write,
      ...(publish === true ? { publish: true } : {}),
      ...(history === true ? { history: true } : {}),
      ...(feed === undefined
        ? {}
        : { feed: AppTableSpecs.feedOf(name, feed, kinds, publish === true) }),
    };
  }

  private static feedOf(
    name: string,
    raw: unknown,
    columns: Readonly<Record<string, string>>,
    publishes: boolean,
  ): AppFeedSpec {
    if (!publishes)
      throw new RuleViolation(`표 ${name}의 RSS(feed)는 공개하는 표(publish)에만 적어요`);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new RuleViolation(`표 ${name}의 feed는 { title, summary?, path }로 적어요`);
    const { title, summary, path } = raw as Record<string, unknown>;
    const textColumn = (key: string, value: unknown): string => {
      if (typeof value !== 'string' || columns[value] !== 'text')
        throw new RuleViolation(`표 ${name}의 feed.${key}는 이 표의 text 칸 이름이에요`);
      return value;
    };
    if (
      typeof path !== 'string' ||
      path.length > AppTableSpecs.PATH_MAX ||
      path.startsWith('/') ||
      !AppTableSpecs.PATH.test(path) ||
      path.split('{id}').length !== 2
    )
      throw new RuleViolation(
        `표 ${name}의 feed.path는 앱 안의 주소예요: 앞 / 없이 {id}를 한 번 (예: post.html?id={id})`,
      );
    return {
      title: textColumn('title', title),
      summary: summary === undefined || summary === null ? null : textColumn('summary', summary),
      path,
    };
  }
}
