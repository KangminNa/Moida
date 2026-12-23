import {
  type Actor,
  Command,
  Operation,
  type OwnCall,
  Read,
  type RequestFields,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { ForgePullGateway } from './forge-pull.gateway';
import { checkBranch, keepPull, registered, type TakenPull } from './outside-pulls';
import { pulls } from './schema';
import type { PullRow } from './tables';
import { PullView } from './views';

// 사람이 웹의 변경 탭에서 여는 PR (O3b 2026-12-22, docs/허브.md 5o). 브랜치는 그 컴퓨터의 앱이 이미 올렸다.
// GitHub를 부르는 동안 트랜잭션을 열지 않게 읽기 동작에서 부르고, 적기는 자기 동작 keepOpened로 한다.
// 바깥 PR과 같은 줄(task_id 없음)이라 머지는 지금의 길 그대로다: code.pr.merge 승인 → MergeJob

/** chatId · follow: 연 세션과, CI가 떨어지면 그 세션에서 이어 고칠지 (O6a) */
type Opener = { chatId: string | null; follow: boolean };
type OpenInput = { repo: string; branch: string; title: string; body: string } & Opener;

function openerOf(f: RequestFields, raw: unknown): Opener {
  const given = (raw ?? {}) as { chatId?: unknown; follow?: unknown };
  return {
    chatId: (given.chatId ?? null) === null ? null : f.uuid('chatId'),
    follow: given.follow === undefined ? false : f.boolean('follow'),
  };
}

/** POST /api/p/code-github/pulls { repo: "owner/이름", branch, title, body?, chatId?, follow? } (주인): 저장소의 기준 브랜치로 PR 하나 */
export class OpenPullRequest extends Read<OpenInput> {
  readonly name = 'openPull';
  readonly allow = Operation.OWNER;

  constructor(
    private readonly forges: ForgeSource,
    private readonly own: OwnCall,
  ) {
    super();
  }

  input(raw: unknown): OpenInput {
    return this.fields(raw, (f) => ({
      repo: f.text('repo', 140).trim(),
      branch: f.text('branch', 255),
      title: f.text('title', 250).trim(),
      body: f.optionalText('body', 60_000) ?? '',
      ...openerOf(f, raw),
    }));
  }

  async run(work: Work, actor: Actor, input: OpenInput): Promise<PullView> {
    const spaceId = actor.requireSpace();
    checkBranch(input.branch);
    const repo = await registered(
      work,
      spaceId,
      input.repo,
      'Moda에게 이 저장소를 이어 달라고 한 뒤 다시 눌러 주세요',
    );
    if (input.branch === repo.base)
      throw new RuleViolation('기준 브랜치에서는 PR을 만들 수 없어요').because('base_branch');
    const forge = await ForgePullGateway.of(this.forges, spaceId);
    if (!forge)
      throw new RuleViolation(
        'GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요',
      ).because('code_credential');
    const { branch, title, body, chatId, follow } = input;
    const pull = await forge
      .ensure(repo.url, branch, repo.base, title, body)
      .catch((error: unknown) => {
        if (error instanceof ForgeRefused)
          throw new RuleViolation(error.message).because('forge_refused');
        throw error;
      });
    return (await this.own('keepOpened', {
      spaceId,
      repo: input.repo,
      branch,
      ...pull,
      chatId,
      follow,
    })) as PullView;
  }
}

type KeepInput = TakenPull & Opener & { spaceId: string };

/** 자기 동작 (openPull의 적기) */
export class KeepOpened extends Command<KeepInput> {
  readonly name = 'keepOpened';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): KeepInput {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      repo: f.text('repo', 140),
      number: f.integer('number', 1, 2_147_483_647),
      headSha: f.text('headSha', 40),
      branch: f.text('branch', 255),
      title: f.optionalText('title', 300) ?? '',
      ...openerOf(f, raw),
    }));
  }

  async run(work: Work, _actor: Actor, input: KeepInput): Promise<PullView> {
    const repo = await registered(work, input.spaceId, input.repo);
    const pull = await keepPull(work, input.spaceId, repo, input);
    return new PullView(await this.opened(work, pull, input), repo.name);
  }

  /** 연 세션을 적고, 켰으면 이어 고치기를 시작한다. 이미 세션이 있는 PR이면 그대로 */
  private async opened(work: Work, pull: PullRow, input: KeepInput): Promise<PullRow> {
    const { chatId, follow, spaceId } = input;
    if (chatId === null || pull.chat_id || pull.task_id) return pull;
    if (!(await work.follow.ready(spaceId, chatId))) return pull;
    await work.updateRows(
      pulls,
      { chat_id: chatId, ...(follow ? { followed_at: Rule.now } : {}) },
      { id: pull.id },
    );
    return (await work.row(pulls, { id: pull.id })) as PullRow;
  }
}
