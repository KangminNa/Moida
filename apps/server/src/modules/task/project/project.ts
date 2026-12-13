import {
  BaseEntity,
  type ColumnRules,
  DomainEvent,
  type ErrorMarkView,
  RuleViolation,
  TableEntity,
  type Unchecked,
  ValueList,
} from '../../platform';
import { SelfFixPolicy } from '../self-fix/self-fix.policy';
import { PROJECT_DEPLOY, type ProjectKind, type ProjectNew, type ProjectRow } from '../task.tables';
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
// 저장소 프로젝트(repo) · 일반 프로젝트(plain, 저장소 없이 디자인 · 브라우저 작업)는 관리자가 만든다.
// 옛 앱 프로젝트(app) · 뉴스레터 프로젝트(newsletter, 2026-12-06 그만둠)는 남은 줄뿐이고 보관했다.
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
    self_fix: (value) => value,
  };

  /** 지도와 함께 다루는 칸: 관리자가 손으로 고치면 에이전트가 덮지 못한다 (원칙 3, map_by) */
  static readonly MAP_COLUMNS = ['map', 'stack', 'commands'] as const;
  static readonly HOSTS_MAX = 20;
  private static readonly HOST =
    /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

  /** 관리자가 만드는 종류 */
  static readonly OPEN_KINDS: readonly ProjectKind[] = ['repo', 'plain'];
  /** 그만둔 배포 (K3a, 2026-12-06): 남은 줄의 값으로만, 새로 고르지 못한다 */
  private static readonly RETIRED_DEPLOY = 'moida_app';

  /** 저장소 · 일반 프로젝트 (관리자가 만든다) */
  static open(
    spaceId: string,
    fields: Partial<Unchecked<ProjectRow>>,
    now: Date,
    kind = 'repo',
  ): Project {
    const open = Project.OPEN_KINDS.find((k) => k === kind);
    if (!open) throw new RuleViolation('종류는 repo · plain 중 하나예요').because('project_kind');
    const item = new Project(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        kind: open,
        name: '',
        slug: '',
        created_at: now,
        updated_at: now,
      },
      true,
    );
    item.assertDeploy(fields.deploy);
    item.accept(
      { ...fields, slug: fields.slug ?? Project.slugOf(fields.name, item.id) },
      Project.RULES,
    );
    if (open === 'repo' && (item.row.repo_id ?? null) === null)
      throw new RuleViolation('저장소를 골라 주세요').because('repo_required');
    item.assertSelfFix();
    item.record(item.changed());
    return item;
  }

  /**
   * 주소를 정하지 않고 만들 때의 주소 (K3a): 이름의 영문 소문자 · 숫자를 하이픈으로 잇고, 남는 것이 없으면 p-<id 앞 6자>.
   * 쓰는 주소면 서버가 attempt로 -2, -3 …을 붙인다 (`withSuffix`)
   */
  static slugOf(name: unknown, id: string): string {
    const base = String(name ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, Project.SLUG_MAX)
      .replace(/-+$/, '');
    return base.length >= 2 ? base : `p-${id.replace(/-/g, '').slice(0, 6)}`;
  }

  /** 자동으로 정한 주소가 겹칠 때 뒤에 -n을 붙인다 (만들기 전에만) */
  withSuffix(base: string, n: number): void {
    const tail = `-${n}`;
    const head = base.slice(0, Project.SLUG_MAX - tail.length).replace(/-+$/, '');
    this.accept({ slug: `${head}${tail}` }, Project.RULES);
  }

  /** 그만둔 배포는 새로 고르지 못한다. 이미 그 값인 줄은 그대로 둔다 */
  private assertDeploy(value: unknown): void {
    if (value === Project.RETIRED_DEPLOY && this.row.deploy !== Project.RETIRED_DEPLOY)
      throw new RuleViolation('Moida 앱 배포는 그만뒀어요').because('deploy_retired');
  }

  static restore(row: ProjectRow): Project {
    return new Project(row);
  }

  /** 대화 하나의 프로젝트(plain): 대화 이름을 바꾸면 함께 바뀐다 (ProjectStart.rename) */
  get plain(): boolean {
    return this.row.kind === 'plain';
  }

  get archived(): boolean {
    return (this.row.archived_at ?? null) !== null;
  }

  /** 관리자가 고친 칸을 적는다 */
  edit(changes: Partial<Unchecked<ProjectRow>>, now: Date): void {
    if (this.archived) throw new RuleViolation('보관한 프로젝트는 고칠 수 없어요');
    const before = this.row;
    this.assertDeploy(changes.deploy);
    this.accept(changes, Project.RULES);
    if (this.row === before) return;
    this.assertSelfFix();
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

  /**
   * 저장소 잇기 (2026-12-07, docs/코드작업.md 9h): Moda가 대화에서 찾거나 만든 저장소를 잇는다.
   * 비었으면 잇고, 같으면 그대로, 다른 저장소가 이어져 있으면 사람이 승인한 바꾸기(replace)일 때만 바꾼다 (원칙 3)
   */
  linkRepo(repoId: string, replace: boolean, now: Date): 'linked' | 'same' | 'taken' {
    if (this.archived) throw new RuleViolation('보관한 프로젝트예요');
    const current = this.row.repo_id ?? null;
    if (current === repoId) return 'same';
    if (current !== null && !replace) return 'taken';
    this.accept({ repo_id: repoId }, Project.RULES);
    this.put('updated_at', now);
    this.record(this.changed());
    return 'linked';
  }

  /** Moida 고치기 프로젝트 (2026-12-12): Moida의 저장소를 이은 저장소 프로젝트만. 공간에 하나 (projects_self_fix) */
  private assertSelfFix(): void {
    if (this.row.self_fix && (this.row.kind !== 'repo' || (this.row.repo_id ?? null) === null))
      throw new RuleViolation('저장소를 이어야 고치기를 켜요').because('self_fix_repo');
  }

  /** 모인 오류 하나를 Moda에게 고쳐 달라고 맡긴다 (2026-12-12, self_fix 일). 오류의 회차마다 일 하나 (요청 id) */
  askSelfFix(mark: ErrorMarkView): void {
    const repoId = this.row.repo_id ?? null;
    if (this.archived || !this.row.self_fix || repoId === null)
      throw new RuleViolation('고치기를 켠 프로젝트가 아니에요').because('self_fix_off');
    const asked = SelfFixPolicy.requestOf(mark, this.id, repoId);
    this.record(new DomainEvent('task.task.requested', 1, this.row.space_id, asked));
  }

  /** 관리자의 보관 (앱 프로젝트는 2026-12-05 S9에 앱과 함께 코드를 지웠다: 남은 줄도 보관할 수 있다) */
  archive(now: Date): void {
    if (this.archived) return;
    this.put('archived_at', now);
    this.put('updated_at', now);
    this.record(this.changed());
  }

  view(): ProjectView {
    return new ProjectView(this.row);
  }

  private changed(): DomainEvent {
    return new DomainEvent(Project.CHANGED, 1, this.row.space_id, {
      projectId: this.id,
      name: this.row.name,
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
