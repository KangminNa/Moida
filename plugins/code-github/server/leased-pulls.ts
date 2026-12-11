import {
  Actor,
  Command,
  Read,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { CODE_KIND, repoOf } from './code-task';
import type { ForgeSource } from './forge.gateway';
import { MERGE_ACTION, PULL_TARGET } from './operations';
import { pulls } from './schema';
import type { PullRow, RepoRow } from './tables';
import { CredentialView, PullOpenedView } from './views';

// 칸 러너의 code-github 동작 (코드 작업 4단계, docs/코드작업.md 5장 · 9j): operations.ts에서 나눴다 (2026-12-10).
//   code_credential(토큰 · 이미 연 PR), code_pull_opened(PR 남기기). 둘 다 그 작업의 임대를 쥔 칸 기기만 (work.leased)

const VERSION_MAX = 2_147_483_647;
const CHECKS_MAX = 10;
const CHECK_MAX = 500;
const SPEC_MAX = 20_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 칸 러너가 지금 쥔 code 작업과 그 저장소. 칸이 아니거나 · 임대가 없거나 · code가 아니면 거절 */
async function leasedCode(
  work: Work,
  actor: Actor,
  taskId: string,
): Promise<{
  repo: RepoRow;
  taskId: string;
  spec: string;
  workItemId: string | null;
  /** 이어서 고치는 PR을 연 작업과 그 브랜치 (payload.code.continue, 2026-12-10) */
  continues: { taskId: string; branch: string } | null;
}> {
  if (!actor.inSandbox()) throw new RuleViolation('코드 러너 칸만 부를 수 있어요');
  const task = await work.leased(taskId);
  if (task.kind !== CODE_KIND) throw new RuleViolation('코드 작업이 아니에요');
  const repoId = (task.payload as { code?: { repo?: { id?: unknown } } } | null)?.code?.repo?.id;
  if (typeof repoId !== 'string') throw new RuleViolation('이 패키지가 맡긴 코드 작업이 아니에요');
  const item = (task.payload as { work_item_id?: unknown } | null)?.work_item_id;
  const next = (task.payload as { code?: { continue?: { task_id?: unknown; branch?: unknown } } })
    ?.code?.continue;
  const continues =
    typeof next?.task_id === 'string' && UUID.test(next.task_id) && typeof next.branch === 'string'
      ? { taskId: next.task_id, branch: next.branch }
      : null;
  return {
    continues,
    repo: await repoOf(work, actor.requireSpace(), repoId),
    taskId: task.id,
    // PR 검토(K3b-2)가 읽을 원래 일의 지시와 일감
    spec: task.instruction.slice(0, SPEC_MAX),
    workItemId: typeof item === 'string' && UUID.test(item) ? item : null,
  };
}

/** MCP code_credential { task_id }: 저장소 토큰과 이미 연 PR (칸 러너. 그 작업의 임대를 쥔 칸만) */
export class Credential extends Read<{ taskId: string }> {
  readonly name = 'credential';
  readonly allow = Actor.RUN;

  /** forges: 공간마다 GitHub 토큰 (MCP 목록의 GitHub 항목, M1) · API 주소 */
  constructor(private readonly forges: ForgeSource) {
    super();
  }

  input(raw: unknown): { taskId: string } {
    return this.fields(raw, (f) => ({ taskId: f.uuid('task_id') }));
  }

  async run(work: Work, actor: Actor, input: { taskId: string }): Promise<CredentialView> {
    const { taskId, continues } = await leasedCode(work, actor, input.taskId);
    const spaceId = actor.requireSpace();
    const token = await this.forges.token(spaceId);
    if (!token)
      throw new RuleViolation('GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요');
    // 이어서 고치는 일: 아직 이 일의 PR이 없으면 앞 작업이 연 PR (러너가 그 브랜치에 앞 변경을 다시 얹는다)
    const pull =
      (await work.row(pulls, { task_id: taskId, space_id: spaceId })) ??
      (continues
        ? await work.row(pulls, { task_id: continues.taskId, space_id: spaceId, status: 'open' })
        : null);
    return new CredentialView(token, this.forges.apiUrl, pull);
  }
}

type OpenedInput = {
  taskId: string;
  number: number;
  url: string;
  branch: string;
  headSha: string;
  checks: { command: string; ok: boolean }[];
};

/**
 * MCP code_pull_opened: 러너가 연(고친) PR을 남긴다 (칸 러너. 그 작업의 임대를 쥔 칸만).
 * 같은 작업이면 한 줄을 고치고, head가 바뀌면 판(version)을 올린다: 결재는 이 판으로 올라가 승인한 판만 받는다
 */
export class PullOpened extends Command<OpenedInput> {
  readonly name = 'pullOpened';
  readonly allow = Actor.RUN;

  input(raw: unknown): OpenedInput {
    return this.fields(raw, (f) => ({
      taskId: f.uuid('task_id'),
      number: f.integer('number', 1, VERSION_MAX),
      url: f.text('url', 500),
      branch: f.text('branch', 60),
      headSha: f.text('head_sha', 40),
      checks: f.nestedList('checks', CHECKS_MAX).map((c) => ({
        command: c.text('command', CHECK_MAX),
        ok: c.boolean('ok'),
      })),
    }));
  }

  async run(work: Work, actor: Actor, input: OpenedInput): Promise<PullOpenedView> {
    const { repo, taskId, spec, workItemId, continues } = await leasedCode(
      work,
      actor,
      input.taskId,
    );
    const space = actor.requireSpace();
    // 옛 이름의 브랜치(cairn/<작업>)도 받는다: 2026-11-28 이름 cairn → moida 전의 러너 · 그때 연 PR
    const mine = continues?.branch ?? `moida/${taskId}`;
    if (input.branch !== mine && input.branch !== `cairn/${taskId}`)
      throw new RuleViolation(`이 작업의 브랜치는 ${mine}예요`);
    if (!/^[0-9a-f]{40}$/.test(input.headSha)) throw new RuleViolation('head_sha가 틀려요');
    if (!/^https?:\/\//.test(input.url)) throw new RuleViolation('PR 주소가 틀려요');
    // 이어서 고친 PR은 앞 작업의 줄을 이 작업이 넘겨받는다 (PR 하나 = 줄 하나, 다음 "고쳐 달라"는 이 작업으로)
    const before =
      (await work.row(pulls, { task_id: taskId, space_id: space })) ??
      (continues
        ? await work.row(pulls, {
            task_id: continues.taskId,
            space_id: space,
            number: input.number,
          })
        : null);
    if (!before) {
      await work.insertRows(pulls, {
        space_id: space,
        repo_id: repo.id,
        task_id: taskId,
        branch: input.branch,
        number: input.number,
        url: input.url,
        head_sha: input.headSha,
        checks: input.checks,
        spec,
        work_item_id: workItemId,
      });
    } else {
      const moved = before.head_sha !== input.headSha || before.number !== input.number;
      // 앞 작업의 PR을 넘겨받으면 그 작업이 올린 머지 승인은 거두고 그 작업은 끝으로 닫는다 (기다릴 것이 없다).
      // 새 머지 승인은 이 작업이 올린다
      if (before.task_id !== taskId)
        await work.withdrawApprovals(space, PULL_TARGET, before.id, MERGE_ACTION);
      await work.updateRows(
        pulls,
        {
          task_id: taskId,
          number: input.number,
          url: input.url,
          head_sha: input.headSha,
          checks: input.checks,
          spec,
          work_item_id: workItemId,
          status: 'open',
          version: moved ? before.version + 1 : before.version,
          // head가 바뀌면 CI · 미리 보기는 새 커밋 것을 다시 읽는다 (CiJob)
          ...(moved ? { ci: null, preview_url: null, ci_checked_at: null } : {}),
          updated_at: Rule.now,
        },
        { id: before.id },
      );
    }
    return new PullOpenedView(
      (await work.row(pulls, { task_id: taskId, space_id: space })) as PullRow,
    );
  }
}
