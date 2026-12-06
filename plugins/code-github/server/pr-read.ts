import {
  Actor,
  NotFound,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import type { ForgeSource } from './forge.gateway';
import { ForgeRefused } from './forge.gateway';
import { ForgeReviewGateway } from './forge-review.gateway';
import { pullReviews, pulls } from './schema';
import { PrReadView } from './views';

/** code_pr_read의 method (GitHub MCP pull_request_read를 본뜬 것, K3b-2) */
const METHODS = [
  'get',
  'get_spec',
  'get_diff',
  'get_files',
  'get_status',
  'get_check_runs',
  'get_review_comments',
] as const;
type Method = (typeof METHODS)[number];

type ReadInput = { reviewId: string; method: Method };

/**
 * MCP code_pr_read { review_id, method }: 검토할 PR 읽기 (작업 토큰, 봉인한 reviewId만, 열린 검토만).
 * 서버가 GitHub를 토큰으로 읽고 답만 준다 (AI는 토큰을 받지 않는다). 읽기 동작이라 트랜잭션 밖이다.
 * get_spec은 GitHub가 아니라 원래 코드 일의 지시(PR을 남길 때 옮겨 둔 것), get_status는 CiJob이 남긴 상태다
 */
export class PrRead extends Read<ReadInput> {
  readonly name = 'prRead';
  readonly allow = Actor.AGENT;

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  input(raw: unknown): ReadInput {
    return this.fields(raw, (f) => {
      const method = f.text('method', 30);
      if (!(METHODS as readonly string[]).includes(method))
        f.reject('method', `${METHODS.join(' · ')} 중 하나예요`);
      return { reviewId: f.uuid('review_id'), method: method as Method };
    });
  }

  async run(work: Work, actor: Actor, input: ReadInput): Promise<PrReadView> {
    if (!actor.mayRead(input.reviewId)) throw new NotFound('없는 검토예요');
    const space = actor.requireSpace();
    const review = await work.row(pullReviews, { id: input.reviewId, space_id: space });
    if (!review) throw new NotFound('없는 검토예요');
    if (review.state !== 'open') throw new RuleViolation('끝난 검토예요').because('review_closed');
    const pull = await work.row(pulls, { id: review.pull_id });
    if (!pull) throw new NotFound('없는 PR이에요');
    if (input.method === 'get_spec') return new PrReadView(input.method, { spec: pull.spec });
    if (input.method === 'get_status')
      return new PrReadView(input.method, {
        head_sha: pull.head_sha,
        ci: pull.ci,
        preview_url: pull.preview_url,
        checks: pull.checks,
      });
    const repo = await repoOf(work, space, pull.repo_id);
    const forge = await ForgeReviewGateway.of(this.forges, space);
    if (!forge)
      throw new RuleViolation('GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요');
    try {
      return new PrReadView(input.method, await PrRead.fetch(forge, input.method, repo.url, pull));
    } catch (error) {
      if (error instanceof ForgeRefused)
        throw new RuleViolation(error.message).because('forge_refused');
      throw error;
    }
  }

  private static async fetch(
    forge: ForgeReviewGateway,
    method: Exclude<Method, 'get_spec' | 'get_status'>,
    repoUrl: string,
    pull: { number: number; head_sha: string },
  ): Promise<Record<string, unknown>> {
    if (method === 'get') return forge.pull(repoUrl, pull.number);
    if (method === 'get_diff') return forge.diff(repoUrl, pull.number);
    if (method === 'get_files') return { files: await forge.files(repoUrl, pull.number) };
    if (method === 'get_check_runs')
      return { check_runs: await forge.checkRuns(repoUrl, pull.head_sha) };
    return { comments: await forge.reviewComments(repoUrl, pull.number) };
  }
}
