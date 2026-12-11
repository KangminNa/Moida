'use client';

import type { CalendarSetting } from '../../_calendar/types';
import { ago } from '../../_lib/time-ago';
import { CopyButton } from '../../_ui/CopyButton';

// 폰 캘린더에서 구독 (캘린더 C4, 2026-12-11): 주소 만들기 · 다시 만들기 · 끄기. 주소의 원문은 만든 바로 그때만 보인다
// (서버에는 해시만 있다). 폰 캘린더에는 제목과 시간만 간다 (메모 · 자동화는 싣지 않는다)
export function CalendarFeedForm({
  feed,
  url,
  busy,
  problem,
  onOpen,
  onClose,
}: {
  feed: CalendarSetting['feed'];
  /** 방금 만든 주소 (다시 읽으면 사라진다) */
  url: string | null;
  busy: boolean;
  problem: string | null;
  onOpen: () => void;
  onClose: () => void;
}) {
  return (
    <section className="panel" aria-label="폰 캘린더에서 구독">
      <h2>폰 캘린더에서 구독</h2>
      <p className="note">
        주소를 폰 · 구글 캘린더의 "구독"에 넣으면 일정의 제목과 시간이 보여요 (지난 30일 ~ 앞으로
        1년). 메모는 싣지 않아요. 주소를 아는 사람은 누구나 볼 수 있어요
      </p>
      {url ? (
        <div className="field">
          <span>새 주소 (지금만 보여요)</span>
          <code className="input">{url}</code>
          <CopyButton text={url} label="주소 복사" />
        </div>
      ) : feed.on ? (
        <p className="label-mono">
          {feed.prefix}… · {feed.madeAt ? `${ago(feed.madeAt)} 만듦` : ''}
        </p>
      ) : (
        <p className="label-mono">꺼져 있어요</p>
      )}
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="button" className="ghost" disabled={busy} onClick={onOpen}>
          {feed.on ? '주소 다시 만들기' : '주소 만들기'}
        </button>
        {feed.on && (
          <button type="button" className="ghost" disabled={busy} onClick={onClose}>
            끄기
          </button>
        )}
      </div>
    </section>
  );
}
