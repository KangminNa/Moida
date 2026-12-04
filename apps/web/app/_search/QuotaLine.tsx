import type { ReaderMe } from './types';

type Left = ReaderMe['quota'];

/** 남은 횟수 한 줄: 무료가 남았으면 무료, 아니면 이번 주 몫과 다시 차는 때 (Asia/Seoul) */
export function QuotaLine({ quota }: { quota: Left | null }) {
  if (!quota) return null;
  const resets = new Date(quota.resetsAt).toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: 'numeric',
  });
  return (
    <p className="search-quota">
      {quota.freeLeft > 0
        ? `무료 글 ${quota.freeLeft}개 남음`
        : `이번 주 글 ${quota.weekLeft}개 남음 · ${resets}에 다시 차요`}
    </p>
  );
}
