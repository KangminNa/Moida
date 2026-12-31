import {
  Actor,
  Command,
  DomainEvent,
  NotFound,
  Operation,
  Read,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { checkPaths, codeTaskRequested, PATH_MAX, PATHS_MAX, repoOf } from './code-task';
import { onceKey } from './once-key';
import { pulls, repos, taskAsks } from './schema';
import type { PullRow, TaskAskRow } from './tables';
import {
  AgentRepoListView,
  AnalyzeOpenedView,
  ConfirmedView,
  TaskAskedView,
  TaskAskView,
} from './views';

// 코드 작업 열기 (2026-11-15 C, 기획서 결정): 대화의 에이전트가 코드 작업을 요청하고, 관리자가 승인하면 연다.
//   에이전트(작업 토큰): code_repos(저장소 목록) → code_ask_task(요청 한 줄) → 능력 도구 code_task_start(결재 code.task.start, 대상 code_github_ask)
//   승인되면 StartAsked가 관리자가 코드 메뉴에서 맡길 때와 같은 코드 작업을 연다 (codeTaskRequested). 반려 · 수정 요청 · 취소면 DropAsked
// 대화 상대(관리자 바로 아래)는 code.task.start를 승인 동작에 넣지 않아도 올린다 (코어 Approval.PARTNER_ACTIONS). 열린 일의 PR은 지금처럼 code.pr.merge로

/** 이 패키지의 결재 동작: 코드 작업 열기 */
export const START_ACTION = 'code.task.start';
/** 결재 대상의 종류 (target_kind) */
export const ASK_TARGET = 'code_github_ask';
const ASKED = 'asked';
const VERSION_MAX = 2_147_483_647;

/** code_repos (작업 토큰): 코드 작업을 요청할 수 있는 저장소 (보관한 것은 빼고) */
export class ListAgentRepos extends Read<null> {
  readonly name = 'agentRepos';
  readonly allow = Actor.AGENT;

  input(): null {
    return null;
  }

  async run(work: Work, actor: Actor): Promise<AgentRepoListView> {
    const rows = await work.rows(
      repos,
      { space_id: actor.requireSpace(), archived_at: null },
      { order: ['name'] },
    );
    return new AgentRepoListView(rows);
  }
}

type AskInput = {
  requestId: string;
  repoId: string;
  paths: readonly string[];
  instruction: string;
  agentId: string | null;
  /** 이어서 고칠 PR 번호 (2026-12-10) */
  pullNumber: number | null;
};

const PULL_NUMBER_MAX = 1_000_000_000;

/** 이어서 고칠 PR: 이 저장소에 Moida의 코드 작업이 연, 아직 열린 PR (바깥 PR · 닫힌 PR은 새로 맡긴다) */
async function openPull(
  work: Work,
  space: string,
  repoId: string,
  number: number,
): Promise<PullRow> {
  const row = await work.row(pulls, { space_id: space, repo_id: repoId, number });
  if (!row?.task_id)
    throw new RuleViolation(
      `#${number}은 Moida의 코드 작업이 연 PR이 아니에요. pull_number 없이 새로 맡겨 주세요`,
    ).because('pull_continue');
  if (row.status !== 'open')
    throw new RuleViolation(`#${number}은 이미 닫혔거나 머지된 PR이에요`).because('pull_continue');
  return row;
}

/** code_ask_task (작업 토큰): 코드 작업 요청 한 줄. 같은 작업에서 같은 내용을 같은 request_id로 다시 보내면 처음 줄 (onceKey) */
export class AskTask extends Command<AskInput> {
  readonly name = 'askTask';
  readonly allow = Actor.AGENT;

  input(raw: unknown): AskInput {
    const agent = (raw as { agent_id?: unknown } | null)?.agent_id;
    return this.fields(raw, (f) => ({
      requestId: f.text('request_id', 100),
      repoId: f.uuid('repo_id'),
      paths: f.optionalTextList('paths', PATHS_MAX, PATH_MAX) ?? [],
      instruction: f.text('instruction', 20_000),
      agentId: agent === undefined || agent === null ? null : f.uuid('agent_id'),
      pullNumber:
        (raw as { pull_number?: unknown } | null)?.pull_number == null
          ? null
          : f.integer('pull_number', 1, PULL_NUMBER_MAX),
    }));
  }

  async run(work: Work, actor: Actor, input: AskInput): Promise<TaskAskedView> {
    const space = actor.requireSpace();
    const askedBy = actor.id;
    if (!askedBy) throw new RuleViolation('에이전트의 일에서만 요청해요');
    const { requestId, ...what } = input;
    const key = onceKey(actor, requestId, [what]);
    const once = { space_id: space, asked_by: askedBy, request_id: key };
    const before = await work.row(taskAsks, once);
    if (before) return new TaskAskedView(before);
    const repo = await repoOf(work, space, input.repoId);
    if (repo.archived_at) throw new RuleViolation('보관한 저장소에는 일을 맡길 수 없어요');
    const continued =
      input.pullNumber === null ? null : await openPull(work, space, repo.id, input.pullNumber);
    await work.insertRows(taskAsks, {
      ...once,
      repo_id: repo.id,
      paths: [...checkPaths(input.paths)],
      instruction: input.instruction,
      agent_id: input.agentId,
      continue_pull_id: continued?.id ?? null,
    });
    return new TaskAskedView((await work.row(taskAsks, once)) as TaskAskRow);
  }
}

/** GET /api/p/code-github/asks/:id: 코드 작업 요청 하나 (주인. 승인 화면 · 결과 카드가 code.task.start의 대상을 보일 때) */
export class GetAsk extends Read<{ id: string }> {
  readonly name = 'ask';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { id: string } {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: { id: string }): Promise<TaskAskView> {
    const space = actor.requireSpace();
    const row = await work.row(taskAsks, { id: input.id, space_id: space });
    if (!row) throw new NotFound('없는 코드 작업 요청이에요');
    return new TaskAskView(row, await repoOf(work, space, row.repo_id));
  }
}

type DecidedInput = {
  approvalId: string;
  /** 승인을 올린 작업 (Moda의 일). 연 코드 작업을 그 아래에 붙인다 */
  taskId: string | null;
  action: string;
  spaceId: string;
  targetId: string | null;
  targetVersion: number | null;
};

/** 결재가 정해진 이벤트 (task.approval.*)의 칸: 코드 작업 열기의 승인 · 반려를 받는 두 동작이 함께 읽는다 */
abstract class AskDecision extends Command<DecidedInput> {
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): DecidedInput {
    const r = (raw ?? {}) as { targetId?: unknown; targetVersion?: unknown; taskId?: unknown };
    return this.fields(raw, (f) => ({
      approvalId: f.uuid('approvalId'),
      taskId: typeof r.taskId === 'string' ? f.uuid('taskId') : null,
      action: f.text('action', 100),
      spaceId: f.uuid('spaceId'),
      targetId: typeof r.targetId === 'string' ? f.uuid('targetId') : null,
      targetVersion:
        typeof r.targetVersion === 'number' ? f.integer('targetVersion', 0, VERSION_MAX) : null,
    }));
  }
}

/**
 * code.task.start가 승인되면 (task.approval.granted): 요청한 판 · 상태 · 저장소를 보고 코드 작업을 연다.
 * 연 코드 작업은 승인을 올린 작업(Moda의 일) 아래에 붙는다 (parentId, 2026-12-07 코드작업.md 9f): 진행 · 머지 승인이
 * 그 대화로 가고, 결과(plugin.code_github.task_started: outcome continue)를 받은 코어는 요청한 작업이 코드 작업을 기다리게 한다.
 * 같은 결재가 두 번 와도 작업은 하나 (requestId code-github:ask:<요청>), 결과도 같다.
 * 이미 열었거나 닫은 요청을 새 승인으로 다시 올리면 같은 지시로 새 작업을 연다 (2026-12-31): 앞 작업이 멈춘 뒤 "왜 안 해"라고 하면
 * Moda가 앞 요청의 ask_id로 다시 부르는데, 전에는 여기서 막혀 회차가 실패로 끝났다
 */
export class StartAsked extends AskDecision {
  readonly name = 'startAsked';

  async run(work: Work, _actor: Actor, input: DecidedInput): Promise<ConfirmedView> {
    if (input.action !== START_ACTION) return new ConfirmedView(false);
    const ask = input.targetId
      ? await work.row(taskAsks, { id: input.targetId, space_id: input.spaceId })
      : null;
    const repo = ask ? await work.row(repos, { id: ask.repo_id, space_id: input.spaceId }) : null;
    const again = ask?.approval_id === input.approvalId;
    const continued = ask?.continue_pull_id
      ? await work.row(pulls, { id: ask.continue_pull_id, space_id: input.spaceId })
      : null;
    const problem = !ask
      ? '승인 요청의 코드 작업 요청을 찾을 수 없어요'
      : again
        ? null
        : ask.version !== input.targetVersion
          ? '승인한 뒤 요청이 바뀌었어요'
          : !repo || repo.archived_at
            ? '보관한 저장소예요'
            : ask.continue_pull_id && (continued?.status !== 'open' || !continued.task_id)
              ? '이어서 고칠 PR이 이미 닫혔거나 머지됐어요'
              : null;
    // 같은 결재가 다시 왔으면 작업은 이미 열렸다 (줄과 이벤트를 함께 남긴다): 결과만 다시 알린다
    if (ask && repo && !problem && !again) {
      const first = ask.status === ASKED;
      const requestId = `code-github:ask:${ask.id}${first ? '' : `:${input.approvalId}`}`;
      work.record(
        codeTaskRequested(
          input.spaceId,
          repo,
          requestId,
          ask.instruction,
          ask.paths,
          ask.agent_id,
          {
            parentId: input.taskId,
            continues:
              continued?.task_id && continued.status === 'open'
                ? { taskId: continued.task_id, branch: continued.branch }
                : null,
          },
        ),
      );
      await work.updateRows(
        taskAsks,
        { status: 'started', approval_id: input.approvalId, updated_at: Rule.now },
        { id: ask.id },
      );
    }
    work.record(
      new DomainEvent('plugin.code_github.task_started', 1, input.spaceId, {
        approvalId: input.approvalId,
        // 요청한 작업 아래에 붙였으면 그 작업은 끝나지 않고 코드 작업을 기다린다 (continue + awaitsSubtask, API 0.33)
        outcome: problem ? 'failed' : input.taskId ? 'continue' : 'done',
        ...(!problem && input.taskId ? { awaitsSubtask: true } : {}),
        ...(problem ? { error: problem } : {}),
      }),
    );
    return new ConfirmedView(true);
  }
}

/** code.task.start가 반려 · 수정 요청 · 취소되면 요청을 닫는다 (에이전트는 고쳐서 새로 요청한다) */
export class DropAsked extends AskDecision {
  readonly name = 'dropAsked';

  async run(work: Work, _actor: Actor, input: DecidedInput): Promise<ConfirmedView> {
    if (input.action !== START_ACTION || !input.targetId) return new ConfirmedView(false);
    await work.updateRows(
      taskAsks,
      { status: 'dropped', updated_at: Rule.now },
      { id: input.targetId, space_id: input.spaceId, status: ASKED },
    );
    return new ConfirmedView(true);
  }
}

type AnalyzeInput = { requestId: string; repoId: string; question: string };

/**
 * code_analyze (작업 토큰, G4 저장소 분석 2026-12-06, docs/코드작업.md 9e): 저장소를 읽기만 하는 코드 작업을 바로 연다.
 * 승인이 없다: 고치지도 올리지도 않고(러너가 patch · push · PR을 하지 않는다, payload.code.read) 답(분석)만 남아서다.
 * 저장소 전체를 읽고 다른 코드 일과 겹쳐도 막지 않는다 (코어 CodeScope). 같은 작업의 같은 질문 · 같은 request_id는 작업 하나 (onceKey).
 * 연 일은 부른 에이전트의 작업 아래에 붙고 그 작업이 기다린다 (parentWaits, 2026-12-07): 대화의 진행에 보이고, 분석이 끝나면
 * Moda가 깨어 결과를 받아 대화로 답한다 (전에는 따로 열려 "열었어요"로 회차가 끝났다)
 */
export class AnalyzeRepo extends Command<AnalyzeInput> {
  readonly name = 'analyzeRepo';
  readonly allow = Actor.AGENT;

  input(raw: unknown): AnalyzeInput {
    return this.fields(raw, (f) => ({
      requestId: f.text('request_id', 100),
      repoId: f.uuid('repo_id'),
      question: f.text('question', 20_000),
    }));
  }

  async run(work: Work, actor: Actor, input: AnalyzeInput): Promise<AnalyzeOpenedView> {
    const space = actor.requireSpace();
    const askedBy = actor.id;
    if (!askedBy) throw new RuleViolation('에이전트의 일에서만 요청해요');
    const repo = await repoOf(work, space, input.repoId);
    if (repo.archived_at) throw new RuleViolation('보관한 저장소는 읽지 않아요');
    const key = onceKey(actor, input.requestId, [repo.id, input.question]);
    const requestId = `code-github:analyze:${key}`;
    work.record(
      codeTaskRequested(space, repo, requestId, `저장소 분석: ${input.question}`, ['.'], null, {
        read: true,
        parentId: actor.runTask(),
        parentWaits: true,
      }),
    );
    return new AnalyzeOpenedView(requestId);
  }
}
