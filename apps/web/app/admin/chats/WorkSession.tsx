'use client';

import type { ReactNode } from 'react';
import { useTeam } from '../../_account/team';
import { CodePanel } from '../../_code/CodePanel';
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

// 세션 하나 (O3 2026-12-22): 작업 폴더가 있는 세션이면 위에 대화 · 변경 · 파일. 폴더 없이 하는 대화는 대화만.
// 대화는 다른 것을 보는 동안에도 그대로 두고 숨긴다: 쓰던 글과 쓰는 중인 답이 남게
export function WorkSession({
  chat,
  children,
  ...shown
}: Shown & { chat: ChatSummary | null; children: ReactNode }) {
  // 코드는 그 컴퓨터의 앱이 읽는다: 남의 세션은 대화만 (O5a)
  const { mine } = useTeam();
  const code = chat?.targetHubId && chat.workDir && mine(chat.ownerId) ? chat : null;
  const pane = code ? shown.pane : 'chat';
  return (
    <div className="work-session">
      {code && (
        <div className="work-session-tabs" role="tablist" aria-label="세션에서 볼 것">
          {PANES.map(([name, label]) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={pane === name}
              onClick={() => shown.onShow(name, null, name === 'chat' ? null : shown.part)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="chat-pane" data-hidden={pane !== 'chat' || undefined}>
        {children}
      </div>
      {code?.targetHubId && pane !== 'chat' && (
        <SessionCode chat={code} hubId={code.targetHubId} {...shown} pane={pane} />
      )}
    </div>
  );
}

type CodeProps = Omit<Shown, 'pane'> & {
  chat: ChatSummary;
  hubId: string;
  pane: Exclude<WorkPane, 'chat'>;
};

/** 어느 폴더의 코드인가: 사본에서 일하면 사본, 아니면 원본 */
function SessionCode(props: CodeProps) {
  const { chat, part, pane, onShow } = props;
  if (part) {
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
  if (copy.error) return <p className="error">{copy.error}</p>;
  if (!copy.data) return <p className="label-mono loading">불러오는 중…</p>;
  const { state, path, base } = copy.data;
  if (state === 'removed' && copy.data.merge === 'passed')
    return (
      <p className="rows-empty">
        고르지 않아 치운 사본이에요. 한 일은 브랜치 {copy.data.branch}에 남아 있어요
      </p>
    );
  if (state === 'removed' && props.part)
    return <p className="rows-empty">다 합쳐서 치운 사본이에요. 바뀐 것은 세션에서 볼 수 있어요</p>;
  if (state !== 'ready' || !path) return <p className="rows-empty">사본이 준비되면 볼 수 있어요</p>;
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
    />
  );
}
