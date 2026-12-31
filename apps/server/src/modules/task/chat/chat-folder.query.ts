import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  Conflict,
  Database,
  HubFolders,
  HubRepos,
  RuleViolation,
} from '../../platform';
import { RunnerRepository } from '../runner/runner.repository';
import { TaskEngine } from '../task/task-engine.policy';
import type { CreateChatInput, SendChatInput } from './chat.input';
import type { AskAgentInput } from './chat-ask.input';
import type { HubFoldersInput } from './chat-folder.input';
import { ChatFolderListView, ChatFolderView } from './chat-folder.view';
import { type ChatCopy, ChatPlace } from './chat-place.policy';
import { ChatRival } from './chat-rival.policy';
import { ChatRivals } from './chat-rivals';
import { type WorkFolderChoice, WorkFolderView } from './work-folder.view';

/** 기기나 할 일 카드가 고른 자리 */
type AskedPlace = Pick<AskAgentInput, 'workDir' | 'copy'> & Partial<Pick<AskAgentInput, 'rivals'>>;

// 작업 폴더 (L1 2026-12-20, docs/허브.md 5k장): 대화가 고른 컴퓨터의 폴더 하나.
// 권한은 hub의 표라 platform HubFolders로 묻는다 (사람이 그 컴퓨터에 준 파일 쓰기 권한이 덮어야 고를 수 있다)
@Injectable()
export class ChatFolderQuery extends BaseQuery {
  /** 폴더 목록에 싣는 최근 폴더 수 */
  private static readonly RECENT = 20;
  /** 같은 저장소인지 물어보는 폴더 수 */
  private static readonly SAME = 10;
  /** 저장소가 아니라 원본과 사본을 나눌 것이 없는 까닭 (RepoLook.reason) */
  private static readonly PLAIN: readonly string[] = ['not_a_repo', 'no_git'];

  constructor(
    db: Database,
    private readonly folders: HubFolders,
    private readonly repos: HubRepos,
  ) {
    super(db);
  }

  /**
   * 대화를 향할 수 있는 컴퓨터인가 (O5a): 자기 컴퓨터만 (403 not_mine. 관리자도 팀원의 컴퓨터는 고르지 못한다).
   * 팀원은 서버의 Moda를 쓰지 않는다 (422 team_needs_computer)
   */
  async assertAim(actor: Actor, hubId: string | null): Promise<void> {
    if (hubId !== null) await this.folders.granted(actor, hubId);
    else if (actor.ownerId !== null)
      throw new RuleViolation('일할 컴퓨터를 골라요').because('team_needs_computer');
  }

  /**
   * 대화에 둘 폴더를 다듬고 확인한다. null이면 폴더 없음.
   * 서버를 고른 대화면 work_dir_needs_hub, 그 컴퓨터의 파일 쓰기 권한이 덮지 않으면 work_dir_not_granted (422)
   */
  async checked(actor: Actor, hubId: string | null, raw: string | null): Promise<string | null> {
    actor.assertPerson();
    return this.within(actor, hubId, raw);
  }

  private async within(actor: Actor, hubId: string | null, raw: string | null) {
    if (raw === null || raw.trim() === '') return null;
    if (hubId === null)
      throw new RuleViolation('작업 폴더는 컴퓨터를 고른 대화에서만 써요').because(
        'work_dir_needs_hub',
      );
    const path = HubFolders.normalize(raw);
    const granted = await this.folders.granted(actor, hubId);
    if (HubFolders.modeOf(granted, path) !== 'write')
      throw new RuleViolation('그 폴더에 파일 쓰기 권한이 없어요').because('work_dir_not_granted');
    return path;
  }

  /** 새 대화의 폴더와, 청했으면 사본 (O2, docs/허브.md 5n). 사본의 수가 다 찼으면 422 workspace_limit */
  async placeFor(
    actor: Actor,
    hubId: string | null,
    {
      workDir: raw,
      copy: wish,
      rivals: wanted,
    }: Pick<CreateChatInput, 'workDir' | 'copy' | 'rivals'>,
    now: Date,
  ): Promise<{ workDir: string | null; copy: ChatCopy | null; rivals: ChatRivals | null }> {
    if (wanted.length > 0) actor.assertOwner();
    await this.assertAim(actor, hubId);
    const workDir = await this.checked(actor, hubId, raw);
    const rivals = await this.rivals(actor, wish === null ? null : hubId, wanted, 1);
    if (wish === null) return { workDir, copy: null, rivals };
    if (workDir === null || hubId === null) throw ChatFolderQuery.needsDir();
    if (wish.fetch) this.repos.open.assertTakes(hubId);
    await this.folders.assertCopyRoom(actor, hubId);
    return { workDir, copy: ChatPlace.copy(wish, now), rivals };
  }

  /**
   * 기기가 맡긴 새 대화의 폴더와 사본 (A2, docs/허브.md 5v). 사람이 고를 때와 같은 권한 · 같은 사본 수를 본다.
   * 폴더는 Moida 앱의 기기만 줄 수 있다 (대상 컴퓨터가 그 앱의 것이라). 후보도 관리자의 앱에서만
   */
  async askedPlace(
    actor: Actor,
    hubId: string | null,
    { workDir: raw, copy, rivals: wanted = [] }: AskedPlace,
    now: Date,
  ): Promise<{ workDir: string | null; copy: ChatCopy | null; rivals: ChatRivals | null }> {
    actor.assertCan(Actor.DELEGATE);
    if (wanted.length > 0) ChatRival.assertApp(actor);
    await this.assertAim(actor, hubId);
    const workDir = await this.within(actor, hubId, raw);
    const rivals = await this.rivals(actor, copy ? hubId : null, wanted, 1);
    if (!copy) return { workDir, copy: null, rivals };
    if (workDir === null || hubId === null) throw ChatFolderQuery.needsDir();
    await this.folders.assertCopyRoom(actor, hubId);
    return { workDir, copy: ChatPlace.copy(ChatPlace.HERE, now), rivals };
  }

  /** Moda가 도는 회차에서 고를 수 있는 폴더 (5d-11장): 쓰기를 받은 것만, 최근에 쓴 것부터 */
  async choices(actor: Actor, hubId: string): Promise<WorkFolderView> {
    const granted = await this.folders.granted(actor, hubId);
    const recent = await this.recent(actor.requireSpace(), hubId);
    const all = [...recent.map((r) => r.work_dir), ...granted.map((g) => g.path)];
    const paths = [...new Set(all)]
      .filter((path) => path !== '' && HubFolders.modeOf(granted, path) === 'write')
      .slice(0, ChatFolderQuery.SAME);
    const seen = await this.repos.open.reasonsOf(actor, hubId, paths);
    const lines = paths.flatMap((path, i): WorkFolderChoice[] => {
      const look = seen[i];
      if (look?.reason === 'no_folder') return [];
      return [{ path, copy: look?.reason === null, reason: look?.reason ?? null }];
    });
    const whole = granted.some((g) => g.path === '' && g.mode === 'write');
    return WorkFolderView.choices(lines, whole);
  }

  /**
   * Moda가 고른 폴더를 도는 회차에 붙일 수 있는가와 그 사본 (5d-11장). 저장소면 늘 사본에서 하고, 사본을 만들 수 없는 저장소는
   * 사람이 원본을 고치라고 한 때(direct)만. 저장소가 아닌 폴더는 그 폴더에서 바로 한다
   */
  async enterable(
    actor: Actor,
    hubId: string,
    raw: string,
    direct: boolean,
    now: Date,
  ): Promise<{ workDir: string; copy: ChatCopy | null }> {
    const workDir = await this.within(actor, hubId, raw);
    if (workDir === null) throw new RuleViolation('폴더를 적어요').because('work_dir_invalid');
    this.repos.open.assertTakes(hubId);
    const [look] = await this.repos.open.reasonsOf(actor, hubId, [workDir]);
    if (!look) throw new Conflict('컴퓨터가 답하지 않아요. 잠시 뒤 다시 해요').because('offline');
    const { reason } = look;
    if (reason === 'no_folder' || reason === 'not_granted')
      throw new RuleViolation('없거나 볼 수 없는 폴더예요').because(reason);
    if (reason === null) {
      await this.folders.assertCopyRoom(actor, hubId);
      return { workDir, copy: ChatPlace.copy(ChatPlace.HERE, now) };
    }
    if (!ChatFolderQuery.PLAIN.includes(reason) && !direct)
      throw new RuleViolation(
        reason === 'subfolder'
          ? '저장소 안의 폴더예요. 저장소의 맨 위 폴더를 골라요'
          : '사본을 만들 수 없는 저장소예요. 원본을 바로 고쳐도 되는지 관리자에게 물어요',
      ).because(reason);
    return { workDir, copy: null };
  }

  private static needsDir(): RuleViolation {
    return new RuleViolation('사본은 작업 폴더를 고른 대화에서만 써요').because('copy_needs_dir');
  }

  /** 이어 보내는 말을 후보 여럿에게 (O4b). 사본에서 도는 대화에서만 */
  async rivalsFor(actor: Actor, { id, rivals }: SendChatInput): Promise<ChatRivals | null> {
    actor.assertPerson();
    if (rivals.length === 0) return null;
    actor.assertOwner();
    const [chat] = await this.sql<{ hub: string | null }[]>`
      SELECT target_hub_id AS hub FROM task.chats
      WHERE space_id = ${actor.requireSpace()} AND id = ${id} AND workspace_id IS NOT NULL`;
    return this.rivals(actor, chat?.hub ?? null, rivals, 0);
  }

  /** 후보를 맡길 수 있는가 (맡길 수 있는 사람인지는 부르는 쪽이 먼저): 사본 · 켜진 컴퓨터 · 그 컴퓨터의 엔진 · 사본을 둘 자리 (more는 함께 만들 세션의 사본) */
  private async rivals(
    actor: Actor,
    hubId: string | null,
    wanted: SendChatInput['rivals'],
    more: number,
  ): Promise<ChatRivals | null> {
    if (wanted.length === 0) return null;
    const options = ChatRival.options(wanted);
    if (hubId === null)
      throw new RuleViolation('여럿에게 맡기기는 사본에서 일하는 세션에서만 써요').because(
        'rivals_need_copy',
      );
    if (!this.folders.splits(hubId))
      throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    const since = TaskEngine.liveSince(new Date());
    const runners = new RunnerRepository(this.sql);
    const live = await runners.liveEngines(actor.requireSpace(), since, hubId);
    const missing = options.find((o) => !live.includes(o.tool));
    if (missing)
      throw new RuleViolation(
        `그 컴퓨터에서 쓸 수 없는 엔진이에요: ${ChatRival.nameOf({ ...missing, model: '' })}`,
      ).because('engine_missing');
    await this.folders.assertCopyRoom(actor, hubId, options.length + more);
    return new ChatRivals(this.folders, options);
  }

  /**
   * GET /api/hubs/:id/folders: 그 컴퓨터에서 고를 수 있는 폴더 (받은 파일 권한 + 최근에 쓴 작업 폴더).
   * repo를 주면 그 저장소의 폴더를 앞에 둔다 (O5c 이어받기)
   */
  async list(
    actor: Actor,
    { hubId, repo }: Pick<HubFoldersInput, 'hubId' | 'repo'>,
  ): Promise<ChatFolderListView> {
    actor.assertPerson();
    const granted = await this.folders.granted(actor, hubId);
    const recent = await this.recent(actor.requireSpace(), hubId);
    const seen = new Set<string>();
    const lines: ChatFolderView[] = [];
    for (const r of recent) {
      const mode = HubFolders.modeOf(granted, r.work_dir);
      if (mode === null) continue; // 권한을 거둔 폴더는 고를 수 없다
      seen.add(r.work_dir);
      lines.push(new ChatFolderView(r.work_dir, mode, r.at));
    }
    for (const g of granted)
      if (g.path !== '' && !seen.has(g.path)) {
        seen.add(g.path);
        lines.push(new ChatFolderView(g.path, g.mode, null));
      }
    const same = repo === null ? null : await this.sameRepo(actor, hubId, lines, repo);
    return new ChatFolderListView(
      same === null ? lines : lines.map((l) => l.withSame(same.has(l.path))),
      granted.some((g) => g.path === '' && g.mode === 'write'),
    );
  }

  /** 그 컴퓨터의 대화가 최근에 쓴 폴더 */
  private recent(spaceId: string, hubId: string) {
    return this.sql<{ work_dir: string; at: Date }[]>`
      SELECT work_dir, max(updated_at) AS at FROM task.chats
       WHERE space_id = ${spaceId} AND target_hub_id = ${hubId} AND work_dir IS NOT NULL
         AND deleted_at IS NULL
       GROUP BY work_dir ORDER BY at DESC LIMIT ${ChatFolderQuery.RECENT}`;
  }

  /** 앞의 몇 폴더 가운데 그 저장소인 것 (컴퓨터가 꺼져 있으면 없음) */
  private async sameRepo(
    actor: Actor,
    hubId: string,
    lines: readonly ChatFolderView[],
    repo: string,
  ): Promise<ReadonlySet<string>> {
    const paths = lines
      .filter((l) => l.granted === 'write')
      .slice(0, ChatFolderQuery.SAME)
      .map((l) => l.path);
    const same = await this.repos.open.sameRepo(actor, hubId, paths, repo);
    return new Set(paths.filter((_, i) => same[i] === true));
  }
}
