import Link from 'next/link';
import type { Approval, ChatDetail } from './types';

// 승인 카드의 네 줄 (2026-12-14, 사용자 "뭘 승인해달라는지도 모르겠고, 무슨 작업을 하고 있는지도 모르겠어").
// 무엇을 · 승인하면 · 반려하면은 서버가 동작마다 정한 틀, 어떤 일 중에는 프로젝트 › 대화 › 작업, 왜는 요청한 쪽의 까닭.
// 대상의 실제 내용(글 · 버튼 · PR · 바뀔 값)은 이 아래의 자세히가 대상 모듈에서 읽어 보인다

type Brief = Approval['brief'];

/** 프로젝트 › 대화 › 작업 (없는 칸은 뺀다). 대화는 그 대화로 가는 길 */
function Where({ where }: { where: NonNullable<Brief['where']> }) {
  const parts = [
    where.project,
    where.chat && where.chatId ? (
      <Link key="chat" href={`/admin/chats/${where.chatId}`}>
        {where.chat}
      </Link>
    ) : null,
    where.task !== where.chat ? where.task : null,
  ].filter((p) => p !== null && p !== '');
  if (parts.length === 0) return <>작업 밖에서 올라온 승인</>;
  return (
    <>
      {parts.map((p, i) => (
        <span key={typeof p === 'string' ? `${i}:${p}` : 'chat'}>
          {i > 0 && ' › '}
          {p}
        </span>
      ))}
    </>
  );
}

export function ApprovalBriefLines({ brief }: { brief: Brief }) {
  return (
    <dl className="kv brief-lines" aria-label="무엇을 승인하는지">
      <dt>무엇을</dt>
      <dd className="strong">{brief.what}</dd>
      <dt>승인하면</dt>
      <dd>{brief.onApprove}</dd>
      <dt>반려하면</dt>
      <dd>{brief.onReject}</dd>
      {brief.where && (
        <>
          <dt>어떤 일 중에</dt>
          <dd>
            <Where where={brief.where} />
          </dd>
        </>
      )}
      {brief.why && (
        <>
          <dt>왜</dt>
          <dd className="text">{brief.why}</dd>
        </>
      )}
    </dl>
  );
}

/** 결과 카드 항목의 줄 (대화 안이라 어떤 일 중에는 뺀다). 서버가 줄을 싣지 않은 항목은 아무것도 그리지 않는다 */
export function ApprovalBriefSmall({
  brief,
}: {
  brief: NonNullable<ChatDetail['card']>['items'][number]['brief'];
}) {
  if (!brief) return null;
  return (
    <>
      <small>{brief.what}</small>
      <small>
        승인하면 {brief.onApprove} · 반려하면 {brief.onReject}
      </small>
      {brief.why && <small>왜: {brief.why}</small>}
    </>
  );
}
