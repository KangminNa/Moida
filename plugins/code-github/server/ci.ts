import {
  type Actor,
  Command,
  Operation,
  Read,
  Rule,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { PlanPolicy } from './plan.policy';
import { pulls } from './schema';
import { PULL_CI, type PullCi } from './tables';
import { CiQueueView, MergeReportedView } from './views';

// 승인 카드의 CI · 미리 보기 (Moida 2 S2 코드 공장, docs/운영.md 8.2): 반복 작업 CiJob이 열린 PR의 head 커밋 상태를 읽어 남긴다.
// 카드는 남긴 값을 읽기만 한다 (화면을 열 때 저장소 서비스를 부르지 않는다). 머지는 이 값이 아니라 MergeJob이 그때 다시 본 상태로 한다

/**
 * 반복 작업: CI 상태를 읽을 열린 PR과 그 저장소 (서버 자신).
 * 도는 중 · 아직 못 본 PR은 매번, 끝난 상태는 10분 지나면 다시 본다 (CI를 다시 돌렸을 수 있다)
 */
export class ClaimChecks extends Read<Record<string, never>> {
  readonly name = 'claimChecks';
  readonly allow = Operation.SYSTEM;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work): Promise<CiQueueView> {
    const rows = await work.sql<{ id: string; head_sha: string; url: string; space_id: string }[]>`
      SELECT p.id, p.head_sha, r.url, p.space_id
      FROM code_github.pulls p JOIN code_github.repos r ON r.id = p.repo_id
      WHERE p.status = 'open'
        AND (p.ci IS NULL OR p.ci = 'pending'
          -- 이어 고치는 PR(O6a)은 올린 커밋의 CI가 뜰 때까지 10분은 매번 본다
          OR (p.ci = 'none' AND p.followed_at IS NOT NULL AND p.updated_at > now() - interval '10 minutes')
          OR p.ci_checked_at < now() - interval '10 minutes')
      ORDER BY p.ci_checked_at NULLS FIRST LIMIT 10`;
    return new CiQueueView(rows);
  }
}

type ReportInput = { pullId: string; headSha: string; ci: PullCi; preview: string | null };

/**
 * 반복 작업이 읽은 CI 상태 · 미리 보기를 적는다. 그 사이 head가 바뀌었으면 버린다 (다음 차례에 새 head로 다시).
 * 방금 올라온 커밋은 떨어진 것만 바로 적는다: 검사가 다 뜨지 않았는데 통과로 보이지 않게
 */
export class ReportChecks extends Command<ReportInput> {
  readonly name = 'reportChecks';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): ReportInput {
    return this.fields(raw, (f) => {
      const ci = f.text('ci', 10);
      const preview = f.optionalText('preview', 500);
      return {
        pullId: f.uuid('pullId'),
        headSha: f.text('headSha', 40),
        ci: ((PULL_CI as readonly string[]).includes(ci) ? ci : 'none') as PullCi,
        preview: preview && /^https?:\/\/\S+$/.test(preview) ? preview : null,
      };
    });
  }

  async run(work: Work, _actor: Actor, input: ReportInput): Promise<MergeReportedView> {
    const pull = await work.row(pulls, { id: input.pullId });
    if (!pull || pull.head_sha !== input.headSha) return new MergeReportedView(false);
    const ci = input.ci !== 'failure' && PlanPolicy.early(pull.head_at) ? 'pending' : input.ci;
    await work.updateRows(
      pulls,
      { ci, preview_url: input.preview, ci_checked_at: Rule.now },
      { id: pull.id },
    );
    return new MergeReportedView(true);
  }
}
