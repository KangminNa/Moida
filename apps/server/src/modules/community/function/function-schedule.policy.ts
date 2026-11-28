/** 함수 하나의 스케줄 (moida.json의 functions.<이름>.schedule, blog AppFunctionsSpec이 모양을 본 것) */
export interface FunctionScheduleSpec {
  every_minutes?: number;
  daily?: string;
  time_zone?: string;
}

// 앱 함수 스케줄의 다음 때 (docs/앱함수.md 4장): N분마다는 지난 때에서 N분 뒤, 매일은 그 지역 시각(시간대)의 다음 HH:MM.
// 서머타임이 있는 시간대도 그날 그 지역의 오프셋으로 맞춘다. 모양이 틀리면 null (부르지 않는다)
export class FunctionSchedule {
  private static readonly MINUTE = 60_000;
  private static readonly DAY = 24 * 60 * FunctionSchedule.MINUTE;

  /** after보다 뒤의 첫 때 */
  static next(spec: FunctionScheduleSpec | null, after: Date): Date | null {
    if (!spec) return null;
    if (typeof spec.every_minutes === 'number' && spec.every_minutes > 0)
      return new Date(after.getTime() + spec.every_minutes * FunctionSchedule.MINUTE);
    const match = /^(\d{2}):(\d{2})$/.exec(spec.daily ?? '');
    if (!match) return null;
    const zone = spec.time_zone ?? 'Asia/Seoul';
    const [hour, minute] = [Number(match[1]), Number(match[2])];
    const local = FunctionSchedule.partsIn(after, zone);
    if (!local) return null;
    for (let day = 0; day <= 2; day++) {
      const at = FunctionSchedule.instant(zone, local.y, local.m, local.d + day, hour, minute);
      if (at && at.getTime() > after.getTime()) return at;
    }
    return new Date(after.getTime() + FunctionSchedule.DAY);
  }

  /** 그 지역의 날짜 · 시각이 가리키는 때 (오프셋을 두 번 맞춘다: 서머타임 바뀌는 날) */
  private static instant(
    zone: string,
    y: number,
    m: number,
    d: number,
    hour: number,
    minute: number,
  ): Date | null {
    const wall = Date.UTC(y, m - 1, d, hour, minute);
    let guess = wall;
    for (let i = 0; i < 2; i++) {
      const offset = FunctionSchedule.offsetAt(new Date(guess), zone);
      if (offset === null) return null;
      guess = wall - offset;
    }
    return new Date(guess);
  }

  /** 그 지역의 오프셋 (밀리초, 지역 시각 - UTC) */
  private static offsetAt(at: Date, zone: string): number | null {
    const p = FunctionSchedule.partsIn(at, zone);
    if (!p) return null;
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - Math.floor(at.getTime() / 60_000) * 60_000;
  }

  private static partsIn(
    at: Date,
    zone: string,
  ): { y: number; m: number; d: number; h: number; min: number } | null {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(at);
      const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
      return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), min: get('minute') };
    } catch {
      return null;
    }
  }
}
