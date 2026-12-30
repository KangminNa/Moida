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
import { registerRepo } from './github-repos';
import { onceKey } from './once-key';
import { RepoAskedView, RepoAskView, RepoCreatesView } from './repo-ask-views';
import { repoAsks, repos } from './schema';
import type { RepoAskRow } from './tables';
import { ConfirmedView } from './views';

// 승인을 거치는 저장소 요청 (2026-12-07 GitHub 연결을 대화로, docs/코드작업.md 9h). 대상 종류 code_github_repo_ask.
//   repo_create (작업 토큰) → 요청 한 줄 → 능력 code.repo.create(비공개) · code.repo.create_public(공개), 둘 다 Moda가 승인 (2026-12-10)
//     승인되면 started, 반복 작업 repo-create가 GitHub에 만들고(트랜잭션 밖) reportCreate가 등록 · 잇기 · 결과를 적는다
//   repo_link가 남긴 잇기 요청 → 능력 code.repo.link(Moda가 승인, 2026-12-10) → 승인되면 그 저장소로 바꿔 잇는다
// 결과는 plugin.code_github.repo_asked(approvalId · outcome)로: 기다리던 Moda의 일이 이어진다

export const REPO_ASK_TARGET = 'code_github_repo_ask';
const CREATE = 'code.repo.create';
const CREATE_PUBLIC = 'code.repo.create_public';
const LINK = 'code.repo.link';
const ACTIONS = [CREATE, CREATE_PUBLIC, LINK];
/** GitHub 저장소 이름 */
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
const VERSION_MAX = 2_147_483_647;
/** 잡은 요청을 다른 차례가 다시 잡기까지 (만들다 멈춘 것) */
const CLAIM_MS = 5 * 60_000;
const DONE = 'plugin.code_github.repo_asked';

/** 결과 이벤트: 승인을 올린 일이 이어서 한다 (done) · 실패로 끝난다 */
function result(spaceId: string, approvalId: string, error: string | null): DomainEvent {
  return new DomainEvent(DONE, 1, spaceId, {
    approvalId,
    outcome: error ? 'failed' : 'done',
    ...(error ? { error } : {}),
  });
}

type CreateInput = { requestId: string; name: string; description: string; isPrivate: boolean };

/** repo_create { request_id, name, description?, private? } (작업 토큰): 대화의 프로젝트에 새 저장소 요청 */
export class RepoCreate extends Command<CreateInput> {
  readonly name = 'repoCreate';
  readonly allow = Actor.AGENT;

  input(raw: unknown): CreateInput {
    const p = (raw as { private?: unknown } | null)?.private;
    return this.fields(raw, (f) => ({
      requestId: f.text('request_id', 100),
      name: f.text('name', 100).trim(),
      description: (f.optionalText('description', 350) ?? '').trim(),
      isPrivate: p === undefined || p === null ? true : f.boolean('private'),
    }));
  }

  async run(work: Work, actor: Actor, input: CreateInput): Promise<RepoAskedView> {
    const space = actor.requireSpace();
    const askedBy = actor.id;
    if (!askedBy) throw new RuleViolation('에이전트의 일에서만 요청해요');
    const { requestId, ...what } = input;
    const key = onceKey(actor, requestId, [what]);
    const once = { space_id: space, asked_by: askedBy, request_id: key };
    const before = await work.row(repoAsks, once);
    if (before) return new RepoAskedView(before);
    if (!NAME.test(input.name) || /^\.+$/.test(input.name))
      throw new RuleViolation('저장소 이름은 영문 · 숫자 · . _ - 100자까지예요');
    const here = await work.projectHere();
    if (!here)
      throw new RuleViolation('프로젝트에 묶인 대화에서만 저장소를 만들어요').because('no_project');
    if (here.repoId)
      throw new RuleViolation('이 프로젝트에는 이은 저장소가 있어요 (바꾸려면 repo_link)').because(
        'project_has_repo',
      );
    await work.insertRows(repoAsks, {
      ...once,
      kind: 'create',
      project_id: here.projectId,
      name: input.name,
      description: input.description,
      private: input.isPrivate,
    });
    return new RepoAskedView((await work.row(repoAsks, once)) as RepoAskRow);
  }
}

/** GET /api/p/code-github/repo-asks/:id: 저장소 요청 하나 (주인, 승인 카드) */
export class GetRepoAsk extends Read<{ id: string }> {
  readonly name = 'repoAsk';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { id: string } {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: { id: string }): Promise<RepoAskView> {
    const space = actor.requireSpace();
    const row = await work.row(repoAsks, { id: input.id, space_id: space });
    if (!row) throw new NotFound('없는 저장소 요청이에요');
    const repo = row.repo_id ? await work.row(repos, { id: row.repo_id, space_id: space }) : null;
    return new RepoAskView(row, repo?.url ?? null);
  }
}

type Decided = {
  approvalId: string;
  action: string;
  spaceId: string;
  targetId: string | null;
  targetVersion: number | null;
};

/** 결재 이벤트(task.approval.*)의 칸 */
abstract class RepoAskDecision extends Command<Decided> {
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): Decided {
    const r = (raw ?? {}) as { targetId?: unknown; targetVersion?: unknown };
    return this.fields(raw, (f) => ({
      approvalId: f.uuid('approvalId'),
      action: f.text('action', 100),
      spaceId: f.uuid('spaceId'),
      targetId: typeof r.targetId === 'string' ? f.uuid('targetId') : null,
      targetVersion:
        typeof r.targetVersion === 'number' ? f.integer('targetVersion', 0, VERSION_MAX) : null,
    }));
  }
}

/** 승인되면: 잇기는 바로 바꿔 잇고, 만들기는 started로 두어 반복 작업이 만든다. 같은 결재가 두 번 와도 같다 */
export class RepoAskGranted extends RepoAskDecision {
  readonly name = 'repoAskGranted';

  async run(work: Work, _actor: Actor, input: Decided): Promise<ConfirmedView> {
    if (!ACTIONS.includes(input.action) || !input.targetId) return new ConfirmedView(false);
    const ask = await work.row(repoAsks, { id: input.targetId, space_id: input.spaceId });
    if (ask?.approval_id === input.approvalId) return new ConfirmedView(true);
    // 이미 한 요청을 다시 올렸다: 한 일은 그대로 두고 됐다고 알린다
    if (ask?.status === 'done') {
      work.record(result(input.spaceId, input.approvalId, null));
      return new ConfirmedView(true);
    }
    if (ask?.status === 'started') {
      work.record(result(input.spaceId, input.approvalId, '저장소를 만드는 중이에요'));
      return new ConfirmedView(true);
    }
    const problem = !ask
      ? '승인 요청의 저장소 요청을 찾을 수 없어요'
      : ask.version !== input.targetVersion
        ? '승인한 뒤 요청이 바뀌었어요'
        : (input.action === LINK) !== (ask.kind === 'link')
          ? '요청의 종류와 승인이 맞지 않아요'
          : ask.kind === 'create' && (input.action === CREATE) !== ask.private
            ? '공개 저장소는 code_repo_create_public으로 만들어요'
            : null;
    if (!ask || problem) {
      if (ask)
        await work.updateRows(
          repoAsks,
          { status: 'failed', approval_id: input.approvalId, error: problem, updated_at: Rule.now },
          { id: ask.id },
        );
      work.record(result(input.spaceId, input.approvalId, problem));
      return new ConfirmedView(true);
    }
    if (ask.kind === 'create') {
      await work.updateRows(
        repoAsks,
        {
          status: 'started',
          approval_id: input.approvalId,
          error: null,
          claimed_at: null,
          updated_at: Rule.now,
        },
        { id: ask.id },
      );
      return new ConfirmedView(true);
    }
    await work.linkProjectRepo(input.spaceId, ask.project_id, ask.repo_id as string, true);
    await work.updateRows(
      repoAsks,
      { status: 'done', approval_id: input.approvalId, error: null, updated_at: Rule.now },
      { id: ask.id },
    );
    work.record(result(input.spaceId, input.approvalId, null));
    return new ConfirmedView(true);
  }
}

/** 반려 · 수정 요청 · 취소면 요청을 닫는다 (Moda는 고쳐서 새로 요청한다) */
export class DropRepoAsk extends RepoAskDecision {
  readonly name = 'dropRepoAsk';

  async run(work: Work, _actor: Actor, input: Decided): Promise<ConfirmedView> {
    if (!ACTIONS.includes(input.action) || !input.targetId) return new ConfirmedView(false);
    await work.updateRows(
      repoAsks,
      { status: 'dropped', updated_at: Rule.now },
      { id: input.targetId, space_id: input.spaceId, status: 'asked' },
    );
    return new ConfirmedView(true);
  }
}

/** 반복 작업의 잡기: 승인된 만들기 요청 (잡은 지 CLAIM_MS가 지난 것도) */
export class ClaimCreates extends Command<null> {
  readonly name = 'claimCreates';
  readonly allow = Operation.SYSTEM;

  input(): null {
    return null;
  }

  async run(work: Work): Promise<RepoCreatesView> {
    const stale = new Date(Date.now() - CLAIM_MS);
    const rows = (await work.rows(repoAsks, { status: 'started', kind: 'create' })).filter(
      (r) => !r.claimed_at || r.claimed_at < stale,
    );
    for (const r of rows)
      await work.updateRows(repoAsks, { claimed_at: Rule.now }, { id: r.id, version: r.version });
    return new RepoCreatesView(rows);
  }
}

type Report = {
  askId: string;
  fullName: string | null;
  url: string | null;
  base: string | null;
  error: string | null;
};

/** 반복 작업의 적기: 만든 저장소를 등록하고 프로젝트에 잇는다 (비었을 때만) · 실패면 까닭 */
export class ReportCreate extends Command<Report> {
  readonly name = 'reportCreate';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): Report {
    return this.fields(raw, (f) => ({
      askId: f.uuid('askId'),
      fullName: f.optionalText('fullName', 140),
      url: f.optionalText('url', 500),
      base: f.optionalText('base', 100),
      error: f.optionalText('error', 500),
    }));
  }

  async run(work: Work, _actor: Actor, input: Report): Promise<ConfirmedView> {
    const ask = await work.row(repoAsks, { id: input.askId, status: 'started' });
    if (!ask?.approval_id) return new ConfirmedView(false);
    if (input.error || !input.fullName || !input.url) {
      const error = input.error ?? 'GitHub가 저장소를 돌려주지 않았어요';
      await work.updateRows(
        repoAsks,
        { status: 'failed', error, updated_at: Rule.now },
        { id: ask.id },
      );
      work.record(result(ask.space_id, ask.approval_id, error));
      return new ConfirmedView(true);
    }
    const { repo } = await registerRepo(work, ask.space_id, {
      fullName: input.fullName,
      url: input.url,
      base: input.base ?? 'main',
    });
    await work.linkProjectRepo(ask.space_id, ask.project_id, repo.id, false);
    await work.updateRows(
      repoAsks,
      { status: 'done', repo_id: repo.id, updated_at: Rule.now },
      { id: ask.id },
    );
    work.record(result(ask.space_id, ask.approval_id, null));
    return new ConfirmedView(true);
  }
}
