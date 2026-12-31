import { AiLogin } from './ai-login';
import { ApprovedClick, BrowseJob } from './browse-job';
import type { AskedApproval } from './browse-login';
import type { HeldButton, PressResult } from './browser-page';
import type { ExternalMcp } from './external-mcp';
import { HubL2Calls } from './hub-l2-calls';
import { HubTidyCalls } from './hub-tidy-calls';
import { Job } from './job';
import type { LiveSnapshot } from './live-draft';
import { LoginCalls } from './login-calls';
import type { DownloadTicket } from './material-downloader';
import type { McpClient } from './mcp-client';
import { OriginCalls } from './origin-calls';
import { PressCalls } from './press-calls';
import { type ProgressBatch, ProgressState, type RunResult } from './progress';
import { type RunRef, runArgs } from './run-ref';
import type { RunnerAbility } from './runner-ability';
import { SigninReply } from './signin-reply';
import { SiteToolCalls } from './site-tool-calls';
import { TabCalls } from './tab-calls';
import type { UploadFile } from './upload-files';

/** session_push로 보내는 조각 하나 */
export type SessionChunk = {
  requestId: string;
  tool: 'claude_code' | 'codex';
  fileKey: string;
  fromByte: number;
  data: Buffer;
  taskId: string;
};

/** code-github의 저장소 자격: 토큰 · GitHub API 주소 · 이미 연 PR */
export type CodeCredential = {
  token: string;
  apiUrl: string;
  pull: { number: number; branch: string } | null;
};

// 러너가 쓰는 MCP 도구 (코어 + 기능 패키지 code-github · browser-tabs). 모양의 원본은 docs/API설계.md 4장이다.
export class MoidaServer {
  /** browser-tabs 0.5 사이트 도구의 러너 쪽 도구 (실행 꺼내기 · 남기기, 굳힌 결과 남기기) */
  readonly siteTools: SiteToolCalls;
  /** browser-tabs 0.7 로그인 (로그인 필요 · 로그인 카드의 값 꺼내기 · 결과) */
  readonly logins: LoginCalls;
  /** browser-tabs 0.9 누르기 계획 (계획 붙잡기 · AI가 요청한 누르기 가져가기 · 결과, F2) */
  readonly presses: PressCalls;
  /** browser-tabs 0.18 막힌 출처를 허용 출처에 더해 달라는 요청 (2026-11-29) */
  readonly origins: OriginCalls;
  /** 탭 읽기 (browser-tabs) */
  readonly tabs: TabCalls;
  /** 서버의 빠른 모델 (T2, 서버 러너만) */
  readonly hubL2: HubL2Calls;
  /** 명령 책의 큐 (T8b, 서버 러너만) */
  readonly hubTidy: HubTidyCalls;

  constructor(
    private readonly mcp: McpClient,
    /** 일마다 더 붙일 도구 (Moida 앱 안의 러너: 앱의 로컬 MCP, M3). 없으면 서버가 보낸 것만 */
    private readonly extra: ((taskId: string) => ExternalMcp | null) | null = null,
  ) {
    this.siteTools = new SiteToolCalls(mcp);
    this.logins = new LoginCalls(mcp);
    this.presses = new PressCalls(mcp);
    this.origins = new OriginCalls(mcp);
    this.tabs = new TabCalls(mcp);
    this.hubL2 = new HubL2Calls(mcp);
    this.hubTidy = new HubTidyCalls(mcp);
  }

  /** 일을 limit개까지 빌린다. 없으면 waitSeconds까지 기다린다. 서버는 이 러너가 할 수 있는 일만 준다 */
  async nextJobs(
    waitSeconds: number,
    limit: number,
    stop: AbortSignal,
    ability: RunnerAbility,
  ): Promise<{ jobs: readonly Job[]; concurrency: number | null }> {
    const args = { wait_seconds: waitSeconds, limit, ...ability.toArgs() };
    const body = await this.mcp.call('next_jobs', args, waitSeconds * 1000, stop);
    // concurrency: 관리자가 러너 메뉴에서 정한 동시에 하는 일의 수 (없으면 띄울 때의 값, 2026-11-20)
    return {
      jobs: body.list('jobs').map((job) => {
        const pc = this.extra?.(job.child('task').text('id')) ?? null;
        return Job.from(job, pc ? [pc] : []);
      }),
      concurrency: body.optionalNumber('concurrency'),
    };
  }

  /** 콘솔의 AI 로그인과 그 판. 없거나 만료됐으면 서버가 거절한다 (ToolRefused) */
  async aiLogin(
    tool: string,
    stop?: AbortSignal,
  ): Promise<{ token: string; version: number | null; method: string }> {
    const body = await this.mcp.call('ai_login', { tool }, 0, stop);
    // method (2026-12-01): subscription · api_key. 옛 서버는 보내지 않는다 (구독 로그인)
    return {
      token: body.text('token'),
      version: body.optionalNumber('version'),
      method: body.optionalText('method') ?? AiLogin.SUBSCRIPTION,
    };
  }

  /**
   * 실행하는 동안 CLI가 갱신한 자격을 되돌려 쓴다 (Codex의 auth.json). 저장한 뒤의 판을 돌려준다.
   * 판이 다르면 conflict (ToolRefused): 다른 실행이 먼저 바꿨다
   */
  async aiLoginRefresh(
    taskId: string,
    tool: string,
    version: number,
    credential: string,
  ): Promise<number> {
    const body = await this.mcp.call('ai_login_refresh', {
      task_id: taskId,
      tool,
      version,
      credential,
    });
    return body.number('version');
  }

  /**
   * 웹 로그인의 한 걸음: 찾은 주소를 알리거나(url, userCode), 자격을 넘기거나(credential), 아무것도 없이 코드와 취소를 묻는다
   */
  async aiSignin(
    taskId: string,
    step: { url?: string; userCode?: string | null; credential?: string } = {},
  ): Promise<SigninReply> {
    const body = await this.mcp.call('ai_signin', {
      task_id: taskId,
      ...(step.url === undefined ? {} : { url: step.url }),
      ...(step.userCode ? { user_code: step.userCode } : {}),
      ...(step.credential === undefined ? {} : { credential: step.credential }),
    });
    return SigninReply.from(body);
  }

  async report(run: RunRef, batch: ProgressBatch): Promise<ProgressState> {
    const body = await this.mcp.call('report_progress', {
      ...runArgs(run),
      events: batch.events,
      ...(batch.requestId === null ? {} : { request_id: batch.requestId }),
      ...(batch.planUsage.length === 0 ? {} : { plan_usage: batch.planUsage }),
      ...(batch.model === null ? {} : { model: batch.model }),
      ...(batch.session === null
        ? {}
        : { cli_session: batch.session.id, resumed: batch.session.resumed }),
      ...(batch.runUsage === null ? {} : { run_usage: batch.runUsage }),
      ...(batch.commit === null ? {} : { work_from: batch.commit }),
      ...(batch.left === null ? {} : { work_to: batch.left }),
      ...(batch.heard.length === 0 ? {} : { heard: batch.heard.map((n) => ({ n })) }),
      photos: true,
    });
    return ProgressState.from(body);
  }

  /** 쓰는 중인 답 · 생각 · 하는 일 (run_live, 2026-12-10). 대화의 일이 아니면 false (그만 보낸다) */
  async live(taskId: string, snapshot: LiveSnapshot): Promise<boolean> {
    const body = await this.mcp.call('run_live', { task_id: taskId, ...snapshot });
    return body.flag('chat');
  }

  /** commit: AI가 끝났을 때 작업 폴더의 커밋 (WorkCommits) */
  async submit(run: RunRef, result: RunResult, commit: string | null = null): Promise<void> {
    await this.mcp.call('submit_result', {
      ...runArgs(run),
      request_id: result.requestId,
      status: result.status,
      ...(result.text === null && Object.keys(result.extra).length === 0
        ? {}
        : { result: { ...(result.text === null ? {} : { text: result.text }), ...result.extra } }),
      ...(result.error === null ? {} : { error: result.error }),
      ...(commit === null ? {} : { work_to: commit }),
    });
  }

  /**
   * 이 러너가 돌린 일의 CLI 세션 파일 조각 하나를 서버에 넣는다 (session_push, S1c). 받은 끝(toByte)을 돌려준다.
   * 자리가 어긋나면 ToolRefused(conflict, detail.expected: 서버가 받은 끝)
   */
  async pushSession(chunk: SessionChunk): Promise<number> {
    const body = await this.mcp.call('session_push', {
      request_id: chunk.requestId,
      tool: chunk.tool,
      file_key: chunk.fileKey,
      from_byte: chunk.fromByte,
      data: chunk.data.toString('base64'),
      task_id: chunk.taskId,
    });
    return body.number('toByte');
  }

  async release(run: RunRef, reason: string): Promise<void> {
    await this.mcp.call('release_job', { ...runArgs(run), reason });
  }

  /**
   * 결과물 하나를 올릴 표 (임대를 쥔 실행만). 본문은 표의 path에 PUT으로, 머리글 header: token을 붙여 보낸다.
   * 이름 · 한도를 넘으면 ToolRefused
   */
  async beginUpload(
    run: RunRef,
    file: { name: string; size: number; sha256: string; shot?: boolean },
  ): Promise<{ path: string; header: string; token: string }> {
    const body = await this.mcp.call('begin_upload', {
      ...runArgs(run),
      name: file.name,
      size: file.size,
      sha256: file.sha256,
      // 결과 화면만 칸을 싣는다 (옛 서버는 모르는 칸을 받지 않을 수 있어 늘 보내지 않는다)
      ...(file.shot ? { shot: true } : {}),
    });
    return {
      path: body.text('upload_path'),
      header: body.text('header'),
      token: body.text('token'),
    };
  }

  /**
   * 작업의 재료 결과물 하나를 받을 표 (임대를 쥔 실행, 그 작업의 재료만). 휴지통에 갔으면 ToolRefused(not_found).
   * 본문은 표의 주소에서 GET으로 받는다 (MCP의 JSON으로 받지 않는다)
   */
  async beginDownload(
    taskId: string,
    outputId: string,
    stop?: AbortSignal,
  ): Promise<DownloadTicket> {
    const body = await this.mcp.call(
      'begin_download',
      { task_id: taskId, output_id: outputId },
      0,
      stop,
    );
    return {
      path: body.text('download_path'),
      header: body.text('header'),
      token: body.text('token'),
      name: body.text('name'),
      size: body.number('size'),
      sha256: body.text('sha256'),
      mime: body.optionalText('mime') ?? '',
    };
  }

  /**
   * code-github: 빌린 code 작업의 저장소 토큰과, "고쳐 달라"로 다시 온 일이면 이미 연 PR (칸 러너만).
   * 패키지가 꺼져 있거나 토큰이 없으면 ToolRefused
   */
  async codeCredential(taskId: string, stop?: AbortSignal): Promise<CodeCredential> {
    const body = await this.mcp.call('code_credential', { task_id: taskId }, 0, stop);
    const pull = body.field('pull') ? body.child('pull') : null;
    return {
      token: body.text('token'),
      apiUrl: body.text('api_url'),
      pull: pull ? { number: pull.number('number'), branch: pull.text('branch') } : null,
    };
  }

  /** code-github: 연(고친) PR을 남긴다. 결재(code.pr.merge)는 받은 pull_id · version으로 올린다 */
  async codePullOpened(
    taskId: string,
    pull: {
      number: number;
      url: string;
      branch: string;
      headSha: string;
      checks: readonly { command: string; ok: boolean }[];
    },
  ): Promise<{ pullId: string; version: number }> {
    const body = await this.mcp.call('code_pull_opened', {
      task_id: taskId,
      number: pull.number,
      url: pull.url,
      branch: pull.branch,
      head_sha: pull.headSha,
      checks: pull.checks,
    });
    return { pullId: body.text('pull_id'), version: body.number('version') };
  }

  /**
   * 결재를 올린다. 작업 토큰(에이전트)으로 연 MoidaServer에서만 부른다: 결재는 에이전트의 이름으로 올라가고,
   * 에이전트의 approval_actions에 그 동작이 있어야 한다 (없으면 ToolRefused)
   */
  async requestApproval(approval: AskedApproval): Promise<string> {
    const via = approval.capability;
    if (via) {
      const asked = await this.mcp.call(via.tool, {
        request_id: approval.requestId,
        [via.idField]: approval.targetId,
        version: approval.targetVersion,
        note: approval.note,
      });
      return asked.text('approval_id');
    }
    const body = await this.mcp.call('request_approval', {
      request_id: approval.requestId,
      action: approval.action,
      target_kind: approval.targetKind,
      target_id: approval.targetId,
      target_version: approval.targetVersion,
      note: approval.note,
    });
    return body.text('approval_id');
  }

  /** browser-tabs: 빌린 browse 작업이 어디서 도는지 (사이트). 패키지가 꺼져 있거나 대상 · 사이트가 없으면 ToolRefused */
  async browserJob(taskId: string, stop?: AbortSignal): Promise<BrowseJob> {
    return BrowseJob.from(await this.mcp.call('browser_job', { task_id: taskId }, 0, stop));
  }

  /** browser-tabs: AI가 단계마다 찍은 화면 하나 (작업마다 30장, 넘으면 ToolRefused) */
  async saveShot(
    taskId: string,
    shot: { url: string; title: string; image: string },
  ): Promise<void> {
    await this.mcp.call('browser_shot_save', { task_id: taskId, ...shot });
  }

  /** browser-tabs: 다시 찾은 마지막 버튼을 붙잡는다. 클릭 결재의 대상(클릭과 판)을 돌려준다 */
  async holdClick(
    taskId: string,
    held: HeldButton,
    {
      note,
      human,
      files = null,
    }: { note: string | null; human: readonly string[]; files?: readonly UploadFile[] | null },
  ): Promise<{ clickId: string; version: number }> {
    const body = await this.mcp.call('browser_click_hold', {
      task_id: taskId,
      tab_id: held.tab.id,
      page_url: held.pageUrl,
      page_title: held.tab.title.slice(0, 300),
      role: held.button.role,
      name: held.button.name,
      nth: held.button.nth,
      box: held.box,
      fingerprint: held.fingerprint,
      ...(note ? { note } : {}),
      ...(held.checks.length > 0 ? { checks: held.checks } : {}),
      ...(human.length > 0 ? { human_fields: human } : {}),
      ...(files ? { files } : {}),
      image: held.image,
    });
    return { clickId: body.text('click_id'), version: body.number('version') };
  }

  /** browser-tabs: 이 러너가 누를 승인된 클릭 하나 (없으면 null). 패키지가 꺼져 있으면 ToolRefused */
  async nextClick(stop: AbortSignal): Promise<ApprovedClick | null> {
    const body = await this.mcp.call('browser_click_next', {}, 0, stop);
    return body.field('click') ? ApprovedClick.from(body.child('click')) : null;
  }

  /** browser-tabs: 누른 결과(clicked) 또는 누르지 않은 까닭(changed)과 그때의 화면 */
  async saveClick(click: ApprovedClick, result: PressResult): Promise<void> {
    await this.mcp.call('browser_click_save', {
      id: click.id,
      version: click.version,
      outcome: result.outcome,
      ...(result.reason ? { reason: result.reason.slice(0, 500) } : {}),
      ...(result.afterUrl && /^https?:\/\//i.test(result.afterUrl)
        ? { after_url: result.afterUrl.slice(0, 2000) }
        : {}),
      ...(result.image ? { image: result.image } : {}),
      ...(result.confirm ? { confirm: result.confirm.toJSON() } : {}),
    });
  }
}
