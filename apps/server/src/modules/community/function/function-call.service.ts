import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  ExternalFailure,
  Forbidden,
  Lookups,
  MemberActor,
  NotFound,
  SecretBox,
  SystemActor,
} from '../../platform';
import type { AppFunctionCallTrigger } from '../community.tables';
import type { MemberPlace } from '../member/member.input';
import type {
  FunctionAppInput,
  FunctionCallInput,
  HookInput,
  RowChangedInput,
} from './app-function.input';
import {
  AppFunctionCallRepository,
  AppFunctionSetRepository,
  AppSecretRepository,
} from './app-function.repository';
import { FunctionCallView, HookAnswerView } from './app-function.view';
import { AppFunctionCall, type FunctionOutcome } from './app-function-call';
import type { AppFunctionSet, FunctionDeclared } from './app-function-set';
import { FunctionRunnerGateway } from './function-runner.gateway';
import { FunctionToken } from './function-token.policy';

/** 부를 함수 하나 (트랜잭션에서 정하고 밖에서 부른다) */
interface FunctionJob {
  set: AppFunctionSet;
  name: string;
  spec: FunctionDeclared;
  trigger: Readonly<Record<string, unknown>> & { kind: AppFunctionCallTrigger };
  memberId: string | null;
  input: unknown;
}

// 앱 함수 부르기 (docs/앱함수.md 4장, 원칙 11). 서버는 무엇을 언제 부를지만 정하고, 코드는 함수 칸(FunctionRunnerGateway)에서 돈다.
// 계기 넷: 앱 화면(call, 그 함수의 call 규칙) · 스케줄(schedule) · 앱 데이터 이벤트(event) · 웹훅(webhook). 콘솔의 시험 호출(admin)도 같은 길.
// 호출마다: 비밀값을 풀고(선언한 이름만) · 호출 토큰을 만들고(그 호출의 시간만큼) · 트랜잭션 밖에서 칸에 맡기고 · 기록을 남긴다.
// 보이는 버전(app_functions)의 함수만 돈다: 확인 대기 버전의 함수는 아직 여기 없다.
@Injectable()
export class FunctionCallService extends BaseService {
  /** 호출 하나의 시간 한도 (벽시계) */
  static readonly TIMEOUT_MS = 10_000;
  private readonly token: FunctionToken;

  constructor(
    db: Database,
    private readonly lookups: Lookups,
    private readonly box: SecretBox,
    private readonly runner: FunctionRunnerGateway,
  ) {
    super(db);
    this.token = new FunctionToken(box);
  }

  /** 앱 화면에서 부른다 (moida.fn). 회원이면 그 회원으로, 아니면 방문자로. call 규칙보다 낮으면 없는 함수와 같다 */
  async call(actor: Actor, place: MemberPlace, req: FunctionCallInput): Promise<FunctionCallView> {
    await this.lookups.assertVisible('app', actor, [place.appId], '없는 주소예요');
    const memberId = actor instanceof MemberActor && actor.appId === place.appId ? actor.id : null;
    const set = await this.setOf(place.appId);
    const spec = set.callable(req.name, memberId ? 'member' : 'visitor');
    const trigger = { kind: 'call' as const };
    const outcome = await this.run({
      set,
      name: req.name,
      spec,
      trigger,
      memberId,
      input: req.input,
    });
    return new FunctionCallView(outcome.result, outcome.output, outcome.error);
  }

  /** 콘솔의 시험 호출 (관리자만, call 규칙과 상관없이). 회원 없이 앱 자신으로 돈다 */
  async adminCall(
    actor: Actor,
    app: FunctionAppInput,
    req: FunctionCallInput,
  ): Promise<FunctionCallView> {
    actor.assertOwner();
    await this.lookups.assertVisible('app', actor, [app.appId], '없는 앱이에요');
    const set = await this.setOf(app.appId);
    const spec = set.callable(req.name, 'admin');
    const trigger = { kind: 'admin' as const };
    const outcome = await this.run({
      set,
      name: req.name,
      spec,
      trigger,
      memberId: null,
      input: req.input,
    });
    return new FunctionCallView(outcome.result, outcome.output, outcome.error);
  }

  /** 웹훅 (webhook: true인 함수만). 함수가 실패하면 502: 보낸 쪽이 다시 보내게 */
  async hook(_actor: Actor, req: HookInput): Promise<HookAnswerView> {
    const set = await this.setOf(req.appId);
    const spec = set.hook(req.name);
    const trigger = { kind: 'webhook' as const };
    const job = { set, name: req.name, spec, trigger, memberId: null, input: req.request };
    const outcome = await this.run(job);
    if (outcome.result !== 'ok') throw new ExternalFailure('웹훅 함수가 실패했어요');
    return new HookAnswerView(true, outcome.output);
  }

  /** 때가 된 스케줄 함수들을 부른다 (스케줄 에이전트). 다음 때를 먼저 적고(밀린 회차는 한 번만) 트랜잭션 밖에서 부른다 */
  async runDue(actor: Actor, now: Date): Promise<number> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const jobs = await this.transaction(async (tx) => {
      const sets = new AppFunctionSetRepository(tx);
      const found: FunctionJob[] = [];
      for (const set of await sets.dueSets(now)) {
        const names = set.dueAt(now);
        set.ran(names, now);
        await sets.save(set);
        for (const name of names) {
          const spec = set.functions[name];
          const trigger = { kind: 'schedule' as const, at: now.toISOString() };
          if (spec) found.push({ set, name, spec, trigger, memberId: null, input: null });
        }
      }
      return found;
    });
    for (const job of jobs) await this.run(job);
    return jobs.length;
  }

  /** 앱 데이터가 바뀌었다 (회원의 넣기 · 고치기): 그 표 · 바뀜을 듣는 함수들을 앱 자신으로 부른다 */
  async rowChanged(actor: Actor, req: RowChangedInput): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const set = await this.transaction((tx) => new AppFunctionSetRepository(tx).ofApp(req.appId));
    if (!set) return;
    for (const name of set.listening(req.table, req.op)) {
      const spec = set.functions[name];
      const input = { table: req.table, op: req.op, id: req.rowId };
      const trigger = { kind: 'event' as const, ...input };
      if (spec) await this.run({ set, name, spec, trigger, memberId: null, input });
    }
  }

  private async setOf(appId: string): Promise<AppFunctionSet> {
    const set = await this.transaction((tx) => new AppFunctionSetRepository(tx).ofApp(appId));
    if (!set) throw new NotFound('없는 함수예요');
    return set;
  }

  /** 호출 하나: 비밀값 · 토큰을 만들어 칸에 맡기고(트랜잭션 밖) 기록을 남긴다. 값 · 비밀값은 기록하지 않는다 */
  private async run(job: FunctionJob): Promise<FunctionOutcome> {
    const { set, name, spec, trigger, memberId, input } = job;
    const started = new Date();
    const secrets = await this.transaction(async (tx) => {
      const opened: Record<string, string> = {};
      for (const secret of await new AppSecretRepository(tx).ofApp(set.appId))
        if (set.secretNames.includes(secret.name)) opened[secret.name] = secret.openFor(this.box);
      return opened;
    });
    const ttl = Math.ceil((FunctionCallService.TIMEOUT_MS + FunctionRunnerGateway.SLACK_MS) / 1000);
    // 데이터 권한: 토큰의 회원이 요청자다. as: app이면 회원 없이(앱 자신으로), 부른 회원은 moida.member로만 넘긴다
    const rightsOf = spec.as === 'app' ? null : memberId;
    const claims = { appId: set.appId, spaceId: set.spaceId, memberId: rightsOf, fn: name };
    const outcome = await this.runner.invoke({
      app: set.appId,
      fn: name,
      file: spec.file,
      code: set.code,
      outbound: set.outbound,
      token: this.token.issue(claims, ttl, started),
      secrets,
      trigger,
      member: memberId ? { id: memberId } : null,
      input,
      timeoutMs: FunctionCallService.TIMEOUT_MS,
    });
    const record = AppFunctionCall.record(
      set.spaceId,
      set.appId,
      name,
      trigger.kind,
      set.seq,
      outcome,
      started,
    );
    await this.transaction((tx) => new AppFunctionCallRepository(tx).save(record));
    return outcome;
  }
}
