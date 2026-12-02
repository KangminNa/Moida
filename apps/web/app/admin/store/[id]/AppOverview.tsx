'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatDate } from '../../../_blog/format';
import type { AdminApp } from '../../../_blog/types';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { CHAT_NEEDS_ME, CHAT_STATE } from '../../../_task/labels';
import { useAppChats } from '../../../_task/live';
import type { Chat } from '../../../_task/types';
import { InstructionForm } from '../../../_ui/InstructionForm';
import { CHATS_HREF, STORE_HREF } from '../../menu';

const RECENT = 5;

// 앱 관리 › 개요 (스토어 1-5): 이 앱의 대화(승인 대기 · 일하는 중, 스토어 2단계)와 페이지 수.
// 글은 앱 표의 줄이라 데이터 탭에서 본다 (2026-12-02 Moida 2 S5c).
// 이 앱에 맡기기 (앱을 가진 대화를 연다: 대표가 받아 에이전트에게 맡긴다, 2026-11-21 개요로 옮김)
export function AppOverview({ app }: { app: AdminApp }) {
  const router = useRouter();
  const ask = useAction();
  const chats = useAppChats(app.id);
  const talks = chats.data?.chats.slice(0, RECENT) ?? null;
  const c = app.counts;
  const counts: readonly [string, number | undefined][] = app.community
    ? []
    : [['페이지', c?.pages]];

  async function send(message: string, requestId: string) {
    const reply = await ask.run('ask', () =>
      api<Chat>('POST', '/api/chats', { requestId, message, appId: app.id }),
    );
    if (!reply?.ok) return false;
    router.push(`${CHATS_HREF}/${reply.data.id}`);
    return true;
  }

  return (
    <>
      <InstructionForm
        label="이 앱에 맡기기"
        placeholder={`예: ${app.name}에 이번 주 글 하나 써 줘`}
        submit="맡기기"
        hint="대표가 받아 에이전트에게 맡기고 결과는 대화의 카드로"
        busy={ask.busy !== null}
        problem={ask.problem}
        onSubmit={send}
        onEdit={ask.clear}
      />
      <p className="row">
        <Link className="ghost small" href={`${STORE_HREF}/${app.id}/code/live`}>
          {app.visibility === 'public' ? '미리 보기' : '미리 보기 (비공개 앱)'}
        </Link>
      </p>
      <section className="stack" aria-label="이 앱의 대화">
        <b>이 앱의 대화</b>
        {chats.error && <p className="error">{chats.error}</p>}
        {talks === null ? (
          !chats.error && <p className="label-mono loading">불러오는 중…</p>
        ) : talks.length === 0 ? (
          <p className="rows-empty">아직 대화 없음 · 위에서 맡기기</p>
        ) : (
          <ul className="list">
            {talks.map((c) => (
              <li key={c.id} className="list-cell">
                <Link className="item-main" href={`${CHATS_HREF}/${c.id}`}>
                  <b className="clamp-1">{c.title}</b>
                  <small>
                    {formatDate(c.updatedAt)}{' '}
                    <span className={CHAT_NEEDS_ME.includes(c.state) ? 'pill on' : 'pill'}>
                      {CHAT_STATE[c.state] ?? c.state}
                    </span>
                  </small>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {app.community && (
        <p className="row">
          <Link className="ghost small" href={`${STORE_HREF}/${app.id}?tab=community`}>
            신고 · 글 · 회원 보기
          </Link>
        </p>
      )}
      <ul className="app-counts" aria-label="든 것의 수" hidden={counts.length === 0}>
        {counts.map(([label, n]) => (
          <li key={label} className="panel">
            <b>{n ?? '–'}</b>
            <small>{label}</small>
          </li>
        ))}
      </ul>
      {app.tables.length > 0 && (
        <p className="row">
          <Link className="ghost small" href={`${STORE_HREF}/${app.id}?tab=data`}>
            글 · 데이터 보기 ({app.tables.join(', ')})
          </Link>
        </p>
      )}
    </>
  );
}
