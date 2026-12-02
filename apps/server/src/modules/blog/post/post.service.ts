import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  Conflict,
  Database,
  DomainError,
  EntityService,
  Idempotency,
  Lookups,
  RuleViolation,
  SensitivePolicy,
  type Sql,
  type VersionTarget,
} from '../../platform';
import { AppRepository } from '../app/app.repository';
import { MenuRepository } from '../menu/menu.repository';
import { Post } from './post';
import type {
  BulkPostsInput,
  CreatePostInput,
  PostMenuInput,
  PostStatusInput,
  PostVersionInput,
  SaveDraftInput,
  SavePostInput,
} from './post.input';
import { PostRepository } from './post.repository';
import { BulkPostsView } from './post.view';
import { PostContent } from './post-content';
import { PostPublish } from './post-publish.policy';
import { SlugPolicy } from './slug.policy';

// 글 쓰기: 새 글, 고쳐 쓰기(새 판), 공개 범위, 휴지통·되살리기. 관리 화면의 편집기가 부른다.
// 결재한 공개는 에이전트가 publishApproved로 부른다.
// AI 도구의 초안은 saveDraft 하나로 온다. 무엇을 할 수 있는지는 Post가 정한다: 공개된 글은 주인만 고친다.
// 초안의 제목 · 본문은 판이 되기 전에 민감정보를 지운다 (판은 고칠 수 없다). 주인이 편집기로 쓴 글은 그대로 둔다.
@Injectable()
export class PostService extends EntityService<Post> {
  private static readonly CREATE = 'create_post';
  private static readonly DRAFT = 'blog_save_draft';
  private static readonly PUBLISH = 'publish_approved';

  constructor(
    db: Database,
    private readonly sensitive: SensitivePolicy,
    private readonly lookups: Lookups,
  ) {
    super(db);
  }

  protected store(tx: Sql): PostRepository {
    return new PostRepository(tx);
  }

  /** 같은 requestId가 다시 오면 처음 만든 글을 그대로 돌려준다 (두 번 눌러도 글은 하나) */
  async create(actor: Actor, req: CreatePostInput): Promise<Post> {
    actor.assertCan(Actor.WRITE);
    const spaceId = Post.spaceOf(actor);
    const content = PostContent.write(req.title, req.body);
    return this.transaction(async (tx) => {
      const posts = new PostRepository(tx);
      const once = new Idempotency(tx, actor.id ?? spaceId, req.requestId, PostService.CREATE);
      const before = await once.previous();
      if (before) return posts.load(spaceId, String(before.postId));
      const manual = req.fields.slug ?? null;
      const wanted = SlugPolicy.wanted(manual, content.title);
      const taken = await posts.takenSlugs(spaceId, wanted, null);
      const slug = SlugPolicy.pick(wanted, taken, manual !== null);
      const now = new Date();
      const post = Post.open(actor, content, { ...req.fields, slug }, req.requestId, now);
      if (req.appId !== null)
        post.placeIn(await this.appOf(tx, spaceId, req.appId), null, actor, now);
      await posts.save(post);
      await once.remember({ postId: post.id });
      return post;
    });
  }

  /**
   * 앱 · 메뉴에 올리기 · 빼기 (2차 6단계 · 스토어 1단계, 관리자). 메뉴를 주면 그 메뉴의 앱, 메뉴 없이 appId를 주면 그 앱
   * (null은 앱에서 빼기, 보내지 않으면 지금 앱 그대로). 메뉴가 받는 종류인지는 Post · Menu가 본다
   */
  async placeInMenu(actor: Actor, req: PostMenuInput): Promise<Post> {
    actor.assertOwner();
    const spaceId = Post.spaceOf(actor);
    return this.transaction(async (tx) => {
      const posts = new PostRepository(tx);
      const post = await posts.lock(spaceId, req.id);
      post.assertVersion(req.version);
      const app = req.appId === undefined ? post.appId : await this.appOf(tx, spaceId, req.appId);
      post.placeIn(app, await this.menuOf(tx, spaceId, req.menuId), actor, new Date());
      await posts.save(post);
      return post;
    });
  }

  /**
   * blog_save_draft의 놓기 (스토어 2단계): menu_id가 있으면 그 메뉴(null은 메뉴에서 빼고 앱은 그대로, app_id가 있으면 그 앱),
   * 없으면 app_id의 앱(지금 앱과 같으면 메뉴를 두고 그대로). 함께 보낸 앱이 메뉴의 앱이 아니면 422
   */
  private async placeDraft(
    tx: Sql,
    spaceId: string,
    post: Post,
    req: SaveDraftInput,
    actor: Actor,
    now: Date,
  ): Promise<void> {
    if (req.menuId === undefined && req.appId === post.appId) return;
    const menu = req.menuId === undefined ? null : await this.menuOf(tx, spaceId, req.menuId);
    menu?.assertInApp(req.appId);
    const appId =
      menu?.appId ??
      (req.appId === undefined ? post.appId : await this.appOf(tx, spaceId, req.appId));
    post.placeIn(appId, menu, actor, now);
  }

  /**
   * 초안을 호에 넣기 · 빼기 (2차 6단계): 발행 전의 호에만.
   * 이미 그 호에 든 글은 순서를 그대로 둔다
   */
  private async intoIssue(
    tx: Sql,
    spaceId: string,
    post: Post,
    issueId: string | null,
    actor: Actor,
    now: Date,
  ): Promise<void> {
    if (issueId === null) return post.joinIssue(null, null, 0, actor, now);
    const slot = await new PostRepository(tx).issueSlot(spaceId, issueId);
    if (slot.status !== 'draft') throw new RuleViolation('이미 발행한 호예요');
    await new MenuRepository(tx).holder(spaceId, slot.menu_id);
    if (post.issueId !== slot.id) post.joinIssue(slot.id, slot.app_id, slot.next, actor, now);
  }

  /** 올릴 메뉴 (공유 잠금: 올리는 동안 지워지지 않게). null은 빼기 */
  private menuOf(tx: Sql, spaceId: string, menuId: string | null) {
    return menuId === null ? Promise.resolve(null) : new MenuRepository(tx).holder(spaceId, menuId);
  }

  /** 넣을 앱 (공유 잠금: 넣는 동안 지워지지 않게, 이 공간의 앱만. 어느 앱이든 글을 넣는다, 2026-11-28). null은 빼기 */
  private async appOf(tx: Sql, spaceId: string, appId: string | null): Promise<string | null> {
    if (appId === null) return null;
    return (await new AppRepository(tx).holder(spaceId, appId)).id;
  }

  /** 고쳐 쓰기: 제목·본문이 바뀌었으면 새 판. 주소를 보내지 않으면 지금 그대로 */
  async save(actor: Actor, req: SavePostInput): Promise<Post> {
    actor.assertCan(Actor.WRITE);
    const spaceId = Post.spaceOf(actor);
    const content = PostContent.write(req.title, req.body);
    return this.transaction(async (tx) => {
      const posts = new PostRepository(tx);
      const post = await posts.lock(spaceId, req.id);
      post.assertVersion(req.version);
      const wanted = SlugPolicy.check(req.changes.slug ?? post.slug);
      const slug = SlugPolicy.pick(wanted, await posts.takenSlugs(spaceId, wanted, post.id), true);
      const now = new Date();
      post.edit(content, { ...req.changes, slug }, actor, now);
      await posts.save(post);
      return post;
    });
  }

  /**
   * AI 도구의 초안: post_id가 없으면 새 초안, 있으면 그 초안을 고친다. 주소·정렬은 건드리지 않는다.
   * 응답을 못 받아 같은 request_id로 다시 보내면 처음 저장한 글을 돌려준다.
   * request_id는 AI가 만들어서, 다른 작업에서 같은 값을 써도 앞 글이 돌아오지 않게 작업마다 센다.
   */
  async saveDraft(actor: Actor, req: SaveDraftInput): Promise<Post> {
    actor.assertCan(Actor.WRITE);
    const spaceId = Post.spaceOf(actor);
    const [title] = this.sensitive.scrub('title', req.title);
    const [body] = this.sensitive.scrub('body', req.body);
    const content = PostContent.write(title, body);
    const scope = actor instanceof AgentActor ? actor.taskId : (actor.id ?? spaceId);
    // 대화마다 글 하나 (2026-12-01): 대화의 일이 새 글을 만들려 하면 그 대화의 일들을 task에 묻는다
    const task = req.postId === null ? actor.runTask() : null;
    const chatTasks = task
      ? [...(await this.lookups.visible('chat-tasks', actor, [task])).keys()]
      : [];
    return this.transaction(async (tx) => {
      const posts = new PostRepository(tx);
      const once = new Idempotency(tx, scope, req.requestId, PostService.DRAFT);
      const before = await once.previous();
      if (before) return posts.load(spaceId, String(before.postId));
      const now = new Date();
      let post: Post;
      if (req.postId === null) {
        await this.assertOnePerChat(posts, spaceId, chatTasks, req);
        const wanted = SlugPolicy.fromTitle(content.title);
        const slug = SlugPolicy.pick(wanted, await posts.takenSlugs(spaceId, wanted, null), false);
        post = Post.open(actor, content, { ...req.changes, slug }, req.requestId, now);
      } else {
        post = await posts.lock(spaceId, req.postId);
        post.assertVersion(req.baseVersion ?? 0);
        post.edit(content, req.changes, actor, now);
      }
      if (req.menuId !== undefined || req.appId !== undefined)
        await this.placeDraft(tx, spaceId, post, req, actor, now);
      if (req.issueId !== undefined)
        await this.intoIssue(tx, spaceId, post, req.issueId, actor, now);
      await posts.save(post);
      await once.remember({ postId: post.id });
      return post;
    });
  }

  /** 같은 대화가 그 앱에 만든 비공개 글이 있으면 새 글을 만들지 않고 그 글을 고치게 한다 (409) */
  private async assertOnePerChat(
    posts: PostRepository,
    spaceId: string,
    chatTasks: readonly string[],
    req: SaveDraftInput,
  ): Promise<void> {
    if (chatTasks.length === 0) return;
    const open = await posts.openInTasks(spaceId, chatTasks, {
      appId: req.appId ?? null,
      menuId: req.menuId ?? null,
    });
    if (open)
      throw new Conflict(
        `이 대화의 비공개 글을 고쳐요: ${open.id} (v${open.version}). post_id와 base_version으로 고쳐 주세요`,
      );
  }

  changeStatus(actor: Actor, req: PostStatusInput): Promise<Post> {
    return this.changeAsWriter(actor, req, (post) =>
      post.changeStatus(req.status, actor, new Date()),
    );
  }

  /**
   * 주인이 결재한 공개. 글을 먼저 잠근다: 같은 결재가 겹쳐 와도 뒤쪽은 앞의 결과를 보고 그대로 다시 낸다.
   * 공개할 수 있는지는 Post가 정하고, 바뀐 내용과 결과 이벤트는 함께 커밋된다.
   */
  async publishApproved(actor: Actor, postId: string, targetVersion: number): Promise<void> {
    const approvalId = PostPublish.approvalOf(actor);
    const spaceId = Post.spaceOf(actor);
    await this.transaction(async (tx) => {
      const posts = new PostRepository(tx);
      const post = await posts.lockOrNull(spaceId, postId);
      const once = new Idempotency(tx, spaceId, approvalId, PostService.PUBLISH);
      const before = await once.previous();
      if (before) return posts.announce(PostPublish.sameResult(spaceId, before));
      const result = post
        ? post.publishApproved(actor, targetVersion, new Date())
        : PostPublish.failed(spaceId, postId, approvalId, PostPublish.NO_POST);
      if (post) await posts.save(post);
      await posts.announce(result);
      await once.remember(result.toJSON());
    });
  }

  trash(actor: Actor, req: PostVersionInput): Promise<Post> {
    return this.changeAsWriter(actor, req, (post) => post.trash(actor, new Date()));
  }

  /** 보관함의 일괄 지우기 (2026-11-23): 고른 글을 휴지통으로 (주인만). 없거나 이미 휴지통이면 넘어간다. 보낸 수 */
  async trashMany(actor: Actor, ids: readonly string[]): Promise<number> {
    actor.assertOwner();
    const spaceId = Post.spaceOf(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const posts = new PostRepository(tx);
      const live = await posts.lockLive(spaceId, ids);
      for (const post of live) {
        post.trash(actor, now);
        await posts.save(post);
      }
      return live.length;
    });
  }

  /**
   * 앱 관리 › 글의 한꺼번에 (2026-12-01, 관리자만): 고른 글을 공개하거나 휴지통으로. 관리자가 누른 것이 곧 승인이다.
   * 공개는 글마다 따로 해서 하나가 막혀도(앱 밖 · 이미 공개 · 없는 글) 나머지는 된다. 막힌 글은 까닭과 함께 돌려준다
   */
  async bulk(actor: Actor, req: BulkPostsInput): Promise<BulkPostsView> {
    actor.assertOwner();
    if (req.action === 'trash') {
      await this.trashMany(actor, req.ids);
      return new BulkPostsView(req.ids, []);
    }
    const spaceId = Post.spaceOf(actor);
    const done: string[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const id of req.ids) {
      try {
        await this.transaction(async (tx) => {
          const posts = new PostRepository(tx);
          const post = await posts.lock(spaceId, id);
          post.changeStatus(Post.PUBLISHED, actor, new Date());
          await posts.save(post);
        });
        done.push(id);
      } catch (e) {
        if (!(e instanceof DomainError)) throw e;
        failed.push({ id, error: e.message });
      }
    }
    return new BulkPostsView(done, failed);
  }

  recover(actor: Actor, req: PostVersionInput): Promise<Post> {
    return this.changeAsWriter(actor, req, (post) => post.recover(actor, new Date()));
  }

  /** 글을 쓸 수 있는 요청자만 지나간다. 주인만 할 수 있는 일은 Post가 막는다 */
  private changeAsWriter(
    actor: Actor,
    target: VersionTarget,
    apply: (post: Post) => void,
  ): Promise<Post> {
    actor.assertCan(Actor.WRITE);
    return this.change(Post.spaceOf(actor), target, apply);
  }
}
