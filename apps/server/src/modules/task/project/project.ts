import {
  BaseEntity,
  type ColumnRules,
  DomainEvent,
  RuleViolation,
  TableEntity,
  type Unchecked,
  ValueList,
} from '../../platform';
import { PROJECT_DEPLOY, type ProjectNew, type ProjectRow } from '../task.tables';
import { ProjectView } from './project.view';

/** 지도와 함께 다루는 칸의 바꿀 값 (에이전트의 저장 · 제안) */
export type ProjectMapChanges = {
  map?: string;
  stack?: readonly string[];
  commands?: Readonly<Record<string, string>>;
};

/** 러너가 저장소의 선언에서 읽은 환경 */
export type ProjectDetected = Omit<ProjectMapChanges, 'map'> & {
  hosts?: readonly string[];
  hosts_blocked?: readonly string[];
};

// 프로젝트 하나 (task.projects, docs/운영.md 13.2): 소프트웨어 하나의 작업 단위.
// 저장소 프로젝트(repo)는 관리자가 만들고, 앱 프로젝트(app)는 앱이 생길 때 서버가 만들어 앱의 이름 · 주소를 따라간다.
// 지도(map) · 스택 · 명령은 그 프로젝트의 대화에서 도는 일의 지시문에 실린다. 지우지 않고 보관한다 (archived_at)
export class Project extends TableEntity<ProjectRow, ProjectNew> {
  static readonly CHANGED = 'task.project.changed';
  static readonly MAP_REQUESTED = 'task.project.map_requested';
  static readonly NAME_MAX = 60;
  static readonly SLUG_MAX = 30;
  static readonly DESCRIPTION_MAX = 200;
  static readonly MAP_MAX = 20000;
  static readonly STACK_MAX = 12;
  static readonly STACK_ITEM_MAX = 40;
  static readonly COMMANDS_MAX = 12;
  static readonly COMMAND_MAX = 300;
  private static readonly SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  private static readonly COMMAND_NAME = /^[a-z][a-z0-9_-]{0,19}$/;
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  /** 앱 프로젝트에서 관리자가 고치지 못하는 칸 (앱을 따라간다) */
  private static readonly APP_FIXED: readonly (keyof ProjectRow)[] = [
    'name',
    'slug',
    'repo_id',
    'deploy',
  ];

  /** 관리자가 정하는 칸과 그 규칙 */
  private static readonly RULES: ColumnRules<ProjectRow> = {
    name: (value) => {
      const name = value.trim();
      if (name.length < 1 || name.length > Project.NAME_MAX)
        throw new RuleViolation(`이름은 1~${Project.NAME_MAX}자예요`);
      return name;
    },
    slug: (value) => {
      const slug = value.trim();
      if (slug.length < 2 || slug.length > Project.SLUG_MAX || !Project.SLUG.test(slug))
        throw new RuleViolation(
          `주소는 영문 소문자 · 숫자 · 하이픈 2~${Project.SLUG_MAX}자예요 (예: my-service)`,
        );
      return slug;
    },
    description: (value) => {
      const text = value.trim();
      if (text.length > Project.DESCRIPTION_MAX)
        throw new RuleViolation(`설명은 ${Project.DESCRIPTION_MAX}자까지예요`);
      return text;
    },
    repo_id: (value) => {
      if (value === null) return null;
      if (!Project.UUID.test(value)) throw new RuleViolation('저장소를 찾을 수 없어요');
      return value;
    },
    map: (value) => {
      const text = value.trim();
      if (text.length > Project.MAP_MAX)
        throw new RuleViolation(`지도는 ${Project.MAP_MAX}자까지예요`);
      return text;
    },
    stack: (value) => {
      const items = [...new Set(value.map((v) => v.trim()).filter(Boolean))];
      if (items.length > Project.STACK_MAX)
        throw new RuleViolation(`스택은 ${Project.STACK_MAX}개까지예요`);
      if (items.some((v) => v.length > Project.STACK_ITEM_MAX))
        throw new RuleViolation(`스택 한 줄은 ${Project.STACK_ITEM_MAX}자까지예요`);
      return items;
    },
    commands: (value) => Project.commandsOf(value),
    deploy: (value) => {
      if (!ValueList.has(PROJECT_DEPLOY, value))
        throw new RuleViolation(`배포는 ${PROJECT_DEPLOY.join(' · ')} 중 하나예요`);
      return value;
    },
  };

  /** 지도와 함께 다루는 칸: 관리자가 손으로 고치면 에이전트가 덮지 못한다 (원칙 3, map_by) */
  static readonly MAP_COLUMNS = ['map', 'stack', 'commands'] as const;
  static readonly HOSTS_MAX = 20;
  private static readonly HOST =
    /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

  /** 저장소 프로젝트 (관리자가 만든다) */
  static open(spaceId: string, fields: Partial<Unchecked<ProjectRow>>, now: Date): Project {
    const item = new Project(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        kind: 'repo',
        name: '',
        slug: '',
        created_at: now,
        updated_at: now,
      },
      true,
    );
    item.accept(fields, Project.RULES);
    item.record(item.changed());
    return item;
  }

  /** 앱 프로젝트 (앱이 생길 때 서버가 만든다). 배포는 Moida 앱 */
  static openForApp(
    spaceId: string,
    appId: string,
    name: string,
    slug: string,
    now: Date,
  ): Project {
    const item = new Project(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        kind: 'app',
        app_id: appId,
        name: Project.appName(name),
        slug,
        deploy: 'moida_app',
        created_at: now,
        updated_at: now,
      },
      true,
    );
    item.record(item.changed());
    return item;
  }

  static restore(row: ProjectRow): Project {
    return new Project(row);
  }

  /** 앱의 이름은 프로젝트 이름 길이에 맞춘다 */
  static appName(name: string): string {
    return name.trim().slice(0, Project.NAME_MAX) || '앱';
  }

  get archived(): boolean {
    return (this.row.archived_at ?? null) !== null;
  }

  /** 관리자가 고친 칸을 적는다. 앱 프로젝트의 이름 · 주소 · 저장소 · 배포는 앱을 따라가서 고치지 못한다 */
  edit(changes: Partial<Unchecked<ProjectRow>>, now: Date): void {
    if (this.archived) throw new RuleViolation('보관한 프로젝트는 고칠 수 없어요');
    if (
      this.row.kind === 'app' &&
      Project.APP_FIXED.some((column) => changes[column] !== undefined)
    )
      throw new RuleViolation('앱 프로젝트의 이름 · 주소 · 배포는 앱 관리에서 바꿔요');
    const before = this.row;
    this.accept(changes, Project.RULES);
    if (this.row === before) return;
    if (Project.MAP_COLUMNS.some((c) => !Project.same(before[c], this.row[c])))
      this.put('map_by', 'owner');
    this.put('updated_at', now);
    this.record(this.changed());
  }

  /** 지도 · 스택 · 명령을 마지막으로 정한 쪽 (owner · agent, 아직 없으면 null) */
  get mapBy(): ProjectRow['map_by'] {
    return this.row.map_by ?? null;
  }

  /** 에이전트가 저장하려는 값이 관리자가 손으로 고친 것을 덮는가 (그러면 저장하지 않고 제안으로 올린다) */
  heldFor(changes: ProjectMapChanges): boolean {
    return this.mapBy === 'owner' && Object.keys(this.mapDiff(changes)).length > 0;
  }

  /** 받은 값 중 지금과 다른 칸 (규칙을 지난 값으로) */
  mapDiff(changes: ProjectMapChanges): ProjectMapChanges {
    const out: Record<string, unknown> = {};
    if (changes.map !== undefined && Project.RULES.map?.(changes.map) !== (this.row.map ?? ''))
      out.map = Project.RULES.map?.(changes.map);
    if (
      changes.stack !== undefined &&
      !Project.same(Project.RULES.stack?.(changes.stack), this.row.stack ?? [])
    )
      out.stack = Project.RULES.stack?.(changes.stack);
    if (
      changes.commands !== undefined &&
      !Project.same(Project.commandsOf(changes.commands), this.row.commands ?? {})
    )
      out.commands = Project.commandsOf(changes.commands);
    return out as ProjectMapChanges;
  }

  /** 에이전트의 지도 저장 (project_map_save) · 관리자가 승인한 지도 제안. 정한 쪽은 agent가 된다 */
  saveMap(changes: ProjectMapChanges, now: Date): void {
    if (this.archived) throw new RuleViolation('보관한 프로젝트는 고칠 수 없어요');
    // 바뀌는 칸이 없으면 정한 쪽도 그대로 (관리자가 고친 값과 같은 저장이 표시를 바꾸지 않게)
    if (Object.keys(this.mapDiff(changes)).length === 0) return;
    this.accept(changes, Project.RULES);
    this.put('map_by', 'agent');
    this.put('updated_at', now);
    this.record(this.changed());
  }

  /**
   * 러너가 저장소의 선언에서 읽은 환경 (project_map_save의 detected): 빈 스택 · 없는 명령만 채우고,
   * 필요한 호스트와 허용 목록에 없던 호스트는 본 대로 맞춘다. 누가 정했는지(map_by)는 바꾸지 않는다
   */
  noteDetected(found: ProjectDetected, now: Date): void {
    if (this.archived) return;
    const before = this.row;
    if ((this.row.stack ?? []).length === 0 && found.stack && found.stack.length > 0)
      this.accept({ stack: found.stack }, Project.RULES);
    if (found.commands) {
      const mine = Project.commandsOf(this.row.commands ?? {});
      const merged = { ...Project.commandsOf(found.commands), ...mine };
      if (!Project.same(merged, mine)) this.accept({ commands: merged }, Project.RULES);
    }
    for (const column of ['hosts', 'hosts_blocked'] as const) {
      // 허용 목록을 모르는 러너는 필요한 호스트만 알린다: 예전에 본 막힌 호스트는 지운다
      const hosts = found[column] ?? (column === 'hosts_blocked' && found.hosts ? [] : undefined);
      if (hosts !== undefined && !Project.same(Project.hostsOf(hosts), this.row[column] ?? []))
        this.put(column, Project.hostsOf(hosts));
    }
    if (this.row === before) return;
    this.put('updated_at', now);
    this.record(this.changed());
  }

  /** 지도 만들기를 맡긴다 (관리자): 저장소를 이은 저장소 프로젝트만. 코드 플러그인이 받아 설계 에이전트의 코드 작업을 연다 */
  requestMap(requestId: string, agentId: string): void {
    if (this.archived) throw new RuleViolation('보관한 프로젝트예요');
    const repoId = this.row.repo_id ?? null;
    if (this.row.kind !== 'repo' || repoId === null)
      throw new RuleViolation('저장소를 이은 프로젝트만 지도를 만들 수 있어요');
    this.record(
      new DomainEvent(Project.MAP_REQUESTED, 1, this.row.space_id, {
        projectId: this.id,
        repoId,
        requestId,
        agentId,
        name: this.row.name,
      }),
    );
  }

  /** 앱의 이름 · 주소가 바뀌었다 (app.app.changed). 같으면 그대로 */
  followApp(name: string, slug: string, now: Date): void {
    const next = Project.appName(name);
    if (this.archived || (this.row.name === next && this.row.slug === slug)) return;
    this.put('name', next);
    this.put('slug', slug);
    this.put('updated_at', now);
    this.record(this.changed());
  }

  /** 관리자의 보관: 저장소 프로젝트만 (앱 프로젝트는 앱을 지울 때 함께 보관된다) */
  archive(now: Date): void {
    if (this.row.kind === 'app') throw new RuleViolation('앱 프로젝트는 앱을 지우면 함께 보관돼요');
    this.shelve(now);
  }

  /** 지운 앱의 프로젝트를 보관한다. 이미 보관했으면 그대로 */
  archiveWithApp(now: Date): void {
    this.shelve(now);
  }

  view(): ProjectView {
    return new ProjectView(this.row);
  }

  private shelve(now: Date): void {
    if (this.archived) return;
    this.put('archived_at', now);
    this.put('updated_at', now);
    this.record(this.changed());
  }

  private changed(): DomainEvent {
    return new DomainEvent(Project.CHANGED, 1, this.row.space_id, {
      projectId: this.id,
      kind: this.row.kind,
      archived: this.archived,
    });
  }

  private static same(a: unknown, b: unknown): boolean {
    const sorted = (v: unknown) =>
      typeof v === 'object' && v !== null && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)))
        : (v ?? null);
    return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
  }

  /** 호스트 이름 목록 (소문자, 겹치는 것은 하나로). 호스트 이름이 아닌 것은 뺀다 */
  private static hostsOf(value: readonly string[]): readonly string[] {
    const hosts = value.map((h) => h.trim().toLowerCase()).filter((h) => Project.HOST.test(h));
    return [...new Set(hosts)].slice(0, Project.HOSTS_MAX);
  }

  /** 명령: 이름(test · build · dev …) → 명령 한 줄. 빈 줄은 뺀다 */
  private static commandsOf(value: unknown): Readonly<Record<string, string>> {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      throw new RuleViolation('명령은 이름과 명령 한 줄의 묶음이에요');
    const lines: Record<string, string> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      const name = key.trim();
      const line = typeof raw === 'string' ? raw.trim() : null;
      if (line === '') continue;
      if (!Project.COMMAND_NAME.test(name))
        throw new RuleViolation('명령 이름은 영문 소문자로 시작하는 20자까지예요 (예: test)');
      if (line === null || line.length > Project.COMMAND_MAX || /[\r\n]/.test(line))
        throw new RuleViolation(`명령은 ${Project.COMMAND_MAX}자까지의 한 줄이에요`);
      lines[name] = line;
    }
    if (Object.keys(lines).length > Project.COMMANDS_MAX)
      throw new RuleViolation(`명령은 ${Project.COMMANDS_MAX}개까지예요`);
    return lines;
  }
}
