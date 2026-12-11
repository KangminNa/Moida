'use client';

import { useState } from 'react';
import { useCalendarSetting } from '../../_calendar/live';
import type { CalendarFeedOpened, CalendarSetting } from '../../_calendar/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { CalendarFeedForm } from './CalendarFeedForm';
import { CalendarNoticeForm, type CalendarSettingBody } from './CalendarNoticeForm';

// 설정 › 알림의 캘린더 칸 (캘린더 C2, 2026-12-11). 처음 저장은 version 0 (서버에 아직 줄이 없다).
// 폰 캘린더 구독 주소(C4)도 같은 설정 줄이라 같은 version을 쓴다. 새 주소의 원문은 만든 응답에만 있어 여기 잠깐 둔다
export function CalendarNoticePanel() {
  const setting = useCalendarSetting();
  const save = useAction();
  const feed = useAction();
  const [url, setUrl] = useState<string | null>(null);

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

  const openFeed = async () => {
    const version = setting.data?.version ?? 0;
    if (
      setting.data?.feed.on &&
      !window.confirm('지금 주소는 바로 막혀요. 폰 캘린더에 새 주소를 다시 넣어야 해요')
    )
      return;
    const reply = await feed.run(
      'open',
      () => api<CalendarFeedOpened>('POST', '/api/calendar/feed', { version }),
      {
        done: '구독 주소를 만들었어요',
        reload: setting.reload,
        conflict: '이미 바뀐 설정이에요. 최신 내용을 다시 읽었어요',
      },
    );
    if (reply?.ok) setUrl(reply.data.url ?? `${window.location.origin}${reply.data.path}`);
  };

  const closeFeed = () => {
    if (!window.confirm('구독 주소를 끌까요? 폰 캘린더에서 Moida 일정이 더 이상 바뀌지 않아요'))
      return;
    setUrl(null);
    void feed.run(
      'close',
      () =>
        api<CalendarSetting>('DELETE', '/api/calendar/feed', {
          version: setting.data?.version ?? 0,
        }),
      {
        done: '구독 주소를 껐어요',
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
    <>
      <CalendarNoticeForm
        key={setting.data.version}
        setting={setting.data}
        busy={save.busy !== null}
        saved={save.done === 'save'}
        problem={save.problem}
        onSubmit={submit}
        onEdit={save.clear}
      />
      <CalendarFeedForm
        feed={setting.data.feed}
        url={url}
        busy={feed.busy !== null}
        problem={feed.problem}
        onOpen={() => void openFeed()}
        onClose={closeFeed}
      />
    </>
  );
}
