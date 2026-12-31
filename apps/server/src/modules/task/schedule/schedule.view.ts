import type { ScheduleRow } from '../task.tables';

// 스케줄의 읽기 모양. 웹이 `import type`으로 가져온다 (객체설계 6장). 주인만 본다.

/** 스케줄 하나. 시각은 API에서 atTime("09:30"), 칸은 at_minute(570) */
export class ScheduleView {
  constructor(private readonly row: Readonly<ScheduleRow>) {}

  toJSON() {
    const r = this.row;
    const at = r.at_minute;
    return {
      id: r.id,
      title: r.title,
      agentId: r.agent_id,
      enabled: r.enabled,
      mode: r.mode,
      atTime:
        at === null
          ? null
          : `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`,
      weekdays: r.weekdays,
      everyHours: r.every_hours,
      /** N분마다의 간격 (2026-11-20). 다른 주기면 null */
      everyMinutes: r.every_minutes,
      runAt: r.run_at?.toISOString() ?? null,
      timeZone: r.time_zone,
      instruction: r.instruction,
      /** 레시피 (2차 5단계): 어디로(task · chat) · 받을 것 · 지킬 것 · 계기(time · manual · after)와 앞 레시피 */
      destination: r.destination,
      deliver: r.deliver,
      rules: r.rules,
      trigger: r.trigger,
      afterId: r.after_id,
      /** 컴퓨터의 앱이 새것을 확인하는 사이트 (계기 arrive). 웹에서는 이름 · 지시 · 하루 한도 · 켬만 바꾼다 */
      flowId: r.flow_id,
      /** 대화로 보내는 레시피가 회차를 쌓는 대화 (처음 돌 때 연다) */
      chatId: r.chat_id,
      /** 자동화가 걸린 프로젝트 (C) */
      projectId: r.project_id,
      /** 일할 컴퓨터 (null이면 서버)와 꺼져 있을 때 기다릴 분 (null이면 다음 차례 전까지 최대 24시간) */
      targetHubId: r.target_hub_id,
      graceMinutes: r.grace_minutes,
      /** 컴퓨터가 꺼져 있거나 앞 일이 안 끝나 미룬 차례의 본래 시각 */
      lateFrom: r.late_from?.toISOString() ?? null,
      dailyMax: r.daily_max,
      /** 이 날(시간대 기준)에 만든 작업 수. 화면이 오늘인지 견준다 */
      runDay: r.run_day,
      dayRuns: r.day_runs,
      nextRunAt: r.next_run_at?.toISOString() ?? null,
      lastRunAt: r.last_run_at?.toISOString() ?? null,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 스케줄 목록. 몇 개뿐이라 한 쪽에 다 보낸다 */
export class ScheduleListView {
  constructor(private readonly rows: readonly Readonly<ScheduleRow>[]) {}

  toJSON() {
    return { schedules: this.rows.map((r) => new ScheduleView(r).toJSON()) };
  }
}
