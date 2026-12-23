'use client';

import { useState } from 'react';
import { grantLabel, MODE_LABEL } from '../../_hub/labels';
import { useChatShareAsks } from '../../_hub/live';
import { type ShareTerm, TERM_LABEL } from '../../_hub/share';
import type { ShareAskCard } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import '../hubs/hubs.css';

const TERMS: readonly ShareTerm[] = ['hour', 'today', 'open'];
const ANSWER: Record<'asked' | 'allowed' | 'denied', string> = {
  asked: '답을 기다려요',
  allowed: '허락받았어요',
  denied: '거절했어요',
};

// Moda가 다른 사람의 컴퓨터가 필요하다고 알린 카드 (O5b, hub_share_ask): 요청은 사람이 눌러야 간다.
// 허락받으면 "이어서 하기"가 그 말을 대화에 보낸다
export function ChatShareAsks({
  chatId,
  since,
  busy,
  onContinue,
}: {
  chatId: string;
  /** 마지막 회차가 시작한 때. 그 앞에 끝난 카드는 지난 이야기라 보이지 않는다 */
  since: string | null;
  busy: boolean;
  onContinue: (message: string) => unknown;
}) {
  const asks = useChatShareAsks(chatId);
  // 대화에는 지금 볼 것 하나만: 마지막 카드
  const last = asks.data?.requests.at(-1);
  const past =
    last && last.status !== 'asked' && since && (last.answeredAt ?? last.createdAt) < since;
  if (!last?.mine || past) return asks.error ? <p className="error">{asks.error}</p> : null;
  return (
    <AskCard
      key={last.id}
      ask={last}
      busy={busy}
      reload={asks.reload}
      onContinue={() => onContinue(`${last.hubName} 허락을 받았어요. 이어서 해 주세요`)}
    />
  );
}

function AskCard({
  ask,
  busy,
  reload,
  onContinue,
}: {
  ask: ShareAskCard;
  busy: boolean;
  reload: () => unknown;
  onContinue: () => unknown;
}) {
  const action = useAction();
  const [term, setTerm] = useState<ShareTerm>(ask.term);
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  const owner = ask.ownerName ?? '주인';
  const send = () =>
    action.run('send', () => api('POST', `/api/share-requests/${ask.id}/send`, { term }), {
      done: `${owner} 님에게 요청했어요`,
      reload,
    });
  const { status } = ask;
  return (
    <section className="share-ask" aria-label={`${ask.hubName} 허락`}>
      <b>
        {owner} 님의 {ask.hubName}
        {status === 'draft' ? ' 허락이 필요해요' : ''}
      </b>
      <p>{ask.reason}</p>
      <div className="row">
        <span className="item-main">{grantLabel(ask)}</span>
        <span className={ask.mode === 'write' ? 'pill on' : 'pill'}>{MODE_LABEL[ask.mode]}</span>
        {status === 'draft' ? (
          <select
            className="input"
            aria-label="얼마나"
            value={term}
            onChange={(e) => setTerm(e.target.value as ShareTerm)}
          >
            {TERMS.filter((t) => ask.hand !== 'shell' || t !== 'open').map((t) => (
              <option key={t} value={t}>
                {TERM_LABEL[t]}
              </option>
            ))}
          </select>
        ) : (
          <span className={status === 'denied' ? 'pill off' : 'pill'}>
            {status === 'closed' ? '끝난 요청' : ANSWER[status]}
          </span>
        )}
      </div>
      {action.problem && <p className="error">{action.problem}</p>}
      {(status === 'draft' || status === 'allowed') && (
        <div className="row">
          {status === 'draft' ? (
            <button
              type="button"
              className="cta small"
              disabled={action.busy !== null}
              onClick={() => void send()}
            >
              {owner} 님에게 요청하기
            </button>
          ) : (
            <button
              type="button"
              className="cta small"
              disabled={busy}
              onClick={() => {
                setClosed(true);
                void onContinue();
              }}
            >
              이어서 하기
            </button>
          )}
          <button type="button" className="ghost small" onClick={() => setClosed(true)}>
            닫기
          </button>
        </div>
      )}
    </section>
  );
}
