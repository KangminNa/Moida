import type { AiStream } from './ai-tool';
import { AppLive, type AppLiveWrite } from './app-live';
import type { Job } from './job';
import { LiveDraft } from './live-draft';
import type { MoidaServer } from './moida-server';
import {
  type PlanWindow,
  ProgressBatch,
  type ProgressState,
  type RunEvent,
  RunSession,
} from './progress';
import type { Redactor } from './redactor';
import type { RunEnding } from './run-ending';
import { RunInbox } from './run-inbox';
import type { RunRef } from './run-ref';
import { RunUsage } from './run-usage';

// 실행 기록을 모아 report_progress로 보낸다. 한 번에 한 묶음만 보내고,
// 보내지 못한 묶음은 같은 모양과 request_id로 다시 보낸다. 새 기록은 다음 묶음으로 간다.
// 구독 사용률은 가장 최근 값 하나만 들고 있다가 다음 보고에 싣는다. 기록이 없는 빈 보고에도 실린다.
export class ProgressReporter {
  /** 서버의 ReportProgressInput.EVENTS_MAX */
  private static readonly EVENTS_MAX = 100;
  /** 서버의 본문 한도는 512KB. 글자를 이스케이프해도 넘지 않게 절반에서 끊는다 */
  private static readonly BYTES_MAX = 256 * 1024;
  private queue: RunEvent[] = [];
  private plan: readonly PlanWindow[] = [];
  /** 아직 보내지 않은 모델 이름. 한 번만 보낸다 */
  private model: string | null = null;
  private modelSent = false;
  /** 아직 보내지 않은 CLI 세션. 한 번만 보낸다 */
  private session: RunSession | null = null;
  private sessionSent = false;
  /** 아직 보내지 않은, 시작할 때의 커밋 (WorkCommits). 한 번만 보낸다 */
  private commit: string | null = null;
  private unsent: ProgressBatch | null = null;
  private lease: Date | null;
  /** 이 실행에서 끝난 AI 띄우기들의 쪼갠 사용량 합 · 지금 도는 것의 값 · 마지막으로 보낸 값 (2026-12-01) */
  private usageDone = RunUsage.NONE;
  private usageNow = RunUsage.NONE;
  private usageSent = RunUsage.NONE;
  /** 이 일의 로그인 방식 (run_usage의 method): subscription · api_key */
  method = 'subscription';
  /** 일하는 중에 온 말 (이어서 말하기, 2026-12-29). 서버의 답에서 받고, 읽은 것을 다음 보고에 싣는다 */
  readonly inbox: RunInbox;
  /** 쓰는 중인 답 · 생각 · 하는 일 (run_live, 2026-12-10). 기록과 따로 간다 */
  private readonly live: LiveDraft;

  constructor(
    private readonly server: MoidaServer,
    private readonly run: RunRef,
    private readonly redactor: Redactor,
    leaseUntil: Date | null,
    private readonly app: AppLive | null = null,
    /** 지시문에 이미 실린 말 (ChatTurn.said) */
    said: readonly number[] = [],
  ) {
    this.inbox = new RunInbox(said);
    this.lease = leaseUntil;
    this.live = new LiveDraft((snapshot) => server.live(run.taskId, snapshot), redactor, app);
  }

  /** 일 하나의 보고. tellApp이 있으면(Moida 앱 안의 러너) 앱의 O.D에도 알린다 (V2) */
  static of(
    server: MoidaServer,
    job: Job,
    redactor: Redactor,
    tellApp: AppLiveWrite | null,
  ): ProgressReporter {
    const app = tellApp && new AppLive(job, redactor, tellApp);
    const said = job.lineage?.hears ? job.chat?.said : [];
    return new ProgressReporter(server, job, redactor, job.leaseUntil, app, said);
  }

  /** 끝을 서버에 알린 뒤: 앱의 O.D에도 */
  ended(ending: RunEnding): void {
    const { result } = ending;
    if (ending.waits) this.app?.end('waiting');
    else if (result === null) this.app?.end('gone');
    else if (ending.succeeded) this.app?.end('done', result.text ?? '');
    else this.app?.end('failed', result.error ?? '');
  }

  /** 출력 한 줄을 읽은 뒤: 구독 사용률 · 모델 · 세션 · 쪼갠 사용량을 다음 보고에 싣는다 */
  noteStream(stream: AiStream, resumed: boolean): void {
    this.notePlan(stream.takePlanUsage());
    this.noteModel(stream.model);
    this.noteSession(stream.sessionId, resumed);
    this.usageNow = stream.usage;
    this.inbox.follow(stream);
  }

  /** AI가 끝났다: 남은 기록을 싣고 이 띄우기의 사용량을 실행의 합에 더한다 (한 실행에서 다시 띄울 수 있다) */
  finishStream(stream: AiStream): void {
    void this.live.stop();
    this.inbox.detach();
    this.add(stream.finish());
    this.usageDone = this.usageDone.plus(stream.usage);
    this.usageNow = RunUsage.NONE;
  }

  /** line: 그 기록을 읽은 출력 한 줄 (있으면 실시간 보기가 쓰는 중인 답 · 생각을 읽는다) */
  add(events: readonly RunEvent[], line: string | null = null): void {
    this.queue.push(...events.map((event) => event.prepared(this.redactor)));
    this.live.read(line, events);
  }

  /** 새로 본 구독 사용률. 아직 보내지 않은 값은 새 값으로 바뀐다 */
  notePlan(windows: readonly PlanWindow[]): void {
    if (windows.length > 0) this.plan = windows;
  }

  /** AI CLI가 알린 모델. 처음 본 것 하나만 다음 보고에 싣는다 */
  noteModel(model: string | null): void {
    if (model && !this.modelSent && this.model === null) this.model = model;
  }

  /** AI CLI가 알린 세션 id. 처음 본 것 하나만 재개 여부와 함께 다음 보고에 싣는다 */
  noteSession(id: string | null, resumed: boolean): void {
    if (id && !this.sessionSent && this.session === null)
      this.session = new RunSession(id, resumed);
  }

  /** AI를 띄우기 전 작업 폴더의 커밋. git 저장소가 아니면 null */
  noteCommit(sha: string | null): void {
    this.commit = sha;
  }

  /** 보낼 것이 남지 않았는가 (보내지 않은 사용량 합 · 읽은 말도) */
  get idle(): boolean {
    const usage = this.usageDone.plus(this.usageNow);
    const unsentUsage = !usage.empty && !usage.same(this.usageSent);
    return (
      this.queue.length === 0 &&
      this.plan.length === 0 &&
      this.unsent === null &&
      !unsentUsage &&
      this.inbox.idle
    );
  }

  /** 임대가 끝났는가. 응답을 받지 못하는 동안에도 끝나는 시각은 안다 */
  get leaseOver(): boolean {
    return this.lease !== null && this.lease.getTime() <= Date.now();
  }

  /** 한 묶음을 보낸다. 기록이 없으면 빈 보고로 임대를 늘린다. 실패하면 묶음을 들고 있다가 다음에 다시 보낸다 */
  async send(): Promise<ProgressState> {
    const batch = this.unsent ?? this.nextBatch();
    this.unsent = batch;
    const state = await this.server.report(this.run, batch);
    this.unsent = null;
    this.lease = state.leaseUntil ?? this.lease;
    this.inbox.receive(state.say);
    return state;
  }

  private nextBatch(): ProgressBatch {
    let bytes = 0;
    let count = 0;
    while (count < this.queue.length && count < ProgressReporter.EVENTS_MAX) {
      bytes += Buffer.byteLength(JSON.stringify(this.queue[count]));
      if (bytes > ProgressReporter.BYTES_MAX) break;
      count += 1;
    }
    const plan = this.plan;
    this.plan = [];
    const model = this.model;
    if (model !== null) {
      this.model = null;
      this.modelSent = true;
    }
    const session = this.session;
    if (session !== null) {
      this.session = null;
      this.sessionSent = true;
    }
    const commit = this.commit;
    this.commit = null;
    // 쪼갠 사용량: 지금까지의 합이 바뀌었을 때만 (서버는 덮어쓴다)
    const usage = this.usageDone.plus(this.usageNow);
    const changed = !usage.empty && !usage.same(this.usageSent);
    if (changed) this.usageSent = usage;
    const runUsage = changed ? usage.toJSON(this.method) : null;
    const events = this.queue.splice(0, count);
    const heard = this.inbox.takeRead();
    return ProgressBatch.of(events, plan, model, session, runUsage, commit, heard);
  }
}
