// 스케줄이 만든 일의 요청 이름 schedule:<스케줄>:<예정 시각>. 작업의 request_id(task)나 대화 회차의 requestId(chat)에 적힌다
// biome-ignore lint/complexity/noStaticOnlyClass: 요청 이름을 짓고 읽는 한 곳
export class ScheduleRequest {
  static readonly PREFIX = 'schedule:';
  private static readonly SHAPE = /^schedule:([0-9a-f-]{36}):(.+)$/;

  /** 이 스케줄이 만든 일의 앞부분 (앞 일이 끝났는지 볼 때) */
  static prefixOf(scheduleId: string): string {
    return `${ScheduleRequest.PREFIX}${scheduleId}:`;
  }

  /** 그 일을 만든 스케줄. 스케줄의 일이 아니면 null */
  static sourceOf(requestId: string | null): string | null {
    return ScheduleRequest.SHAPE.exec(requestId ?? '')?.[1] ?? null;
  }

  /** 그 일의 예정 시각. 스케줄의 일이 아니면 null */
  static slotOf(requestId: string | null): Date | null {
    const slot = new Date(ScheduleRequest.SHAPE.exec(requestId ?? '')?.[2] ?? '');
    return Number.isNaN(slot.getTime()) ? null : slot;
  }
}
