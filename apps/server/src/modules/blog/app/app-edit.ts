import {
  Conflict,
  RuleViolation,
  type SettingChangeInput,
  type SettingShape,
  type Sql,
} from '../../platform';
import { App } from './app';
import { CreateAppInput, UpdateAppInput } from './app.input';
import { AppRepository } from './app.repository';

/**
 * 앱 만들기 · 고치기 한 번을 부르는 쪽의 트랜잭션에서 (MenuEdit과 같은 모양).
 * 관리자의 만들기 · 고치기(AppService), 설정 바꾸기 제안의 미리 해 보기, 승인 뒤 적용이 같은 줄을 지난다.
 * 저장은 save가 한다 (미리 해 보기는 부르지 않는다). 시작 메뉴는 2026-12-02(Moida 2 S5c)에 없앴다: 메뉴는 앱 코드의 화면이다
 */
export class AppEdit {
  /**
   * 대화로 바꾸는 앱 (get_settings apps · propose_setting app). 종류는 만들 때만, 공개 여부 · 첫 화면 고정은 없다.
   * 편집 방침은 스토어 2단계. 앱의 운영 팀(운영 팀장 · new_team)은 없앴다 (2026-11-21 팀 없는 에이전트: 대표가 누구에게나 맡긴다)
   */
  static readonly SETTING: SettingShape = {
    setting: 'app',
    list: 'apps',
    ops: ['create', 'edit'],
    fields: ['name', 'slug', 'kind', 'description', 'sort', 'policy'],
    target: 'id',
    versioned: true,
    grants: [],
  };

  private readonly apps: AppRepository;
  private app: App | null = null;

  constructor(
    tx: Sql,
    private readonly spaceId: string,
    /** 공통 앱 도메인이 있다 (App.edit의 shared) */
    private readonly shared = false,
  ) {
    this.apps = new AppRepository(tx);
  }

  /** 새 앱(비공개, 아직 저장 전). 종류는 칸에 적기만 한다 (2026-11-28: 기능은 선언서로, 만든 뒤에는 종류 칸을 읽지 않는다) */
  async create(req: CreateAppInput, now: Date): Promise<App> {
    const app = App.open(this.spaceId, req.kind ?? App.PLAIN, req.fields, now);
    await this.assertFree(app.slug, null);
    this.app = app;
    return app;
  }

  /** siteHost: 기본 도메인의 호스트 (도메인을 바꿀 때만 쓴다, 스토어 3-0) */
  async update(req: UpdateAppInput, now: Date, siteHost: string | null = null): Promise<App> {
    const app = await this.apps.lock(this.spaceId, req.id);
    app.assertVersion(req.version);
    app.edit(req.changes, now, this.shared);
    await this.assertFree(app.slug, app.id);
    if (req.domain !== undefined) {
      app.setDomain(req.domain, siteHost, now);
      if (app.domain !== null && (await this.apps.domainTaken(app.domain, app.id)))
        throw new Conflict('다른 앱이 쓰는 도메인이에요');
    }
    this.app = app;
    return app;
  }

  /** 설정 바꾸기 하나: body는 get_settings와 같은 칸, key는 만들기의 requestId */
  apply(change: SettingChangeInput, now: Date): Promise<App> {
    const { kind, ...fields } = change.body;
    if ('visibility' in fields || 'home' in fields || 'domain' in fields)
      throw new RuleViolation('공개 여부 · 첫 화면 · 도메인은 관리자가 앱 관리에서 바꿔요');
    if (change.op === 'create')
      return this.create(CreateAppInput.from({ ...fields, kind, requestId: change.key }), now);
    if (kind !== undefined) throw new RuleViolation('앱의 종류는 만들 때만 정해요');
    return this.update(
      UpdateAppInput.from(String(change.targetId), { ...fields, version: change.version }),
      now,
    );
  }

  /** 준비한 앱을 저장한다 */
  async save(): Promise<void> {
    if (!this.app) throw new Error('저장할 앱이 없어요');
    await this.apps.save(this.app);
  }

  /** 다른 앱이 쓰는 주소면 409 (저장 때의 UNIQUE와 같은 판단을 미리 해 보기에서도 하려고) */
  private async assertFree(slug: string, exceptId: string | null): Promise<void> {
    if (await this.apps.slugTaken(this.spaceId, slug, exceptId))
      throw new Conflict('이미 쓰는 앱 주소예요');
  }
}
