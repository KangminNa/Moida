import type { ConfirmQuestion } from './hands';
import { ShellPolicy } from './shell/shell-policy';

/** 확인 창에 보일 제목과 항목. AI나 다른 사람이 쓴 글은 보이지 않는 글자를 번호로 바꾸고, 짧은 항목은 한 줄로 만든다 */
export function confirmText(q: ConfirmQuestion) {
  const line = (label: string, text: string | null | undefined) =>
    text ? [{ label, value: ShellPolicy.oneLine(text) }] : [];
  return {
    title: q.detail?.title ?? ShellPolicy.visible(q.what),
    icon: q.detail?.icon ?? null,
    fields: [
      ...(q.detail?.fields ?? []),
      ...line('목적', q.aim),
      ...line('대상', q.target),
      { label: '일', value: ShellPolicy.oneLine(q.goal).slice(0, 120) },
      ...line('시킨 사람', q.by),
    ],
  };
}
