import { ArchiveFile, type ArchiveRecord, BaseEntity, Blob } from '../../platform';
import {
  POST_ALIGN,
  POST_STATUS,
  type PostNew,
  type PostRevisionNew,
  type PostStatus,
} from '../blog.tables';
import { PostContent } from './post-content';
import { SlugPolicy } from './slug.policy';

/** blog/posts/<연도>/<주소>.md 하나. 지금 판이 첫 판이 되고, 찾기용 글은 저장할 때와 같은 PostContent로 다시 만든다 */
export class RestoredPost extends BaseEntity {
  private static readonly FILE_REFERENCE = /\/api\/files\/([0-9a-f]{64})/g;
  private static readonly KNOWN: ReadonlySet<string> = new Set([
    'moida_format',
    'moida_type',
    'moida_id',
    'title',
    'slug',
    'status',
    'published',
    'moida_app',
    'moida_main_wiki',
    'moida_ref_wikis',
    'moida_assets',
    'moida_menu',
    'moida_issue',
    'moida_issue_order',
    'tags',
    'align',
  ]);
  /** 복원한 첫 판을 만든 쪽 (post_revisions.actor_type) */
  private static readonly SYSTEM = 'system';
  private static readonly DRAFT: PostStatus = 'draft';

  private constructor(
    /** 글 행. 공간은 넣을 때 정해진다 */
    private readonly fields: Omit<PostNew, 'space_id'>,
    /** 첫 판 */
    readonly revision: PostRevisionNew,
    readonly refWikiIds: readonly string[],
    /** 이 글에 붙은 사진의 해시 */
    readonly photos: readonly string[],
  ) {
    super(fields.id, 1);
  }

  static read(record: ArchiveRecord): RestoredPost {
    const content = record.attempt(() => PostContent.write(record.text('title'), record.body));
    const publishedAt = record.date('published');
    const fields = {
      id: record.id(),
      slug: record.attempt(() => SlugPolicy.check(record.text('slug'))),
      status: record.oneOf('status', POST_STATUS),
      title: content.title,
      excerpt: content.excerpt,
      head_text: content.searchText,
      tags: record.texts('tags'),
      align: record.has('align') ? record.oneOf('align', POST_ALIGN) : 'left',
      main_wiki_id: record.optionalId('moida_main_wiki'),
      app_id: record.optionalId('moida_app'),
      menu_id: record.optionalId('moida_menu'),
      issue_id: record.optionalId('moida_issue'),
      issue_order: record.optionalNumber('moida_issue_order'),
      published_at: publishedAt,
    };
    if (fields.menu_id !== null && fields.issue_id !== null)
      throw record.problem('메뉴와 호에 함께 든 글은 없어요');
    const refWikiIds = record.ids('moida_ref_wikis');
    // 첫 판의 때. 임시 글의 연도 폴더가 이 값으로 정해지므로 내보낼 때 경로가 그대로다
    const writtenAt = publishedAt ?? record.createdAt;
    const photos = RestoredPost.photosOf(record);
    const meta = ArchiveFile.metaOf(record.unknownKeys(RestoredPost.KNOWN));
    const revisionId = BaseEntity.newId();
    return new RestoredPost(
      { ...fields, head_revision_id: revisionId, updated_at: writtenAt, meta },
      {
        id: revisionId,
        post_id: fields.id,
        seq: 1,
        title: content.title,
        body_md: content.body,
        actor_type: RestoredPost.SYSTEM,
        created_at: writtenAt,
      },
      refWikiIds,
      photos,
    );
  }

  get slug(): string {
    return this.fields.slug;
  }

  /** 든 앱 (moida_app). 앱 밖의 글은 null */
  get appId(): string | null {
    return this.fields.app_id ?? null;
  }

  /** 올린 메뉴 (moida_menu, 2026-11-28). 호에 든 글은 호의 메뉴를 따른다 */
  get menuId(): string | null {
    return this.fields.menu_id ?? null;
  }

  /** 든 호 (moida_issue) */
  get issueId(): string | null {
    return this.fields.issue_id ?? null;
  }

  /** 방문자에게 보이는 상태인가 (공개 · 링크 공개): 앱 안의 글만 그럴 수 있다 */
  get shown(): boolean {
    return this.fields.status !== RestoredPost.DRAFT;
  }

  /** 이 공간에 넣을 글 행. appId: 넣을 앱 (옛 백업은 기본 앱: 메뉴 · 호도 없다) */
  rowIn(spaceId: string, appId: string | null): PostNew {
    const former = appId !== this.fields.app_id;
    return {
      ...this.fields,
      space_id: spaceId,
      app_id: appId,
      ...(former ? { menu_id: null, issue_id: null, issue_order: null } : {}),
    };
  }

  /** 글에 붙은 사진. 목록이 없는 옛 백업은 본문이 쓰는 사진(/api/files/<해시>)으로 알아낸다 */
  private static photosOf(record: ArchiveRecord): readonly string[] {
    if (!record.has('moida_assets'))
      return [
        ...new Set([...record.body.matchAll(RestoredPost.FILE_REFERENCE)].map((m) => m[1] ?? '')),
      ];
    const hashes = record.texts('moida_assets');
    const bad = hashes.find((hash) => !Blob.isHash(hash));
    if (bad !== undefined) throw record.problem(`moida_assets의 해시가 틀렸어요: ${bad}`);
    return [...new Set(hashes)];
  }
}
