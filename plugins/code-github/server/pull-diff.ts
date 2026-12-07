import {
  type Actor,
  NotFound,
  Operation,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import type { ForgeSource } from './forge.gateway';
import { ForgeRefused } from './forge.gateway';
import { ForgeReviewGateway } from './forge-review.gateway';
import { pulls } from './schema';
import { PullDiffView } from './views';

type DiffInput = { url: string };

/**
 * GET /api/p/code-github/diff?url=<PR 주소>: 코드 작업이 연 PR의 바뀐 코드 (주인, 2026-12-07).
 * 대화의 코드 작업 카드 · 머지 승인 카드가 GitHub에 가지 않고 코드를 보인다. 이 공간의 PR만 읽고
 * (아무 주소나 대신 불러 주지 않는다) 원본은 PR이라 저장하지 않는다. GitHub 읽기라 트랜잭션 밖이다
 */
export class PullDiff extends Read<DiffInput> {
  readonly name = 'pullDiff';
  readonly allow = Operation.OWNER;

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  input(raw: unknown): DiffInput {
    return this.fields(raw, (f) => ({ url: f.text('url', 500) }));
  }

  async run(work: Work, actor: Actor, input: DiffInput): Promise<PullDiffView> {
    const space = actor.requireSpace();
    const pull = await work.row(pulls, { space_id: space, url: input.url });
    if (!pull) throw new NotFound('없는 PR이에요');
    const repo = await repoOf(work, space, pull.repo_id);
    const forge = await ForgeReviewGateway.of(this.forges, space);
    if (!forge)
      throw new RuleViolation(
        'GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요',
      ).because('code_credential');
    try {
      const [files, diff] = await Promise.all([
        forge.files(repo.url, pull.number),
        forge.diff(repo.url, pull.number),
      ]);
      return new PullDiffView(pull, files, diff.diff, diff.truncated);
    } catch (error) {
      if (error instanceof ForgeRefused)
        throw new RuleViolation(error.message).because('forge_refused');
      throw error;
    }
  }
}
