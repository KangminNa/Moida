'use client';

import type { ReactNode } from 'react';
import { useTeam } from '../../_account/team';
import { CodePanel } from '../../_code/CodePanel';
import { CodeSide, type CodeSlot } from '../../_code/CodeSide';
import { useHubCopy } from '../../_hub/live';
import type { ChatSummary } from '../../_task/types';
import type { WorkPane } from './work-tabs';

const PANES: readonly (readonly [WorkPane, string])[] = [
  ['chat', '대화'],
  ['changes', '변경'],
  ['files', '파일'],
];

type Shown = {
  pane: WorkPane;
  /** 세션의 것 대신 보는 나눈 일의 사본 (O4a) */
  part: string | null;
  file: string | null;
  onShow: (pane: WorkPane, file?: string | null, part?: string | null) => void;
};

/** 이 세션의 코드를 볼 수 있는가: 폴더에서 하는 내 작업. 코드는 그 컴퓨터의 앱이 읽는다 (O5a) */
export function hasCode(
  chat: Pick<ChatSummary, 'targetHubId' | 'workDir' | 'ownerId'> | null,
  mine: (ownerId: string | null) => boolean,
): boolean {
  return chat !== null && chat.targetHubId !== null && Boolean(chat.workDir) && mine(chat.ownerId);
}

// 세션 하나 (O3 2026-12-22): 작업 폴더가 있는 세션이면 위에 대화 · 변경 · 파일. 폴더 없이 하는 대화는 대화만.
// side가 있으면 파일 목록은 오른쪽 칸에 그린다 (2026-12-30): 대화를 보는 동안에도 바뀐 파일과 커밋 칸이 곁에 있다.
// 대화는 다른 것을 보는 동안에도 그대로 두고 숨긴다: 쓰던 글과 쓰는 중인 답이 남게
export function WorkSession({
  chat,
  side,
  children,
  ...shown
}: Shown & {
  chat: ChatSummary | null;
  /** 오른쪽 칸: 거기에 보일 목록(없으면 null)과 그 자리. 좁은 화면 · 나란히 본 옆 세션이면 없다 */
  side?: { list: Exclude<WorkPane, 'chat'> | null; slot: HTMLElement | null };
  children: ReactNode;
}) {
  const { mine } = useTeam();
  const code = hasCode(chat, mine) ? chat : null;
  const pane = code ? shown.pane : 'chat';
  const view = pane === 'chat' ? (side?.list ?? null) : pane;
  const slot = side && (side.list === view ? side.slot : null);
  return (
    <div className="work-session">
      {code && (
        <PaneTabs
          pane={pane}
          onPick={(name) => shown.onShow(name, null, name === 'chat' ? null : shown.part)}
        />
      )}
      <div className="chat-pane" data-hidden={pane !== 'chat' || undefined}>
        {children}
      </div>
      {code?.targetHubId && view && (
        <SessionCode
          chat={code}
          hubId={code.targetHubId}
          {...shown}
          pane={view}
          slot={slot}
          listOnly={pane === 'chat'}
        />
      )}
    </div>
  );
}

/** 위의 대화 · 변경 · 파일 (직접 연 세션도 함께 쓴다) */
export function PaneTabs({ pane, onPick }: { pane: WorkPane; onPick: (pane: WorkPane) => void }) {
  return (
    <div className="work-session-tabs" role="tablist" aria-label="세션에서 볼 것">
      {PANES.map(([name, label]) => (
        <button
          key={name}
          type="button"
          role="tab"
          aria-selected={pane === name}
          onClick={() => onPick(name)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

type CodeProps = Omit<Shown, 'pane'> & {
  chat: ChatSummary;
  hubId: string;
  pane: Exclude<WorkPane, 'chat'>;
  slot: CodeSlot;
  /** 대화를 보는 동안: 오른쪽 칸의 목록만 */
  listOnly: boolean;
};

/** 어느 폴더의 코드인가: 사본에서 일하면 사본, 아니면 원본 */
function SessionCode(props: CodeProps) {
  const { chat, part, pane, onShow, listOnly } = props;
  if (part && !listOnly) {
    const kid = chat.kids.find((k) => k.copy === part);
    return (
      <>
        <div className="work-part-bar">
          <span className="clamp-1">
            나눈 일 <b>{kid?.title ?? kid?.branch ?? ''}</b>
          </span>
          <button type="button" className="ghost small" onClick={() => onShow(pane)}>
            세션으로 돌아가기
          </button>
        </div>
        <CopyCode {...props} id={part} />
      </>
    );
  }
  if (chat.copy) return <CopyCode {...props} id={chat.copy.id} />;
  return <CodeOf {...props} dir={chat.workDir ?? ''} base={null} />;
}

function CopyCode({ id, ...props }: CodeProps & { id: string }) {
  const copy = useHubCopy(id, props.hubId);
  /** 코드 대신 까닭: 목록만 그리는 동안이면 목록의 자리에 */
  const say = (text: ReactNode) =>
    props.listOnly ? <CodeSide slot={props.slot}>{text}</CodeSide> : text;
  if (copy.error) return say(<p className="error">{copy.error}</p>);
  if (!copy.data) return say(<p className="label-mono loading">불러오는 중…</p>);
  const { state, path, base } = copy.data;
  if (state === 'removed' && copy.data.merge === 'passed')
    return say(
      <p className="rows-empty">
        고르지 않아 치운 사본이에요. 한 일은 브랜치 {copy.data.branch}에 남아 있어요
      </p>,
    );
  if (state === 'removed' && props.part)
    return say(
      <p className="rows-empty">다 합쳐서 치운 사본이에요. 바뀐 것은 세션에서 볼 수 있어요</p>,
    );
  if (state !== 'ready' || !path)
    return say(<p className="rows-empty">사본이 준비되면 볼 수 있어요</p>);
  return <CodeOf {...props} dir={path} base={base} />;
}

function CodeOf({
  chat,
  hubId,
  dir,
  base,
  pane,
  part,
  file,
  onShow,
  slot,
  listOnly,
}: CodeProps & { dir: string; base: string | null }) {
  return (
    <CodePanel
      key={`${hubId}:${dir}`}
      hubId={hubId}
      dir={dir}
      base={base}
      view={pane}
      file={file}
      onFile={(next) => onShow(pane, next, part)}
      chat={{ id: chat.id, version: chat.version, working: chat.state === 'working' }}
      onSent={() => onShow('chat')}
      slot={slot}
      listOnly={listOnly}
    />
  );
}
