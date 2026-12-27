'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { useHubRepo } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { TodoCard, TodoCardChanged } from '../../_task/types';
import { FolderPick } from './FolderPick';
import { NO_PLACE, placeBody, placeNote, placeWaiting } from './work-place';

const STAGES: Record<TodoCard['stage'], string> = {
  ready: '시작 전',
  doing: '하는 중',
  check: '확인할 것',
  dropped: '안 함',
  done: '끝남',
};

type Shared = {
  /** 이 대화 (카드에서 시작한 대화면 나온 대화로 가는 길을 보인다) */
  here: string;
  /** 다른 세션을 연다 (작업 화면). 없으면 그 대화의 주소로 */
  onPick?: (id: string) => void;
  onChanged: () => Promise<void>;
};

// 할 일 카드 (2026-12-27, docs/허브.md 8q장): Moda가 새 쪽지에서 찾은 일. 카드에 보이는 것이 새 세션이 받는 전부다.
// 시작 · 안 함 · 끝냄은 그 대화의 주인만 누르고 팀원은 보기만 한다. 끝난 카드는 한 줄로 접는다
export function TodoCards({ cards, ...shared }: { cards: readonly TodoCard[] } & Shared) {
  if (cards.length === 0) return null;
  return (
    <ul className="todo-cards" aria-label="할 일 카드">
      {cards.map((card) => (
        <li key={card.id} className="todo-card" data-stage={card.stage}>
          <Card card={card} {...shared} />
        </li>
      ))}
    </ul>
  );
}

function Card({ card, here, onPick, onChanged }: { card: TodoCard } & Shared) {
  const mine = useTeam().mine(card.ownerId);
  const acting = useAction();
  const closed = card.stage === 'dropped' || card.stage === 'done';
  const act = (action: 'drop' | 'finish' | 'reopen') =>
    acting.run(
      action,
      () => api('PATCH', `/api/todo-cards/${card.id}`, { version: card.version, action }),
      { reload: onChanged, conflict: '그사이 바뀐 카드예요. 다시 읽었어요' },
    );
  const other = here === card.startedChatId ? card.chatId : card.startedChatId;
  return (
    <>
      <header>
        <b>{card.title}</b>
        <span className="todo-stage">{STAGES[card.stage]}</span>
      </header>
      {!closed && <Body card={card} />}
      {mine && card.stage === 'ready' && (
        <Start card={card} onPick={onPick} onChanged={onChanged}>
          <button
            type="button"
            className="ghost small"
            disabled={acting.busy !== null}
            onClick={() => act('drop')}
          >
            안 함
          </button>
        </Start>
      )}
      {(other || (mine && card.stage !== 'ready')) && (
        <div className="row">
          {mine && card.stage === 'check' && (
            <button
              type="button"
              className="cta small fit"
              disabled={acting.busy !== null}
              onClick={() => act('finish')}
            >
              끝냄
            </button>
          )}
          {other && (
            <Go id={other} onPick={onPick}>
              {here === card.startedChatId ? '나온 대화 보기' : '시작한 세션 보기'}
            </Go>
          )}
          {mine && closed && (
            <button
              type="button"
              className="ghost small"
              disabled={acting.busy !== null}
              onClick={() => act('reopen')}
            >
              되돌리기
            </button>
          )}
        </div>
      )}
      {acting.problem && <p className="error">{acting.problem}</p>}
    </>
  );
}

function Go({ id, onPick, children }: { id: string; onPick?: Shared['onPick']; children: string }) {
  if (!onPick)
    return (
      <Link className="ghost small" href={`/admin/chats/${id}`}>
        {children}
      </Link>
    );
  return (
    <button type="button" className="ghost small" onClick={() => onPick(id)}>
      {children}
    </button>
  );
}

function Body({ card }: { card: TodoCard }) {
  return (
    <>
      <p className="text">{card.detail}</p>
      <dl>
        {card.notes.length > 0 && (
          <div>
            <dt>덧붙인 말</dt>
            {card.notes.map((n) => (
              <dd key={`${n.at}:${n.text}`}>{n.text}</dd>
            ))}
          </div>
        )}
        {card.sources.length > 0 && (
          <div>
            <dt>근거</dt>
            {card.sources.map((s) => (
              <dd key={`${s.who}:${s.title}`}>
                {s.who} · {s.title}
              </dd>
            ))}
          </div>
        )}
        {card.places.length > 0 && (
          <div>
            <dt>볼 코드</dt>
            {card.places.map((p) => (
              <dd key={`${p.path}:${p.line}`}>
                <code>{p.line ? `${p.path}:${p.line}` : p.path}</code>
              </dd>
            ))}
          </div>
        )}
      </dl>
    </>
  );
}

/** 시작: git 저장소면 사본에서, 아니면 그 폴더에서 바로. 폴더를 모르는 카드는 여기서 고른다 */
function Start({
  card,
  onPick,
  onChanged,
  children,
}: { card: TodoCard; children: React.ReactNode } & Omit<Shared, 'here'>) {
  const starting = useAction();
  const [picked, setPicked] = useState<string | null>(null);
  const workDir = card.folder ?? picked;
  const place = { ...NO_PLACE, workDir };
  const look = useHubRepo(card.hubId, workDir);
  const body = placeBody(place, look);
  async function start() {
    const reply = await starting.run(
      'start',
      () =>
        api<TodoCardChanged>('POST', `/api/todo-cards/${card.id}/start`, {
          version: card.version,
          ...(workDir ? { folder: workDir } : {}),
          // 꺼진 컴퓨터는 저장소인지 모른다: 켜지면 사본을 먼저 만들어 본다
          copy: body.copy !== undefined || (workDir !== null && look.status === 409),
        }),
      {
        done: '새 세션에서 시작했어요',
        reload: onChanged,
        conflict: '그사이 바뀐 카드예요. 다시 읽었어요',
      },
    );
    if (reply?.ok && reply.data.startedChatId) onPick?.(reply.data.startedChatId);
  }
  const note =
    look.status === 409 && workDir
      ? '꺼진 컴퓨터예요. 켜지면 사본을 만들어 시작해요'
      : (placeNote(place, look) ??
        (card.hubId && !workDir ? '파일을 고칠 일이면 폴더를 골라 주세요' : null));
  return (
    <>
      {note && <p className="note">{note}</p>}
      <div className="row">
        <button
          type="button"
          className="cta small fit"
          disabled={starting.busy !== null || placeWaiting(place, look)}
          onClick={start}
        >
          {starting.busy ? '시작하는 중' : '시작'}
        </button>
        {children}
        {card.hubId && !card.folder && (
          <FolderPick
            hubId={card.hubId}
            value={picked}
            onPick={(path) => {
              setPicked(path);
              return true;
            }}
          />
        )}
      </div>
      {starting.problem && <p className="error">{starting.problem}</p>}
    </>
  );
}
