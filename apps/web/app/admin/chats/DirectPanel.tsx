'use client';

import Link from 'next/link';
import { useMe } from '../../_account/live';
import { useTeam } from '../../_account/team';
import { CodePanel } from '../../_code/CodePanel';
import { useHubFolders } from '../../_hub/live';
import type { Hub } from '../../_hub/types';
import { SESSION_TOOL } from '../../_session/labels';
import type { Takeover } from '../../_task/types';
import { HUBS_HREF } from '../menu';
import { ChatNewPanel } from './ChatNewPanel';
import { useFollowBottom } from './chat-scroll';
import { DirectStory } from './DirectStory';
import { DIRECT_TEXT, directState } from './direct-rail';
import { folderOpen } from './direct-story';
import { TakeOver } from './TakeOver';
import type { DirectView } from './use-direct';
import { WorkDot } from './WorkRow';
import { PaneTabs } from './WorkSession';
import type { WorkPane } from './work-tabs';

type Go = NonNullable<Takeover['go']>;

// 사람이 터미널에서 직접 연 세션 (2026-12-30, 허브.md 5p-7): 나눈 대화를 보고 그 자리에 적으면 새 세션으로 갈라져 이어진다.
// 터미널의 세션은 바꾸지 않는다. 그대로 이을 수 없는 것(남의 세션 · Codex)은 예전처럼 이야기로 이어받는다
export function DirectPanel({
  view,
  hubs,
  pane,
  file,
  side,
  onShow,
  onStarted,
}: {
  view: DirectView;
  hubs: readonly Hub[];
  pane: WorkPane;
  file: string | null;
  /** 오른쪽 칸에 그릴 목록과 그 자리 (WorkSession과 같다) */
  side?: { list: Exclude<WorkPane, 'chat'> | null; slot: HTMLElement | null };
  onShow: (pane: WorkPane, file?: string | null) => void;
  onStarted: (id: string) => void;
}) {
  const me = useMe().data?.name ?? '나';
  const { ownerOf } = useTeam();
  const { card, outline, now } = view;
  const go = card?.go ?? null;
  const follow = useFollowBottom(`${outline?.session?.lineCount ?? 0}`);
  const session = outline?.session;
  if (!outline || !session)
    return view.error ? (
      <p className="error">{view.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const owner = ownerOf(session.ownerId);
  const place = go && hubs.find((h) => h.id === go.hubId);
  const shown = go ? pane : 'chat';
  const code = shown === 'chat' ? (side?.list ?? null) : shown;
  const facts = [
    owner,
    SESSION_TOOL[session.tool] ?? session.tool,
    place?.name,
    outline.turns.length > 0 && `${outline.turns.length}회차`,
  ];
  return (
    <div className="work-session">
      {go && <PaneTabs pane={shown} onPick={(name) => onShow(name)} />}
      <div className="chat-pane" data-hidden={shown !== 'chat' || undefined}>
        <div className="chat-page">
          <header className="chat-top">
            <div className="chat-head">
              <div className="chat-head-main">
                <h1>{session.title ?? session.card.firstAsk ?? '제목 없음'}</h1>
                <small>{facts.filter(Boolean).join(' · ')}</small>
              </div>
              {now && (
                <span className="direct-now" role="status">
                  <WorkDot state={directState(now.state) ?? 'ok'} />
                  {DIRECT_TEXT[now.state]}
                </span>
              )}
            </div>
          </header>
          <DirectStory
            key={session.id}
            session={session}
            turns={outline.turns}
            me={owner ?? me}
            onShown={follow.settle}
          />
          {view.error && <p className="error">{view.error}</p>}
          {card && go && (
            <Continue
              id={view.id}
              card={card}
              go={go}
              hub={place ?? null}
              busy={now?.state === 'work'}
              onStarted={onStarted}
            />
          )}
          {card && !go && (
            <TakeOver from={{ sessionId: view.id }} owner={owner} onPick={onStarted} />
          )}
          <div ref={follow.ref} />
        </div>
      </div>
      {go && code && (
        <CodePanel
          key={`${go.hubId}:${go.path}`}
          hubId={go.hubId}
          dir={go.path}
          base={null}
          view={code}
          file={file}
          onFile={(next) => onShow(code, next)}
          chat={null}
          onSent={() => onShow('chat')}
          slot={side && (side.list === code ? side.slot : null)}
          listOnly={shown === 'chat'}
        />
      )}
    </div>
  );
}

/** 이어서 시킬 말을 적는 칸. 따로 누를 단추는 없다: 보내면 바로 이어진다 */
function Continue({
  id,
  card,
  go,
  hub,
  busy,
  onStarted,
}: {
  id: string;
  card: Takeover;
  go: Go;
  hub: Hub | null;
  /** 터미널이 답하는 중인가 */
  busy: boolean;
  onStarted: (id: string) => void;
}) {
  const folders = useHubFolders(go.hubId).data;
  const turn = card.turns.at(-1)?.n;
  if (turn === undefined) return <p className="note">아직 나눈 말이 없는 세션이에요</p>;
  const closed = folders !== null && !folderOpen(go.path, folders);
  const note = !hub?.online
    ? '컴퓨터가 꺼져 있어요. 켜지면 시작해요'
    : busy
      ? '터미널의 답이 끝나면 시작해요'
      : null;
  return (
    <>
      {closed ? (
        <p className="note">
          이 폴더의 파일 권한이 꺼져 있어요 ·{' '}
          <Link href={`${HUBS_HREF}?hub=${go.hubId}`}>권한 켜기</Link>
        </p>
      ) : (
        note && (
          <p className="note" aria-live="polite">
            {note}
          </p>
        )
      )}
      <ChatNewPanel
        bare
        target={go.hubId}
        place={{ workDir: go.path, takeover: { sessionId: id, turn } }}
        waiting={closed}
        placeholder="이어서 시킬 말을 적으면 여기서 바로 이어져요"
        onStarted={onStarted}
      />
    </>
  );
}
