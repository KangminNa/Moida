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

// 프로젝트 하나 (task.projects, docs/운영.md 13.2): 소프트웨어 하나의 작업 단위.
// 저장소 프로젝트(repo)는 관리자가 만들고, 앱 프로젝트(app)는 앱이 생길 때 서버가 만들어 앱의 이름 · 주소를 따라간다.
// 지도(map) · 스택 · 명령은 그 프로젝트의 대화에서 도는 일의 지시문에 실린다. 지우지 않고 보관한다 (archived_at)
export class Project extends TableEntity<ProjectRow, ProjectNew> {
  static readonly CHANGED = 'task.project.changed';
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
    this.put('updated_at', now);
    this.record(this.changed());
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
