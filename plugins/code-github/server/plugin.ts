import { BasePlugin, type PluginContext } from '../../../apps/server/src/plugin-api';
import { AskTask, DropAsked, GetAsk, ListAgentRepos, StartAsked } from './asks';
import { ClaimChecks, ReportChecks } from './ci';
import { CiJob } from './ci.job';
import { ForgeGateway } from './forge.gateway';
import { MergeJob } from './merge.job';
import { ClaimMerges, ConfirmMerge, ReportMerge } from './merges';
import {
  ArchiveRepo,
  CreateRepo,
  Credential,
  GetPull,
  ListPulls,
  ListRepos,
  PullOpened,
  RequestCode,
  UpdateRepo,
} from './operations';
import { MapRequested } from './project-map';

// 코드 작업을 GitHub와 잇는 기능 패키지 (코드 작업 4단계, docs/코드작업.md). Moida 2 S2의 Forgejo는 그만두고
// 검색 S8 (f)(2026-12-05)에 GitHub REST로 되돌렸다: 칸이 GitHub에 가지를 올리고 PR을 열며, 승인 = 머지는 그대로다.
// 코어는 code 작업을 칸에게 빌려 줄 뿐 어느 저장소 서비스인지 모른다: 저장소 · 토큰 · PR은 여기에만 있다.
// push · PR 열기는 칸 러너가, 승인 = 머지는 이 패키지의 반복 작업이 한다 (CI 상태를 보고, 트랜잭션 밖에서)
export default class CodeGithubPlugin extends BasePlugin {
  register(moida: PluginContext): void {
    const settings = moida.settings();
    const token = settings.get('token') ?? '';
    const apiUrl = (settings.get('apiUrl') || 'https://api.github.com').replace(/\/+$/, '');
    const forge = token && apiUrl ? new ForgeGateway(apiUrl, token) : null;
    moida.addOperation(new ListRepos());
    moida.addOperation(new CreateRepo());
    moida.addOperation(new UpdateRepo());
    moida.addOperation(new ArchiveRepo());
    moida.addOperation(new RequestCode());
    moida.addOperation(new ListPulls());
    moida.addOperation(new GetPull());
    moida.addOperation(new Credential(token, apiUrl));
    moida.addOperation(new PullOpened());
    moida.onEvent('task.approval.granted', new ConfirmMerge());
    moida.addOperation(new ClaimMerges());
    moida.addOperation(new ReportMerge());
    moida.every('30s', new MergeJob(forge));
    // 승인 카드의 CI · 미리 보기 (Moida 2 S2)
    moida.addOperation(new ClaimChecks());
    moida.addOperation(new ReportChecks());
    moida.every('30s', new CiJob(forge));
    // 코드 작업 열기 (2026-11-15 C): 에이전트의 요청 → 결재 code.task.start → 승인되면 코드 작업을 연다
    moida.addOperation(new ListAgentRepos());
    moida.addOperation(new AskTask());
    moida.addOperation(new GetAsk());
    moida.onEvent('task.approval.granted', new StartAsked());
    // 프로젝트 지도 만들기 (P2): 코어의 요청을 받아 설계 에이전트의 코드 작업을 연다
    moida.onEvent('task.project.map_requested', new MapRequested());
    for (const closed of ['rejected', 'revision_requested', 'cancelled'])
      moida.onEvent(`task.approval.${closed}`, new DropAsked());
  }
}
