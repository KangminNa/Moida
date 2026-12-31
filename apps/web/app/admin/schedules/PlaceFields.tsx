'use client';

import type { Hub } from '../../_hub/types';
import type { Schedule } from '../../_task/types';

/** 꺼져 있을 때 기다릴 분에서 고를 수 있는 값. 비우면 다음 차례 전까지 최대 24시간 (서버 ScheduleWhen) */
const GRACES: readonly (readonly [string, string])[] = [
  ['', '켜지면 한 번 (24시간까지)'],
  ['720', '12시간까지 기다리기'],
  ['240', '4시간까지 기다리기'],
  ['60', '1시간까지 기다리기'],
  ['5', '바로 건너뛰기'],
];

/** 일할 컴퓨터(빈 글은 서버)와 꺼져 있을 때 기다릴 분(빈 글은 24시간까지) */
export type Place = { hubId: string; grace: string };

export function placeOf(schedule: Schedule | null): Place {
  return {
    hubId: schedule?.targetHubId ?? '',
    grace: schedule?.graceMinutes?.toString() ?? '',
  };
}

/** 보낼 본문의 자리 칸 */
export function placeBody(place: Place) {
  return {
    targetHubId: place.hubId || null,
    graceMinutes: place.hubId && place.grace ? Number(place.grace) : null,
  };
}

// 어디서 할까 (docs/허브.md 8r장): 서버나 내 컴퓨터 하나. 컴퓨터를 고르면 결과는 대화로 온다. 그리는 조각이라 값은 폼이 든다
export function PlaceFields({
  id,
  value,
  hubs,
  onChange,
}: {
  /** 칸 id의 앞부분 (폼의 useId) */
  id: string;
  value: Place;
  hubs: readonly Hub[];
  onChange: (next: Place) => void;
}) {
  const mine = hubs.filter((h) => h.mine || h.id === value.hubId);
  const known = value.hubId === '' || mine.some((h) => h.id === value.hubId);
  const waits = GRACES.some(([minutes]) => minutes === value.grace);
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-place`}>어디서</label>
        <select
          id={`${id}-place`}
          className="input"
          value={value.hubId}
          onChange={(e) => onChange({ ...value, hubId: e.target.value })}
        >
          <option value="">서버</option>
          {mine.map((h) => (
            <option key={h.id} value={h.id}>
              {h.online ? h.name : `${h.name} (꺼짐)`}
            </option>
          ))}
          {!known && <option value={value.hubId}>연결이 끊긴 컴퓨터</option>}
        </select>
        <small>
          {value.hubId
            ? '그 컴퓨터의 앱과 로그인된 사이트로 해요. 자리에 없으면 보내기 직전까지만 해 둬요'
            : '회사 사이트나 내 앱이 필요하면 컴퓨터를 골라요'}
        </small>
      </div>
      {value.hubId && (
        <div className="field">
          <label htmlFor={`${id}-grace`}>꺼져 있으면</label>
          <select
            id={`${id}-grace`}
            className="input"
            value={value.grace}
            onChange={(e) => onChange({ ...value, grace: e.target.value })}
          >
            {GRACES.map(([minutes, label]) => (
              <option key={minutes} value={minutes}>
                {label}
              </option>
            ))}
            {!waits && <option value={value.grace}>{value.grace}분까지 기다리기</option>}
          </select>
          <small>다음 차례가 먼저 오면 지난 차례는 건너뛰어요</small>
        </div>
      )}
    </>
  );
}
