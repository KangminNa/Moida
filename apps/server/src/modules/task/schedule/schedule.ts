import { BaseEntity, RuleViolation, TableEntity, type Unchecked, ValueList } from '../../platform';
import { Task } from '../task/task';
import {
  SCHEDULE_MODE,
  type ScheduleDeliver,
  type ScheduleDestination,
  type ScheduleNew,
  type ScheduleRow,
} from '../task.tables';
import { SchedulePolicy } from './schedule.policy';
import { ScheduleView } from './schedule.view';
import { ScheduleRecipe } from './schedule-recipe.policy';

// 스케줄 하나 (task.schedules, 7단계). 정해진 시각에 지시대로 작업을 만든다. 하트비트를 넓힌 것이다.
// 2차 5단계에서 자동화 레시피가 되었다 (새 표 없이): 언제(계기) · 누가(담당) · 무엇을(지시 · 지킬 것) · 받을 것 · 어디로.
//   어디로: task(작업 하나) · chat(담당의 대화 회차 하나: 결과 카드 · 검사를 그대로). page(페이지의 새 판)는 2026-12-05 S9에 앱과 함께 없앴다
//   계기: time(정한 시각) · manual(손으로만) · after(다른 레시피의 일이 끝나면, after_id) · arrive(컴퓨터의 앱이 새것을 찾으면, flow_id)
// 담당이 정해져 있고 지시가 비어 있으면 "정기 확인"(맡은 목표와 진행 중인 일을 확인)이 된다.
// 주기는 매일(시각 + 요일) · N시간마다 · N분마다(2026-11-20) · 한 번(2026-11-27, 캘린더에서 날짜를 눌러 등록, 돈 뒤 꺼진다). 켜져 있으면 늘 다음 시각(next_run_at)이 있다 (DB CHECK).
// 하루 한도(daily_max): 스케줄의 시간대 기준 하루에 저절로 만드는 작업 수. 구독 AI를 사람 없이 돌리는 양을 묶는다 (기획서 11장).
// 관리자가 누른 "지금 한 번"은 세지 않는다 (2026-11-20: 사람이 보고 누른 것이라).
// 설정은 configure로 한 번에 바꾸고, 때가 되면 fire가 이번 시각을 돌려주고 다음 시각으로 넘어간다.
// 작업을 만들 차례인지(하루 한도)는 claimRun이 정한다: 앞 작업이 안 끝났거나 에이전트가 쉬어 건너뛴 것은 세지 않는다.
export class Schedule extends TableEntity<ScheduleRow, ScheduleNew> {
  /** 때가 된 스케줄을 돌리는 마감 작업 (ScheduleJob). 다음 시각 · 켜기가 바뀌면 저장이 깨운다 */
  static readonly DUE_JOB = 'task.schedules';
  static readonly DAILY = 'daily';
  static readonly HOURLY = 'hourly';
  static readonly MINUTELY = 'minutely';
  /** 한 번 실행 (2026-11-27, 캘린더): run_at에 한 번 돌고 저절로 꺼진다 */
  static readonly ONCE = 'once';
  static readonly TITLE_MAX = 120;
  static readonly INSTRUCTION_MAX = 4000;
  /** 하루 한도의 끝 (5분마다 하루 내내면 288번) */
  static readonly DAILY_MAX_LIMIT = 288;
  static readonly DEFAULT_INSTRUCTION = [
    '정기 확인입니다. 맡은 목표와 진행 중인 일을 확인합니다.',
    '할 일이 있으면 하거나 팀에게 맡기고, 없으면 확인한 것을 짧게 보고하고 끝냅니다.',
  ].join('\n');
  static readonly TASK = 'task';
  static readonly CHAT = 'chat';
  static readonly TIME = 'time';
  static readonly MANUAL = 'manual';
  static readonly AFTER = 'after';
  static readonly ARRIVE = 'arrive';
  static readonly RULES_MAX = ScheduleRecipe.RULES_MAX;
  /** 스케줄이 만든 작업의 request_id 앞부분 */
  static readonly REQUEST_PREFIX = 'schedule:';
  private static readonly MINUTES_PER_DAY = 1440;
  /** 앞 일이 끝나지 않으면 이만큼 뒤에 다시 본다 */
  private static readonly POSTPONE_MS = 5 * 60_000;
  /** 이만큼 늦으면 알린다 */
  private static readonly LATE_MS = 60 * 60_000;
  private static readonly ALL_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

  /** 새 스케줄. 설정은 configure로 정한다 (만들 때도 같은 규칙) */
  static open(spaceId: string, settings: Partial<Unchecked<ScheduleRow>>, now: Date): Schedule {
    const schedule = new Schedule(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        title: '',
        agent_id: null,
        mode: Schedule.DAILY,
        at_minute: 9 * 60,
        weekdays: Schedule.ALL_DAYS,
        every_hours: null,
        every_minutes: null,
        run_at: null,
        time_zone: 'UTC',
        instruction: '',
        page_id: null,
        destination: Schedule.TASK,
        deliver: null,
        rules: '',
        trigger: Schedule.TIME,
        after_id: null,
        flow_id: null,
        chat_id: null,
        project_id: null,
        daily_max: 3,
        run_day: null,
        day_runs: 0,
        enabled: false,
        next_run_at: null,
        last_run_at: null,
        created_at: now,
      },
      true,
    );
    schedule.configure(settings, now);
    return schedule;
  }

  static restore(row: ScheduleRow): Schedule {
    return new Schedule(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get agentId(): string | null {
    return this.row.agent_id;
  }

  get title(): string {
    return this.row.title;
  }

  get dailyMax(): number {
    return this.row.daily_max;
  }

  get destination(): ScheduleDestination {
    return this.row.destination;
  }

  /** 이 레시피가 회차를 쌓는 대화. 아직 열지 않았으면 null */
  get chatId(): string | null {
    return this.row.chat_id;
  }

  /** 앱이 새것을 확인하는 사이트 (계기 arrive). 아니면 null */
  get flowId(): string | null {
    return this.row.flow_id;
  }

  get enabled(): boolean {
    return this.row.enabled;
  }

  get rules(): string {
    return this.row.rules;
  }

  get deliver(): ScheduleDeliver | null {
    return this.row.deliver;
  }

  /** 자동화가 걸린 프로젝트 (C). 대화로 보내면 새 대화도 그곳에 묶는다 */
  get place(): { project_id: string | null } {
    return { project_id: this.row.project_id };
  }

  /**
   * 설정을 한 번에 바꾼다. 매일이면 at_minute와 요일, N시간마다면 every_hours, N분마다면 every_minutes만 쓴다.
   * 켜면 지금 뒤의 첫 시각을 다음 시각으로 정하고, 끄면 지운다. 오늘 센 수(day_runs)는 그대로 둔다
   */
  configure(settings: Partial<Unchecked<ScheduleRow>>, now: Date): void {
    const {
      title = '',
      agent_id: agentId = null,
      mode = '',
      at_minute: atMinute = null,
      weekdays = [],
      every_hours: everyHours = null,
      every_minutes: everyMinutes = null,
      run_at: runAt = null,
      time_zone: timeZone = '',
      instruction = '',
      destination = Schedule.TASK,
      deliver = null,
      rules = '',
      trigger = Schedule.TIME,
      after_id: afterId = null,
      flow_id: flowId = null,
      daily_max: dailyMax = 0,
      project_id: projectId = null,
      enabled = false,
    } = ScheduleRecipe.kept(this.row, settings);
    const recipe = ScheduleRecipe.check({
      id: this.id,
      destination,
      agent_id: agentId,
      instruction,
      deliver,
      rules,
      trigger,
      after_id: afterId,
      flow_id: flowId,
    });
    const name = title.trim();
    if (name.length < 1 || name.length > Schedule.TITLE_MAX)
      throw new RuleViolation(`이름은 1~${Schedule.TITLE_MAX}자예요`);
    if (!ValueList.has(SCHEDULE_MODE, mode))
      throw new RuleViolation(`주기는 ${SCHEDULE_MODE.join(' · ')} 중 하나예요`);
    SchedulePolicy.assertTimeZone(timeZone);
    if (instruction.length > Schedule.INSTRUCTION_MAX)
      throw new RuleViolation(`지시는 ${Schedule.INSTRUCTION_MAX}자까지예요`);
    if (agentId === null && instruction.trim() === '')
      throw new RuleViolation('담당을 정하지 않으면 지시를 적어 주세요');
    const daily = mode === Schedule.DAILY;
    if (daily && (atMinute === null || atMinute < 0 || atMinute >= Schedule.MINUTES_PER_DAY))
      throw new RuleViolation('매일이면 시각(00:00~23:59)이 있어야 해요');
    const days = [...new Set(weekdays)].sort((a, b) => a - b);
    if (daily && (days.length === 0 || days.some((d) => !Schedule.ALL_DAYS.includes(d))))
      throw new RuleViolation('요일을 하나 이상 골라 주세요 (월 1 ~ 일 7)');
    SchedulePolicy.assertInterval(mode, everyHours, everyMinutes);
    const once = mode === Schedule.ONCE;
    if (once && runAt === null) throw new RuleViolation('한 번 실행이면 날짜와 시각이 있어야 해요');
    if (once && recipe.trigger !== Schedule.TIME)
      throw new RuleViolation('한 번 실행은 정한 시각에만 돌아요');
    if (once && enabled && runAt !== null && runAt.getTime() <= now.getTime())
      throw new RuleViolation('지난 시각이에요. 지금 뒤의 날짜 · 시각을 골라 주세요');
    if (!Number.isInteger(dailyMax) || dailyMax < 1 || dailyMax > Schedule.DAILY_MAX_LIMIT)
      throw new RuleViolation(`하루 한도는 1~${Schedule.DAILY_MAX_LIMIT}번이에요`);
    this.put('title', name);
    this.put('agent_id', agentId);
    this.put('mode', mode);
    this.put('at_minute', daily ? atMinute : null);
    this.put('weekdays', daily ? days : Schedule.ALL_DAYS);
    this.put('every_hours', mode === Schedule.HOURLY ? everyHours : null);
    this.put('every_minutes', mode === Schedule.MINUTELY ? everyMinutes : null);
    this.put('run_at', once ? runAt : null);
    this.put('time_zone', timeZone);
    this.put('instruction', instruction);
    // 회차를 쌓는 대화는 대화로 보내는 동안 그대로 둔다 (O-4: 상대는 늘 대표, 받을 것은 회차마다 싣는다).
    // 대화가 아닌 곳으로 보내게 바뀌면 놓는다 (다시 대화로 보내면 다음 차례에 새 대화를 연다)
    if (recipe.destination !== Schedule.CHAT) this.put('chat_id', null);
    this.put('page_id', null);
    this.put('destination', recipe.destination);
    this.put('deliver', recipe.deliver);
    this.put('rules', rules);
    this.put('trigger', recipe.trigger);
    this.put('after_id', afterId);
    this.put('flow_id', flowId);
    this.put('daily_max', dailyMax);
    this.put('project_id', projectId);
    this.put('enabled', enabled);
    this.put('late_from', null);
    this.put('next_run_at', enabled && recipe.trigger === Schedule.TIME ? this.after(now) : null);
  }

  /** 때가 되었는가 (켜져 있고 다음 시각이 지났다) */
  dueAt(now: Date): boolean {
    const next = this.row.next_run_at;
    return this.row.enabled && next !== null && next <= now;
  }

  /**
   * 이번 시각을 돌려주고 다음 시각으로 넘어간다. 서버가 꺼져 시각을 여러 번 놓쳤어도 한 번만 깨우고
   * 지금 뒤의 첫 시각으로 간다 (놓친 만큼 몰아서 일하지 않는다). 작업을 만들지는 claimRun이 정한다
   */
  fire(now: Date): Date {
    const slot = this.row.late_from ?? this.row.next_run_at;
    if (!this.dueAt(now) || slot === null) throw new RuleViolation('아직 돌 때가 아니에요');
    this.put('last_run_at', now);
    this.put('late_from', null);
    if (this.row.mode === Schedule.ONCE) {
      // 한 번 실행은 돈 뒤 꺼진다: 다음 시각이 없다 (DB CHECK, 켜져 있으면 다음 시각이 있어야 한다)
      this.put('enabled', false);
      this.put('next_run_at', null);
    } else this.put('next_run_at', this.after(now));
    return slot;
  }

  /**
   * 담당이 쉬거나 앞 일이 끝나지 않아 이번 차례를 5분 뒤로 미룬다. 본래 시각은 late_from에 남아 그 차례의 일로 돈다.
   * 되풀이하는 스케줄은 그 전에 다음 차례가 오면 그 차례로 넘어간다. 한 시간 넘게 늦었으면 본래 시각을 돌려준다 (알릴 것)
   */
  postpone(now: Date): Date | null {
    const slot = this.row.late_from ?? this.row.next_run_at;
    if (!this.dueAt(now) || slot === null) throw new RuleViolation('아직 돌 때가 아니에요');
    const later = new Date(now.getTime() + Schedule.POSTPONE_MS);
    const next = this.row.mode === Schedule.ONCE ? null : this.after(now);
    const skips = next !== null && next <= later;
    this.put('late_from', skips ? null : slot);
    this.put('next_run_at', skips ? next : later);
    return !skips && now.getTime() - slot.getTime() >= Schedule.LATE_MS ? slot : null;
  }

  /**
   * 오늘(시간대 기준) 작업을 하나 더 만들 수 있으면 하나를 세고 true, 하루 한도에 닿았으면 false.
   * 날이 바뀌면 다시 0부터 센다
   */
  claimRun(now: Date): boolean {
    const today = SchedulePolicy.dayOf(now, this.row.time_zone);
    const used = this.row.run_day === today ? this.row.day_runs : 0;
    if (used >= this.row.daily_max) return false;
    this.put('run_day', today);
    this.put('day_runs', used + 1);
    return true;
  }

  /**
   * 앞 레시피의 일이 끝나거나(계기 after) 새것이 와(arrive) 이 레시피를 돌릴 차례. 꺼져 있거나 하루 한도에 닿았으면 null (한도는 claimRun이 센다)
   */
  follow(now: Date): Date | null {
    const { enabled, trigger } = this.row;
    if (!enabled || (trigger !== Schedule.AFTER && trigger !== Schedule.ARRIVE)) return null;
    if (!this.claimRun(now)) return null;
    this.put('last_run_at', now);
    return now;
  }

  /**
   * 대화로 보내는 레시피가 회차를 쌓을 대화: 처음 돌며 연 대화(다음 차례부터 그 대화의 회차), 대화에서 승인한 대화 레시피는
   * 그 대화 (O-3, 대화로 자동화). 다른 곳으로 보내는 레시피는 그대로
   */
  bindChat(chatId: string | null): void {
    if (chatId !== null && this.row.destination === Schedule.CHAT) this.put('chat_id', chatId);
  }

  /** 앱에서 켜고 끈다 (계기 arrive라 다음 시각이 없다) */
  switch(on: boolean): void {
    this.put('enabled', on);
  }

  /** 자동화 건강 검사 (2026-11-20): 잇달아 실패한 레시피를 끈다. 관리자가 고쳐서 다시 켠다 */
  stopFailing(): void {
    this.put('enabled', false);
    this.put('late_from', null);
    this.put('next_run_at', null);
  }

  /**
   * 관리자가 누른 "지금 한 번"의 시각. 하루 한도에 세지 않고 막지도 않는다 (2026-11-20): 한도는 사람 없이 저절로 도는 양을
   * 묶는 것이고, 지금 한 번은 사람이 보고 누른 것이다
   */
  runNow(now: Date): Date {
    if (this.row.flow_id)
      throw new RuleViolation('새것이 오면 도는 스케줄이라 바로 돌릴 수 없어요');
    return now;
  }

  /**
   * 이 시각에 만드는 작업. 담당이 없으면 빌릴 때 자동 배정
   */
  wake(slot: Date, instruction: string, now: Date): Task {
    const schedule = { id: this.id, at: slot.toISOString() };
    return Task.open(
      this.row.space_id,
      this.requestIdFor(slot),
      {
        agent_id: this.row.agent_id,
        kind: Task.GENERAL,
        title: this.titleFor(slot),
        instruction,
        payload: { schedule },
      },
      now,
    );
  }

  /** 이 시각에 만드는 작업의 제목: 스케줄 이름과 시간대 기준 날짜 · 시각 */
  titleFor(slot: Date): string {
    return `${this.row.title} (${SchedulePolicy.shown(slot, this.row.time_zone)})`.slice(0, 200);
  }

  /** 만드는 작업의 지시. 비어 있으면 정기 확인 */
  get taskInstruction(): string {
    return this.row.instruction.trim() || Schedule.DEFAULT_INSTRUCTION;
  }

  /** 작업의 request_id(task)나 대화 회차의 requestId(chat)에서 그 일을 만든 스케줄. 스케줄의 일이 아니면 null */
  static sourceOf(requestId: string | null): string | null {
    const match = /^schedule:([0-9a-f-]{36}):/.exec(requestId ?? '');
    return match ? (match[1] as string) : null;
  }

  /** 이 스케줄이 만든 작업의 request_id 앞부분 (앞 작업이 끝났는지 볼 때) */
  get requestPrefix(): string {
    return `${Schedule.REQUEST_PREFIX}${this.id}:`;
  }

  /** 이 시각에 만드는 작업의 request_id. 에이전트가 두 번 돌아도 작업은 하나다 */
  requestIdFor(slot: Date): string {
    return `${this.requestPrefix}${slot.toISOString()}`;
  }

  view(): ScheduleView {
    return new ScheduleView(this.row);
  }

  private after(now: Date): Date {
    const r = this.row;
    if (r.mode === Schedule.ONCE) {
      if (r.run_at === null || r.run_at.getTime() <= now.getTime())
        throw new RuleViolation('지난 시각이에요. 지금 뒤의 날짜 · 시각을 골라 주세요');
      return r.run_at;
    }
    if (r.mode === Schedule.MINUTELY)
      return SchedulePolicy.nextMinutely(
        r.every_minutes ?? SchedulePolicy.MINUTES_MIN,
        r.time_zone,
        now,
      );
    return r.mode === Schedule.DAILY
      ? SchedulePolicy.nextDaily(r.at_minute ?? 0, r.weekdays, r.time_zone, now)
      : SchedulePolicy.nextHourly(r.every_hours ?? 1, r.time_zone, now);
  }
}
