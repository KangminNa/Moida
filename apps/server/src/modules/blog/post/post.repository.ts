import {
  Database,
  type DomainEvent,
  NotFound,
  Outbox,
  RuleViolation,
  TableRepository,
} from '../../platform';
import { postRevisions, posts } from '../blog.schema';
import type { PostRow } from '../blog.tables';
import { type LoadedPost, Post } from './post';

// blog.posts + post_revisions ↔ Post. 불러오기·잠그기·저장(바뀐 칸만)은 기반이 한다.
// 여기에는 지금 판과 함께 읽는 SQL, 주소 찾기, 딸린 표(판) 저장이 있다.
// lock은 휴지통 글도 잠근다. load는 같은 요청이 다시 왔을 때 처음 만든 글을 돌려주려고 잠그지 않고 읽는다.
export class PostRepository extends TableRepository<PostRow, Post> {
  protected readonly table = posts;
  protected readonly noun = '글';

  protected toEntity(row: LoadedPost): Post {
    return Post.restore(row);
  }

  /** 이 주소이거나 "이 주소-숫자"인 다른 글의 주소들 (휴지통 글 포함). 주소에는 %·_가 없다 (SlugPolicy) */
  async takenSlugs(spaceId: string, base: string, exceptId: string | null): Promise<Set<string>> {
    const rows = await this.sql<Pick<PostRow, 'slug'>[]>`
      SELECT slug FROM blog.posts
      WHERE space_id = ${spaceId} AND (slug = ${base} OR slug LIKE ${`${base}-%`})
        ${exceptId === null ? this.sql`` : this.sql`AND id <> ${exceptId}`}`;
    return new Set(rows.map((r) => r.slug));
  }

  /** 그사이 다른 글이 같은 주소를 차지했으면 사람이 읽을 오류로 */
  override async save(post: Post): Promise<void> {
    try {
      await super.save(post);
    } catch (error) {
      if (Database.isUniqueViolation(error, 'posts_space_id_slug_key'))
        throw new RuleViolation('이미 쓰는 주소예요 (휴지통 글 포함)');
      throw error;
    }
  }

  /** 글 저장과 따로 내는 이벤트 (결재 결과: 글이 없거나 바뀌지 않았어도 알려야 작업이 끝난다) */
  async announce(event: DomainEvent): Promise<void> {
    await new Outbox(this.sql).publish([event]);
  }

  /** 새 판을 넣는다 */
  protected override async saveParts(post: Post): Promise<void> {
    const revision = post.addedRevision;
    if (revision) await this.insertRows(postRevisions, revision.unsaved);
  }

  /**
   * 초안을 넣을 호 (blog_save_draft의 issue_id): 호의 메뉴 · 앱 · 상태와 맨 뒤 순서. 넣는 동안 호가 지워지지 않게 공유 잠금.
   * 없으면 NotFound
   */
  async issueSlot(
    spaceId: string,
    issueId: string,
  ): Promise<{ id: string; menu_id: string; app_id: string; status: string; next: number }> {
    const [row] = await this.sql<
      { id: string; menu_id: string; app_id: string; status: string; next: number }[]
    >`
      SELECT i.id, i.menu_id, m.app_id, i.status,
        (SELECT coalesce(max(p.issue_order), 0)::int + 1 FROM blog.posts p WHERE p.issue_id = i.id) AS next
      FROM blog.issues i JOIN blog.menus m ON m.id = i.menu_id
      WHERE i.space_id = ${spaceId} AND i.id = ${issueId} FOR SHARE OF i`;
    if (!row) throw new NotFound('호를 찾을 수 없어요');
    return row;
  }

  /** 호에 든 글을 호의 순서대로 잠근다 (2차 6단계: 호와 그 글을 한 번에 발행 · 호를 지우면 빼기). 휴지통 글도 */
  async lockInIssue(spaceId: string, issueId: string): Promise<Post[]> {
    const rows = await this.sql<LoadedPost[]>`
      ${this.columns()}
      WHERE p.issue_id = ${issueId} AND p.space_id = ${spaceId}
      ORDER BY p.issue_order, p.id FOR UPDATE OF p`;
    return rows.map((r) => this.toEntity(r));
  }

  /** 앱(이나 메뉴)에 든 휴지통의 글을 잠근다 (앱 · 메뉴를 지울 때 그 자리에서 뺀다, Post.unplaceTrashed) */
  async lockTrashedIn(
    spaceId: string,
    place: { appId: string } | { menuId: string },
  ): Promise<Post[]> {
    const rows = await this.sql<LoadedPost[]>`
      ${this.columns()}
      WHERE p.space_id = ${spaceId} AND p.deleted_at IS NOT NULL
        AND ${'appId' in place ? this.sql`p.app_id = ${place.appId}` : this.sql`p.menu_id = ${place.menuId}`}
      ORDER BY p.id FOR UPDATE OF p`;
    return rows.map((r) => this.toEntity(r));
  }

  /** 글 한 줄과 지금 판의 제목·본문, 판 수 */
  protected override select(spaceId: string, id: string, lock: boolean) {
    return this.sql`
      ${this.columns()}
      WHERE p.id = ${id} AND p.space_id = ${spaceId}
      ${lock ? this.sql`FOR UPDATE OF p` : this.sql``}`;
  }

  private columns() {
    return this.sql`
      SELECT p.*, r.title AS head_title, r.body_md AS head_body,
             (SELECT count(*) FROM blog.post_revisions x WHERE x.post_id = p.id)::int AS revision_count
      FROM blog.posts p LEFT JOIN blog.post_revisions r ON r.id = p.head_revision_id`;
  }

  /**
   * 같은 대화의 일이 이미 만든 비공개 글 (2026-12-01, 대화마다 글 하나): 휴지통 밖 · 공개 전, 그 앱(appId)이나
   * 그 메뉴의 앱(menuId)으로 좁힌다. 둘 다 없으면 앱을 가리지 않는다. 가장 최근에 고친 것 하나
   */
  async openInTasks(
    spaceId: string,
    taskIds: readonly string[],
    place: { appId: string | null; menuId: string | null },
  ): Promise<{ id: string; version: number } | null> {
    const app =
      place.appId !== null
        ? this.sql`AND app_id = ${place.appId}`
        : place.menuId !== null
          ? this.sql`AND app_id = (SELECT app_id FROM blog.menus WHERE id = ${place.menuId})`
          : this.sql``;
    const [row] = await this.sql<{ id: string; version: number }[]>`
      SELECT id, version FROM blog.posts
      WHERE space_id = ${spaceId} AND made_by_task = ANY(${taskIds as string[]}::uuid[])
        AND status = ${Post.DRAFT} AND deleted_at IS NULL ${app}
      ORDER BY updated_at DESC LIMIT 1`;
    return row ?? null;
  }

  /** 휴지통이 아닌 것만 골라 잠근다 (보관함의 일괄 지우기, 2026-11-23) */
  lockLive(spaceId: string, ids: readonly string[]): Promise<Post[]> {
    return this.find(
      { space_id: spaceId, id: [...ids], deleted_at: null },
      { order: ['id'], lock: true },
    );
  }
}
