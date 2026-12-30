import { BasePlugin, type PluginContext } from '../../../apps/server/src/plugin-api';
import { AppChat, AppPull, AppPullFollow, AppPullOpen, AppRepo } from './app-pulls';
import { AppRepoAdd, KeepAppProject } from './app-repos';
import { AnalyzeRepo, AskTask, DropAsked, GetAsk, ListAgentRepos, StartAsked } from './asks';
import { ClaimChecks, ReportChecks } from './ci';
import { CiJob } from './ci.job';
import { ClaimFollows, PassFollow, StepFollow, TakeFailure } from './follow';
import { FollowJob } from './follow.job';
import { FollowPull } from './follow-switch';
import { ForgeSource } from './forge.gateway';
import { GithubRepos, LinkRepo, RepoLink } from './github-repos';
import { Credential, PullOpened } from './leased-pulls';
import { MergeJob } from './merge.job';
import { BlindPlan, CancelPlan, ClaimPlans, PlanMerge, StepPlan } from './merge-plans';
import { ClaimMerges, ConfirmMerge, ReportMerge } from './merges';
import { ArchiveRepo, CreateRepo, ListRepos, RequestCode, UpdateRepo } from './operations';
import { KeepTaken, TakePull } from './outside-pulls';
import { KeepOpened, OpenPullRequest } from './own-pulls';
import { PlanJob } from './plan.job';
import { MapRequested } from './project-map';
import { PullDiff } from './pull-diff';
import { GetPull, ListPulls } from './pull-reads';
import { RemoteRepos } from './remote-repos';
import {
  ClaimCreates,
  DropRepoAsk,
  GetRepoAsk,
  RepoAskGranted,
  RepoCreate,
  ReportCreate,
} from './repo-asks';
import { RepoCreateJob } from './repo-create.job';
import { RepoFile, RepoSearch, RepoTree } from './repo-reads';
import { AnswerReview, BlindReview, StartReview, TakeOpinions } from './review';
import { ReviewJob } from './review.job';
import {
  ClaimReplies,
  ClaimReviews,
  KeepReply,
  ListReviewItems,
  PickReviewItems,
  ReplyReviews,
} from './review-replies';

// 코드 작업을 GitHub와 잇는 기능 패키지 (코드 작업 4단계, docs/코드작업.md). Moida 2 S2의 Forgejo는 그만두고
// 검색 S8 (f)(2026-12-05)에 GitHub REST로 되돌렸다: 칸이 GitHub에 가지를 올리고 PR을 열며, 승인 = 머지는 그대로다.
// 코어는 code 작업을 칸에게 빌려 줄 뿐 어느 저장소 서비스인지 모른다: 저장소 · PR은 여기에, 토큰은 MCP 목록의 GitHub 항목에 (M1).
// push · PR 열기는 칸 러너가, 승인 = 머지는 이 패키지의 반복 작업이 한다 (CI 상태를 보고, 트랜잭션 밖에서)
export default class CodeGithubPlugin extends BasePlugin {
  register(moida: PluginContext): void {
    const apiUrl = (moida.settings().get('apiUrl') || 'https://api.github.com').replace(/\/+$/, '');
    // 토큰은 MCP 목록의 GitHub 항목 한 곳에 (M1, 2026-12-06): 쓸 때마다 공간의 토큰을 빌린다
    const forges = new ForgeSource(apiUrl, moida.credential('github'));
    moida.addOperation(new ListRepos());
    // 새 프로젝트에서 고를 GitHub 저장소 (K3a)
    moida.addOperation(new RemoteRepos(forges));
    moida.addOperation(new CreateRepo());
    moida.addOperation(new UpdateRepo());
    moida.addOperation(new ArchiveRepo());
    moida.addOperation(new RequestCode());
    moida.addOperation(new ListPulls());
    moida.addOperation(new GetPull());
    moida.addOperation(new Credential(forges));
    moida.addOperation(new PullOpened());
    moida.onEvent('task.approval.granted', new ConfirmMerge());
    moida.addOperation(new ClaimMerges());
    moida.addOperation(new ReportMerge());
    moida.every('30s', new MergeJob(forges));
    // 승인 카드의 CI · 미리 보기 (Moida 2 S2)
    moida.addOperation(new ClaimChecks());
    moida.addOperation(new ReportChecks());
    moida.every('30s', new CiJob(forges));
    // 코드 작업 열기 (2026-11-15 C): 에이전트의 요청 → 결재 code.task.start → 승인되면 코드 작업을 연다
    moida.addOperation(new ListAgentRepos());
    moida.addOperation(new AskTask());
    moida.addOperation(new AnalyzeRepo());
    // Moda가 직접 보는 저장소 (2026-12-07): 맡기지 않고 회차 안에서 트리 · 파일 · 검색
    moida.addOperation(new RepoTree(forges));
    moida.addOperation(new RepoFile(forges));
    moida.addOperation(new RepoSearch(forges));
    moida.addOperation(new GetAsk());
    // GitHub 연결을 대화로 (2026-12-07, 9h): Moda가 토큰으로 저장소를 보고 대화의 프로젝트에 잇거나 만든다
    moida.addOperation(new GithubRepos(forges));
    moida.addOperation(new RepoLink(forges, moida.own()));
    moida.addOperation(new LinkRepo());
    moida.addOperation(new RepoCreate());
    moida.addOperation(new GetRepoAsk());
    moida.addOperation(new ClaimCreates());
    moida.addOperation(new ReportCreate());
    moida.onEvent('task.approval.granted', new RepoAskGranted());
    moida.every('30s', new RepoCreateJob(forges));
    moida.onEvent('task.approval.granted', new StartAsked());
    // 프로젝트 지도 만들기 (P2): 코어의 요청을 받아 Moda의 코드 작업을 연다
    moida.onEvent('task.project.map_requested', new MapRequested());
    // 바깥 PR의 머지 승인 (2026-12-10): Moda가 MCP로 읽은 PR을 들이고 code.pr.merge를 올린다
    moida.addOperation(new TakePull(forges, moida.own()));
    moida.addOperation(new KeepTaken());
    // 사람이 웹의 변경 탭에서 여는 PR (O3b 2026-12-22)
    moida.addOperation(new OpenPullRequest(forges, moida.own()));
    moida.addOperation(new KeepOpened());
    // Moida 앱에서 여는 PR (2026-12-29)
    moida.addOperation(new AppPull());
    moida.addOperation(new AppPullOpen(forges, moida.own()));
    moida.addOperation(new AppPullFollow());
    moida.addOperation(new AppChat());
    moida.addOperation(new AppRepo());
    // Moida 앱에서 가져온 저장소 (2026-12-30)
    moida.addOperation(new AppRepoAdd(forges, moida.own()));
    moida.addOperation(new KeepAppProject());
    // PR의 CI가 떨어지면 그 PR을 연 세션에서 이어 고치기 (O6a 2026-12-23)
    moida.addOperation(new FollowPull());
    moida.addOperation(new ClaimFollows());
    moida.addOperation(new StepFollow());
    moida.addOperation(new TakeFailure());
    moida.addOperation(new PassFollow());
    moida.every('30s', new FollowJob(forges));
    // 리뷰 의견이 달리면 이어 고치고 답글 초안을 남긴다 (O6b 2026-12-24)
    for (const operation of [
      new ClaimReviews(),
      new TakeOpinions(),
      new BlindReview(),
      new StartReview(),
      new AnswerReview(),
      new ListReviewItems(),
      new PickReviewItems(),
      new ReplyReviews(),
      new ClaimReplies(),
      new KeepReply(),
    ])
      moida.addOperation(operation);
    moida.every('30s', new ReviewJob(forges));
    // 머지 예약: 사람이 누르면 조건을 갖춘 뒤 MergeJob이 머지한다 (O6c 2026-12-24)
    moida.addOperation(new PlanMerge());
    moida.addOperation(new CancelPlan());
    moida.addOperation(new ClaimPlans());
    moida.addOperation(new StepPlan());
    moida.addOperation(new BlindPlan());
    moida.every('30s', new PlanJob(forges));
    moida.addOperation(new PullDiff(forges));
    for (const closed of ['rejected', 'revision_requested', 'cancelled']) {
      moida.onEvent(`task.approval.${closed}`, new DropAsked());
      moida.onEvent(`task.approval.${closed}`, new DropRepoAsk());
    }
  }
}
