import { BaseEntity, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { ScriptEventKind, ScriptNew, ScriptRow, ScriptStatus } from '../hub.tables';
import { ScriptDidPolicy } from './script-did.policy';

/** 아직 쓰지 않은 사건 한 줄 (저장소가 seq를 붙여 넣는다) */
export interface ScriptEventDraft {
  readonly kind: ScriptEventKind;
  readonly data: Readonly<Record<string, unknown>>;
  readonly at: Date;
}

// 허브에 맡긴 스크립트 하나 (hub.scripts + hub.script_events, H1 2026-12-17, docs/허브.md 3장).
// 상태: sent(보냄) → running(허브가 시작) → escalated(Moda에게 물음) → running … → done · failed · stopped.
// waiting은 지금 기다리는 것 (H3c): 줄 서기 { for: 'queue', ahead } · 확인 { for: 'confirm', step, what, until }.
// 사건은 추가만 하고(script_events), 화면 · 파일 내용은 싣지 않는다: 허브가 보낸 요약 칸만 2KB까지
export class Script extends TableEntity<ScriptRow, ScriptNew> {
  static readonly OPEN: readonly ScriptStatus[] = ['sent', 'running', 'escalated'];
  private static readonly ENDS: readonly ScriptStatus[] = ['done', 'failed', 'stopped'];
  /** 사건 하나의 data 한도 (JSON 글자 수) */
  private static readonly DATA_MAX = 2048;
  private static readonly SUMMARY_MAX = 1000;
  private readonly drafts: ScriptEventDraft[] = [];

  /** 지켜보던 대화창에 보낼 답을 사람이 눌렀다 (V5b): 회차가 끝나거나 멈춰도 끝까지 보낸다 */
  static readonly ANSWER = 'answer:';

  static open(
    spaceId: string,
    hubId: string,
    taskId: string | null,
    requestId: string,
    goal: string,
    plan: Readonly<Record<string, unknown>>,
    dryRun: boolean,
    now: Date,
    /** 명령 책의 명령을 펼친 것이면 그 이름 · 판 (T8) */
    command: { readonly name: string; readonly revision: number } | null = null,
    /** 허락받은 남이 시켰으면 그 사람 (O5b, personId가 null이면 관리자) */
    guest: { readonly personId: string | null } | null = null,
  ): Script {
    return new Script(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        task_id: taskId,
        request_id: requestId,
        goal,
        script: plan,
        dry_run: dryRun,
        command_name: command?.name ?? null,
        command_revision: command?.revision ?? null,
        guest: guest !== null,
        asked_by: guest?.personId ?? null,
        created_at: now,
      },
      true,
    );
  }

  /**
   * 앱의 로컬 MCP(pc_*)로 앱이 먼저 돌린 스크립트 (M3 2026-12-20, docs/허브.md 5j). id는 앱이 만든 UUIDv7이고
   * 같은 id를 다시 받으면 처음 것 (request_id = local:<id>, 사람이 누른 답(V5b)은 answer:<id>). 기록만 받는다: 서버가 허브에 보내지 않는다
   */
  static local(
    spaceId: string,
    hubId: string,
    id: string,
    taskId: string,
    goal: string,
    plan: Readonly<Record<string, unknown>>,
    dryRun: boolean,
    now: Date,
    answer = false,
  ): Script {
    return new Script(
      {
        id,
        space_id: spaceId,
        hub_id: hubId,
        task_id: taskId,
        request_id: Script.localRequest(id, answer),
        goal,
        script: plan,
        dry_run: dryRun,
        origin: 'local',
        command_name: null,
        command_revision: null,
        created_at: now,
      },
      true,
    );
  }

  /** 로컬 스크립트의 request_id (같은 id를 두 번 받지 않는다) */
  static localRequest(id: string, answer: boolean): string {
    return `${answer ? Script.ANSWER : 'local:'}${id}`;
  }

  static restore(row: ScriptRow): Script {
    return new Script(row);
  }

  get isOpen(): boolean {
    return Script.OPEN.includes(this.row.status);
  }

  /**
   * 허브에 다시 보낼 모양 (연결될 때마다 끝나지 않은 것을 다시 보낸다. 허브는 id마다 한 번만 돈다).
   * 로컬 스크립트와 이미 시작한 스크립트는 local: 앱이 쥐고 있으면 그대로 이어 하고, 쥐고 있지 않으면(다시 켜졌으면)
   * 처음부터 다시 돌리지 않고 끝을 알린다. 아직 시작하지 않은 것(줄 서던 것까지)은 그대로 보내 처음으로 돈다
   */
  message(): Readonly<Record<string, unknown>> {
    return {
      id: this.id,
      script: this.row.script,
      dryRun: this.row.dry_run,
      ...(this.isLocal || this.row.started_at !== null ? { local: true } : {}),
      ...(this.isGuest ? { guest: { personId: this.row.asked_by ?? null } } : {}),
    };
  }

  get isLocal(): boolean {
    return this.row.origin === 'local';
  }

  /** 컴퓨터의 주인이 아닌 사람이 시켰는가 (O5b) */
  get isGuest(): boolean {
    return this.row.guest === true;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  /** 맡긴 일 (작업 토큰의 일). 사람이 맡겼으면 null */
  get taskId(): string | null {
    return this.row.task_id ?? null;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  belongsTo(hubId: string): boolean {
    return this.row.hub_id === hubId;
  }

  /**
   * 허브가 알린 사건 하나. 끝난 스크립트의 늦은 사건은 버린다 (false).
   * script.end의 결과 본문은 여기 오지 않는다 (서버 메모리에만, HubLinks)
   */
  note(kind: ScriptEventKind, data: Readonly<Record<string, unknown>>, now: Date): boolean {
    if (!this.isOpen) return false;
    if (kind === 'stop' || (kind === 'reply' && !this.isLocal))
      throw new RuleViolation(`${kind}는 허브가 알리는 사건이 아니에요`);
    if (kind === 'reply') {
      // 로컬 스크립트의 답 (M3): Moda가 앱의 pc_reply로 답했다. 서버를 거치지 않았으니 앱이 알린다
      this.reply(Script.count(data.steps), now);
      return true;
    }
    if (kind === 'queued') {
      // 앞의 스크립트가 끝나기를 기다린다 (허브마다 하나씩 돈다, H3c): 아직 sent 그대로
      this.put('waiting', { for: 'queue', ahead: Script.count(data.ahead) });
      this.drafts.push({ kind, data: Script.small(data), at: now });
      return true;
    }
    if (this.row.status === 'sent') {
      this.put('status', 'running');
      this.put('started_at', now);
    }
    if (kind === 'confirm.wait') this.put('waiting', Script.confirming(data));
    if (kind === 'confirm.done' || kind === 'step.start') this.put('waiting', null);
    if (kind === 'l2.turn') {
      const ms = typeof data.ms === 'number' && data.ms >= 0 ? Math.round(data.ms) : 0;
      this.put('l2_turns', this.row.l2_turns + 1);
      this.put('l2_ms', Math.min(this.row.l2_ms + ms, 2_147_483_647));
    }
    if (kind === 'escalate') {
      this.put('status', 'escalated');
      this.put('escalation', Script.small(data));
    }
    let kept = data;
    if (kind === 'script.end') {
      kept = ScriptDidPolicy.keep(data);
      const status = Script.ENDS.find((s) => s === data.status) ?? 'failed';
      this.end(status, typeof data.summary === 'string' ? data.summary : null, now);
    }
    this.drafts.push({ kind, data: Script.small(kept), at: now });
    return true;
  }

  /** Moda의 답 (escalated에서만): 바꾼 단계를 허브에 보내고 다시 running */
  reply(steps: number, now: Date): void {
    if (this.row.status !== 'escalated')
      throw new RuleViolation('Moda에게 물은 스크립트에만 답할 수 있어요').because('not_escalated');
    this.put('status', 'running');
    this.put('escalation', null);
    this.drafts.push({ kind: 'reply', data: { steps }, at: now });
  }

  /** 멈춘다 (Moda · 관리자 · 허브가 끊긴 채 오래). 이미 끝났으면 그대로 (false) */
  stop(by: string, now: Date, summary = `${by}가 멈췄어요`): boolean {
    if (!this.isOpen) return false;
    this.end('stopped', summary, now);
    this.drafts.push({ kind: 'stop', data: { by }, at: now });
    return true;
  }

  /** 저장소가 꺼내 간다 (seq는 저장소가 붙인다) */
  pullDrafts(): ScriptEventDraft[] {
    return this.drafts.splice(0);
  }

  private end(status: ScriptStatus, summary: string | null, now: Date): void {
    // 명령 책의 피드백 (T8b): 미리 보기 빼고 끝날 때마다. 받는 쪽은 hub의 CommandEndHandler
    if (!this.row.dry_run)
      this.record(
        new DomainEvent('hub.script.ended', 1, this.row.space_id, {
          scriptId: this.id,
          hubId: this.row.hub_id,
          status,
          taskId: this.row.task_id,
          command: this.row.command_name,
          revision: this.row.command_revision,
        }),
      );
    this.put('status', status);
    this.put('result_summary', summary === null ? null : summary.slice(0, Script.SUMMARY_MAX));
    this.put('escalation', null);
    this.put('waiting', null);
    this.put('ended_at', now);
  }

  /** 그 컴퓨터 화면의 확인을 기다린다: 몇째 단계 · 무엇을 · 언제까지 (허브가 보낸 대로, 글자는 줄여서) */
  private static confirming(data: Readonly<Record<string, unknown>>): Record<string, unknown> {
    return {
      for: 'confirm',
      step: Script.count(data.step),
      what: typeof data.what === 'string' ? data.what.slice(0, 200) : '',
      until: typeof data.until === 'string' ? data.until.slice(0, 40) : null,
    };
  }

  private static count(v: unknown): number {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;
  }

  /** 사건 data는 요약만: 크면 글자 칸만 앞부분으로 줄이고, 그래도 크면 버린다 */
  private static small(data: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
    if (JSON.stringify(data).length <= Script.DATA_MAX) return data;
    const cut = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 200) : v]),
    );
    return JSON.stringify(cut).length <= Script.DATA_MAX ? cut : { truncated: true };
  }
}
