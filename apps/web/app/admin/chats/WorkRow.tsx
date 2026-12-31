import { ago } from '../../_lib/time-ago';
import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { ModaFace } from '../../_ui/ModaFace';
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

/** 줄 끝의 한 마디 (앱의 작업 목록과 같은 말) */
const NOTE: Readonly<Record<WorkState, string>> = {
  ask: '답을 기다려요',
  run: '일하는 중',
  review: '승인을 기다려요',
  ok: '끝났어요',
  fail: '끝내지 못했어요',
};

/** 줄의 모양: 폴더 없이 하는 작업은 얼굴이나 화면 그림, 서버의 대화는 말풍선, 코드 작업은 점과 브랜치 */
export type WorkRowKind = 'desk' | 'talk' | 'code';

// 세션 목록의 한 줄 (O1 2026-12-22, 2026-12-30부터 앱의 작업 목록과 같은 모양): 제목 · 브랜치 · 지금, 도는 세션이면 나눈 일을 들여서
export function WorkRow({
  chat,
  as,
  place,
  owner,
  on,
  open,
  onPick,
}: {
  chat: ChatSummary;
  as: WorkRowKind;
  /** 컴퓨터 이름 (컴퓨터로 묶으면 위에 있어 null) */
  place: string | null;
  /** 남의 세션이면 그 사람의 이름 (O5a) */
  owner: string | null;
  on: boolean;
  open: boolean;
  onPick: () => void;
}) {
  const state = workState(chat);
  const at = chat.last?.at ?? chat.updatedAt;
  const code = as === 'code';
  const busy = state === 'run' || state === 'ask' || state === 'review';
  const note = (state === 'ask' && chat.ask) || NOTE[state];
  return (
    <button
      type="button"
      className={on ? 'work-row on' : open ? 'work-row open' : 'work-row'}
      data-as={as}
      aria-current={on ? 'true' : undefined}
      title={chat.last?.text ?? undefined}
      onClick={onPick}
    >
      {!code && (
        <span className="work-av" aria-hidden="true">
          {busy ? (
            <ModaFace size={20} mood={state === 'run' ? 'work' : 'wait'} />
          ) : (
            <Icon name={as === 'desk' ? 'desktop' : 'chat'} />
          )}
        </span>
      )}
      <span className="work-row-top">
        {code && <WorkDot state={state} />}
        <b className="clamp-1">{chat.title}</b>
        {code && place && <span className="work-chip">{place}</span>}
        {!code && <WorkDot state={state} />}
      </span>
      {chat.copy && (
        <span className="work-branch clamp-1" title={`사본의 브랜치 ${chat.copy.branch}`}>
          {chat.copy.branch}
        </span>
      )}
      {chat.fromSession && !chat.copy && (
        <span className="work-from clamp-1">터미널에서 이어 왔어요</span>
      )}
      <span className="work-row-sub">
        {owner && <span className="work-chip">{owner}</span>}
        {chat.computerModa === 'off' && (
          <span className="work-chip wait" title="이 컴퓨터의 Moda가 꺼져 있어요">
            꺼짐
          </span>
        )}
        <small className={state === 'ask' ? 'work-ask clamp-1' : 'clamp-1'}>
          {!code && place ? `${note} · ${place}` : note}
        </small>
        <time dateTime={at}>{ago(at)}</time>
      </span>
      {state === 'run' && <WorkKids kids={chat.kids} />}
    </button>
  );
}
