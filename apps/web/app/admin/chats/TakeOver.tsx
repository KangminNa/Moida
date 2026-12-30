'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { useTakeLinks } from '../../_task/live';
import type { TakeLink } from '../../_task/types';
import { TakeForm } from './TakeForm';
import type { TakeFrom } from './take-place';
import './take.css';

/** 남의 세션의 입력 자리 (O5c): 읽기만 한다는 말과 이어받기. 누르면 그 자리에서 고른다 */
export function TakeOver({
  from,
  owner,
  onPick,
}: {
  from: TakeFrom;
  owner: string | null;
  /** 만든 세션을 연다 (작업 화면의 탭). 없으면 그 대화 화면으로 */
  onPick?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  if (open)
    return (
      <TakeForm
        from={from}
        owner={owner}
        onClose={() => setOpen(false)}
        onStarted={onPick ?? ((id) => router.push(`/admin?open=${id}&at=${id}`))}
      />
    );
  return (
    <div className="take-bar">
      <p className="note">
        {owner && `${owner}의 세션이에요. `}
        이어받으면 내 새 세션이 되고 원본은 그대로예요
      </p>
      <button type="button" className="cta small fit" onClick={() => setOpen(true)}>
        이어받기
      </button>
    </div>
  );
}

/** 이어받은 관계 한 줄: 어디에서 왔고 누가 이어 가는가. 없으면 아무것도 그리지 않는다 */
export function TakeLines({ from, onPick }: { from: TakeFrom; onPick?: (id: string) => void }) {
  const links = useTakeLinks(from).data;
  const { ownerOf } = useTeam();
  if (!links || (!links.from && links.by.length === 0)) return null;
  const whose = (l: TakeLink) => {
    const owner = ownerOf(l.ownerId);
    return owner ? `${owner}의 세션` : '내 세션';
  };
  return (
    <p className="note take-lines">
      {links.from && (
        <span>
          <TakeTo link={links.from} text={whose(links.from)} onPick={onPick} /> {links.from.turn}
          회차에서 이어받았어요
        </span>
      )}
      {links.by.map((l) => (
        <span key={l.chatId}>
          <TakeTo link={l} text={whose(l)} onPick={onPick} />이 {l.turn}회차에서 이어 가고 있어요
        </span>
      ))}
    </p>
  );
}

function TakeTo({
  link: { chatId, sessionId, title },
  text,
  onPick,
}: {
  link: TakeLink;
  text: string;
  onPick?: (id: string) => void;
}) {
  if (chatId && onPick)
    return (
      <button type="button" className="take-to" title={title} onClick={() => onPick(chatId)}>
        {text}
      </button>
    );
  return (
    <Link
      className="take-to"
      title={title}
      href={chatId ? `/admin?open=${chatId}&at=${chatId}` : `/admin/sessions/${sessionId}`}
    >
      {text}
    </Link>
  );
}
