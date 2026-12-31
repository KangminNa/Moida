import { randomBytes } from 'node:crypto';
import { BaseEntity, Conflict, RuleViolation } from '../../platform';
import type { ChatNew, ChatRow } from '../task.tables';

type PlaceRow = Pick<ChatRow, 'work_dir' | 'work_path' | 'work_branch' | 'workspace_id'>;
type AimRow = PlaceRow & Pick<ChatRow, 'target_hub_id' | 'kind'>;
type Payload = Readonly<Record<string, unknown>>;
/** 새 대화를 열 때 정하는 칸 (Chat.open) */
export type ChatOpening = Pick<
  ChatNew,
  | 'device_id'
  | 'owner_id'
  | 'goal'
  | 'project'
  | 'deliver'
  | 'pending_refs'
  | 'project_id'
  | 'target_hub_id'
  | 'taken_chat_id'
  | 'taken_session_id'
  | 'taken_turn'
  | 'asked_from'
  | 'kind'
>;
/**
 * 새 대화가 청한 사본. from: 시작할 브랜치(없으면 원본의 지금 커밋), branch: 새 브랜치 이름(없으면 서버가 짓는다).
 * fetch면 원격의 from을 받아 거기서 시작하고, repo는 견줄 저장소의 주소(모르면 null, O5c)
 */
export type CopyWish = {
  readonly from: string | null;
  readonly branch: string | null;
  readonly fetch: boolean;
  readonly repo: string | null;
};
/** 대화에 붙일 사본 */
export type ChatCopy = CopyWish & { readonly id: string; readonly branch: string };

// 대화의 일이 도는 폴더 (L1 작업 폴더 · O2 작업 공간, docs/허브.md 5k · 5n).
// work_dir은 늘 원본이고, 사본을 쓰는 대화는 준비된 사본(work_path)에서 일한다. 준비되기 전에는 빌려주지 않는다 (ChatPauseRepository)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. Chat · Task · DelegationPolicy가 함께 쓴다
export class ChatPlace {
  /** 원본의 지금 커밋에서 시작하는 사본 */
  static readonly HERE: CopyWish = { from: null, branch: null, fetch: false, repo: null };

  /** 자리를 정하는 칸들 */
  static readonly COLUMNS = [
    'target_hub_id',
    'work_dir',
    'workspace_id',
    'work_branch',
    'work_path',
    'kind',
  ] as const;

  /** 컴퓨터 · 폴더를 바꾼 뒤의 자리 (undefined는 그대로). 어느 쪽이든 바꾸면 사본은 copy를 준 때만 */
  static aim(
    row: AimRow,
    hubId: string | null | undefined,
    workDir: string | null | undefined,
    copy: ChatCopy | null,
  ): AimRow {
    const hub = hubId === undefined ? (row.target_hub_id ?? null) : hubId;
    if (hub === (row.target_hub_id ?? null) && workDir === undefined) return row;
    return {
      target_hub_id: hub,
      work_dir: workDir ?? null,
      workspace_id: copy?.id ?? null,
      work_branch: copy?.branch ?? null,
      work_path: null,
      // 화면에서 시작한 작업도 폴더가 붙으면 코드 작업이다 (5d-11장): 화면 작업의 수 제한에서 빠진다
      kind: workDir && row.kind === 'desktop' ? 'code' : (row.kind ?? null),
    };
  }

  /** 이벤트 task.workspace.asked의 칸 (hub가 받아 앱에 만들게 한다) */
  static asked(row: AimRow, copy: ChatCopy) {
    const { target_hub_id: hubId, work_dir: source } = row;
    return {
      workspaceId: copy.id,
      hubId,
      source,
      from: copy.from,
      branch: copy.branch,
      fetch: copy.fetch,
      repo: copy.repo,
      taskId: null,
      parentId: null,
    };
  }

  /** 사본의 이름을 정한다. 이름을 주지 않으면 moida/<MMDD>-<4자> */
  static copy(wish: CopyWish, now: Date): ChatCopy {
    const day = now.toISOString().slice(5, 10).replace('-', '');
    const branch = wish.branch ?? `moida/${day}-${randomBytes(2).toString('hex')}`;
    ChatPlace.assertBranch(branch);
    if (wish.from !== null) ChatPlace.assertBranch(wish.from);
    // 남의 브랜치 이름을 그대로 쓰면 올릴 때 그 사람의 브랜치에 쌓인다
    if (wish.fetch && branch === wish.from)
      throw new RuleViolation('이어받을 브랜치와 다른 이름을 적어 주세요').because(
        'branch_invalid',
      );
    return { ...wish, id: BaseEntity.newId(), branch };
  }

  /** git이 받는 브랜치 이름 (git check-ref-format의 규칙). 앱도 만들기 전에 git으로 다시 본다 */
  static assertBranch(name: string): void {
    const bad =
      name.length > 200 ||
      // biome-ignore lint/suspicious/noControlCharactersInRegex: 이름에 제어 문자를 받지 않는다
      /[\x00-\x20\x7f~^:?*[\\]/.test(name) ||
      /^[-/]|\/$|\.$|\.\.|\/\/|@\{|^@$/.test(name) ||
      name.split('/').some((part) => part.startsWith('.') || part.endsWith('.lock'));
    if (bad) throw new RuleViolation('쓸 수 없는 브랜치 이름이에요').because('branch_invalid');
  }

  /** 일의 payload에 싣는 칸: 일할 폴더, 사본이면 원본 · 브랜치 (러너가 틀 copy로 그린다) */
  static of(row: PlaceRow): { workDir?: string; copy?: { source: string; branch: string } } {
    if (!row.work_dir) return {};
    if (!row.workspace_id || !row.work_branch) return { workDir: row.work_dir };
    const copy = { source: row.work_dir, branch: row.work_branch };
    return { workDir: row.work_path ?? row.work_dir, copy };
  }

  /**
   * 대기열의 일이 싣고 있던 폴더를 대화의 지금 폴더로 바꾼 payload. 폴더 없이 만든 일이거나 그대로면 null.
   * 회차는 payload.chat에, 나눈 일은 payload에 싣는다 (DelegationPolicy.workDirOf)
   */
  static move(whole: Payload, place: ReturnType<typeof ChatPlace.of>): Payload | null {
    // 자기 사본이 있는 나눈 일(O4a)은 그대로. 대화가 사본을 떠났으면 그 사본도 놓는다
    const { part, ...payload } = whole;
    // 후보를 고르기 전에는 옮기지 않는다: 고른 것을 합칠 사본이 없어진다 (O4b)
    if (whole.rivals !== undefined && !place.copy)
      throw new Conflict('후보를 고른 뒤에 바꿀 수 있어요').because('pick_first');
    if (part !== undefined && place.copy) return null;
    const chat = payload.chat as Payload | undefined;
    const now = chat?.workDir === undefined ? payload : chat;
    if (now.workDir === undefined) return null;
    const { workDir, copy, ...rest } = now;
    const same = (copy as { branch?: string } | undefined)?.branch === place.copy?.branch;
    if (workDir === place.workDir && same) return null;
    const next = { ...rest, ...place };
    return now === payload ? next : { ...payload, chat: next };
  }

  /** 폴더 없이 돌던 회차를 폴더로 옮긴 payload (5d-11장). found: 화면에서 알아낸 것 (틀 entered) */
  static enter(whole: Payload, place: ReturnType<typeof ChatPlace.of>, found: string): Payload {
    const chat = (whole.chat ?? {}) as Payload;
    return { ...whole, chat: { ...chat, ...place, entered: { found } } };
  }

  /** 맡긴 일의 폴더 (나눈 일이 물려받는다) */
  static handed(payload: unknown): { workDir?: string; copy?: unknown } {
    const own = (payload ?? {}) as Payload;
    const from =
      (own.chat as Payload | undefined)?.workDir === undefined ? own : (own.chat as Payload);
    const { workDir, copy } = from;
    if (typeof workDir !== 'string' || workDir === '') return {};
    return copy === undefined ? { workDir } : { workDir, copy };
  }
}
