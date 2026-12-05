'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { CADENCE, FORMAT } from '../../../_search/labels';
import { useLetters, useQuota } from '../../../_search/live';
import type { Issue } from '../../../_search/types';
import { when } from '../../../_task/labels';
import { IssuePreview } from './IssuePreview';

const STATUS: Record<Issue['status'], string> = {
  collecting: '자료 모으는 중',
  writing: '글 쓰는 중',
  ready: '승인 대기',
  sending: '보내는 중',
  sent: '보냄',
  skipped: '건너뜀',
};
const REASON: Record<Issue['reason'], string> = {
  '': '',
  no_news: '새 자료 없음',
  write_failed: '글을 쓰지 못함',
  not_found: '찾지 못했어요 메일',
  by_owner: '관리자가 건너뜀',
};
const FILTERS = [
  ['ready', '승인 대기'],
  ['', '모두'],
] as const;

/** 회차 한 줄의 받는 사람 · 보낸 수 */
function countText(i: Issue): string {
  if (!i.counts) return `자료 ${i.cards}개`;
  return `자료 ${i.cards}개 · 받는 사람 ${i.counts.readers}명 · 보냄 ${i.counts.sent} · 실패 ${i.counts.failed}`;
}

// 회차 목록: 승인 대기(ready)를 미리 보고 보내거나 건너뛴다. 자동 보내기가 켜져 있으면 ready는 서버가 바로 보낸다
// (원칙 7의 예외, 켜고 끄기는 검색 › 가입의 횟수). 메일 길(메일 플러그인 · 웹 주소)이 없으면 보내지 못한다
export function LettersPanel() {
  const [status, setStatus] = useState<string>('ready');
  const [open, setOpen] = useState<string | null>(null);
  const letters = useLetters(status);
  const quota = useQuota();
  const action = useAction();
  const items = letters.data?.items;

  function send(i: Issue) {
    if (!window.confirm(`"${i.q}" 회차를 구독한 사람에게 보내요. 보낸 메일은 되돌릴 수 없어요`))
      return;
    void action.run(i.id, () => api('POST', `/api/search/letters/${i.id}/send`), {
      done: '보내기 시작',
      reload: letters.reload,
    });
  }

  function toggleAuto() {
    const q = quota.data;
    if (!q) return;
    if (
      !q.lettersAuto &&
      !window.confirm(
        '켜면 서버 검사를 통과한 회차가 승인 없이 구독한 사람에게 가요 (새 자료가 있을 때만 · 메일마다 해지 링크 · 메일 한도 안)',
      )
    )
      return;
    void action.run(
      'auto',
      () => api('PUT', '/api/search/quota', { ...q, lettersAuto: !q.lettersAuto }),
      {
        done: q.lettersAuto ? '자동 보내기 끔' : '자동 보내기 켬',
        reload: async () => {
          await Promise.all([quota.reload(), letters.reload()]);
        },
        conflict: '이미 바뀐 설정이에요. 최신 값을 다시 읽었어요',
      },
    );
  }

  function skip(i: Issue) {
    void action.run(i.id, () => api('POST', `/api/search/letters/${i.id}/skip`), {
      done: '건너뜀',
      reload: letters.reload,
    });
  }

  return (
    <section className="panel" aria-labelledby="letters-list">
      <div className="sec-title flat">
        <h2 id="letters-list">회차</h2>
        <div className="chips">
          {FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="chip"
              aria-pressed={status === value}
              onClick={() => setStatus(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {letters.data && (
        <div className="sec-title flat">
          <p className="note">
            구독 {letters.data.subscribers}개 · 자동 보내기{' '}
            {letters.data.lettersAuto ? '켜짐' : '꺼짐 (회차마다 승인)'}
          </p>
          {quota.data && (
            <button
              className="ghost"
              type="button"
              disabled={action.busy !== null}
              onClick={toggleAuto}
            >
              {quota.data.lettersAuto ? '자동 보내기 끄기' : '자동 보내기 켜기'}
            </button>
          )}
        </div>
      )}
      {letters.data && !letters.data.mailReady && (
        <p className="error">
          메일 길이 없어 보내지 못해요. 메일 플러그인과 웹 주소를 확인해 주세요
        </p>
      )}
      {(letters.error ?? action.problem) && (
        <p className="error">{letters.error ?? action.problem}</p>
      )}
      {items === undefined ? (
        !letters.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">{status === 'ready' ? '승인 대기 없음' : '아직 회차 없음'}</p>
      ) : (
        <ul className="list" aria-label="회차 목록">
          {items.map((i) => (
            <li key={i.id} className="item">
              <div className="item-main">
                <b>{i.q}</b>
                <small>
                  {CADENCE[i.cadence]} · {FORMAT[i.format]} · {i.slot} · {STATUS[i.status]}
                  {i.reason && ` · ${REASON[i.reason]}`} · {countText(i)} · {when(i.createdAt)}
                </small>
                {open === i.id && <IssuePreview id={i.id} />}
              </div>
              <div className="chips">
                <button
                  className="ghost"
                  type="button"
                  onClick={() => setOpen(open === i.id ? null : i.id)}
                >
                  {open === i.id ? '접기' : '미리 보기'}
                </button>
                {i.status === 'ready' && (
                  <button
                    className="cta"
                    type="button"
                    disabled={action.busy !== null}
                    onClick={() => send(i)}
                  >
                    승인 · 보내기
                  </button>
                )}
                {['collecting', 'writing', 'ready'].includes(i.status) && (
                  <button
                    className="ghost"
                    type="button"
                    disabled={action.busy !== null}
                    onClick={() => skip(i)}
                  >
                    건너뛰기
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
