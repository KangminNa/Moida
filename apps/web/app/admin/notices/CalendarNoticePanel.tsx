'use client';

import { useCalendarSetting } from '../../_calendar/live';
import type { CalendarSetting } from '../../_calendar/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { CalendarNoticeForm, type CalendarSettingBody } from './CalendarNoticeForm';

// 설정 › 알림의 캘린더 칸 (캘린더 C2, 2026-12-11). 처음 저장은 version 0 (서버에 아직 줄이 없다)
export function CalendarNoticePanel() {
  const setting = useCalendarSetting();
  const save = useAction();

  const submit = (body: CalendarSettingBody) => {
    const version = setting.data?.version ?? 0;
    void save.run(
      'save',
      () => api<CalendarSetting>('PUT', '/api/calendar/settings', { ...body, version }),
      {
        done: '캘린더 알림을 저장했어요',
        reload: setting.reload,
        conflict: '이미 바뀐 설정이에요. 최신 내용을 다시 읽었어요',
      },
    );
  };

  if (setting.data === null)
    return setting.error ? (
      <p className="error">{setting.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  return (
    <CalendarNoticeForm
      key={setting.data.version}
      setting={setting.data}
      busy={save.busy !== null}
      saved={save.done === 'save'}
      problem={save.problem}
      onSubmit={submit}
      onEdit={save.clear}
    />
  );
}
