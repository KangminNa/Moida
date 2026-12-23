import { ago } from '../../_lib/time-ago';
import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { kidState, mergeLabel, WORK_STATE, type WorkState, workState } from './work-rail';

/** 상태 점 하나. 색은 상태에만 쓴다 (O1): 주황 답 · 노랑 일 · 초록 끝 · 빨강 실패 */
export function WorkDot({ state }: { state: WorkState }) {
  return (
    <span className="work-dot" data-state={state}>
      <span className="sr">{WORK_STATE[state]}</span>
    </span>
  );
}

/** 세션이 나눈 일들 (O1): 세션 줄과 진행판이 함께 쓴다. 오른쪽 칸은 할 수 있는 일까지 있는 WorkParts */
export function WorkKids({ kids }: { kids: ChatSummary['kids'] }) {
  return kids.map((k) => (
    <span key={k.id} className="work-kid">
      <WorkDot state={kidState(k.status, k.merge)} />
      <span className="clamp-1">{k.title}</span>
      {mergeLabel(k.merge) && <small>{mergeLabel(k.merge)}</small>}
    </span>
  ));
}

// 세션 목록의 한 줄 (O1 2026-12-22): 상태 점 · 제목 · 지난 시간, 아래에 마지막 한 줄이나 답을 기다리는 물음,
// 도는 세션이면 나눈 일을 들여서
export function WorkRow({
  chat,
  place,
  owner,
  on,
  open,
  onPick,
}: {
  chat: ChatSummary;
  /** 컴퓨터 이름 (상태로 묶을 때만. 컴퓨터로 묶으면 위에 있다) */
  place: string | null;
  /** 남의 세션이면 그 사람의 이름 (O5a) */
  owner: string | null;
  on: boolean;
  open: boolean;
  onPick: () => void;
}) {
  const state = workState(chat);
  const off = chat.computerModa === 'off';
  const at = chat.last?.at ?? chat.updatedAt;
  return (
    <button
      type="button"
      className={on ? 'work-row on' : open ? 'work-row open' : 'work-row'}
      aria-current={on ? 'true' : undefined}
      onClick={onPick}
    >
      <span className="work-row-top">
        <WorkDot state={state} />
        <b className="clamp-1">{chat.title}</b>
        <time dateTime={at}>{ago(at)}</time>
      </span>
      <span className="work-row-sub">
        {owner && <span className="work-chip">{owner}</span>}
        {place && <span className="work-chip">{place}</span>}
        {chat.copy && (
          <span className="work-chip" title={`사본의 브랜치 ${chat.copy.branch}`}>
            <Icon name="branch" />
            {chat.copy.branch}
          </span>
        )}
        {off && (
          <span className="work-chip wait" title="이 컴퓨터의 Moda가 꺼져 있어요">
            꺼짐
          </span>
        )}
        {state === 'ask' ? (
          <small className="work-ask clamp-1">{chat.ask ?? WORK_STATE.ask}</small>
        ) : (
          <small className="clamp-1">{chat.last?.text ?? ''}</small>
        )}
      </span>
      {state === 'run' && <WorkKids kids={chat.kids} />}
    </button>
  );
}
